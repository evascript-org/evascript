# Changelog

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
