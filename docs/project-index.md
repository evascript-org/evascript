# Exploring an EvaScript project

For a [rebuilding contract](synthesis.md), inspect `examples/continuity/rebuild.eva`.
The behavior index lists the `rebuild` clause with its destination version and
the `evolve-rebuild` call. Open [the packing line](../examples/continuity/discover.eva)
to find the `discover`, `intervene` and `compose` clauses and calls to
`evolve-probe`. The index does not run the learner or emit its rows.

EvaView 3.6 preview and `eva inspect` use the same [read-only index](../compiler/src/index.eva) on Windows x64. Opening a project reads source locally. It never evaluates top-level forms, launches the application or loads its host extensions. There is no registration step or model service. The [debugger](debug.md) checks recorded locations against this index.

Macro definitions have kind `defmacro`. A direct macro site is a reference with role `macro`. The index skips transformer bodies and scans the caller's syntax without invoking a transformer. This can include arguments that a macro discards. A repeated argument has only its original source site. Use [`eva expand`](macros.md) for actual expansion steps.

## Two walks through the examples

Build [EvaView](evaview.md) and run these commands from the source tree.

```powershell
.\EvaView.exe --folder examples/calculator
.\EvaView.exe --folder examples/calculator --graph dependencies
.\EvaView.exe --folder examples/fluxdrop --graph calls --focus game.eva::play
```

- **Calculator**. Start in the file tree. Switch to dependencies and follow `eva06.eva` → `session.eva` → `model.eva` → `arithmetic.eva`. Search for `evaluate` in calls. Its definition starts on line 36 of `model.eva`. Select the call site on line 41 to see where it invokes `calculate`. Select the target to see who else uses it.
- **FluxDrop**. Find `play` in `game.eva`. The outgoing calls cover movement, rotation, stepping, dropping, storing a piece and the timer. Expand a repeated call to see its individual locations. Select `drop` or its call on line 157. In `main.eva`, `:update` registers a callback. Registration alone does not tell you how many times the game runs it.

| Folder | Files | Named functions | Import declarations | Direct local call sites |
| --- | ---: | ---: | ---: | ---: |
| `examples/calculator` | 7 | 49 | 10 | 112 |
| `examples/fluxdrop` | 4 | 44 | 6 | 97 |

Each project imports EvaUI from outside the selected folder. The import totals include that dependency. The other totals count only code inside the selected folder. Multiple calls on the same line have separate byte columns.

Open a folder with **Ctrl+Shift+O** or drop it onto the viewer. Use **←** and **→** to change views, **Ctrl+F** to filter, **F12** for source, **Ctrl+5** to return to the graph and **Backspace** for previous selections. Small acyclic graphs show all modules. On larger graphs or cycles, follow the selected module's incoming and outgoing links. The diagnostic view locates problems in partially readable projects.

If files change, the viewer checks for stale content on activation and before navigating to source. **F5** rebuilds the index from disk. The current implementation rescans the whole selection.

## Exporting the same data

```powershell
.\eva.exe inspect examples/calculator --json
.\eva.exe inspect examples/fluxdrop/main.eva --json
.\EvaView.exe --folder examples/fluxdrop --project-json | Out-String
```

A **folder** scan considers all eligible `.eva` sources, including independent entry points. An **entry** scan starts at one file and follows its local dependencies within the file's directory tree. Both modes leave standard modules and paths outside the root as boundary nodes. Folder discovery skips reparse points, dot directories and folders named `bin`, `build`, `dist`, `target` or `node_modules`.

The CLI writes an `evascript.project/v1` object. Check its status before drawing conclusions. A partial index is still useful for navigation. The CLI exits with status 1 for an incomplete scan. `complete` means the selected scope was indexed without scan diagnostics or truncation. It does not certify that the program builds or that every dynamic target can be determined. Use `eva check` for compilation checks.

| Field | Interpretation |
| --- | --- |
| `scope`, `complete`, `truncated`, `skipped`, `externalImports` | Scan scope, status and boundaries. |
| `entries`, `functions`, `directCalls`, `unresolvedCalls` | Static totals. Synthetic entry nodes are counted separately from functions. |
| `files` | Relative paths, SHA-256 digests of original bytes, line counts, entry flags and per-file status. |
| `imports` | Importing file, normalized path and alias, resolved relative target if available, classification, include and cycle flags. |
| `symbols` | Definitions and synthetic nodes. Identify them within this snapshot by `id`. Keep the file and name together when searching across scans. |
| `fields` | Record fields with an `owner` symbol ID, field `name` without the keyword prefix, display `type` and token location. The owning symbol has kind `record`. Enum values are omitted. |
| `calls` | One record per indexed call site. `from` and a resolved `to` refer to symbol IDs. Dynamic, outside and unknown targets can have a null `to`. |
| `references` | Function values, macro sites and recognized application callbacks, including the role when available. |
| `diagnostics` | Error codes and locations. Project-wide issues can have a null file. |

