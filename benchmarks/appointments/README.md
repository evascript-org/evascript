# Reproduce the appointment comparison

These optional tests compare five Windows x64 applications with the same synthetic booking protocol. The reference programs and load driver live only in this directory. EvaScript builds its own compiler, runtime, Windows applications and [result viewer](view/panel.eva) without Go, Python, Rust or a model service.

## Inspect the saved comparison

From the repository root with a built 3.1 compiler, run the following commands. The first reads the [published aggregate](../../docs/measurements/appointments-v3.1.json) and compiles it into a native desktop program. It does not start a service.

```powershell
.\eva.exe run --tools benchmarks/appointments/view/build.eva
.\bin\EvaBench.exe
```

The program has Chinese labels. Press 1–5 to choose 128 clients, baseline settings, durable changes, controlled comparisons or startup and source size. Use Left and Right to change workloads. Click a column title to compare that metric. Select an implementation to see counts, range and latency. Bar lengths use the largest completed value on the selected page. An incomplete series has no ranked bar. The detail area identifies the failed round and any available diagnostic statistics. The [results and limits](../../docs/performance-v3.1.md) explain the workloads.

## Run a fresh experiment

Use a full Git checkout including the [3.0 source](https://github.com/evascript-org/evascript/commit/9bb311ff38840f2cae43980697c4c333ad8d3ea1). Run trusted build scripts in a dedicated PowerShell 7 session. Use a new writable local directory for each trial. A local SSD with room for compiler caches is recommended. Tests use only 127.0.0.1, disposable databases and synthetic records.

| Tool | Purpose |
| --- | --- |
| Windows x64 with WinSQLite, x64 Windows SDK and MSVC linker | Native SQLite import library and Rust linking |
| Git, PowerShell 7 | Export the earlier repository revision, orchestrate isolated builds |
| Python 3.11+ and [psutil](requirements.txt) | Python reference service, process sampling, migration and ledger checks |
| Rust MSVC toolchain and Cargo | Locked Axum and rusqlite release builds |
| Go 1.21+ and a C compiler suitable for cgo | HTTP driver, net/http application, both SQLite variants |
| Node.js 22+ | Optional independent result checks and the paced one-hour service test |

A first reference build can fetch the locked Go and Cargo dependencies. With both caches present, add `-Offline`. With a configured MinGW-w64 compiler, omit `-Zig`. A local Zig 0.13.0 executable can also provide the C compiler. The pinned EvaScript seed builds both compilers offline. The [preparation script](prepare.ps1) checks each compiler's self-build, the 3.0 service digest and the selected SQLite imports.

```powershell
python -m pip install -r benchmarks/appointments/requirements.txt
$run = (Join-Path $PWD 'benchmarks/appointments/Run.ps1')
$trial = (Join-Path $PWD 'bin/compare-31')
# Optional quick check in its own directory
pwsh -NoProfile -File $run -Mode Smoke -Destination "$trial-smoke"
# Full experiment in a fresh directory
pwsh -NoProfile -File $run -Mode Verify -Destination $trial
pwsh -NoProfile -File $run -Mode Measure -Destination $trial
node benchmarks/appointments/check.cjs $trial
& "$trial/EvaBench.exe"
```

`-Mode Full` combines `Verify` and `Measure`. `Smoke` runs short protocol exercises without the full boundary grid. It cannot substitute for `Verify`. `Measure` checks the build inventory again and refuses an existing measurement plan or sample file. Keep background work low. Use `-Mode Report -Destination $trial` to validate and rebuild an existing result without retiming. Do not overwrite partial trials. Investigate failures and preserve the whole original run before starting another experiment.

For an additional paced stability check, run separately from the timing window. The first command takes at least an hour. A matching compiler must be built from the recorded sources to verify the published service digest.

```powershell
node tests/aot/appointment-stability.cjs "$trial/bin/compiler31.exe" --hour > "$trial/out/hour.jsonl"
node tests/aot/measurements-31.cjs --save-hour "$trial/out/hour.jsonl" "$trial/out/hour-summary.json"
node tests/aot/measurements-31.cjs .\eva.exe .\EvaView.exe --reproduce
```

## Configurations

`eva31` is the checked-in 3.1 application. It opts into SQLite connection reuse and sets a limit of 128 HTTP connections. The standard library default is 32. `eva30` is the original 3.0 service with its 32-connection limit. The peer baselines deliberately close SQLite connections after use, matching the earlier unpooled design. Here, “baseline” describes the supplied programs. No language has a universal server configuration.

| Identifier | Difference |
| --- | --- |
| `eva30-wide` | The 3.0 compiler and application with only the HTTP maximum raised to 128 |
| `eva31-wide` | The same widened 3.0 source built by the 3.1 compiler, no opt-in writer mutex or reuse |
| `eva31-no-reuse` | The current service with only `:sqlite-reuse false`. The SQL, worker count, 128-client cap and writer mutex are unchanged |
| `eva31-old-sql` | The current service with the complete 3.0 repository module. It retains the new mutex and pooling. This compares two repository implementations |
| `rust`, `rust-pool` | Axum with eight Tokio threads and up to eight blocking threads. The second retains read/write connections per blocking worker |
| `go`, `go-pool`, `go-win-pool` | Go scheduler default and zero idle connections, then eight scheduling slots with pooling. The last variant also uses the system SQLite library |
| `py`, `py-pool` | ThreadingHTTPServer with eight database permits, then reusable read/write queues. Interpreter and SQLite statement cache behavior can differ from other runtimes |

Rust, Go and Python implement the same 3.1 read-first decision and recheck before writing. Each serializes real writers in the process. The application-level mutex wait policies, frameworks, JSON codecs, schedulers, driver caches and SQLite versions differ. A process using eight database permits can have more than eight OS threads. Avoid adding the control speedups together or attributing an application rewrite to code generation.

## What gets checked

1. [Compatibility](measure/verify.py) checks 56 responses per configuration, including invalid inputs, old receipts, schema upgrades, a separate writer holding a lock, a 503 and a retry. It then submits both membership choices for every minute from 0 through 1,440. Successful cancellations number 722. Another 2,160 are rejected. Each rejected booking is released separately. The independent ledger check replays 5,764 committed events per configuration, then a fresh process checks the final data.
2. [Connection retirement](measure/retire.py) keeps 128 sockets open, rejects implicit changes of socket and waits for a normal server exit. It compares opened and closed database handles. Requests have a fixed count and the original database must be byte-identical afterward.
3. [Startup](measure/startup.py) uses a warm filesystem and a new process. It times spawning through the first correct workspace response, with a 250 ms delay before memory sampling. A separately shuffled block rotates nine programs through all positions four times for each database state.
4. [The schedule](measure/schedule.py) predeclares 310 HTTP attempts. [The Go client](driver/main.go) uses one outstanding request per connection and up to six Go scheduling slots. It verifies each response and redials before request 961 for every persistent test. Health, snapshot and retry groups warm six requests per connection. Short bursts instead warm one full wave. Committed changes use synchronized waves. Status and payload discrepancies, unexpected closures and timeouts fail the entire round.
5. [The supervisor](measure/trial.py) aligns server samples to the client's performance-counter window. Working set and private committed bytes come from the server process. Very short waves can finish between samples. In that case the end measurement is used, and `sampled` counts the rounds with an in-window reading. Peak fields cover the process lifetime. The load process shares the host. Measurements are closed-loop loopback results without TLS.
6. A successful read or retry round must preserve the database bytes. The ledger is independently replayed after mutation rounds. Returned errors that the contract specifically expects, such as capacity conflicts, count as correct responses. `commits` counts successful durable changes only. A retry of a stored receipt adds zero commits. A refused request adds zero commits.
7. [Summary generation](measure/summary.py) checks schedule identity, response accounting and database outcomes. Rates are medians of completed rounds. P95 and P99 are medians of each round's nearest-rank latency statistic. Startup P95 uses the nearest rank across completed process launches. The report retains every failed slot and omits incomplete groups from ranked bars.

## Diagnose a failed retry round

Keep the original trial intact. After the timing window, use the same client
and a fresh copy of the two-event fixture. This command does not update the
plan, receipts or report.

```powershell
$env:EVA_TRIAL_DIR = $trial
python -B benchmarks/appointments/measure/diagnose.py eva30-wide eva31-wide more-time writer-gate eva31
```

[The diagnostic](measure/diagnose.py) allows each server to stop normally
two seconds after the last socket closes. It prints connection counts,
expirations, callback errors, the service digest and a separate pass/fail
outcome. A failed request still requires a clean database and a successful
shutdown. A 503 indicates a server reply. An EOF means the response ended
prematurely. The server expiration count helps identify a timeout. A
client-side timeout has its own classification. Reproductions can have
different outcomes on different attempts.

`more-time` takes the widened 3.0 code built by the 3.1 compiler and changes
only its per-request timeout from 3 to 15 seconds. `writer-gate` uses that
same starting point with the original timeout and local SQLite writer
coordination enabled, keeping physical connection reuse off. Neither
experiment replaces a measured slot. The [queue regression](../../tests/aot/worker-storage.cjs)
also covers a slow handler, waiting clients, real timeouts and a normal stop.

## Local files

`out/comparison.json` is the reduced public format. `out/summary.csv` and `out/summary.json` contain detailed results. `out/inventory.json` has the tool versions, image hashes and code counts. The plan and raw samples in `out/plan.json`, `out/starts.jsonl` and `out/http.jsonl` stay local along with any diagnostics. [The independent checker](check.cjs) rereads these files and recomputes elapsed times from counter differences and their frequency. It also checks group coverage, medians, request rates, totals and failure counts. Only curated aggregate results belong in the source repository.
