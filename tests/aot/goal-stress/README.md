# Goal solver stress tests

Run from the source tree or a matching portable SDK with Node.js 22 or
later. Pass the native host compiler as the first argument. No packages or
network are required. The driver builds with the compiler's embedded SDK.
It does not import the checkout's goal library.

```sh
node tests/aot/goal-stress/run.cjs ./eva.exe
node tests/aot/goal-stress/run.cjs ./eva.exe --full --batch 48 --report full.json
node tests/aot/goal-stress/run.cjs ./eva.exe --seed 0x9163bf25 --count 1024 --report other.json
node tests/aot/goal-stress/run.cjs ./eva.exe --offset 15 --count 1
node tests/aot/goal-stress/run.cjs ./eva.exe --soak 120 --sample 1 --target native --progress --report soak.json
```

On Linux substitute the path to the Linux host compiler. The default
targets are the current native host and Wasm in Node. Use `--target native`
or `--target wasm` for a single backend. Set `--work <existing-directory>`
to choose a temporary parent. Otherwise the system temporary directory
is used. Each batch gets private scratch space which is removed on success
or failure. A report must be a new file outside the scratch directories.
The summary goes to stdout as JSON. Progress goes to stderr.

## Differential checks

The default run covers 64 cases. `--full` requests 4,096. The 32-bit
seed defaults to `0x5a170042`. Indices start at zero. `--offset` and
`--count` reproduce a slice without replaying earlier cases. The batch
size controls compilation and per-batch deduplication only. Use the same
batch size to compare cold stream hashes.

- `corpus.cjs` pairs each textual rule with an independent JS predicate.
  It varies signed domains, output and declaration order, priorities,
  assumptions, arithmetic, coupled outputs, previous versions and limits.
- `oracle.cjs` enumerates actual vectors and ranks all feasible choices.
  It checks the first rule rejecting each output, competing optima,
  arithmetic faults including losing scores and the cost of partial work.
- `exercise.eva` solves the previous version, checks and repairs it against
  the new contract, monitors proposed answers, and checks a malformed
  variant. The oracle's solution table is never passed to the learner.
- `cases.cjs` validates returned evidence, costs, publication and every
  in-domain decision, plus excluded and malformed inputs. It compiles
  each distinct approved module again in a fresh directory, with just a
  call site and its input probes. Every cold answer is checked against JS.
- `branch.eva` separately checks an order-sensitive piecewise repair,
  including the exact measured budget, one fewer trial, zero and one
  trial, feedback, round trip and preservation of the old program.

Counts in `totals` are logical comparisons, counted once when both targets
agree. `gridPairs` is the raw Cartesian size before assumptions. `evaluated`
and `searched` sum the measured public calls, including the previous
version. Extra calls for round trips and idempotence are excluded.
`cases` includes one row per contract. `unresolved` lists
`[index, operation, operationIndex, reason, searched]` for open-ended
learning misses. The operation index includes the prior solve at zero.
A bounded search can decline a feasible goal in the two deliberately
small-budget families (`mixed` and `nonlinear`). A missed simple branch
fails the run after collecting the table. An incorrect approval, unexpected
diagnostic or incorrect cold answer fails immediately. The report retains
the failing batch or case and completed results.

## Process lifetime

`--soak N` runs N rounds in one process or one Wasm instance per target.
Each round flips an objective, solves it, rejects the stale program,
repairs and observes the change, and trains a signed two-output allocator.
A single initial solve supplies the previous program. Each target checks
`(4*N + 1)*1000000 + 6561*N` input/output pairs. No process is restarted
between rounds. Sample zero, the first round, each sample interval and
the last round are retained. The native PID is printed at launch so a
separate monitor can sample private bytes and working set.

`used` is sampled arena use in bytes. `peakAtCollection` records the arena
high point at collection boundaries. Neither measures OS memory. The
reclamation counter saturates at 536,870,911 KiB. `search` is the trial
count for the sampled round. Elapsed times are observations of the test
run, not isolated throughput benchmarks.
