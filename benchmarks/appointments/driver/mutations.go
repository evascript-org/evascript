package main

import (
	"fmt"
	"reflect"
	"strconv"
	"sync"
)

type result struct {
	code       int
	begin, end int64
	raw        []byte
	body       [512]byte
	n          int
	cmd        obj
	read       bool
}

func (r *result) send(s *session, addr string) {
	r.begin = clock()
	code, data := s.exchange(addr, r.raw)
	r.end = clock()
	if len(data) > len(r.body) {
		panic("oversize response")
	}
	r.code = code
	r.n = copy(r.body[:], data)
}
func (r *result) compare(code int, expected obj) {
	if r.code != code {
		panic(fmt.Sprintf("expected %d, got %d %s", code, r.code, r.body[:r.n]))
	}
	expect(r.body[:r.n], expected)
}

// Independently addressed commands. Every wave is materialized before timing.
// For live reads there are only two legal states, on either side of the commit.
func moveSlots(i int) (string, string) {
	if i%2 == 0 {
		return "B", "A"
	}
	return "A", "B"
}

func prepare(addr, mode string, width, n int) [][]result {
	moves := make([][]result, n)
	get := request(addr, page, nil)
	for i := 0; i < n; i++ {
		row := make([]result, width)
		for j := range row {
			r := &row[j]
			switch mode {
			case "race":
				token := "W" + strconv.Itoa(i*width+j)
				r.cmd = command("b"+token, "book", token, "A")
			case "live":
				if j != i%width {
					r.read = true
					r.raw = get
					continue
				}
				_, slot := moveSlots(i)
				r.cmd = command("m"+strconv.Itoa(i), "reschedule", "R-01", slot)
			case "commit":
				id := "T" + strconv.Itoa(i/3)
				act := []string{"book", "reschedule", "cancel"}[i%3]
				slot := []string{"A", "B", ""}[i%3]
				r.cmd = command("k"+strconv.Itoa(i), act, id, slot)
			}
			r.raw = request(addr, orders, r.cmd)
		}
		moves[i] = row
	}
	return moves
}

func mutations(addr, mode string, clients, cycles, warm int) report {
	n := cycles
	if mode == "commit" {
		if clients != 1 {
			panic("ordered flow requires one client")
		}
		n *= 3
	}
	rows := prepare(addr, mode, clients, n)
	resets := make([]result, n)
	batches := make([]int64, n)
	r := report{Scenario: mode, Clients: clients, Warm: clients * warm, Waves: cycles, Frequency: frequency}
	var ready, done sync.WaitGroup
	ready.Add(clients)
	done.Add(clients)
	connections := make([]session, clients)
	starts := make([]chan struct{}, n)
	for i := range rows {
		starts[i] = make(chan struct{})
	}
	completions := make(chan struct{}, clients)
	for j := range connections {
		go func(j int) {
			defer done.Done()
			c := &connections[j]
			c.open(addr)
			op := workload(addr, "health")[0]
			for k := 0; k < warm; k++ {
				op.check(c.exchange(addr, op.raw))
			}
			ready.Done()
			for i, row := range rows {
				<-starts[i]
				row[j].send(c, addr)
				completions <- struct{}{}
			}
		}(j)
	}
	ready.Wait()
	r.StartTick = clock()
	for i, row := range rows {
		t := clock()
		close(starts[i])
		for range row {
			<-completions
		}
		var last int64
		winner := -1
		for j := range row {
			if row[j].end > last {
				last = row[j].end
			}
			if row[j].code == 200 && mode == "race" {
				if winner >= 0 {
					panic("more than one winner")
				}
				winner = j
			}
		}
		batches[i] = last - t
		if mode == "race" {
			if winner < 0 {
				panic(fmt.Sprintf("no winner: %s", row[0].body[:row[0].n]))
			}
			reset := &resets[i]
			reset.cmd = command("x"+strconv.Itoa(i), "cancel", row[winner].cmd["id"].(string), "")
			reset.raw = request(addr, orders, reset.cmd)
			reset.send(&connections[winner], addr)
		}
	}
	r.EndTick = clock()
	done.Wait()
	for j := range connections {
		r.Sockets += connections[j].sockets
		connections[j].close()
	}

	// Compare all payloads outside timing. Only the winner selection needed
	// to submit a cancellation is in the synchronous request path.
	var readTimes, postTimes, all []int64
	add := func(q *result) {
		d := q.end - q.begin
		all = append(all, d)
		if q.read {
			readTimes = append(readTimes, d)
		} else {
			postTimes = append(postTimes, d)
		}
		if q.code == 200 {
			r.OK++
		} else {
			r.Expected409++
		}
	}
	for i, row := range rows {
		prior, next := moveSlots(i)
		for j := range row {
			q := &row[j]
			switch mode {
			case "race":
				if q.code == 200 {
					q.compare(200, receipt(q.cmd, "", "B", false))
					r.Commits++
				} else {
					q.compare(409, obj{"error": "full"})
				}
			case "live":
				if q.read {
					actual := normalize(q.body[:q.n])
					if q.code != 200 || !(reflect.DeepEqual(actual, normalize(encode(view(prior, 2+i)))) ||
						reflect.DeepEqual(actual, normalize(encode(view(next, 3+i))))) {
						panic(fmt.Sprintf("inconsistent snapshot: row %d %s", i, q.body[:q.n]))
					}
				} else {
					q.compare(200, receipt(q.cmd, prior, "", false))
					r.Commits++
				}
			case "commit":
				q.compare(200, receipt(q.cmd, []string{"", "A", "B"}[i%3], "", false))
				r.Commits++
			}
			add(q)
		}
		if mode == "race" {
			q := &resets[i]
			q.compare(200, receipt(q.cmd, "A", "B", false))
			r.Commits++
			add(q)
		}
	}
	r.All = distribution(all)
	r.Reads = distribution(readTimes)
	r.Writes = distribution(postTimes)
	if mode != "commit" {
		r.Batches = distribution(batches)
	}
	r.ElapsedMs = ms(r.EndTick - r.StartTick)
	r.RPS = 1000 * float64(r.All.N) / r.ElapsedMs
	return r
}
