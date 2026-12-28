# EvaUI components, keyboard and preview

The same retained layout, reducer, keyboard handlers and paint commands run on
Windows, WebAssembly and the [Android native target](android-native.md).
The optional preview harness uses the same implementation.
The [appointment page](../examples/appointments/page.eva) is the full example.

## Run and inspect

```powershell
.\eva.exe run --tools tools/build.eva -- examples/appointments/preview.eva bin/Appointments
.\bin\Appointments.exe
.\EvaView.exe --folder examples/appointments --graph components
.\EvaView.exe --folder examples/appointments --graph components --case 1 --step actions.cancel --page dirty
```

In the standalone preview, use **1** to book A, **2** to move to B, **Left**
to select 719 minutes, and **3** to attempt cancellation. Use **Right** then
**3** for the 720-minute path. **R** repeats the last successful request and
**Escape** resets the in-memory exercise. Tab and Shift+Tab move focus past
disabled or hidden controls. Enter or Space activates the focused button.
There is no HTTP or database import in this executable.

EvaView opens a recorded appointment in B. Press the cancellation button
directly or select the one-minute-short preset first. The right panel shows
the before and after values, the control hierarchy and actual dirty regions.
Only the records in the saved graph can be followed. The preview is a finite
replay. Opening a directory cannot authorize writing a booking, executing
a project or submitting a request.

## Contract

* `std/ui` keeps grid, row, column, panel, label, button and metric. A zero
  track shares remaining space. Every leaf requires a unique, nonempty ID.
  `component scope render` invokes the renderer with its stable scope.
  Create each public child ID with `part scope name`. Changing a component's
  position preserves these IDs. Reusing a scope in the same tree is an error.
* `limit child minWidth minHeight maxWidth maxHeight` constrains the allocated
  cell. A maximum of zero leaves that dimension uncapped. A smaller maximum
  centers the child. An unsatisfied minimum fails during mount.
* `keyboard window ids` registers the order explicitly. IDs must name distinct
  buttons. Optional `:initialFocus` on the application must be in this order.
  A shortcut mapping to `[:click "control.id"]` goes through the same
  disable/visibility checks as a real click. Plain action strings remain valid.
  The focus bit is 256 in the shared paint command.
* `application schema state view update bind` constructs a reusable application
  value for a harness. Keep a literal map with `:view`, `:update`, `:bind` and
  `:state` as the final expression in a GUI entry so the compiler selects the
  appropriate host. Bindings map control IDs to incremental visual patches.
* `--draw` on a Windows application replays subsequent key names offscreen and
  prints the IDs actually redrawn by GDI. The renderer combines disjoint dirty
  rectangles into a [region](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/nf-wingdi-combinergn)
  and [clips](https://learn.microsoft.com/en-us/windows/win32/api/wingdi/nf-wingdi-selectcliprgn)
  the backing canvas. A metric or a previous focus target can require an
  extra paint even when the business value is unchanged.

## Single-line input and recovery

Place `(ui/input "draft" "Write a task" 17)` in a layout. The arguments
are the control ID, hint and font size. On Android, the system editor
sends `[:input "draft" "Buy milk"]` to `update`. Return the current value
in `:nodes`, for example `{"draft" {:text "Buy milk"}}`. The editor
follows this value even if the reducer normalizes or rejects an edit.
Check for a vector event before indexing it if the app also uses string actions.

To recover confirmed data, add a top-level `:checkpoint` to the result
of `bind`. Keep draft text separate. Use an empty string for an empty
store and a versioned string for saved content. The application handles
`[:restore savedText]` and validates the complete record before replacing
its state. Omitting the field or returning `nil` leaves storage alone.
The [Pocket model](../examples/pocket/model.eva) shows the two event paths.

Android supplies the interactive editor and file store. A headless
preview or custom Wasm host can replay these events explicitly. The
stock Windows window and exported HTML page do not provide this editor
or a checkpoint store. See the [ABI and limits](android-native.md).

## Explicit capture

```powershell
.\eva.exe run --tools tests/aot/preview.eva
.\eva.exe run --tools tools/component-log.eva -- bin/new-components.json
node tests/aot/components.cjs .\eva.exe .\EvaView.exe
```

Run a reviewed harness only. It has `--tools` access outside the preview.
`std/ui/preview` runs callbacks with effects disabled. Mixing the recorder with
HTTP, storage, other worker groups, custom hosts or live tracing is rejected.
Do not include real customer data in fixtures, copied text or saved evidence.

* `fixture app state` injects synthetic input. `replay app actions` returns a
  mounted frame and one frame per action. Use a button ID to click, `[:key "Tab"]`
  for a key, `:tick` for a timer, `[:input "draft" "Buy milk"]` for a complete
  replacement or `[:restore savedText]` for an opted-in application.
  A frame includes state, focus, ordered tree, dirty indices, handled flag,
  binding and event count. An application may handle an edit without changing
  its bound text. An edit to a disabled or hidden field is ignored.
  The [edit and recovery example](../tests/aot/android-edit-preview.eva)
  checks these cases. A replay allows 256 events and at most 65,536 control
  observations.
* `explore app paths cap` follows enabled buttons in breadth-first order.
  Supply seed paths and a state limit of 1 to 256. Use finite fixture data.
  Unbounded counters or generated IDs can exceed the cap and stop capture.
  An edge is `[buttonIndex targetFrame dirtyIndices]`. The sample stores
  selected summary fields and the paint commands for 28 states and 133 edges.
  Each command contains ID, kind, parent, x, y, width, height, text, foreground,
  background, size, radius, flags, action and inset in that order.
* `reload old current next` returns a preserved application only if the
  nonempty schema tag and initial field shapes agree. Otherwise the
  result is `{:status :rebuild :app nil ...}`. Bump the schema for semantic
  changes that types cannot express. EvaView compares the recorded state
  contract and key on F5 and asks for an explicit rebuild on mismatch.
  It never runs the producer itself. Generate a fresh report externally
  and replace the project's components.json when ready.

The standard test compares **every** saved transition to direct WASM clicks.
It also compares real Win32 messages, keyboard replay, field changes and
the calculator's clipped draw list. The optional
`node tests/aot/preview-browser.cjs bin/check` test uses an installed Playwright
package and one default Headless Shell process with two offline contexts.
It compares the browser's copy output, change count and event count to Windows.
No browser dependency is needed to build or launch a desktop program.
