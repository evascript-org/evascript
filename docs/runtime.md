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

## Committing worker memory

In 3.1, Windows x64 programs using HTTP workers or parallel tasks reserve
their value range and commit storage as needed. The main arena retains its
logical ceiling. Each worker starts with its initialized image, operating
system scratch space and the live values copied from the parent. Values
grow in 64 KiB steps. Allocation checks cover fixed-size constructors and
boxed floating-point results as well as general allocation. A change to
these paths must pass the [page boundary loop](../tests/aot/commit-pages.eva)
and [long-running allocation test](../tests/aot/pressure.eva).

```powershell
.\eva.exe run tests/aot/commit-pages.eva
.\eva.exe run tests/aot/pressure.eva -- --extended
```

During development the first loop exposed an access violation in the boxed
number fast path. Its expected final value is `12288.5`. The extended test
checks 33,554,432 iterations, including the values held by closures after
each compaction. The 3.1 run completed 8,192 collections with zero deferrals.
This is a fixed-work correctness check. The hour-long test below also
requires elapsed wall time.

An HTTP slot reserves 86,016 bytes and starts with 12 KiB committed. Larger
input or output commits more pages on demand. The high-water allocation can
remain available for the next request. Rewinding the request arena does not
decommit its pages. Measure private committed bytes separately from the
resident working set and from EvaScript's logical allocation counters.
The [appointment measurements](performance-v3.1.md) report both Windows
metrics at startup and under concurrent reads and retries.

These changes apply to the Windows worker runtime. The ordinary flat arena,
window host, Linux process model and WASM memory use their own paths. Storage
limits and the HTTP body limit remain in force.

## Hour-long runs with a bounded live set

Each Windows x64 process ran the same [script](../tools/endurance.eva) and
[workload](../tools/pressure.eva). Every iteration checks the current key,
shared record, number, byte sequence and closure. The log samples the arena
about every ten seconds. Each row links to the full sequence and build digests.

| Build | Samples | Elapsed ms | Iterations | Collections | Reclaimed KiB | Peak bytes at collection | Last live bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [v2.7](measurements/endurance-v2.7.json) | 355 | 3,600,219 | 29,579,264 | 7,221 | 9,014,562 | 1,282,760 | 216 |
| [v3.0](measurements/endurance-v3.0.json) | 355 | 3,600,125 | 29,599,744 | 7,226 | 9,020,807 | 1,282,760 | 216 |

Neither run reported a deferred collection or an incorrect value. Both
reclaimed more than 8 GiB cumulatively. Peak and last live values describe
the Eva arena. They exclude the host process and its working set. The pause
between batches makes this a lifetime test. See the separate
[service exercise](storage.md#sustained-service-check) for HTTP and SQLite.

The 3.0 run began with an earlier compiler build. The final candidate emitted
a byte-identical test executable. Use
`node tests/aot/measurements.cjs eva.exe EvaView.exe --reproduce`
to compare the current Windows images and check the saved observations.
The normal suite validates the series and runs a shorter allocation test.

## Managed tasks on Windows x64

```eva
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

## 3.0 candidate measurements

We repeated the workload with the 2.7.0 and 3.0.0 compilers on one Windows x64 machine. In this [first run](measurements/v3.0-before-replay.json), both compilers used the sample sources from before the legacy receipt fix. A separate paced allocation test was live during the run. All values are microseconds.

| Work per sample | 2.7 median | 2.7 P95 | 3.0 median | 3.0 P95 |
| --- | ---: | ---: | ---: | ---: |
| Calculator, amortized expression | 12.80 | 13.86 | 12.79 | 14.52 |
| Shipping request | 902.4 | 1,321.7 | 770.0 | 1,192.4 |
| Appointment database lookup | 1,312.4 | 1,750.8 | 1,253.1 | 1,716.1 |
| FluxDrop WASM event | 45.75 | 76.28 | 46.26 | 71.66 |
| Compile and run seven quotes | 105,815.9 | 121,718.0 | 103,893.4 | 119,901.9 |
| Compile, run and capture those quotes | 310,424.1 | 367,023.0 | 341,035.4 | 375,895.1 |

In this run the shipping median fell by 14.7% and the appointment lookup median fell by 4.5%. The calculator median barely changed. The end-to-end tracing command took about 9.9% longer at the median and added about 237 ms over a plain run in 3.0. Both loopback measurements include the client and connection. Scheduling and caching can affect the numbers. See [build and launch timings](project-index.md#30-build-and-launch-measurements) for separately measured process startup.

### Repeat with the final booking service

The [second run](measurements/v3.0-windows.json) supplies the timing cards in EvaView. Both compilers used the same revised sample sources, including [value-based receipt comparison](storage.md#moving-an-existing-booking-to-schema-2). Two paced service checks were running independently on loopback. This benchmark measures booking reads. The duplicate-write cases are checked separately.

| Work per sample | 2.7 median | 2.7 P95 | 3.0 median | 3.0 P95 |
| --- | ---: | ---: | ---: | ---: |
| Calculator, amortized expression | 12.53 | 14.46 | 12.68 | 13.95 |
| Shipping request | 616.5 | 1,071.6 | 585.5 | 1,096.9 |
| Appointment database lookup | 1,059.8 | 1,506.7 | 993.6 | 1,368.3 |
| FluxDrop WASM event | 47.09 | 67.08 | 40.62 | 57.16 |
| Compile and run seven quotes | 118,127.3 | 125,276.5 | 121,484.3 | 131,228.3 |
| Compile, run and capture those quotes | 368,929.0 | 387,310.5 | 367,773.8 | 388,269.6 |

In the repeat, the booking read median fell by 6.2% and P95 fell by 9.2%. The shipping median fell by 5.0% while P95 rose by 2.4%. Compiling and running the plain script took 2.8% longer at the median. Tracing added 246 ms in 3.0. The direction of some differences changed between runs. Compare compilers within each run and keep both sets of samples when interpreting small differences.
