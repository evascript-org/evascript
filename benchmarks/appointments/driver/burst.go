package main

import (
	"bytes"
	"sync"
)

// Short connections exercise a burst larger than the released service's
// admission limit without holding the entire queue behind a warmup barrier.
func burst(addr string, width, waves int) report {
	clients := make([]session, width)
	for i := range clients {
		clients[i].short = true
	}
	cases := make([][]result, waves+1)
	get := bytes.Replace(request(addr, page, nil), []byte("keep-alive"), []byte("close"), 1)
	for i := range cases {
		cases[i] = make([]result, width)
		for k := range cases[i] {
			cases[i][k].raw = get
		}
	}
	gate := make([]chan struct{}, waves+1)
	for i := range gate {
		gate[i] = make(chan struct{})
	}
	complete := make(chan struct{}, width)
	var ready, done sync.WaitGroup
	ready.Add(width)
	done.Add(width)
	for j := range clients {
		go func(j int) {
			defer done.Done()
			s := &clients[j]
			ready.Done()
			for i, row := range cases {
				<-gate[i]
				t := clock()
				s.open(addr)
				row[j].send(s, addr)
				row[j].begin = t
				s.close()
				complete <- struct{}{}
			}
		}(j)
	}
	ready.Wait()
	r := report{Scenario: "burst", Clients: width, Warm: width, Waves: waves, Frequency: frequency}
	var samples, groups []int64
	for i, row := range cases {
		start := clock()
		if i == 1 {
			r.StartTick = start
		}
		close(gate[i])
		for range row {
			<-complete
		}
		if i == 0 {
			continue
		}
		last := start
		for j := range row {
			if row[j].end > last {
				last = row[j].end
			}
			samples = append(samples, row[j].end-row[j].begin)
		}
		groups = append(groups, last-start)
	}
	r.EndTick = clock()
	done.Wait()
	for j := range clients {
		r.Sockets += clients[j].sockets
	}
	expected := view("B", 2)
	for _, row := range cases {
		for j := range row {
			row[j].compare(200, expected)
		}
	}
	r.OK = width * waves
	r.All = distribution(samples)
	r.Reads = r.All
	r.Batches = distribution(groups)
	r.ElapsedMs = ms(r.EndTick - r.StartTick)
	r.RPS = 1000 * float64(r.OK) / r.ElapsedMs
	return r
}
