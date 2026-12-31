# Moving to EvaScript 5.0

The 5.0.0 source tree builds an offline SDK. Independent onboarding and the
[human review study](study.md) remain open. No participant scores have been collected.

## Moving from 4.0 or a 5.0 preview

Keep a copy of your source, data, 4.0 compiler and compiler-pinned records.
For a side-by-side trial, extract the new SDK into a fresh directory and run
its compiler by absolute path. The Windows installer upgrades the per-user
4.0.0 installation. Open a new terminal, run `eva --version`, and make sure
it reports 5.0.0. On Linux the standalone executable is named `eva` in the
small CLI archive and `eva-linux.elf` in the SDK.

1. Run `eva test`, `eva build` and `eva pack` on a working copy of each
   project. Existing manifests can omit the optional `goal` field. The
   [project guide](projects.md) describes the two new templates.
2. Check hand-written forms named `evolution`. The compiler now recognizes
   that declaration. An ordinary function called `goal` remains usable.
   The [language guide](language.md) explains which forms are declarations.
3. Reproduce target reports, approval plans and checkpoints against the new
   compiler. Keep the originals with the compiler that produced them. A byte
   comparison across versions alone cannot establish behavioral equivalence.
4. For a [goal project](goals.md), version your rule files and application
   tests. Keep generated modules under `build/goal/`. Re-run `eva test`
   after changing a priority. A tied optimum, a conflict or an exhausted
   budget stops publication of the new decision. An observed correct result
   approves only that request.

## Moving from 3.6 through 3.9

Rebuild with the SDK's own compiler, viewer and standard modules. Check
imports against [the current inventory](library.md). Native task groups are
scoped to one join. Owner and borrow names in `std/buffer` have lexical
lifetimes. Numeric batching requires `--auto-parallel` and the worker
capability. Use `--scalar` for a reference run. [The 4.0 guide](v4.md)
links the runnable examples and platform limits.

