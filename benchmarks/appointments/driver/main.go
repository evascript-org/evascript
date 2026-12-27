package main

import (
	"bytes"
	"flag"
	"fmt"
	"os"
	"sync"
	"sync/atomic"
)

type obj = map[string]any

const orders = "/appointments"
const page = "/workspace/R-01"

type operation struct {
	raw    []byte
	status int
	body   any
	known  []byte
}

func capacities(held string) obj {
	slots := obj{"A": 1, "B": 1}
	if held != "" {
		slots[held] = 0
	}
	return slots
}
func view(slot string, events int) obj {
	return obj{"schema": "appointments.workspace/v1", "id": "R-01", "service": 2, "readOnly": false,
		"seats": capacities(slot), "record": obj{"slot": slot, "status": "confirmed"}, "events": events}
}
func command(key, action, id, slot string) obj {
	o := obj{"key": key, "action": action, "id": id}
	if action == "cancel" {
		o["member"] = true
		o["minutes"] = 720
	} else {
		o["slot"] = slot
	}
	return o
}
func receipt(cmd obj, prev, other string, replay bool) obj {
	after := capacities(other)
	before := capacities(other)
	var old any
	if prev != "" {
		old = prev
		before[prev] = 0
	}
	status := "confirmed"
	slot := cmd["slot"]
	if cmd["action"] == "cancel" {
		status = "cancelled"
		slot = prev
	} else {
		after[slot.(string)] = 0
	}
	return obj{"replayed": replay, "record": obj{"key": cmd["key"], "id": cmd["id"], "action": cmd["action"],
		"slot": slot, "previous": old, "before": before, "after": after, "status": status}}
}

func workload(addr, kind string) []operation {
	get := func(path string, answer any) operation { return operation{request(addr, path, nil), 200, answer, nil} }
	post := func(cmd obj, status int, answer any) operation {
		return operation{request(addr, orders, cmd), status, answer, nil}
	}
	switch kind {
	case "health":
		return []operation{get("/health", obj{"status": "ok", "service": 2})}
	case "workspace":
		return []operation{get(page, view("B", 2))}
	case "history":
		return []operation{get(page, view("B", 5766))}
	case "slots":
		return []operation{get("/slots", capacities("B"))}
	case "mix":
		book := command("K-01", "book", "R-01", "A")
		move := command("K-02", "reschedule", "R-01", "B")
		cancel := command("K-05", "cancel", "R-01", "")
		cancel["minutes"] = 719
		return []operation{
			post(book, 200, receipt(book, "", "", true)),
			post(move, 200, receipt(move, "A", "", true)),
			post(cancel, 409, obj{"error": "fee-required"}),
			post(command("K-01", "book", "other", "A"), 409, obj{"error": "key-conflict"}),
			get(page, view("B", 2)), get("/slots", capacities("B")),
		}
	}
	panic("unknown workload")
}

func (op *operation) check(status int, body []byte) {
	if status != op.status {
		panic(fmt.Sprintf("unexpected HTTP %d: %s, expected %d", status, body, op.status))
	}
	// Each connection independently checks semantics on warmup. Subsequent
	// stable bodies can then be checked byte for byte despite key ordering.
	if !bytes.Equal(op.known, body) {
		expect(body, op.body)
		op.known = append(op.known[:0], body...)
	}
}

type report struct {
	Scenario                                                string
	Clients, Warm, Sockets, OK, Expected409, Commits, Waves int
	ElapsedMs, RPS                                          float64
	All, Reads, Writes, Batches                             summary
	Counts                                                  []int
	SlowestLane, FastestLane                                int
	StartTick, EndTick, Frequency                           int64
}

type lane struct {
	duration []int64
	byType   [][]int64
	sockets  int
	end      int64
}

