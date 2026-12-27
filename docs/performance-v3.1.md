# Appointment service measurements for EvaScript 3.1

[Aggregate results](measurements/appointments-v3.1.json) · [Paced stability check](measurements/appointments-stability-v3.1.json) · [Reproduction guide and source](https://github.com/evascript-org/evascript/tree/main/benchmarks/appointments)

At 128 clients, the 3.1 service returned **65,948 checked workspace responses/s**. It reached 14.90× the rate of 3.0 with the same connection limit. With identical 3.1 code apart from the reuse switch, enabling SQLite connection reuse raised read throughput 14.94×. Recompiling the same widened 3.0 source with 3.1 gave 1.01× the earlier read rate. The two rate ranges overlap.

The 3.1 read rate was 45.0% higher than pooled Go with WinSQLite and 19.5% lower than pooled Rust. Compared with widened 3.0, private commit fell from 222.38 to 10.93 MiB under load, while the working set went from 11.63 to 11.25 MiB. Serial commits remained close to the earlier version at 125.4/s versus 126.2/s.

For retries, we held connection reuse and the writer mutex fixed. Switching to the new appointment repository raised throughput from 1,719 to 56,520 responses/s. The 3.0 retry series was incomplete, so there is no overall retry speedup ratio.

The run completed **648/648 process launches** and **304/310 HTTP rounds**. Completed HTTP rounds returned 59,324,449 checked responses, including 13,091,672 expected 409 responses, and committed 5,200 changes.

## How to read the results

- Each row describes one Windows x64 application on one machine. The [booking service](../examples/appointments/README.md) keeps its SQLite database on disk. The same loopback client checks the HTTP status, JSON body and final state. Throughput includes expected business rejections. The [durable change tests](#durable-changes) count successful commits separately.
- **Baseline** uses the two supplied EvaScript services and three unpooled reference implementations. **Tuned** keeps the supplied 3.1 service, raises the 3.0 connection limit to 128 and enables connection pools in the three reference services. The [controls](#what-changed) separate reuse, the appointment repository and the combined compiler and runtime changes.
- Rates are median responses per second. Parentheses give passed and planned rounds. Latencies are in milliseconds. Ranges and failures are listed below. A dash excludes a series with incomplete results from comparisons.
- In the ratio table, 1.20× means 3.1 measured 20% higher. Higher rates and lower memory are preferable. The ratio table uses 128 persistent clients for reads and retries and one client for serial commits.

| Ratio of medians | 3.1 vs 3.0 (128 limit) | 3.1 vs Rust pool | 3.1 vs Go WinSQLite pool | 3.1 vs Python pool |
| --- | ---: | ---: | ---: | ---: |
| Workspace responses/s at 128 | 14.90× | 0.81× | 1.45× | 10.29× |
| Retry responses/s at 128 | — | 0.69× | 1.42× | 10.77× |
| Serial commits/s (one client) | 0.99× | 0.92× | 0.93× | 0.97× |
| Workspace private memory | 0.05× | 1.10× | 0.38× | 0.45× |
| Workspace working set | 0.97× | 0.88× | 0.45× | 0.37× |

## Source size and startup

| Implementation | Lines | Non-whitespace | Existing P50 ms | P95 ms | Fresh P50 ms | WS MiB | Private MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 197 | 8,612 | 37.48 | 52.54 | 51.54 | 8.91 | 9.24 |
| EvaScript 3.0 | 181 | 7,944 | 37.34 | 51.19 | 52.06 | 8.68 | 213.11 |
| Rust | 441 | 11,241 | 36.95 | 45.59 | 52.56 | 6.68 | 1.55 |
| Go | 413 | 9,617 | 38.57 | 51.23 | 52.37 | 9.78 | 13.61 |
| Python | 248 | 8,191 | 144.13 | 149.11 | 146.81 | 23.49 | 13.89 |

The source count follows application imports from the service entry. It excludes blank lines, full-line comments, tests, third-party packages, standard libraries and build code. Non-whitespace counts characters on the included lines. EvaScript 3.1 adds 16 lines to 3.0. Its 197 lines span six files. It uses fewer lines and more non-whitespace characters than the Python implementation. The 3.1 service executable is 237,056 bytes and depends on the system SQLite library.

Each of nine configurations starts 36 times with two existing events and 36 times with a fresh database. The filesystem cache is warm. Timing starts before spawning a new process and includes the first correct `GET /workspace/R-01` response. The existing-database P95 comes from individual launches. The fresh case includes database creation and migration. Memory is sampled 250 ms after the first response on the existing database. WS is working set. Private is committed private memory.

## Baseline behavior

| Service | C1 reads/s | C32 reads/s | C32 read P95 ms | C32 retry mix/s | C32 retry P95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 10,973 (5/5) | 68,659 (5/5) | 0.78 | 58,057 (3/3) | 0.89 |
| EvaScript 3.0 | 3,496 (5/5) | 4,570 (5/5) | 9.45 | — (2/3) | — |
| Rust | 3,297 (5/5) | 4,351 (5/5) | 8.71 | 4,010 (3/3) | 9.81 |
| Go | 2,926 (5/5) | 5,352 (5/5) | 19.14 | 4,848 (3/3) | 22.09 |
| Python | 2,586 (5/5) | 4,149 (5/5) | 16.84 | 3,614 (3/3) | 19.47 |

C1 and C32 mean one or 32 outstanding requests. Each workspace round lasts at least four seconds. Baseline retry rounds last eight seconds. The 3.0 binary comes from [the unchanged source](https://github.com/evascript-org/evascript/commit/9bb311ff38840f2cae43980697c4c333ad8d3ea1). Its 32-connection ceiling cannot admit 128 simultaneous persistent clients. The 3.1 example explicitly requests 128. Other EvaScript applications still default to 32.

### Connection limit

| Service | C128 short requests/s | Batch P95 ms |
| --- | ---: | ---: |
| EvaScript 3.0 | 2,316 (3/3) | 59.35 |
| 3.0 (128 limit) | 3,783 (3/3) | 34.76 |
| EvaScript 3.1 | 13,122 (3/3) | 10.28 |

This separate exercise opens one new connection per request, with a warm wave followed by four timed waves of 128 requests. The batch P95 includes the slowest response in each wave. The first two rows use the same 3.0 compiler and differ only in the maximum connection count. This short-connection test cannot predict throughput with 128 established connections. A service with 32 active slots can queue work during a short burst.

## Tuned services

### Workspace reads

| Service | Reads/s | P50 ms | P95 ms | P99 ms | WS MiB | Private MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 65,948 (5/5) | 1.84 | 3.08 | 3.36 | 11.25 | 10.93 |
| 3.0 (128 limit) | 4,425 (5/5) | 28.18 | 34.98 | 37.44 | 11.63 | 222.38 |
| Rust pool | 81,887 (5/5) | 1.49 | 2.55 | 3.17 | 12.82 | 9.95 |
| Go WinSQLite pool | 45,476 (5/5) | 2.52 | 5.12 | 8.33 | 25.01 | 28.46 |
| Python pool | 6,410 (5/5) | 18.38 | 59.03 | 92.96 | 30.37 | 24.33 |

Each response contains a booking, the two seat counts and the event count. Timed rounds use a two-event database and run for at least four seconds.

### Sustained retries

| Service | Retry mix/s | P50 ms | P95 ms | P99 ms | WS MiB | Private MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 56,520 (5/5) | 2.14 | 3.26 | 3.55 | 12.59 | 12.25 |
| 3.0 (128 limit) | — (0/5) | — | — | — | — | — |
| Rust pool | 82,015 (5/5) | 1.49 | 2.53 | 3.11 | 16.56 | 12.15 |
| Go WinSQLite pool | 39,833 (5/5) | 2.94 | 5.52 | 7.25 | 26.48 | 29.54 |
| Python pool | 5,249 (5/5) | 22.47 | 74.70 | 113.53 | 31.61 | 26.48 |

Each of five rounds runs for at least 30 seconds. Every six requests consist of two old receipts, a too-early cancellation, a conflicting key and two reads. Exactly two of six should return 409. The final cycle may be partial. No request should add a durable change. The database must remain byte-identical.

The additional 120-second 3.1 run returned 6,650,824 checked responses at 55,416/s with 3.33 ms P95 and 2,216,942 expected 409 responses. The database was unchanged.

### Scaling and history

| Service | 32 reads/s | 128 large-ledger reads/s | 128 health/s | Existing P50 ms |
| --- | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 68,659 (5/5) | 64,245 (3/3) | 142,075 (3/3) | 37.48 |
| 3.0 (128 limit) | 4,417 (5/5) | 4,375 (3/3) | 144,508 (3/3) | 37.48 |
| Rust pool | 72,665 (5/5) | 80,505 (3/3) | 109,482 (3/3) | 36.50 |
| Go WinSQLite pool | 50,210 (5/5) | 44,157 (3/3) | 117,685 (3/3) | 37.64 |
| Python pool | 6,714 (5/5) | 6,389 (3/3) | 13,794 (3/3) | 131.00 |

The large ledger has 5,766 events. Health exercises the HTTP stack without a database query. The last column uses the startup protocol above with the tuned configurations. The ordinary and large-ledger reads return the same response shape.

### Durable changes

| Service | Serial commits/s | Move wave P95 ms | Move POST P95 ms | Seat race P95 ms | Race commits/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 125.4 | 32.27 | 22.32 | 11.55 | 112.2 |
| 3.0 (128 limit) | 126.2 | 57.49 | 46.35 | 162.43 | 12.8 |
| Rust pool | 136.2 | 31.28 | 22.44 | 10.11 | 119.5 |
| Go WinSQLite pool | 134.9 | 31.79 | 22.62 | 13.39 | 109.3 |
| Python pool | 129.0 | 77.71 | 37.85 | 35.73 | 55.5 |

- Serial runs perform 32 book, move and cancel sequences on an initially empty database. Each sequence commits three changes. Each round has one client and 96 commits.
- A move wave issues one reschedule and 127 concurrent reads. Every response must match a complete before or after snapshot. Each round has 64 waves. The POST column times the reschedule. Wave P95 includes all 128 responses.
- A seat race sends 128 different bookings for the last seat. One must win and 127 must be refused. Cancelling the winner resets the seat for another wave. Each round has 24 waves and 48 commits. Race P95 ends with the last competing response. Commits/s also includes the reset.

The verifier replays every mutation round's durable ledger. Responses returned per second can far exceed changes committed per second. These three workloads use FULL synchronization throughout.

## What changed

| Same client and database | Reads/s | Read P95 ms | Private MiB | Retry mix/s | Retry P95 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 65,948 (5/5) | 3.08 | 10.93 | 56,520 (5/5) | 3.26 |
| 3.1 reuse off | 4,414 (5/5) | 35.31 | 11.13 | 4,097 (5/5) | 36.87 |
| 3.1 old repository | 65,691 (5/5) | 3.09 | 10.93 | 1,719 (5/5) | 154.54 |
| 3.1 compiler on old source | 4,491 (5/5) | 34.20 | 11.14 | 2,685 (5/5) | 222.46 |
| 3.0 (128 limit) | 4,425 (5/5) | 34.98 | 222.38 | — (0/5) | — |
| Go bundled pool | 15,944 (5/5) | 12.73 | 28.64 | 12,235 (5/5) | 14.58 |
| Go WinSQLite pool | 45,476 (5/5) | 5.12 | 28.46 | 39,833 (5/5) | 5.52 |

| Change | Read rate | Retry rate | Read P95 | Retry P95 | Read private |
| --- | ---: | ---: | ---: | ---: | ---: |
| 3.0 to 3.1 on the same widened source | 1.01× | — | 0.98× | — | 0.05× |
| Enable reuse on 3.1 | 14.94× | 13.80× | 0.09× | 0.09× | 0.98× |
| Switch to new repository on 3.1 | 1.00× | 32.88× | 1.00× | 0.02× | 1.00× |
| Complete 3.1 vs widened 3.0 | 14.90× | — | 0.09× | — | 0.05× |
| Go WinSQLite vs bundled engine | 2.85× | 3.26× | 0.40× | 0.38× | 0.99× |

Each ratio divides the measurement after the change by the one before it. The last row compares two pooled Go binaries. Lower ratios for P95 and memory indicate reductions.

1. **Compiler and runtime.** The two widened builds use byte-identical application modules from 3.0, with the same 128-client cap. The 3.1 compiler also brings its current standard library, HTTP handling, allocator and SQLite adapter. This control measures their combined effect.
2. **Physical SQLite connection reuse.** Under the 3.1 compiler, the same service runs with or without `:sqlite-reuse false`. SQL, eight workers, connection cap, transaction logic and local writer mutex stay fixed. This is the direct reuse comparison.
3. **Appointment decisions.** The new repository reads the receipt, booking and seats in one snapshot. A repeat or refusal can finish there. Before committing, the service repeats the decision inside `BEGIN IMMEDIATE`. The old-repository variant swaps the entire module back under the 3.1 runtime with pooling and the mutex enabled. This comparison includes the transaction strategy and the SQL.
4. **SQLite build.** Both pooled Go variants use eight Go scheduling slots. One links WinSQLite and the other uses the driver's bundled engine. The versions and build options differ.

The experiment did not isolate the local writer mutex. Throughput ratios from different comparisons cannot be multiplied into a breakdown of gains. A complete 3.1 versus 3.0 comparison includes application and runtime changes.

### Server memory

| At 128 clients | Read WS | Peak WS | Read private | Peak private | Retry private | Peak retry private |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 11.25 | 11.26 | 10.93 | 10.95 | 12.25 | 12.31 |
| 3.1 reuse off | 11.22 | 11.55 | 11.13 | 11.25 | 11.27 | 11.39 |
| 3.1 compiler on old source | 11.22 | 11.54 | 11.14 | 11.25 | 11.01 | 11.31 |
| 3.0 (128 limit) | 11.63 | 11.95 | 222.38 | 222.45 | — | — |
| Rust pool | 12.82 | 14.27 | 9.95 | 10.72 | 12.15 | 13.16 |
| Go WinSQLite pool | 25.01 | 29.66 | 28.46 | 30.49 | 29.54 | 31.04 |
| Python pool | 30.37 | 30.49 | 24.33 | 24.41 | 26.48 | 26.71 |

Values are MiB for the server process alone. The normal columns are medians of each round's in-window medians. Peaks are the largest lifetime high-water counters across the rounds. Windows working set measures resident pages including shareable pages. Private commit measures memory charged to the process. Neither is the amount of virtual address space reserved.

On Windows, [worker arenas](runtime.md#committing-worker-memory) grow in 64 KiB steps. An HTTP slot reserves 86,016 bytes with 12 KiB committed initially. Pooled SQLite connections can retain pages between requests. The same-source widened rows above help separate these costs.

### Spread and client cost

| 128 clients | Read rate range | Retry rate range | Read server cores | Read load cores | Retry server cores | Retry load cores |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| EvaScript 3.1 | 65,021–66,325 | 56,231–57,664 | 7.86 | 3.43 | 7.88 | 2.95 |
| 3.0 (128 limit) | 4,336–4,531 | — | 7.32 | 0.24 | — | — |
| Rust pool | 80,285–82,351 | 81,337–82,682 | 11.10 | 3.36 | 12.11 | 3.40 |
| Go WinSQLite pool | 44,442–45,862 | 39,153–40,040 | 7.18 | 2.39 | 7.26 | 1.85 |
| Python pool | 6,381–6,512 | 5,107–5,308 | 1.64 | 0.24 | 1.64 | 0.21 |

Ranges show the lowest and highest completed rates for complete series. Core equivalents use process CPU time divided by elapsed time between samples. Rust used about 11 server cores on reads and 12 on retries, while EvaScript 3.1 used about eight on each. These results compare whole servers without a CPU quota. The generator runs on the same machine. In 150 ms samples taken before each HTTP round, whole-machine CPU usage was 15.6% at the median and 29.3% at P95 (maximum 45.6%). Loopback scheduling, response verification, storage latency and client capacity can all limit the result. Small differences within these ranges may change order on a repeat.

## Failures and correctness

- The client saw an unexpected EOF with original 3.0 at 32 clients in the first of three retry rounds (scheduled attempt 93).
- The client saw an unexpected EOF with widened 3.0 at 128 clients in all five sustained retry rounds (attempts 273, 281, 289, 297 and 305).

The client recorded these disconnects before a complete response arrived. The same widened source compiled with 3.1 completed five of five sustained retry rounds. The new 3.1 application completed all its rounds, including the separate two-minute run. The diagnostic cases below reproduce a server-side cause of EOF. They cannot assign an individual cause to every failed attempt on the uninstrumented 3.0 server.

Each completed HTTP round contained at least one in-window memory reading.

Before timing, each of 13 configurations matched 56 responses including an upgrade, an external writer lock, a 503 and a successful retry. Both membership choices were tested at every whole minute from 0 through 1,440. Per configuration, 722 cancellations were accepted and 2,160 refused. A separate cleanup action released each refused booking. Replaying 5,764 committed events per configuration and reopening the database checked the final state.

In a separate graceful shutdown check, 128 live sockets completed 30,720 requests on 3.1. All 16 opened SQLite connections closed, with 30,704 reuses. Disabling reuse opened and closed 1,536 connections over 1,536 requests. Neither test recorded an expired socket, a busy error, a callback error or growth of the request arena. Both left the database unchanged.

### One hour at a controlled rate

The matching 3.1 service ran for 3,600,021 ms with four workers. The first process checked 86,403 short-connection requests. It opened 8 SQLite connections, reused them 86,395 times and closed all 8. No connection expired. Busy errors, handler errors and net request-arena growth were zero. Database bytes were stable across the paced retry loop. Two restarts verified the final cancellation and its three events.

This run sends a six-request batch every 250 ms. It checks sustained correctness at a controlled rate. The 128-client throughput figures come from separate runs. It overlapped builds and independent correctness checks and ended before performance timing. Its service digest matches the one in the comparison. Two earlier one-hour runs used superseded binaries and remain outside this aggregate.

### Development checks

The first timed run used a different 3.1 build (service digest beginning `113b449d`). It completed 648 launches and 302 of 310 HTTP rounds. Both unpooled copies of the old repository hit EOF in four of five 128-client retry rounds. These eight failures triggered a runtime fix, a new one-hour observation and a complete rerun. The tables on this page use only the second run.

In a separate reproduction the widened old service built with the initial 3.1 compiler logged 12 expired sockets. A client that immediately sent the next request on a reused connection observed EOF 3,071 ms later. Its own deadline was 150 seconds. A database-free case then isolated the same timeout problem. One Windows worker handled 16 persistent connections with a 600 ms socket timeout. While one callback took 1,400 ms, 15 other clients sent requests. The initial fix passed a smaller two-socket check yet discarded 14 queued receives with 16 sockets.

The [regression](../tests/aot/worker-storage.cjs) now checks all 33 responses, exactly 16 connections and zero expirations. Before expiring a wait, the worker places a marker behind completion packets already in the queue. New I/O disarms the prior wait. Separate tests close idle and incomplete requests, reuse both released slots and drain an open connection on normal shutdown. The timeout did not increase.

A second diagnostic changed only the old service's HTTP timeout from three to 15 seconds. It still returned a 503 in one attempt on the corrected runtime with zero expired sockets. The application maps SQLite contention to that status. A separate attempt kept the original deadline, enabled the local writer mutex and disabled reuse. It opened and closed 24,983 connections and reported zero busy errors. The unchanged widened old service built with the corrected compiler also completed two separate diagnostic attempts without expirations. These are diagnostic outcomes, excluded from the timing tables. [Run the diagnostics](https://github.com/evascript-org/evascript/tree/main/benchmarks/appointments#diagnose-a-failed-retry-round).

A [storage-free stress test](../tests/aot/completion-queue.cjs) alternated the slow client across 24 persistent connections. Over 20 waves, 505 requests completed on the existing sockets. All 160 deliberately stalled peers expired. The server reported no callback errors or net request-arena growth. Run `node tests/aot/completion-queue.cjs eva.exe --extended` for the longer check.

A longer allocation test also exposed an access violation in a fast path for boxed floating-point results. [The small reproducer and extended loop](runtime.md#committing-worker-memory) pass after checking the committed range on both fast paths. The earlier builds, these diagnostics and the short protocol runs are excluded from the tables.

## Measurement environment

- Windows x64 build 26200, Core i7-12700H, 14 physical cores, 20 logical processors, 32 GiB RAM. Local HTTP/1.1 without TLS. One server process at a time, one outstanding request per connection, up to six Go scheduling slots for the client.
- EvaScript uses eight automatic workers on this host. Rust 1.99.1 uses Axum, eight Tokio workers and up to eight blocking threads. Go 1.21.6 uses 20 scheduling slots in the baseline and eight when tuned. CPython 3.12.3 uses a threaded standard-library HTTP server with eight database permits. The code and lock files accompany the [benchmark](https://github.com/evascript-org/evascript/tree/main/benchmarks/appointments).
- WinSQLite 3.53.4 for the two EvaScript versions, Rust and the tuned system-library Go build. Go also uses bundled SQLite 3.46.1 and CPython links SQLite 3.45.1. All use DELETE journaling, FULL synchronization, foreign keys and a 3,000 ms SQLite busy timeout. The reference applications use the new read-first decision pattern. Frameworks, schedulers, drivers and statement caches differ.
- Workload order and sample counts are fixed before timing. Each steady connection warms with six requests. The load client renews persistent connections before request 961, counting that cost. Unexpected disconnects, invalid responses and timeouts fail the round. No failed round is replaced.
- Throughput, P50, P95 and P99 for HTTP are medians across rounds. Each latency percentile uses nearest rank within a round. Incomplete groups retain their successful samples as diagnostics in the JSON. The report and viewer omit those groups from rankings.

## Inspect or reproduce

Open `bin/v3.1.0/EvaBench.exe` in the offline SDK. Press **1** for reads and retries, **2** for baselines, **3** for real writes, **4** for controls and **5** for startup and source counts. Switch workloads with the arrow keys and select a metric by clicking a column heading. The viewer is written in [EvaScript](../benchmarks/appointments/view/panel.eva).

To rebuild the viewer from the saved aggregate and independently check the compiler and service digests, use a matching 3.1 compiler from the repository or SDK root.

```powershell
.\eva.exe run --tools benchmarks/appointments/view/build.eva
node tests/aot/measurements-31.cjs eva.exe EvaView.exe --reproduce
node tests/aot/benchmark-view.cjs bin/EvaBench
.\bin\EvaBench.exe
```

Node is only needed for the optional checks. For fresh timings and raw receipt verification, follow the [full run instructions](https://github.com/evascript-org/evascript/tree/main/benchmarks/appointments#run-a-fresh-experiment) in a complete Git checkout. The published files contain aggregates and build digests. Detailed samples and machine-specific logs stay local.