Keep the earlier compiler and its source files if you need to resume a
record. On Windows, compare two independently pinned executions with
[timeline compare](timeline.md#compare-records-from-different-builds).
Comparing records across compilers does not change the restore rules.

## Moving from 3.5

Keep the two SDKs in separate directories. Version 3.5.1
updates the native x64 emitter. Rebuild native targets and regenerate
compiler-pinned reports from their inputs. A previous digest still
identifies the earlier compiler. See [target evidence](targets.md).

EvaScript 3.6 introduced `defmacro` and [expression templates](macros.md).
Rename any ordinary binding named `defmacro` before migrating. Programs
using these declarations need a 3.6 or later front end on each build host.
Their generated code uses the existing application runtimes.

Run `eva check --json examples/macros/main.eva` and
`eva expand --json examples/macros/main.eva` to try the new front end.
Keep the matching EvaView with the SDK to inspect the saved record.

## Moving from 3.4

Replace the compiler or extract the 3.5 SDK into a fresh directory. Existing
single-file build commands and source locks continue to work. To adopt
[app projects](projects.md), start with `eva new`, move your sources into
`src/`, update imports and `app.json`, then add executable tests under
`tests/`. The compiler leaves existing directories untouched during creation.
Keep custom scripts for platform steps outside the supported targets.

## Moving from 3.3

Rebuild your native libraries and Android host together. The 3.4 compiler
adds single-line edits and explicit checkpoints to UI ABI 1. The 3.3 host
does not recognize the new input control. Keep the previous compiler and
its records together if you need to reproduce an older build.

A binding without `:checkpoint` does not opt in to storage. An empty
checkpoint requests deletion. Choose a versioned representation, reject
incompatible data and decide which edits to commit before enabling it.
See the [Android contract](android-native.md) and the
[Pocket example](../examples/pocket/page.eva). Each one-off debug build
uses a new key. Test a cold restart with the same installed package.
Uninstalling the package removes its local data.

## Moving from 3.2

Keep your existing Windows, Linux and Web builds in their original folders.
The [Android source target](android-native.md) is opt-in. Use a fresh output
directory for each entry. A standard EvaUI project keeps its view, reducer,
bindings and module imports. A custom Windows desktop host needs a native
Android host that supplies the corresponding features. The compiler rejects
Windows-only capabilities when you choose Android.

Keep the 3.2 compiler with any private timeline you may need to resume.
Use 3.5 to make fresh records and keep their independent digests separately.

## Changes in 3.2

Use the [timeline](timeline.md) on Windows x64 to compare two pure step functions. OpenReplay reads the bundled record without running either version. Existing projects still open with `EvaView --folder`. Existing service and package workflows are unchanged. Keep the original trusted compiler and sources for recovery. A new compiler can read a compatible record, but restoring it requires the recorded compiler and executable bytes. The bundled EvaBench data still describes the [3.1 measurements](performance-v3.1.md).

## Changes in 3.1

- Rebuild executables and refresh lock-dependent reports with the same compiler. The Windows worker runtime commits storage as it grows. It still enforces the same value limits. A regression test now covers boxed floating-point values crossing a commit boundary.
- The default Windows HTTP connection limit remains 32. The appointment example now explicitly chooses 128. Its schema stays at 2. Replaying a receipt or rejecting a request can finish with a single read. A prospective change is checked again inside the write transaction.
- [SQLite file reuse](storage.md#worker-connections) is opt-in. Keep default scopes if SQL depends on a fresh connection. Stop the service before replacing the file. Check that the shutdown counters balance after a graceful drain.
- `eva inspect --json` adds `behavior` to `evascript.project/v1`. Tolerate additional call kinds such as `external`. Read [the map contract](project-index.md#behavior-sites) before comparing counts. The [viewer](evaview.md#behavior-map) can follow a possible path without a trace.

## Start with separate copies

Keep your previous compiler, executable, source, locks and previously approved
artifacts together. Use a separate directory for 3.5. The repository starts
with the pinned seed described in the
[bootstrap notes](https://github.com/evascript-org/evascript/blob/main/bootstrap/README.md).
Build the compiler, check one script and produce a complete SDK from the
repository root in Windows x64 PowerShell.

```powershell
.\bootstrap\eva-1.0-windows-x64.exe self --sdk . -o eva.exe
.\eva.exe --version
.\eva.exe check --json examples/appointments/desktop.eva
.\eva.exe run tests/aot/language.eva
.\eva.exe run --tools tools/make-sdk.eva -- bin/portable
Get-FileHash .\bin\portable\EvaScript-5.0.0-x64.zip
```

The last build command requires a new directory one level below `bin`. It
checks that the compiler agrees with a self-build of the sources, builds both
compiler hosts, EvaView, the six locked appointment images and their launcher,
then produces a ZIP from an explicit file list. The SDK contains only the
listed inputs and applications. Local databases, logs and study sessions stay
outside that list. The complete Windows build works with an empty `PATH`.
The desktop and application tools require no Go, Python, Node.js or model server.

Extract to a new writable folder. When receiving a package, compare its ZIP
hash with an independently trusted value before executing anything. In the
extracted root, the following operations check the inventory, rebuild the
package and start the review. The second ZIP should match the first byte
for byte on the same target. The manifest checks consistency. An attacker
who can replace the entire ZIP can also replace its manifest.

```powershell
.\eva.exe run --tools tools/verify-sdk.eva
.\eva.exe run --tools tools/make-sdk.eva -- bin/rebuilt
Get-FileHash .\bin\rebuilt\EvaScript-5.0.0-x64.zip
.\EvaView.exe --folder examples/appointments
```

On x86-64 Linux, run `chmod +x eva-linux.elf` in the extracted root and
`./eva-linux.elf run examples/appointments/quote.eva`. Continue with
[the native bootstrap](targets.md#bootstrap-and-linux-cli). The Windows
bootstrap executable is only in the repository. `eva sdk -o new-folder`
extracts the source embedded in a compiler. Use the portable ZIP for a
complete set of ready-to-run applications, examples and documentation.

## Compatibility policy

The 3.x compatibility surface consists of ordinary language behavior in the
[language contract](language.md), the public [standard library](library.md),
and the documented [diagnostic, trace and review formats](contracts.md).
Within 3.x, new opt-in capabilities and additive fields may appear. An
incompatible interchange format needs a new schema identifier. A change to
established behavior needs a migration note and test before adoption.
Keep the exact compiler digest for reproducing an artifact.

| Existing project | Action |
| --- | --- |
| Dual-version timelines | Keep the original JSON bytes and independent SHA-256. Use the original compiler, the full snapshot and the same source tree for a resume. A reader can verify a compatible recording without running it. |
| Plain scripts and relative imports | Continue using `check`, `run` and `build`. Type annotations, manifests and reports are optional. Rebuild native outputs for the new runtime. |
| Records and typed functions | Compare absent, null, invalid and valid input separately. Check closed pattern matches and error propagation using the [record examples](records.md). |
| Tooling that parses human messages | Use `check --json` and its exit status. Branch on the schema and diagnostic code. Locations use UTF-8 byte columns. Diagnostic prose can change. |
| File, database or native extensions | Enable `--tools`, `--storage` or `--host` explicitly when required. Audit the code first. Native adapters and the systems dialect have no stable binary ABI. |
| Windows command-line or GUI applications | Import `std/cli` to read arguments without disk access. Use `--` to separate application arguments from replay keys. |
| Shared dependencies | Add [package manifests](packages.md) when ready. Review versions and capability changes before replacing a lock. Rebuild the target report if the toolchain or inputs change. |
| Existing protected acceptance | Keep the original approved rules and pins separate. The shipping and returns controllers still run. Use [audit](audit.md) for new multi-module domains. Never approve a newly generated pin just to clear a failure. |
| Existing trace or application review | Preserve the input and source snapshot. Regenerate reports after an edit. Step numbers, UI layout, diagnostic text and emitted bytes can change across compilers. |
| Long-running loops | Exercise realistic live data. Direct self-tail calls can reclaim temporaries. Large retained graphs, non-tail recursion and native host lifetimes have [separate limits](runtime.md). |
| SQLite applications | Test migrations on a disposable copy. Check rollback, replay a duplicate, restart, then open the migrated file with a compatible read-only version. A service downgrade does not reverse a migration. |

## Check the result before switching

1. Run the old and new executables on the same inputs. Compare observed
   results, errors and state transitions. Record unexpected differences.
2. Review scope, missing evidence and wrong cases in [EvaView](evaview.md).
   For the [appointment project](../examples/appointments/README.md), the
   minute grid covers 2,882 decisions. The database and UI have their own
   tests. A passing grid does not establish the behavior of every request.
3. Run `.\bin\v5.0.0\appointments\OpenAppointments.exe` in the extracted SDK.
   Try booking, duplicate submission, moving, cancellation and read-only
   fallback in the [documented sequence](../examples/appointments/README.md#use-the-desktop-and-real-storage).
4. Try [equipment loans](../examples/loans/README.md) with the same binaries.
   Its adapter lives in the project. Its internal test is separate from a
   new team's independent integration.

The repository's `.\tools\check.ps1 -Full` uses Node.js and PowerShell as
independent test hosts. `.\tools\check-approval.ps1 -Project .` evaluates
four sets of synthetic policies. In change review, run the latter from a
separately trusted checkout and point it to the proposed tree.