func steady(addr, mode string, clients, duration, warm int) report {
	var ready, finished sync.WaitGroup
	var next int64
	var start, deadline int64
	begin := make(chan struct{})
	slots := make([]lane, clients)
	variants := workload(addr, mode)
	for i := range variants {
		if i >= warm {
			panic("insufficient warmup")
		}
	}
	ready.Add(clients)
	finished.Add(clients)
	for i := 0; i < clients; i++ {
		go func(i int) {
			defer finished.Done()
			var c session
			c.open(addr)
			defer c.close()
			pattern := workload(addr, mode)
			count := len(pattern)
			row := &slots[i]
			row.byType = make([][]int64, count)
			for j := 0; j < warm; j++ {
				op := &pattern[(i+j)%count]
				op.check(c.exchange(addr, op.raw))
			}
			ready.Done()
			<-begin
			for {
				t0 := clock()
				if t0 >= deadline {
					break
				}
				key := 0
				if count > 1 {
					key = int(atomic.AddInt64(&next, 1)-1) % count
				}
				op := &pattern[key]
				code, data := c.exchange(addr, op.raw)
				t1 := clock()
				op.check(code, data)
				row.byType[key] = append(row.byType[key], t1-t0)
				row.end = t1
			}
			row.sockets = c.sockets
		}(i)
	}
	ready.Wait()
	start = clock()
	deadline = start + frequency*int64(duration)/1000
	close(begin)
	finished.Wait()
	r := report{Scenario: mode, Clients: clients, Warm: warm * clients, StartTick: start, Frequency: frequency,
		Counts: make([]int, len(variants)), SlowestLane: 1 << 30}
	var all, reads, posts []int64
	for _, l := range slots {
		n := 0
		for j, d := range l.byType {
			n += len(d)
			r.Counts[j] += len(d)
			if variants[j].status == 200 {
				r.OK += len(d)
			} else {
				r.Expected409 += len(d)
			}
			all = append(all, d...)
			if variants[j].raw[0] == 'P' {
				posts = append(posts, d...)
			} else {
				reads = append(reads, d...)
			}
		}
		if n < r.SlowestLane {
			r.SlowestLane = n
		}
		if n > r.FastestLane {
			r.FastestLane = n
		}
		if l.end > r.EndTick {
			r.EndTick = l.end
		}
		r.Sockets += l.sockets
	}
	// The final response may arrive just before the deadline. Checking its
	// body or a scheduling delay can consume the rest of the interval.
	// Charge the full observation window plus any outstanding responses.
	if r.EndTick < deadline {
		r.EndTick = deadline
	}
	r.ElapsedMs = ms(r.EndTick - r.StartTick)
	r.RPS = 1000 * float64(len(all)) / r.ElapsedMs
	r.All = distribution(all)
	r.Reads = distribution(reads)
	r.Writes = distribution(posts)
	return r
}

func main() {
	port := flag.Int("port", 0, "port of the private local service")
	clients := flag.Int("c", 1, "parallel persistent HTTP/1.1 connections")
	duration := flag.Int("ms", 4000, "steady duration before draining in-flight responses")
	mode := flag.String("mode", "workspace", "workload")
	warm := flag.Int("warm", 6, "untimed requests on every connection")
	waves := flag.Int("waves", 32, "synchronized batches")
	flag.Parse()
	waveMode := *mode == "burst" || *mode == "commit" || *mode == "live" || *mode == "race"
	if *clients < 1 || *clients > 128 || *port < 1 || *port > 65535 || *warm < 1 ||
		*duration < 0 || *waves < 0 || (waveMode && *waves == 0) || (!waveMode && *duration == 0) {
		panic("invalid configuration")
	}
	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	var r report
	switch *mode {
	case "burst":
		r = burst(addr, *clients, *waves)
	case "commit", "live", "race":
		r = mutations(addr, *mode, *clients, *waves, *warm)
	default:
		r = steady(addr, *mode, *clients, *duration, *warm)
	}
	if r.All.N == 0 || r.OK+r.Expected409 != r.All.N || r.All.N != r.Reads.N+r.Writes.N {
		panic("invalid result")
	}
	os.Stdout.Write(append(encode(r), '\n'))
}
