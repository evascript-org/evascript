# Exploring an EvaScript project

EvaView 2.1 and `eva inspect` use the same [read-only index](../compiler/src/index.eva) on Windows x64. Opening a project reads source locally. It never evaluates top-level forms, launches the application or loads its host extensions. There is no registration step or model service.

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

A **folder** scan considers all eligible `.eva` sources, including independent entry points. An **entry** scan starts at one file and follows its local dependencies within the file's directory tree. Both modes leave standard modules and paths outside the root as boundary nodes. Folder discovery skips reparse points, dot directories and folders named `bin`, `dist`, `target` or `node_modules`.

The CLI writes an `evascript.project/v1` object. Check its status before drawing conclusions. A partial index is still useful for navigation. The CLI exits with status 1 for an incomplete scan. `complete` means the selected scope was indexed without scan diagnostics or truncation. It does not certify that the program builds or that every dynamic target can be determined. Use `eva check` for compilation checks.

| Field | Interpretation |
| --- | --- |
| `scope`, `complete`, `truncated`, `skipped`, `externalImports` | Scan scope, status and boundaries. |
| `entries`, `functions`, `directCalls`, `unresolvedCalls` | Static totals. Synthetic entry nodes are counted separately from functions. |
| `files` | Relative paths, SHA-256 digests of original bytes, line counts, entry flags and per-file status. |
| `imports` | Importing file, normalized path and alias, resolved relative target if available, classification, include and cycle flags. |
| `symbols` | Definitions and synthetic nodes. Identify them within this snapshot by `id`. Keep the file and name together when searching across scans. |
| `calls` | One record per indexed call site. `from` and a resolved `to` refer to symbol IDs. Dynamic, outside and unknown targets can have a null `to`. |
| `references` | Function values and recognized application callbacks, including the callback role when available. |
| `diagnostics` | Error codes and locations. Project-wide issues can have a null file. |

Locations use one-based lines and UTF-8 byte columns, excluding the initial BOM. `byteLength` covers the token. Symbols also have an `endLine`. IDs are local to one snapshot. Exported metadata can reveal identifiers, paths and source fingerprints. Review it before sharing.

The index shares [syntax rules](../compiler/src/syntax.eva) with the compiler and uses a tolerant reader to preserve unaffected files. It tracks local bindings, imports, exports and statically visible calls. Higher-order calls may remain unresolved. Counts describe code locations. Execution order, actual branch choices and runtime frequencies require a trace.

The scan is bounded by 1,024 files, 4,096 directories, 48 directory levels, 512 KiB and 32,000 lines per source, 16 MiB of total source, 8,192 imports, 24,576 symbols, 98,304 uses and 2,048 diagnostics. Reader depth, string storage and work budgets can stop analysis earlier. Narrow the folder or inspect an entry to focus a large project.

## Local measurements

On one Windows x64 machine, each project had one warm-up followed by seven fresh, hidden native viewer processes. The table shows medians. Opening starts at process launch and ends after the window is idle, has the expected project caption and handles a synchronous message. Refresh measures a synchronous F5 key message in the project view. The memory column reports the process peak working set at that point. The filesystem cache was warm and other tests were running. These figures exclude desktop composition and are not cold-boot measurements.

| Folder | Files | Open (ms) | Full refresh (ms) | Peak working set (MiB) |
| --- | ---: | ---: | ---: | ---: |
| Calculator | 7 | 38.89 | 10.40 | 30.67 |
| FluxDrop | 4 | 40.87 | 9.29 | 30.75 |
| EvaView | 57 | 70.41 | 41.63 | 31.34 |

## Verification

The [independent test](../tests/aot/project.cjs) constructs a new booking project, compares both exports, exercises viewer navigation, checks a write-side-effect sentinel and exercises the 1,024-file boundary. An additional file must mark the scan as truncated while keeping the collected modules usable. The [window test](../tests/aot/project-files.ps1) also changes a source without changing its size or timestamp and adds a new file before a refresh.