Locations use one-based lines and UTF-8 byte columns, excluding the initial BOM. `byteLength` covers the token. Symbols also have an `endLine`. IDs are local to one snapshot. Exported metadata can reveal identifiers, paths and source fingerprints. Review it before sharing.

The index shares [syntax rules](../compiler/src/syntax.eva) with the compiler and uses a tolerant reader to preserve unaffected files. It tracks local bindings, imports, exports and statically visible calls. Higher-order calls may remain unresolved. Counts describe code locations. Execution order, actual branch choices and runtime frequencies require a trace.

Named [goal declarations](goals.md) appear with symbol kind `goal`.
Input and output columns and rule operators are local to the contract.
The index does not interpret them as calls to application functions.
Use `eva check` for type and domain diagnostics.

In the 5.0 preview, a named [handoff plan](evolution.md) has symbol kind
`evolution`. Run `eva inspect examples/continuity/main.eva --json` on Windows.
Find the exported symbol `dispatch`, then select `behavior.sites` whose `from`
matches its ID. The `current`, `candidate`, `preserve` and `handoff` operations
carry their declared tags in `detail` and have source locations. These sites
describe the contract. Call `evolve-check` on a session to learn which candidates pass.

The CLI and EvaView share a 64 MiB static index arena. Files, directories, imports, declarations, fields, uses, behavior sites and diagnostics allocate pages as needed. Source bytes and parser scratch space are reused between modules. A folder of small scripts can fit even when a single densely nested file cannot. Reader depth, path length, token length, available index memory and work budgets still apply. Check diagnostic codes and completeness before relying on a negative result. If memory runs out, narrow the folder or inspect an entry.

## Behavior sites

`eva inspect examples/appointments --json` and `EvaView --folder examples/appointments --project-json` add a `behavior` object to `evascript.project/v1`. Check both the project status and `behavior.truncated`. Behavior sites grow in the shared arena. A complete call index may coexist with an incomplete behavior table.

| Field | Meaning |
| --- | --- |
| `kind`, `kernelOperations` | `static` and a separate count of recognized low-level operators. |
| `sites[].from` | Symbol ID within this snapshot. Join to `symbols` for the file and owner. |
| `category`, `operation`, `detail` | Possible test, rejection, read, effect, result or unresolved action. Short comparisons may include names and integer bounds. |
| `line`, `column`, `byteLength` | Position and span of the responsible token in its source file. |
| `statement` | Optional verb and simple table name from a recognized literal SQLite write. Dynamic SQL may have no label. |

