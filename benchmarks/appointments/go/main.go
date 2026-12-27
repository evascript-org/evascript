// Local HTTP/1.1 service for the appointments project.
package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net"
	"net/http"
	"os"
	"reflect"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/mattn/go-sqlite3"
)

type object = map[string]any
type inventory map[string]int
type failure string

func (f failure) Error() string { return string(f) }

var migrations = [][]string{
	{
		"CREATE TABLE slots(id TEXT PRIMARY KEY, remaining INTEGER NOT NULL CHECK(remaining BETWEEN 0 AND 1))",
		"INSERT INTO slots VALUES('A',1),('B',1)",
		"CREATE TABLE bookings(id TEXT PRIMARY KEY, slot TEXT NOT NULL REFERENCES slots(id), status TEXT NOT NULL CHECK(status IN ('confirmed','cancelled')))",
		"CREATE UNIQUE INDEX one_per_slot ON bookings(slot) WHERE status='confirmed'",
		"CREATE TABLE receipts(token TEXT PRIMARY KEY, request TEXT NOT NULL, payload TEXT NOT NULL)",
	},
	{
		"ALTER TABLE bookings ADD COLUMN revision INTEGER NOT NULL DEFAULT 1",
		"CREATE TABLE events(seq INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE REFERENCES receipts(token), booking TEXT NOT NULL REFERENCES bookings(id), action TEXT NOT NULL)",
	},
}

const workspace = "SELECT (SELECT remaining FROM slots WHERE id='A')," +
	"(SELECT remaining FROM slots WHERE id='B'),b.slot,b.status," +
	"(SELECT count(*) FROM receipts) FROM (SELECT ? AS id) AS r " +
	"LEFT JOIN bookings AS b ON b.id=r.id"

type store struct {
	read, write *sql.DB
	permits     chan struct{}
}

func open(mode string, workers int, pool bool) *sql.DB {
	dsn := "file:appointments.db?mode=" + mode +
		"&_busy_timeout=3000&_txlock=immediate&_foreign_keys=on&_synchronous=FULL"
	db, err := sql.Open("sqlite3", dsn)
	if err != nil {
		log.Fatal(err)
	}
	db.SetMaxOpenConns(workers)
	if pool {
		db.SetMaxIdleConns(workers)
	} else {
		db.SetMaxIdleConns(0)
	}
	return db
}

