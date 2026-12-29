# Find a hot path

Run a native console program once and keep the counters in a new file.
The sample prints the same three results with or without instrumentation.

```powershell
.\eva.exe run examples/profile.eva
.\eva.exe run --profile sample.json examples/profile.eva
.\EvaView.exe --profile sample.json
.\EvaView.exe --profile sample.json --page cpu --dump
.\EvaView.exe --profile sample.json --page tasks --dump
```

Use `./eva run --profile sample.json examples/profile.eva` on Linux x86-64.
You can open either platform's UTF-8 record in EvaView on Windows. The
viewer reads it offline. It never invokes the program or resolves file
names from the record. Use a fresh output path for each run. The program
reserves its destination before user code starts. An interrupted or failed
run can leave an empty or incomplete file.

## Read the five pages

| Page | What to look for |
| --- | --- |
| `summary` | Elapsed time, coordinator CPU counter, heap, collection and task totals |
| `cpu` | Functions ranked by their own CPU counter, excluding instrumented callees |
| `elapsed` | Self time including waits, time including callees and longest invocation |
| `memory` | Net change to the value arena and collections during a call |
| `tasks` | Joined tasks in input order, worker assignment, queue and execution times, failure, cancellation and timeout |

Use `--find census` to narrow the text, `--dump` for a terminal or
`--snapshot report.png` for a static copy. In the sample, `census` calls
`survey` and `weight` and waits for a group of region jobs. Its inclusive
time includes these costs. Its own time excludes both instrumented
callees. A high elapsed time and a low CPU count can reflect waiting.
For optimization decisions repeat the workload **without** `--profile`.
Reading clocks at each native call boundary adds work.

## Scope and units

The compiler instruments linked application functions in `eva run` on
Windows x64 and Linux x86-64. A tail loop counts as one native activation.
Inlined work and SDK routines are charged to the surrounding activation.
Top-level work can leave the function table empty. Worker execution is
excluded from the coordinator's CPU and function totals. The task page
uses the joined [task reports](tasks.md). Automatic numeric batches have
separate group and item totals. Ordinary `std/parallel/map` calls do not
produce joined task reports.

The JSON schema is `evascript.profile/v1`. Times named `*Ns` are elapsed
nanoseconds. `cpu` and `selfCpu` use the record's `cpuUnit`. Windows reads
thread cycles, Linux reads thread CPU nanoseconds. Compare like units
within one environment. `netBytes` includes callees and can be negative
after collection. `peakAtBoundary` samples the coordinator arena at
instrumented call boundaries and exit. `peakAtCollection` samples the
collector. Neither reports process resident memory or a continuous peak.

Each task row contains group number, input index, worker index, status
(0 success, 1 error, 2 cancellation, 3 timeout), wait and run microseconds,
reclaimed whole KiB and remaining bytes, retained bytes, collections and
a skip code (0 started, 2 cancelled, 3 timed out). Task values and error
bodies stay out of the record. File basenames, function names, line
numbers and timing data can identify your code. Review them before sharing.

There are limits of 512 linked application functions, 2,048 active
instrumented calls and 2,048 displayed task rows. The first two limits
raise an error. The last one leaves `jobs` complete and EvaView shows the
omitted count. The runtime reserves 270,336 bytes outside the value arena
for these tables. Only opt-in local console runs support this mode.
