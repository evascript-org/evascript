# Changelog

## 5.0.0 · Verified decisions and module handoff

* Write finite decision goals, generate programs and check or repair them with `eva goal`, `std/goal` and the `goal` project template. [Goal guide](docs/goals.md)
* Discover missing state in simulated histories, compose reconstructed modules and verify handoff before changing implementations. [Discovery guide](docs/discovery.md)
* Give branch fitting enough room for arithmetic candidates with multiple inputs. Each attempted expression is still charged to the shared search budget. A regression test checks both sides of a repair budget boundary.
* Record the correct compiler version alongside its digest in release plans. Test 4.0 projects, upgrade and removal on an isolated Windows runner. [Migration](docs/migration.md)

## 5.0.0-preview.4 · Goal-directed programming

* Declare finite integer decisions in EvaScript or write [English and Chinese rules](docs/goals.md). Solve from constraints and ordered objectives without a prior program or training examples.
* Check every admitted input and all its possible answers. Explain infeasible inputs, unresolved ties, arithmetic errors, budget exhaustion and suboptimal decisions.
* Use `std/goal` to observe proposed answers, repair failing columns, recheck replacements and emit standalone modules. The host accepts only canonical generated candidates for file-based repair.
* Create a project with `eva new Orders --template goal`. Project commands verify or update the generated module under `build/goal/` before using it.
* Cover both hosts, WebAssembly and native Android with independent decision oracles, repeated million-pair verification and clean receiver tests.

## 5.0.0-preview.3 · Active discovery and composition

* Ask a live contract for [evidence of missing state](docs/discovery.md) with `discover` and `evolve-probe`. Probe reachable histories or explicitly permit guarded experiments on copies.
* Learn independent state, reply and event writers. Supply two to six reconstructed numeric programs to infer their execution order and state columns. Reuse verifier counterexamples when a proposed state loses information.
* Run the packing line and school examples in `eva new Relay --template evolution`. Compile recorded component examples into an independent receiver with `eva synth` and [the composition schema](docs/schemas/composition-v1.json).
* Count both field search and evidence checks against the same per-solve limit. The verifier checks every successor even after early route selection.
* Inspect discovery clauses in the Windows project index. `eva synth` distinguishes unavailable paths from existing files and reports conflicts by row index without echoing training values.

## 5.0.0-preview.2 · Rebuild from behavior

* Declare a `rebuild` target and optional `scenarios` in [a live contract](docs/synthesis.md). Feed failing transitions back into the search and require a fresh check before committing.
* Generate a standalone Eva module from observations with `eva synth` on Windows and Linux x64. Use `std/synthesis` directly on portable targets.
* Use `eva new Depot --template evolution` for a zero-sample inventory example. Check generated receivers on native Windows, Wasm and Android C.

## 5.0.0-preview.1 · Module handoff

* Compare explicit candidates, preserve state and ordered notifications, combine requirements and transfer a live session across processes with [EVS1](docs/evolution.md).
* Add a finite policy solver, project indexing, compiler diagnostics and the queue template.

## 4.0.0 · Libraries, profiling and replay

