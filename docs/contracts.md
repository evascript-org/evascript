# Diagnostics, traces and linked reports

All checked-in interchange files use UTF-8 JSON. Check the complete schema
identifier first. Consumers should tolerate additional descriptive fields and
reject unknown versions, unknown commands or malformed navigation data. A
checksum can detect a disagreement between artifacts. A separate trusted
verifier and an independently held approval pin are required for acceptance.

## Dual-version timelines

See the [driver and evidence contract](timeline.md#driver-contract) for the Windows timeline commands, the execution report, the separately pinned snapshot and the viewer dump. [Observation files](timeline.md#observations) are read-only and cannot be used as execution or recovery evidence.

## Compiler diagnostics

`eva expand --json file.eva` returns an [expansion report](schemas/expand-v1.json)
on success. Source errors follow the failed check contract below. The
[macro guide](macros.md) gives the scope and offset conventions.

```text
eva check --json examples/appointments/quote.eva
eva check --json --linux examples/appointments/service.eva
```

The first command succeeds. The second fails at the import of `std/sqlite`.
The check resolves imports and generates the target in memory without running
the entry or writing the image. A completed source check writes a single
[`evascript.check/v1`](schemas/check-v1.json) object to stdout. Exit status 0
means `ok=true` and no diagnostics. Exit status 1 means `ok=false` with the
first error. Do not mix `--json` and `--stats`. A launch failure, invalid
command syntax before the JSON flag or resource exhaustion can leave no JSON.
Clients should treat an absent or malformed result as an incomplete check.

```json
{"schema":"evascript.check/v1","target":"linux","ok":false,"diagnostics":[{"code":"E_TARGET","severity":"error","path":"service.eva","line":5,"column":1,"byteLength":29,"message":"std/sqlite requires an explicit Windows --storage application","item":null}]}
```

The target is `windows`, `linux`, `wasm`, `web` or `android`. Paths below the entry
directory use forward slashes. An external file can be represented by its
basename. A command-level error may have a null path. Treat paths as display
data and resolve jumps against known index members only. Lines and columns
start at 1. **Columns and lengths use UTF-8 bytes** excluding the initial BOM.
A missing position or length is zero. An EOF error may have a column and
zero length. Spans can cover an entire call. Generated forms may only have a
line. `message` and the optional short `item` are for display. Do not parse
English wording or assume that an identifier contains no sensitive material.

| Code | Category |
| --- | --- |
| `E_SOURCE` | Unreadable, oversized or invalid UTF-8 source |
| `E_PARSE` | Delimiters, string escapes, numeric syntax or reader limit |
| `E_NAME` | Unknown or invalid binding |
| `E_MACRO` | Invalid definition, unsupported template operation or macro call |
| `E_MACRO_LIMIT` | Macro depth, invocation, node, work, token or display budget |
| `E_IMPORT` | Module, namespace, visibility or import cycle |
| `E_ARITY` | Statically known call with incorrect argument count |
| `E_TYPE` | Record, field or declared type constraint |
| `E_MATCH` | Pattern selection or missing alternative |
| `E_TARGET` | Incompatible platform or capability |
| `E_EVOLUTION` | Invalid evolution clause, input bound, callback signature or statically identified callback I/O |
| `E_CHECK` | Other compiler or option error |

`eva inspect --json` is a separate [static project index](project-index.md).
It accepts a folder or entry before `--json`. It can retain partial information,
including multiple errors and unresolved dynamic calls. `check` is the
authoritative compile test for one entry and target. The [behavior site table](project-index.md#behavior-sites)
and `evascript.behavior-map/v1` describe possible effects. Their `from` and
`parent` IDs are meaningful only inside the originating snapshot.

## Execution

The [standalone schema](schemas/trace-v1.json) describes
`evascript.trace/v1`. A source row holds a project-relative path and the
lowercase SHA-256 digest of the actual source bytes. A step is an ordered tuple
`[operation, label, preview, [path, line], depth, fields]`. The step cursor in
EvaView starts at 1. A source location, field label or value preview may recur
many times in one recording.

`call` increases depth before the row. `return` and `tail` name the current
frame and close it after the row. `arg`, `capture`, `global` and `let` append
bindings. `scope` removes its indicated number of bindings from that frame.
`branch` and `match` describe the selected outcome. `error` is terminal.
`truncated=true` means only a prefix is available. Schema validation is
necessary but insufficient. The [viewer validator](../examples/viewer/debug/check.eva)
also verifies lexical and call stack transitions, path membership, source
digests and line ranges. The [debugging guide](debug.md) lists limits and
masking behavior. Review each capture for private data before sharing.

## Link a new project

Opening a folder never runs its generators. A project without reports opens
in the static project view. A project can publish a read-only `journey.json`
using `std/insight`. The [appointment producer](../tools/journey.eva) is one
example. The viewer accepts only the following filenames and link kinds.

| Destination | File | Selection and consistency check |
| --- | --- | --- |
| Project | `eva.lock` and indexed sources | Match an exact `file.eva::function` and its declaration location. |
| Execution | `trace.json` | One-based step and digest of that step. |
| Data | `data.json` | Zero-based row in the insight records and its digest. |
| Changes | `audit.json` | Zero-based row after flattening batches in order and its digest. |
| Optional UI | `components.json` | Zero-based source frame, control and destination frame. Hash the ordered triple of source frame, traversed edge and destination frame. |
| Optional comparison | `counterexample.json` | Digest of the report containing the deliberate failure. The project producer checks its relation to the current audit. |

The `evascript.insight/v1` envelope contains `authority=false`, `body` and
`digest`. Generate it with `(insight/document body sha256)`. The body carries
`kind="journey"`, captions, one to five metrics, one to 32 uniquely keyed
records, source digests and a `hashes` map of file digests. Each record contains
a source, text summary, four comparison cards, four action cards, `links` and
`anchors`. An anchor hashes EvaScript's `json` representation of the selected
value, preserving field order. Whole-file hashes use the actual bytes. The
[shape validator](../examples/viewer/workbench/journey.eva) and
[navigation code](../examples/viewer/native/journey.eva) define all accepted
bounds. Unknown links never become file paths or executable commands.

Use `EvaView --folder examples/appointments --graph journey --case 0 --step debug --dump`
to inspect the selected execution in JSON. `--step` also accepts `components`,
`data`, `changes` and `calls` in this view. `--case` starts at zero here.
F5 reindexes a folder and revalidates the selected link. Opening another
folder starts with its own overview. A mismatched source, report or selected
row invalidates the jump.

Project captions are authored by that project. Neither an anchor nor a
well-formed report proves that those captions are truthful. To verify an
acceptance claim, run [the protected check](audit.md) and compare the result
with the report. Source navigation and execution evidence remain distinct.
