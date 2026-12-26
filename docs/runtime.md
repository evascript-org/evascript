# Bounded loops and managed tasks

## Lifetime of ordinary values

The native compiler and WASM emitter save a heap watermark on entry to a named
self-recursive function. At a direct tail jump, the new arguments have already
been evaluated. No other local value from the previous iteration remains live.
After 1 MiB of growth the runtime traverses those roots, copies each newly
reachable object once, rewrites shared references, then slides the live suffix
back to the watermark. Parent objects are immutable and stay in place. A large
live suffix increases the next interval. The collector scans breadth first.
A deep chain does not consume native call frames during relocation.

This applies to ordinary self tail calls including nested loops, closures,
records, options, results and worker scratch space. The normal unboxed
arithmetic loop stays available. This is a scoped collector with a fixed arena.
It cannot bound a growing live set, arbitrary non-tail recursion, one large
allocation or a loop that never reaches a safe point. The collector defers a
pass when there is too little evacuation space or a live explain log. Automatic
trace and custom desktop hosts keep their own lifetime rules. The existing UI
event collector and HTTP request boundaries still apply.

`std/memory` exports `used`, `collections`, `reclaimed-kib` and `stats`. Byte counts
describe the Eva value arena. A reduction in that arena does not require a
matching reduction in OS working set. The counters exclude relocation copies.
The reclaimed KiB field saturates at 536870911. The peak is sampled at collection.
A retained result includes the graph copied back from scratch. Control metadata
and private worker images are outside each task's allocation measurements.

```powershell
.\eva.exe run tests/aot/churn.eva
.\eva.exe run tests/aot/pressure.eva
.\eva.exe build tools/endurance.eva -o bin/endurance.exe
.\bin\endurance.exe
```

The first script hits the arena limit under v2.6. It returns `item-1200000`
under v2.7. The second checks 4,194,304 iterations. The third uses elapsed time
and a minimum of 24,576,000 iterations, with a 240 ms pause between batches.
Allow at least an hour. It writes JSON lines and fails on a wrong key, number,
byte sequence, closure result or less than 1 GiB reclaimed. A short test
cannot establish the duration of the long test.

## Managed tasks on Windows x64

```lisp
(import "std/parallel" :as par)
(fn fee [n] (if (< n 0) (fail "negative input") (* n 8)))
(def batch (par/run 2 fee [3 -1 5] {:timeoutMs 500 :failFast false}))
(print (json batch))
```

* `run workers callback items options` creates a scoped group for at most 16,384
  inputs. As with [parallel map](parallel.md), 0 chooses the default width.
  `:results` keeps input order, `:errors` keeps errors in the same order,
  `:cancelled` and `:timedOut` count those states. Check `:ok` before accepting a group.
* The timeout is shared, starts before worker creation, and includes queueing.
  Use 1 through 300000 ms or 0 for no deadline. Set `:cancelled true` to skip a
  batch, call `par/cancel` inside a managed task to stop the group, or enable
  `:failFast` to cancel outstanding work on the first error. Completed values
  remain visible. Which siblings finish before a cancellation can vary.
* Cancellation is cooperative. Checks run before and after work, at explicit
  `par/checkpoint` calls and every 256 recursive loop entries. A long primitive
  must return before cancellation can take effect. No thread is killed. The
  parent joins workers, closes their handles and releases their private arenas
  even if gathering results fails. Task bodies cannot perform network or disk I/O.
* A row records the index, worker, status, whether work started, result or error,
  wait and execution time in microseconds, allocated, retained and reclaimed
  bytes and the number of compactions. Report times saturate at 536870911 µs.
  `micros` / `elapsed-us` and `clock-ms` / `elapsed-ms` wrap after 2^29 units.
  `sleep-ms` accepts 0 through 60000 on the coordinator.
* The ordinary map APIs omit timing and reporting. Task profiles sample whole
  invocations. The two source links identify the selected function and the
  batch call site. A timed path does not assign a cost to each source line.

## Same-machine measurements

The [raw observations](measurements/v2.7-windows.json) use the two compilers
identified by their SHA-256. Both servers stayed live together on loopback.
We alternated the starting build for each of twelve rounds of twenty requests
after ten warmups per server. The Windows API tests open a fresh TCP connection
for each request, including client and transport costs. The other tests use
21 measured rounds. Values are median and nearest-rank P95 in microseconds.
Machine load, filesystem cache, antivirus and scheduling can change these results.

| Work per sample | v2.6 median | v2.6 P95 | v2.7 median | v2.7 P95 |
| --- | ---: | ---: | ---: | ---: |
| Calculator, 2 + 3 =, native batch time divided by 2,000 | 13.30 | 14.64 | 12.68 | 14.18 |
| Shipping request | 590.2 | 933.6 | 583.9 | 1034.4 |
| Booking query including read-only database open | 1172 | 1520.7 | 1071.3 | 1474.8 |
| FluxDrop event, WASM batch time divided by 100 | 42.43 | 63.36 | 40.77 | 58.98 |
| Compile and run seven quotes | 116372.1 | 127506.2 | 118829.4 | 124831.2 |
| Compile, run and write the trace of those quotes | 373411.2 | 395420.8 | 368528.6 | 392373.5 |

The calculator includes amortized process startup. The frame measurement covers
event handling and draw callbacks, excluding display composition. Tracing this
small command added approximately 250 ms at the median in v2.7. This includes
compilation, process startup and report output. The P95 for shipping increased
in this run. A single benchmark is insufficient to establish a general speedup.

```powershell
node tests/aot/trends.cjs .\eva.exe bin/new-samples.json .\previous-eva.exe
.\eva.exe run --tools tools/task-log.eva -- bin/new-tasks.json bin/new-samples.json
.\EvaView.exe --folder examples/appointments --graph tasks --case 3
```

Omit the previous compiler for a single-build run. Each output path must be new.
EvaView loads the project's saved tasks.json. Replace that file explicitly to
inspect a new run. It does not start a benchmark when opening a folder.