func migrate(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err := tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version < 0 || version > len(migrations) {
		return errors.New("unsupported schema version")
	}
	for ; version < len(migrations); version++ {
		for _, sqlText := range migrations[version] {
			if _, err := tx.Exec(sqlText); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version=%d", version+1)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

type reader interface {
	Query(string, ...any) (*sql.Rows, error)
	QueryRow(string, ...any) *sql.Row
}

func seats(db reader) (inventory, error) {
	rows, err := db.Query("SELECT id,remaining FROM slots ORDER BY id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	available := inventory{}
	for rows.Next() {
		var id string
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		available[id] = n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	_, a := available["A"]
	_, b := available["B"]
	if !a || !b || len(available) != 2 {
		return nil, failure("capacity-invariant")
	}
	return available, nil
}

func lookup(db reader, id string) (object, error) {
	var slot, status string
	err := db.QueryRow("SELECT slot,status FROM bookings WHERE id=?", id).Scan(&slot, &status)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return object{"slot": slot, "status": status}, nil
}

func snapshot(db reader, id string) (object, error) {
	var a, b, events int
	var slot, status sql.NullString
	if err := db.QueryRow(workspace, id).Scan(&a, &b, &slot, &status, &events); err != nil {
		return nil, err
	}
	var row object
	if slot.Valid {
		row = object{"slot": slot.String, "status": status.String}
	}
	return object{"schema": "appointments.workspace/v1", "id": id, "service": 2, "readOnly": false,
		"seats": inventory{"A": a, "B": b}, "record": row, "events": events}, nil
}

var validID = regexp.MustCompile("^[A-Za-z0-9_-]{1,48}$")

func valid(cmd object) bool {
	id, _ := cmd["id"].(string)
	key, _ := cmd["key"].(string)
	if !validID.MatchString(id) || !validID.MatchString(key) {
		return false
	}
	switch cmd["action"] {
	case "book", "reschedule":
		return len(cmd) == 4 && (cmd["slot"] == "A" || cmd["slot"] == "B")
	case "cancel":
		m, ok := cmd["minutes"].(float64)
		_, flag := cmd["member"].(bool)
		return len(cmd) == 5 && ok && flag && m >= 0 && m <= 1_000_000 && math.Trunc(m) == m
	}
	return false
}

func decide(cmd, current object, before inventory) (object, error) {
	prev, _ := current["slot"].(string)
	slot, ok := cmd["slot"].(string)
	if !ok {
		slot = prev
	}
	action := cmd["action"]
	cancel := action == "cancel"
	threshold := 1440.0
	if cmd["member"] == true {
		threshold = 720
	}
	switch {
	case action == "book" && current != nil:
		return nil, failure("already-booked")
	case action != "book" && current == nil:
		return nil, failure("not-found")
	case current["status"] == "cancelled":
		return nil, failure("already-cancelled")
	case action == "reschedule" && prev == slot:
		return nil, failure("unchanged")
	case cancel && cmd["minutes"].(float64) < threshold:
		return nil, failure("fee-required")
	case !cancel && before[slot] <= 0:
		return nil, failure("full")
	}
	after := inventory{"A": before["A"], "B": before["B"]}
	if prev != "" {
		after[prev]++
	}
	status := "confirmed"
	if cancel {
		status = "cancelled"
	} else {
		after[slot]--
	}
	for _, n := range after {
		if n < 0 || n > 1 {
			return nil, failure("capacity-invariant")
		}
	}
	return object{"key": cmd["key"], "id": cmd["id"], "action": action, "slot": slot,
		"previous": current["slot"], "status": status, "before": before, "after": after}, nil
}

func one(tx *sql.Tx, statement string, args ...any) error {
	result, err := tx.Exec(statement, args...)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return failure("capacity-invariant")
	}
	return nil
}

// The same optimistic read and in-transaction recheck as the EvaScript service.
const decision = "SELECT r.request,r.payload,b.slot,b.status," +
	"(SELECT remaining FROM slots WHERE id='A')," +
	"(SELECT remaining FROM slots WHERE id='B'),(SELECT count(*) FROM slots) " +
	"FROM (SELECT ? AS token,? AS id) x LEFT JOIN receipts r ON r.token=x.token " +
	"LEFT JOIN bookings b ON b.id=x.id"

var writer sync.Mutex

func evaluate(db reader, cmd object) (object, bool, error) {
	var request, payload, slot, status sql.NullString
	var a, b, count int
	if err := db.QueryRow(decision, cmd["key"], cmd["id"]).Scan(&request, &payload, &slot, &status, &a, &b, &count); err != nil {
		return nil, false, err
	}
	if request.Valid {
		var prior object
		if err := json.Unmarshal([]byte(request.String), &prior); err != nil {
			return nil, false, err
		}
		if !reflect.DeepEqual(prior, cmd) {
			return nil, false, failure("key-conflict")
		}
		return object{"replayed": true, "record": json.RawMessage(payload.String)}, true, nil
	}
	if count != 2 {
		return nil, false, failure("capacity-invariant")
	}
	var current object
	if slot.Valid {
		current = object{"slot": slot.String, "status": status.String}
	}
	change, err := decide(cmd, current, inventory{"A": a, "B": b})
	return change, false, err
}

func apply(tx *sql.Tx, cmd object) (object, error) {
	change, replay, err := evaluate(tx, cmd)
	if err != nil || replay {
		return change, err
	}
	key, id := cmd["key"], cmd["id"]
	before := change["before"].(inventory)
	after := change["after"].(inventory)
	for _, slot := range []string{"A", "B"} {
		if after[slot] != before[slot] {
			err = one(tx, "UPDATE slots SET remaining=? WHERE id=? AND remaining=?", after[slot], slot, before[slot])
			if err != nil {
				return nil, err
			}
		}
	}
	if cmd["action"] == "book" {
		err = one(tx, "INSERT INTO bookings(id,slot,status) VALUES(?,?,?)", id, change["slot"], change["status"])
	} else {
		err = one(tx, "UPDATE bookings SET slot=?, status=?, revision=revision+1 WHERE id=? AND status='confirmed'",
			change["slot"], change["status"], id)
	}
	if err != nil {
		return nil, err
	}
	input, err := json.Marshal(cmd)
	if err != nil {
		return nil, err
	}
	output, err := json.Marshal(change)
	if err != nil {
		return nil, err
	}
	err = one(tx, "INSERT INTO receipts VALUES(?,?,?)", key, string(input), string(output))
	if err != nil {
		return nil, err
	}
	err = one(tx, "INSERT INTO events(token,booking,action) VALUES(?,?,?)", key, id, cmd["action"])
	if err != nil {
		return nil, err
	}
	return object{"replayed": false, "record": change}, nil
}

func submit(db *sql.DB, cmd object) (object, error) {
	first, replay, err := evaluate(db, cmd)
	if err != nil || replay {
		return first, err
	}
	writer.Lock()
	defer writer.Unlock()
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	reply, err := apply(tx, cmd)
	if err != nil {
		return nil, err
	}
	return reply, tx.Commit()
}

func (s *store) dispatch(r *http.Request) (any, error) {
	path := r.URL.Path
	get := r.Method == "GET" || r.Method == "HEAD"
	if get && path == "/health" {
		return object{"status": "ok", "service": 2}, nil
	}
	s.permits <- struct{}{}
	defer func() { <-s.permits }()
	switch path {
	case "/slots":
		if !get {
			return nil, failure("Method not allowed")
		}
		return seats(s.read)
	case "/appointments":
		if r.Method != "POST" {
			return nil, failure("Method not allowed")
		}
		media, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";")
		if !strings.EqualFold(strings.TrimSpace(media), "application/json") {
			return nil, failure("json-required")
		}
		data, err := io.ReadAll(io.LimitReader(r.Body, 65537))
		var cmd object
		if err != nil || len(data) > 65536 || json.Unmarshal(data, &cmd) != nil || !valid(cmd) {
			return nil, failure("invalid")
		}
		return submit(s.write, cmd)
	case "/health":
		return nil, failure("Method not allowed")
	}
	resource, id, ok := strings.Cut(strings.TrimPrefix(path, "/"), "/")
	if !ok || id == "" || strings.Contains(id, "/") || (resource != "workspace" && resource != "appointments") {
		return nil, failure("No such route")
	}
	if !get {
		return nil, failure("Method not allowed")
	}
	if !validID.MatchString(id) {
		return nil, failure("invalid")
	}
	if resource == "workspace" {
		return snapshot(s.read, id)
	}
	row, err := lookup(s.read, id)
	if row == nil && err == nil {
		return nil, failure("not-found")
	}
	return row, err
}

func problem(err error) (int, object) {
	reason := "sql"
	if f, ok := err.(failure); ok {
		reason = f.Error()
	}
	var sqlite sqlite3.Error
	if errors.As(err, &sqlite) && (sqlite.Code == sqlite3.ErrBusy || sqlite.Code == sqlite3.ErrLocked) {
		reason = "busy"
	}
	status := 409
	switch reason {
	case "invalid":
		status = 400
	case "not-found", "No such route":
		status = 404
	case "Method not allowed":
		status = 405
	case "json-required":
		status = 415
	case "busy":
		status = 503
	case "sql", "capacity-invariant":
		status = 500
	}
	return status, object{"error": reason}
}

func (s *store) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	reply, err := s.dispatch(r)
	status := 200
	if err != nil {
		status, reply = problem(err)
	}
	data, err := json.Marshal(reply)
	if err != nil {
		http.Error(w, "encoding error", 500)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	w.Write(data)
}

func main() {
	workers := runtime.GOMAXPROCS(0)
	pool := len(os.Args) > 1 && os.Args[1] == "--pool"
	s := &store{open("ro", workers, pool), open("rwc", workers, pool), make(chan struct{}, workers)}
	if err := migrate(s.write); err != nil {
		log.Fatal(err)
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("LISTEN", listener.Addr())
	server := &http.Server{Handler: s, ReadHeaderTimeout: 15 * time.Second}
	log.Fatal(server.Serve(listener))
}