The reader recognizes systems syntax per file from an explicit `extern`, `include`, `embed`, `callback` or `thread-entry` form. An unshadowed low-level operator such as `m32` or `quot` in that file contributes to `kernelOperations`. An explicit host call has kind `external`, a declaration target and a `nativeCall` effect. Parameters can still be dynamic. A same-named local function remains a direct call. A file without those markers uses ordinary resolution even when a compiler invocation elsewhere selects a systems profile. The map neither links host libraries nor analyzes what they do.

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page effects --dump | Out-String
```

The filtered export is `evascript.behavior-map/v1` with `executed=false`. Check `indexComplete`. `reached` lists each symbol once in breadth-first order. A non-root row has `parent`, a source line `at` in its parent and `via` equal to `call`, `reference` or `callback`. Passing a function value creates a possible edge even when the recipient never calls it. `total` counts reachable sites before filtering. `selection` is one-based within `sites` or null. `recording` reports `absent`, `unavailable`, `partial` or `validated`. `selectedLine` carries the event count and first and last steps on a matching line when available. [Open the map](evaview.md#behavior-map) to explore them.

This is a navigation aid. It can miss indirect effects and include branches that cannot run together. Quoted arguments, full SQL text and bound values are omitted from the behavior table. Review identifiers, names, simple bounds, paths and any actual recording before sharing.

## Local measurements

On one Windows x64 machine, v2.1 and v2.2 opened the same v2.2 folders, alternating order. Each row has one warm-up and seven fresh hidden viewer processes. Times are medians in milliseconds. Opening ends after input idle, a matching caption and a synchronous message. Refresh measures synchronous F5 handling. Memory is peak working set at that point. The filesystem cache was warm. This excludes desktop composition and cold-boot time.

| Folder and initial view | v2.1 open | v2.2 open | v2.1 refresh | v2.2 refresh | v2.2 peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Calculator, structure | 38.62 | 38.01 | 10.44 | 10.27 | 30.84 |
| FluxDrop, structure | 40.94 | 42.43 | 8.97 | 9.21 | 30.92 |
| EvaView, structure | 75.43 | 73.78 | 44.38 | 43.40 | 31.57 |
| Booking, fields, case 2, `Quote.free` | — | 40.67 | — | 12.37 | 31.05 |

The [field view](records.md#following-a-field-in-evaview) uses the same static declarations. Its optional observations are loaded separately from `fields.json`. A project index export does not contain sample inputs or event values.

For an additional CLI comparison, a synchronous child process compiled each source to a Windows executable and ran it immediately. The table reports medians of seven pairs after one warm-up. The last column uses 15 separate launches of the unchanged executable after a warm-up. All launches include process creation, stdout capture and exit. Newly written executables showed higher and more variable launch times. These are end-to-end times on one machine, unsuitable for drawing conclusions about arithmetic throughput.

| Program | Compiler | Build ms | EXE bytes | Run after build ms | Repeated launch ms |
| --- | --- | ---: | ---: | ---: | ---: |
| `hello.eva` | 2.1 | 25.65 | 84,480 | 53.11 | 17.80 |
| `hello.eva` | 2.2 | 25.62 | 84,992 | 61.49 | 17.76 |
| `tail_sum.eva` | 2.1 | 26.93 | 83,456 | 65.49 | 17.88 |
| `tail_sum.eva` | 2.2 | 25.04 | 83,968 | 76.28 | 17.53 |
| `tests/aot/optimizer.eva` | 2.1 | 25.16 | 107,520 | 59.43 | 18.18 |
| `tests/aot/optimizer.eva` | 2.2 | 26.90 | 108,032 | 86.65 | 17.80 |
| `booking/main.eva` | 2.2 | 26.48 | 120,320 | 86.55 | 17.56 |

## 3.0 build and launch measurements

The [Windows harness](../tests/aot/startup.ps1) measures one warmup and 15
recorded rounds per case. It checks the output of every invocation. Each
compiler builds the same source to a fresh name, then that image runs once.
A separate measurement launches an unchanged binary from the warmup. New
processes include startup, output capture and exit. The filesystem cache was
warm. These measurements do not represent startup after a machine reboot.

| Entry | Compiler | EXE bytes | Build ms | First run ms | Repeat ms |
| --- | --- | ---: | ---: | ---: | ---: |
| `hello.eva` | 2.7 | 86,528 | 29.80 | 91.77 | 18.53 |
| `hello.eva` | 3.0 | 86,528 | 30.53 | 97.38 | 19.10 |
| `tail_sum.eva` | 2.7 | 86,016 | 30.04 | 120.60 | 19.01 |
| `tail_sum.eva` | 3.0 | 86,016 | 28.98 | 117.78 | 18.63 |
| Seven appointment quotes | 2.7 | 94,208 | 29.26 | 93.26 | 18.36 |
| Seven appointment quotes | 3.0 | 94,208 | 30.79 | 98.94 | 18.31 |

Times above are medians. Version order alternates. The [recorded samples](measurements/startup-v3.0.json)
include digests, sizes, nearest-rank P95 and outliers such as the 46.6 ms
`hello.eva` build. With 15 observations the nearest-rank P95 is the maximum.

The same harness launches the 3.0 viewer with each folder, waits for input
idle, checks its private hidden window caption and sends a synchronous
message. The refresh interval covers one F5 with a second synchronization.
The peak is the median process peak working set at open. This excludes
desktop composition. Each folder gets one warmup and 15 new processes.

| Folder | Open median / P95 ms | Refresh median / P95 ms | Peak MiB |
| --- | ---: | ---: | ---: |
| Calculator | 44.32 / 49.44 | 11.02 / 12.20 | 30.80 |
| FluxDrop | 44.69 / 48.90 | 9.47 / 11.23 | 30.88 |
| Appointments | 55.08 / 61.87 | 16.07 / 18.14 | 32.19 |
| Equipment loans | 45.99 / 48.73 | 11.20 / 12.98 | 32.06 |

```powershell
.\tests\aot\startup.ps1 -Compiler .\eva.exe -Viewer .\EvaView.exe -Reference .\prior.exe -Rounds 15 -OutputFile bin/startup.json
```

The reference compiler is optional. Use a fresh output file and the
matching 3.0 viewer. Results vary by machine and background activity.
[Runtime workloads](runtime.md) measure request, UI event and recording costs separately.

## Verification

The [independent test](../tests/aot/project.cjs) constructs a new booking project, compares both exports, exercises viewer navigation, checks a write-side-effect sentinel and exercises the 1,024-file boundary. An additional file must mark the scan as truncated while keeping the collected modules usable. The [window test](../tests/aot/project-files.ps1) also changes a source without changing its size or timestamp and adds a new file before a refresh.
