# EvaScript roadmap · v2.1 through v3.0

[详细中文计划](roadmap-v3.zh-CN.md) · [Earlier milestones](roadmap.zh-CN.md) · [Language tour](tour.md)

**A high-performance, general-purpose language that coding assistants can write efficiently and people can understand by inspecting a running program.**

[v2.1](project-index.md) adds static project exploration to the [v2.0 baseline](https://github.com/evascript-org/evascript/commit/32f926ebb16d9ed962f58b810c7bf70fe91e16ff). [v2.2](records.md) adds record and result types and a field view. [v2.3](debug.md) adds automatic tracing, a live debugger and execution comparison. Implementations through v2.9 and the [v3.0 release candidate](migration.md) are available. Independent onboarding and the [human usability study](study.md) remain open. Developers and their existing assistants edit `.eva` files directly. Building, checking and reviewing projects work offline, without model credentials or weights. The [repair controller](repair.md) remains optional.

## What a reviewer should be able to see

Consider a booking that members may cancel without a fee at least 12 hours in advance. Other customers still need 24 hours. A reviewer selects the case with 719 minutes left. The selected input links separate captures of the UI, execution, transaction and acceptance check.

- **Project structure** shows where the cancellation rule lives, which desktop actions and service routes can reach it, and which calls cannot be resolved statically.
- **Execution** shows the recorded path. The current branch evaluates `719 >= 720` as false. A separate audit shows why rounding up to an hour caused an incorrect waiver.
- **Data and state** shows the fields read, the proposed change and what actually committed. A preview makes no writes.
- **Change impact** compares the baseline, the candidate and an independently specified result. Unchecked cases remain visible.

Static reachability, observed execution and required behavior must stay distinct. A missing trace cannot become an invented sequence of events. Source remains one click away.

## Milestones and release checks

| Version | Language and tools | EvaView | Demonstration required |
| --- | --- | --- | --- |
| v2.1 | Project index, symbols, source ranges and diagnostics | Module graph and navigation in both directions | Open a calculator, a game and an unfamiliar booking project without registering or executing them. Detect stale indexes. |
| v2.2 | Optional record types, destructuring, explicit success and failure results | Field origins and error paths | Distinguish missing, null and invalid values. Catch missing alternatives in declared closed types. Keep unannotated scripts working. |
| v2.3 | Automatic execution events, repeatable stops and bounded snapshots | Live stepping, call frames and case comparison | Compare 719 with 720 minutes and replay calculator keys. |
| v2.4 | Project-defined checks, explicit editable modules, boundary suggestions and verified batches | Generic change summaries, filters, paging and replay | Inspect all 720 intended changes. Reject incomplete or mixed batches. Keep both existing protected suites passing. |
| v2.5 | Local packages, dependency locks, time and path libraries, declared access | Dependency and platform requirements | Rebuild a shared booking package offline. Explain version conflicts and reject mismatched contents. |
| v2.6 | Durable local storage, transactions and migrations | Read and write history with commit status | Two requests compete for one spot. Only one wins. Retries, restarts and failed migrations preserve the agreed state. |
| v2.7 | Reclamation for long tasks, cancellation, allocation measurement | Task timelines and hotspots | Run a bounded live set for an hour with over 1 GiB of cumulative temporary allocations. Verify reclamation, results and resource cleanup. |
| v2.8 | Reusable EvaUI components, layout and state management | From control to event, state and repaint | Replay a booking on Windows and WASM. Test incremental calculator redraws and frequent game updates. |
| v2.9 | Reproducible builds, Linux CLI toolchain work, explicit target capabilities | Per-target diagnostics and artifact comparisons | Compare unsigned builds from two clean directories for each pinned target. Check pure logic on Windows, Linux and WASM. Compare actual HTTP replies on Windows and Linux. Report unsupported pairs before building. |
| v3.0 | Stable language, diagnostics, trace formats, SDK and migration guide | Linked views for unfamiliar projects | Ship an offline booking example and verify an independent team's project without changing the compiler or viewer. |

## How the milestones fit together

Stable source locations and symbol identities let the compiler and EvaView agree on the meaning of a node before traces or type information are attached. Storage builds on result types, packages and resource handling. Every version uses EvaUI to present its work. In v2.8, reusable controls and inspection tools become available to application authors.

Starting with v2.1, track build time, cold start, run time, peak memory and artifact size on fixed programs, recording platform, inputs and repetitions. At each phase boundary, ask a new user to complete a task without reading source. Reserve new participants and tasks for the v3.0 trial. Collect executable specifications of scope, closure capture, evaluation order, numeric precision, equality, nulls, matching and error propagation throughout the series.

## Evidence and constraints

A local v2.0 exercise found no failures in 50 whole-hour cases. The same implementation failed 59 of 2,882 minute-level cases. After the fix, 720 results changed as intended and 2,162 were preserved. Expanding to 4,098 inputs exceeded the original [4,096-input limit](guard.md) and correctly yielded an incomplete result. The [v2.3 regression](../tests/aot/trace.eva) reproduces the rounding error, checks its interval and captures the incorrect 720-minute intermediate result for an input of 719. The [v2.4 batch suite](../tests/aot/audit.cjs) verifies all 4,098 inputs across batches and rejects missing, duplicated or inconsistent evidence.

The [release tool](../tools/projects.eva) and [release view](../examples/viewer/release/session.eva) currently recognize two projects. The [generic workbench](evaview.md) inspects reports without granting deployment authority. Business labels, test domains and service adapters belong to each project. The acceptance owner still controls changes to approved expectations.

In v2.1, the compiler and EvaView share the `evascript.project/v1` static index. [Tests](../tests/aot/project.cjs) compare the calculator, FluxDrop and a new multi-entry booking fixture, including ambiguous names, dynamic calls, missing imports and side effects. [File change tests](../tests/aot/project-files.ps1) exercise stale navigation. Refresh currently rebuilds the whole index. See the [initial measurements](project-index.md#local-measurements). The [v2.2 booking project](../examples/booking/README.md) adds nine fields and thirteen saved scenarios. The [type suite](../tests/aot/shapes.eva) compares 2,882 decisions against a dynamic version. The [viewer suite](../tests/aot/booking.cjs) distinguishes boundary rejections from policy failures.

In v2.3, the compiler follows observed field reads through the booking policy without per-field annotations. The [integration suite](../tests/aot/trace.cjs) checks all 273 events across 13 saved bookings, a hidden live Windows session, an unfamiliar multi-directory script and the calculator's actual key reducer. The session is single-threaded. A saved recording cannot undo a side effect or certify a program.

## 3.0 candidate checks

- **Language and tooling.** The [executable contract](../tests/aot/language.eva) and [library inventory](library.md) accompany versioned [diagnostic and trace formats](contracts.md). The [SDK test](../tests/aot/portable.ps1) checks offline reconstruction, stale locks and tampering.
- **Application.** The [desktop test](../tests/aot/desktop.cjs) covers two independent sessions, lost acknowledgment, retry, restart and read-only fallback. The [storage test](../tests/aot/appointments.cjs) adds two concurrent writers, rollback and recovery from a terminated process. The [UI](evaui.md) and [target](targets.md) tests compare the same inputs on supported hosts.
- **Reuse.** [Equipment loans](../examples/loans/README.md) uses the existing compiler and viewer with project-specific files. This is an internal exercise. A separate team still needs to select its own project and integrate it with the unchanged tools.
- **Evidence.** [Runtime measurements](runtime.md) distinguish scoped reclamation and worker timings from overall application performance. Static dependencies, observed samples and approval authority remain distinct.
- **Service stability.** The [one-hour booking run](storage.md#sustained-service-check) checked 86,403 responses from four workers and four more responses after two restarts. The checks used synthetic data and a paced workload.

For v3.0, five independent participants each judge four randomized changes. Include a correct change, an omission, an unrelated change and incomplete evidence. Target zero unsafe approvals, at least 18 of 20 correct first decisions without opening source, and a median decision time of at most two minutes. Report actual human outcomes separately from automated window tests.

With one core maintainer and a coding assistant working sequentially, the initial planning ranges were 8–13 active weeks for v2.1–v2.3, 10–16 for v2.4–v2.6, 15–24 for v2.7–v2.9 and 3–5 for v3.0. These ranges exclude recruiting and external review waits. macOS, mobile, native Linux desktop UI, a public package registry and editing arbitrary programs by dragging diagrams remain outside this release commitment.
