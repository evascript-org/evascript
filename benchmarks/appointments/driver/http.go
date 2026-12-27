// A closed-loop HTTP/1.1 client. One outstanding request per socket.
// No service-specific shortcut is used in the parser or the timing path.
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"reflect"
	"sort"
	"strconv"
	"syscall"
	"time"
	"unsafe"
)

var kernel = syscall.NewLazyDLL("kernel32.dll")
var qpc = kernel.NewProc("QueryPerformanceCounter")
var frequency = counter(kernel.NewProc("QueryPerformanceFrequency"))

func counter(p *syscall.LazyProc) int64 {
	var n int64
	if ok, _, _ := p.Call(uintptr(unsafe.Pointer(&n))); ok == 0 {
		panic("no counter")
	}
	return n
}
func clock() int64           { return counter(qpc) }
func ms(ticks int64) float64 { return float64(ticks) * 1e3 / float64(frequency) }

func check(err error) {
	if err != nil {
		panic(err)
	}
}

type session struct {
	short         bool
	conn          net.Conn
	reader        *bufio.Reader
	buf           [2048]byte
	used, sockets int
}

func (s *session) close() {
	if s.conn != nil {
		s.conn.Close()
		s.conn = nil
	}
}

func (s *session) open(addr string) {
	s.close()
	conn, err := net.DialTimeout("tcp4", addr, 8*time.Second)
	check(err)
	s.conn = conn
	check(conn.SetDeadline(time.Now().Add(150 * time.Second)))
	if s.reader == nil {
		s.reader = bufio.NewReader(conn)
	} else {
		s.reader.Reset(conn)
	}
	s.used = 0
	s.sockets++
}
func (s *session) line() []byte {
	line, err := s.reader.ReadSlice('\n')
	check(err)
	l := len(line)
	if l < 2 || line[l-2] != '\r' {
		panic("invalid HTTP line")
	}
	return line[:l-2]
}

func encode(v any) []byte { raw, e := json.Marshal(v); check(e); return raw }

func request(addr, path string, value any) []byte {
	header := " HTTP/1.1\r\nHost: " + addr + "\r\nConnection: keep-alive\r\n"
	if value == nil {
		return []byte("GET " + path + header + "\r\n")
	}
	body := encode(value)
	header += "Content-Type: application/json\r\nContent-Length: " + strconv.Itoa(len(body)) + "\r\n\r\n"
	return append([]byte("POST "+path+header), body...)
}

func (s *session) exchange(addr string, raw []byte) (int, []byte) {
	// Recycle for every runtime below the EvaScript 1024-request cap.
	// If a new connection is needed, the measured time includes that cost.
	if s.used >= 960 {
		s.open(addr)
	}
	n, e := s.conn.Write(raw)
	check(e)
	if n != len(raw) {
		panic("short write")
	}
	line := s.line()
	if len(line) < 12 || !bytes.HasPrefix(line, []byte("HTTP/1.1 ")) {
		panic("invalid status")
	}
	code, e := strconv.Atoi(string(line[9:12]))
	check(e)
	length := -1
	jsonType := false
	for {
		field := s.line()
		if len(field) == 0 {
			break
		}
		key, value, ok := bytes.Cut(field, []byte(":"))
		if !ok {
			panic("invalid HTTP field")
		}
		value = bytes.TrimSpace(value)
		switch {
		case bytes.EqualFold(key, []byte("Content-Length")):
			if length >= 0 {
				panic("duplicate length")
			}
			length, e = strconv.Atoi(string(value))
			check(e)
		case bytes.EqualFold(key, []byte("Content-Type")):
			jsonType = bytes.HasPrefix(value, []byte("application/json"))
		case !s.short && bytes.EqualFold(key, []byte("Connection")) && bytes.EqualFold(value, []byte("close")):
			panic(fmt.Sprintf("unexpected server close: status %d, used %d", code, s.used))
		}
	}
	if length < 0 || length > len(s.buf) || !jsonType {
		panic(fmt.Sprintf("bad headers: %d %d %v", code, length, jsonType))
	}
	data := s.buf[:length]
	_, e = io.ReadFull(s.reader, data)
	check(e)
	s.used++
	return code, data
}

func normalize(data []byte) any {
	var canonical any
	check(json.Unmarshal(data, &canonical))
	return canonical
}

func expect(body []byte, want any) {
	if !reflect.DeepEqual(normalize(body), normalize(encode(want))) {
		panic(fmt.Sprintf("wrong JSON: %s, expected %s", body, encode(want)))
	}
}

type summary struct {
	N                          int
	P50ms, P95ms, P99ms, MaxMs float64
}

func distribution(values []int64) summary {
	n := len(values)
	if n == 0 {
		return summary{}
	}
	sort.Slice(values, func(i, j int) bool { return values[i] < values[j] })
	quantile := func(p int) float64 { return ms(values[(p*n+99)/100-1]) }
	return summary{n, quantile(50), quantile(95), quantile(99), quantile(100)}
}