* Build a two-argument EvaScript handler with `eva build --library` for a C99 host or add `--wasm`. [ABI 1](docs/extensions.md) uses borrowed UTF-8 and byte slices, explicit instance lifetimes and optional host callbacks.
* Bundle locked transitive sources and licenses on Windows. Import them into a fresh dependency directory with an independently supplied digest. See [offline packages](docs/packages.md).
* Capture coordinator CPU, elapsed time, memory counters and joined tasks with [`eva run --profile`](docs/profile.md). Inspect Windows and Linux records in EvaView.
* Use [`timeline compare`](docs/timeline.md#compare-records-from-different-builds) to verify two pinned records and identify the first response and state differences per side. Restore still requires the original compiler and build.

## 3.9.0 · Numerical workloads

* Add x64 SIMD for eligible reductions and dense byte columns, with a [scalar reference mode](docs/compute.md).
* Inline bounded numeric helpers and opt into ordered batches for independent maps with `--auto-parallel`. Respect lexical bindings when identifying intent queries.

## 3.8.0 · Lifetimes

* Replace eligible local vectors and maps with compiler-managed slots. Preserve evaluation order and retain heap objects on uncertain escapes.
* Add [`std/buffer`](docs/ownership.md) for scoped ownership, checked read borrows and immutable freezing.

## 3.7.0 · Structured tasks

* Schedule groups on a bounded pool with ordered results, FIFO channels, cooperative cancellation, timeouts and error propagation. See [`std/task`](docs/tasks.md).

## 3.6.0 · Expression macros

* Stabilize expression macros with exported templates, expansion reports and a native viewer. See [the inventory example](examples/macros/README.md).

## 3.6.0-preview.1 · User-defined expression macros

* Expand module-local and exported `defmacro` declarations before ordinary type checking and code generation. Templates support quotation, splicing, rest parameters, fresh symbols and lexical scope protection. Compile-time operations are restricted and bounded.
* Inspect expansion steps, call and definition locations, and introduced identifier ranges with `eva expand --json`. EvaView reads saved reports with `--expansion`. Source indexing distinguishes macro references from function calls.
* Add [an inventory example](examples/macros/README.md), [the language guide](docs/macros.md) and cross-target tests. This preview reserves `defmacro` and introduces reader prefixes for templates.

## 3.5.1 · Native x64 code generation

- Keep intermediate results in registers, fold constant memory offsets and branch directly on comparison flags in Windows and Linux x64 systems code.
- Inline small helpers with a bounded expansion cost. Preserve argument evaluation order and use direct tail-loop updates only for independent strides.
- Check signed division, shifts, memory operations and evaluation order against an independent integer model with [the x64 regression suite](tests/aot/x64-expr.cjs).

## 3.5.0 · App projects in the compiler

- Create a web, console, desktop or Android app with `eva new`. The [project commands](docs/projects.md) are built into the Windows and Linux compilers.
- Build from any project subdirectory, check the entry and run tests with `eva test`. Existing single-file builds still accept `-o`.
- Run `eva pack` to test, rebuild and package the current application and selected resources under `dist/packages/`. Linux ZIP entries retain execute permissions.
- Package an Android source kit offline or build a signed debug APK on Windows with `eva pack --apk` and the Android toolchain. The native ABI is unchanged.

## 3.4.0 · Editable Android apps

- Type with the system keyboard in an EvaUI single-line input. Applications receive the full text and decide which value appears after an edit.
- Opt in to local recovery with an explicit checkpoint. The Android host keeps a private file, restores it after startup and protects an existing save if a write fails or another window has changed it.
- Try [Pocket](examples/pocket/README.md), a five-item checklist. Check off a task, rename it, undo a deletion and reopen the app. Unconfirmed edits stay out of the saved list.
- Replay edits and restores in the preview and Wasm test hosts. The [native ABI](docs/android-native.md) keeps the existing host and paint layouts. Rebuild both the library and host for the new entry points.
- Build Android projects with nested relative imports. The packager now resolves dependency paths against the root reported by the compiler.

## 3.3.0 · Native Android compilation

- Build a dual-ABI debug APK from an EvaUI project with [one command](docs/android-native.md). The offline SDK includes the Android View and Canvas host, JNI adapter, local signing and package checks. Minimum Android API level is 26.
- Generate [native UI sources](docs/android-native.md) from an existing EvaUI entry. Compile those sources with the Android NDK for arm64-v8a and x86_64. Windows, Linux and Web targets remain available.
- Export named kernel functions with `--kernel --android`. Each instance owns its memory and can call only declared host functions with matching signatures.
- Check the Android target without running the project. Compare native event results, memory use and all 15 paint fields with the existing portable backend.
- See the [Chinese guide](docs/android-native.zh-CN.md) for the two C interfaces and reproduction commands.

## 3.2.0 · Dual-version timelines

- Run a shared input sequence against two pure EvaScript entries on Windows x64. [Verify the record and restore a point](docs/timeline.md) with independently held evidence.
- Open both histories in native EvaView. Compare response and state changes separately, follow verified static definitions and keep reading after sources change.
- Import read-only observations without enabling recovery. Timeline JSON has its own limits. Ordinary application limits stay unchanged.
- Open the packaged appointment example with **OpenReplay.exe**. The SDK also includes a counter, a full snapshot and [Chinese instructions](docs/timeline.zh-CN.md).

## 3.1.0 · Behavior maps and Windows services

- Open the [behavior map](docs/evaview.md#behavior-map) from a project symbol. Inspect possible decisions, refusals, reads and writes. Follow matching recorded lines without executing the project. The [static index](docs/project-index.md#behavior-sites) distinguishes recognized kernel operations, explicit host calls and dynamic targets.
- [Commit Windows worker memory](docs/runtime.md#committing-worker-memory) on demand. Exercise fixed-size and floating-point allocation across page boundaries. Grow HTTP payload buffers as needed.
- Start socket waits after synchronous dispatch and keep completed I/O queued behind a busy worker. Cover slow handlers, timeout cleanup and persistent retries.
- Opt in to [SQLite reuse](docs/storage.md#worker-connections) for one local file. Match scoped handles with worker-local physical connections, coordinate immediate transactions and report cleanup counters on graceful shutdown.
- The [appointment example](examples/appointments/README.md) now uses one decision snapshot, repeats the check inside the write transaction and accepts up to 128 simultaneous connections. The library default stays at 32. See the [migration guide](docs/migration.md).
- Compare [five appointment services](docs/performance-v3.1.md) and four controls. The offline EvaBench application reads the checked aggregate. The [comparison harness](https://github.com/evascript-org/evascript/tree/main/benchmarks/appointments) is optional.

## 3.0.0 · Application review and offline SDK (candidate)

- Open [appointments](examples/appointments/README.md) in EvaView. Follow the same 719- or 720-minute input to a control, evaluated branch, database transaction, audit row and call graph. Stale evidence blocks linked navigation.
- Run a [desktop session](examples/appointments/README.md#use-the-desktop-and-real-storage) with its own loopback service. Retry a lost acknowledgment, restart or reopen against a read-only earlier service. The launcher and applications are written in EvaScript.
- Adopt the [language contract](docs/language.md), [standard library catalog](docs/library.md), [structured diagnostics and trace formats](docs/contracts.md). Read command-line arguments with `std/cli`. Check a program with `eva check --json`.
- [Build a portable SDK](docs/migration.md) from an explicit file inventory. Rebuild the full archive after extraction with an empty search path. The kit supplies Windows and Linux compilers, the Windows viewer and offline examples.
- Check [equipment loans](examples/loans/README.md) with the same compiler and viewer. Independent onboarding and the [five-person study](docs/study.md) are outstanding.

## 2.9.0 · Native Linux builds and target comparison

- Build the compiler natively on Linux x86-64, extract the embedded SDK and cross-compile back to Windows. Check the [platform matrix](docs/targets.md) before building.
- Inspect the paths to unsupported capabilities and compare unsigned artifact bytes, loopback responses and UI samples for locked inputs.

## 2.8.0 · EvaUI inspection

- Add [reusable components, focus, bounded layout and mounted previews](docs/evaui.md). Follow a captured interaction to state changes and repaint regions.
- Exercise the appointment page on Windows and WASM, including isolation from live service writes. Test the calculator and FluxDrop update paths.

## 2.7.0 · Bounded loops and managed tasks

- Reclaim unreachable values at eligible direct self-tail jumps. Inspect collection counters through `std/memory`.
- Add cooperative cancellation, deadlines, ordered results and task measurements. See [measurements and limits](docs/runtime.md).

## 2.6.0 · Persistent storage

- Introduce [scoped storage, migrations and transactions](docs/storage.md). The in-memory store is portable. The Windows SQLite adapter requires `--storage`.
- Preserve receipts across restarts and display pending, committed and rolled-back booking changes.

## 2.5.0 · Local packages

- Add [offline package resolution, locks, interface and capability comparisons](docs/packages.md). Reuse the same booking policy across console, service and UI entries.
- Add collection, path, date, time and test helpers.

## 2.4.0 · Batched acceptance

- [Protect multi-module changes](docs/audit.md) with an independent oracle, baseline, editable scope and pinned inputs. Verify ordered batches and replay individual counterexamples.
- Page through the 2,882 booking cases in EvaView. The hourly check misses 59 incorrect waivers. The full check identifies all of them.

## 2.3.0 · Visual debugging

- Step through native Windows console scripts with `eva debug`. Stop at a source line, step over a call, inspect an earlier frame or run to the next decision.
- Save a bounded execution with `eva trace` or capture a single expression with `(trace expr)`. Ordinary builds omit the probes.
- Compare two recorded cases in EvaView. The viewer verifies the source digests, shows the first split and hides stale observations.
- Follow the [booking demo](examples/booking/README.md) from a 719-minute refusal to a 720-minute waiver without manual field links. See [controls and limits](docs/debug.md).

## 2.2.0 · Records and visible failure paths

- Add [nominal records, optional fields, enum checks, result patterns and error propagation](docs/records.md). Function contracts apply to direct and indirect calls. Ordinary scripts may remain unannotated.
- Decode input maps into checked records. Preserve missing, null, invalid and extra fields as distinct outcomes. Keep records and tagged values intact in native workers and nested JSON.
- Extend the shared project index with record declarations and field locations. Follow observed values, inferred reads, explicit derivations and failed branches in EvaView. Fall back to declarations when a report cannot be linked to the selected sources.
- Include the [appointment cancellation example](examples/booking/README.md), a reproducible 13-case report and typed versus dynamic checks of 2,882 decisions.

## 2.1.0 · Explore projects without running them

- Open a folder in EvaView for a file and symbol tree, an import graph and a call graph. Follow call sites to source and return to the selected symbol.
- Add `eva inspect <folder|entry.eva> --json` and `EvaView --folder <dir> --project-json`. The two programs use the same [versioned index](docs/project-index.md).
- Surface ambiguous declarations, unresolved imports, cycles, truncated scans and stale locations. Keep dynamic calls and callback references separate from direct calls.
- Add the [language and visualization roadmap](docs/roadmap-v3.md), calculator and FluxDrop walkthroughs, and native navigation tests.

## 2.0.0 · Review and rehearse two business services

- Added [checkout and returns](examples/returns/README.md) with stacked vouchers, cumulative refund limits, role checks, retry keys, frozen orders and a local order journal.
- Replayed a real DeepSeek draft, a syntax retry and a counterexample-driven change. The first runnable draft missed seven cases. The corrected service passed all 680.
- Bound the rule pin, observations, source snapshots, compiler, reports and native images to a [single local decision](docs/release.md). EvaView can show the proposed change, accept a decision and display recorded gateway checks after rollback.
- Added explicit DeepSeek HTTPS support, Linux builds from trusted EvaScript tools, digest checks and a scoped Windows service supervisor. CI exercises both projects without model or deployment credentials.
- Shipping, guard and repair reports retain their v1 formats. Release supervision requires Windows x64. The new HTTP service also targets Linux x86-64.

## 1.9.0 · Review a change in EvaView

- Added [native behavior review](docs/evaview.md) next to the existing source views. Inspect the old, expected and actual fees and follow one order across recorded model attempts.
- Re-execute the six bundled pricing functions locally. Read full shipping guard reports, partial replays and complete repair directories as data. Imported evidence cannot authorize acceptance.
- Compare a human answer with the approved rules, withdraw it and copy a local decision receipt. An optional three-task exercise measures false approvals, time and source use. Independent user testing remains open.

## 1.8.0 · Counterexample-driven repair

- Added [`eva repair`](docs/repair.md) for Windows x64. A local chat-completions server can propose line replacements in a single approved module. The controller preserves the original project and verifies each draft in separate processes.
- Added `eva replay --cases` for ordered subsets. A subset always leaves acceptance to the full protected review. The controller retries from the last improving draft when a rejected edit reveals new failures.
- Added [EvaRepair and the shipping experiment](examples/shipping-repair/README.md). Inspect accepted and rejected model exchanges, reapply saved edits offline or connect a local model. The separate fixed sequence tests multiple rounds with deterministic input.
- Added independent HTTP comparisons, local protocol tests, native and WebAssembly UI checks, and cross-target tests of patch validation. Building and testing offline requires no model.

## 1.7.0 · Protected acceptance and counterexample replay

- Added [`eva approve`, `eva review --approved` and `eva replay`](docs/guard.md) on Windows x64. An independently pinned approval freezes the manifest, source inventory and ordered observations.
- Separated the baseline and specification from the proposed implementation. The controller validates worker output, reports source locations and refuses incomplete or altered checks. A single replay can never grant full acceptance.
- Added [EvaGuard](examples/shipping-guard/README.md), an offline EvaUI demonstration of changed rules, deleted cases and reduced scope. The build records both ordinary and protected results from the shipping API.
- Added a base-revision shipping check for pull requests, regression fixtures, redaction and timeout tests, and evidence decoder tests on Windows, WebAssembly and Linux. Existing `eva review file.eva` commands keep their original behavior.

## 1.6.0 · Behavior review and acceptance

- Added [`eva review` and `std/review`](docs/review.md) for comparing a baseline and a proposal with an independent expectation over a finite domain.
- Added separate results for unexpected changes, missed changes, wrong values, open questions and incomplete checks. Exit codes and versioned JSON support automated callers.
- Added a [shipping demonstration](examples/shipping-review/README.md) with intentionally flawed proposals, an EvaUI desktop and offline web comparison, and independent loopback tests of 808 GET and POST responses.
- Added cross-target tests and the [v1.6 through v2.0 development plan](docs/roadmap.zh-CN.md).

## Initial public source snapshot · 1.5.0+linux

- Self-hosted compiler for Windows x64, with the original 1.0 seed and its recovered SDK sources.
- Native Windows and WebAssembly output, offline HTML applications and an experimental Linux x86-64 console target.
- Modules, closures, pattern matching and executable intent checks over finite domains.
- Standard modules for JSON, routing, HTTP, ZIP archives, intent solving and parallel tasks.
- Windows worker threads, an experimental Linux multi-process listener and a local Docker example.
- EvaView, EvaCalc, Flux Drop and a shipping service with an independent set of order checks.
- Offline build verification, an independent test suite and a tracked-file privacy check.

This is a source snapshot of the current development tree. Version 1.5.0+linux identifies this compiler build. The Linux port is limited to the capabilities listed in [platform support](README.md#platform-support).
