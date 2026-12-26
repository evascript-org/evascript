# Visual debugging in EvaScript

To inspect an existing capture, run `.\EvaView.exe --folder examples/appointments --graph journey --case 0 --step debug`. The linked view opens step 980 of the saved recording. Use the bottom row to move to the matching UI action, transaction or independent rule. See [linked reports](contracts.md).

[Booking walkthrough in Chinese](../examples/booking/README.md) · [Language tour](tour.md) · [Record fields](records.md) · [EvaView](evaview.md)

## Stop a running program

Build [eva.exe](../README.md#build-on-windows-x64) and EvaView on Windows x64. Keep both applications from the same build in one directory. Run the following commands from the project root.

```powershell
.\eva.exe run --tools tools/build-viewer.eva
.\eva.exe debug --at policy.eva:15 examples/booking/main.eva
```

This compiles and **executes** the selected script. Use a project you trust and synthetic data. The first window opens when the program reaches its first stop. Omit `--at` to stop before the first application expression. The [entry point](../examples/booking/main.eva) and [policy](../examples/booking/policy.eva) contain no recording calls.

The first member has 719 minutes left. The comparison against 720 is false. Press **→** once and observe the new local `free = false`. Press **←** to see the same frame before the binding. Move to the latest step and choose **继续执行**. The second member has 720 minutes left. The same comparison now yields true. Clear the stop with **F9**, then continue. The third request contains an explicit null. It fails while decoding, before the policy decides whether to waive the fee.

### What the controls do

| Control | At the latest live step | In the recorded history |
| --- | --- | --- |
| → or F11 | Request one more event | Move forward without running code |
| ← | Inspect the preceding event while the process stays paused | Move back one event |
| Home / End | Navigate to the first or last captured step | Same |
| Page Up / Page Down | Move within captured steps | Move by eight steps |
| Space | Play one event at a time or pause playback | Play recorded events |
| F9 or timeline dot | Toggle a stop on the selected event location | Toggle a playback stop at the selected step |
| F10 | Continue past a call, keeping its events available | Skip over the call in the timeline |
| 下个判断 | Continue to a decision, rejection or termination | Seek the next recorded decision |
| F12 / Ctrl+5 | Open the corresponding source line and return | Same |
| F5 | Recheck the project and the current recording | Same |

A live stop follows the event kind and relative file and line. Named events also match the label. Calculation labels can contain varying operands, so their operands do not participate in matching. Multiple calculations on one line may hit the same stop. The initial `--at` stops on the first event at that line. An out-of-range line is rejected. If a valid line emits no event, the result indicates that the stop was missed.

The process waits for commands over two anonymous pipes. The viewer sends a stepping mode and an optional index into the captured prefix. It cannot evaluate a new expression or edit a variable in that process. A live session opens no listening socket and writes no trace file. The script's normal console output and exit code stay visible in the original terminal. Closing the window while paused stops that debug run. Continuing lets it run to the next stop or completion. Rewinding the display cannot undo past output or other effects.

## Compare two recorded cases

```powershell
.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1
.\EvaView.exe --folder examples/booking --graph debug --page failures --case 7 --step 3
.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 31 --dump | Out-String
```

These commands read the [synthetic cases](../examples/booking/fields.json) without executing the project. Case and step numbers start at one. The case recording starts at `cancel`, so step numbers differ from a live session that includes the entry script and JSON operations.

- Select case 1 and click **设为对照**, then use **↓** for case 2. At step 24, `minutes` changes from 719 to 720 and `free` from false to true. Step 31 writes the output field. Its link opens the field view.
- The viewer aligns a common prefix by operation, source location, stack depth and label, ignoring varying operands in calculations. A changed decision or unmatched event ends that alignment. The viewer reports the split instead of pairing later variables by name.
- Case 7 sends text where the decoder expects an integer. It returns an error in five steps. Case 10 reaches the cancellation policy and is rejected after decoding.
- Click a variable to find its binding. Use the stack arrows to inspect a caller. A return still shows the returning frame. The next step uses its caller. Leaving a lexical scope removes inner bindings and restores any shadowed names.
- `--dump` emits `evascript.debug-view/v1` with the selected event, adjacent events, stack, variables, comparison and navigation targets. The canvas and the dump use the same [model](../examples/viewer/debug/model.eva).

## Record a different script

```text
eva debug [--root directory] [--at relative-path.eva:line] file.eva [-- arguments...]
eva trace [--root directory] file.eva -o recording.json [-- arguments...]
```

The default root is the directory containing the entry point. Use `--root` to include imports from a parent directory. Use forward slashes and the recorded path spelling for `--at`. Put program arguments after `--`. Both commands support single-threaded console programs on Windows. They do not enable disk tools, GUI hosts, HTTP servers or worker pools. They use a temporary native executable. Regular builds without tracing have no step probes.

For an offline run on a separate copy of the sample, choose an unused folder name.

```powershell
Copy-Item -LiteralPath examples/booking -Destination booking-demo -Recurse
.\eva.exe trace booking-demo/main.eva -o booking-demo/trace.json
.\EvaView.exe --folder booking-demo --graph debug
```

The output file must be new. In the debug tab, a project-root `trace.json` takes precedence over the cases in `fields.json`. Keep single recordings outside that folder when comparing saved cases. An invalid or stale file produces a diagnostic. EvaView never silently replaces a rejected recording with a different one.

## Record an expression from EvaScript

```eva
(fn quote-free [minutes member]
  (let [threshold (if member 720 1440)]
    (>= minutes threshold)))

(let [run (trace (quote-free 719 true))]
  (print (get run :value))
  (print (get run :steps)))
```

`trace` evaluates the expression once and returns a map with `:value`, `:events`, `:steps` and `:truncated`. The first two preserve the result and the field observations available through `explain`. Nested recording scopes keep their own observations. A scope ends normally for a returned `Err`. A fatal runtime error stops the program before it can return a map. Scoped recording works in native and WebAssembly builds. The booking [report generator](../examples/booking/report.eva) uses this form to collect one timeline per input. Labels and examples still come from the project.

The [compiler](../compiler/src/trace.eva) inserts probes after type checking. The [runtime](../runtime/trace.eva) observes calls, actual arguments, captured bindings, globals, local scopes, primitive results, conditions, attempted patterns, short circuits, record access, variants, returns and tail calls. An untaken expression produces no evaluation. The timeline records source-level events. It does not include a separate row for every literal, machine instruction or internal standard-library operation.

Field dependencies follow observed reads through lexical slots, call arguments, captured environments and record construction. Two equal values alone do not establish a connection. Unexecuted paths, opaque library operations, external state and arbitrary container transformations can have other influences. The recorded links describe this execution. They cannot prove a policy correct for untested inputs.

## Recording contract and limits

A CLI recording is UTF-8 JSON with `schema` equal to `evascript.trace/v1`, a `sources` array of `{path, sha256}`, a boolean `truncated` and an ordered `steps` array. The compiler hashes the exact source bytes it parses. Each step is a six-element array.

```json
["eval", "719 >= 720", "false", ["policy.eva", 15], 3, ["Booking.minutes", "Booking.member"]]
```

These are the operation, label, preview, relative source path and one-based line, call depth and observed field names. The viewer checks source digests, file membership, line ranges, event shapes and stack transitions before displaying data. A saved run can be edited. These checks establish source consistency. They cannot establish authorship or authenticity.

- The CLI accepts up to 128 project source files with relative paths of at most 256 bytes. The viewer also requires a complete [project index](project-index.md).
- An execution keeps up to 2,048 steps, 128 nested calls, 12 contributing field names per event and a 256 KiB standalone recording. The independent field log retains up to 512 observations. The [multi-case field format](records.md#recording-a-trusted-project) has tighter limits.
- At a capture limit the live viewer pauses and offers to finish without recording further steps. A truncated standalone run shows only the captured prefix. A scoped `trace` returns the actual expression result even after recording stops.
- The CLI can preserve the failing site and active frame for instrumented runtime errors. The original diagnostic goes to the terminal. Errors before execution, process termination and resource exhaustion may leave no recording.
- Large values are summarized. Common sensitive labels and some subsequent aliases are masked in previews. Other strings, paths, application output and the original data in a scoped report may still contain private information. Inspect recordings and dumps before sharing them.

[Cross-target tests](../tests/aot/trace.eva) cover recursion, closure capture, equal-valued fields and a deliberate rounding error. The [integration tests](../tests/aot/trace.cjs) exercise live controls, saved cases, the calculator reducer, a new multi-directory project, bad input and stale files.
