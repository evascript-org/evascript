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

## Retained drawing in a Windows desktop host

The trusted native host used by [EvaView](../examples/viewer/desktop.eva)
can keep a client-sized bitmap between messages. These helpers live in
[canvas.eva](../evaui/native/canvas.eva) and
[input.eva](../evaui/native/input.eva). They use one window on one UI thread.
They do not change the portable widget model or the supersampled PNG exporter.

Native x64 hosts use signed 64-bit words for integer literals, constants
and arithmetic. The compiler rejects out-of-range integer literals. Bitwise
operators and explicit `m32` / `s32` accesses still use 32-bit words.
Keep OS pointers in a local variable or use `m64` / `s64`. This rule does
not change ordinary script numbers or Wasm kernel arguments.

* Pass the physical client width and height and the logical layout width
  and height to `client-resize`. A return of 1 requires layout and a full
  repaint. A minimized window keeps its last frame. Check `client-live`
  before reusing pixels. If it is false, draw the entire view.
* Draw into the backing bitmap. Mark changed logical bounds with
  `client-dirty` or physical bounds with `client-invalidate`. The right
  and bottom edges are exclusive. Use `client-paint` for WM_PAINT, including
  expose events. An offscreen test can use `client-submit` with its own DC.
* Call `client-monitor-mode` before creating a window to request per-monitor
  DPI awareness. When handling [WM_DPICHANGED](https://learn.microsoft.com/en-us/windows/win32/hidpi/wm-dpichanged),
  set the layout scale with `client-monitor-scale` on wParam, use
  `client-monitor-rect` with the window and lParam, and remeasure the page.
* For a retained opaque bitmap, `(client-typography 1)` enables
  [DirectWrite](https://learn.microsoft.com/en-us/windows/win32/api/dwrite_2/nf-dwrite_2-idwritefactory2-createglyphrunanalysis)
  when the user's font smoothing setting allows it. Repeat on WM_SETTINGCHANGE.
  `caption` and `client-label` use the selected Windows font and GDI advances.
  `client-cells` takes explicit UTF-16 cell advances. The [text renderer](../evaui/native/ink.eva)
  caches grayscale glyph runs with their exact text, face, color and spacing.
  It keeps system drawing for complex shaping, unsupported glyphs and unavailable
  services. Use `(client-typography 0)` for system drawing throughout.
  Call `client-close` before deleting the cached fonts.
* Use `client-step` for uniform spacing. If a painted row starts at a logical
  y offset, use `(client-row-step y gap)` for scrolling, hit testing and row
  bounds. `(client-band x y width height color)` rounds both edges of a solid
  background using the same rule, including in a shifted clip. Given physical
  bounds, `client-scroll-y` moves the overlap and writes two 32-bit pixel
  coordinates for the exposed strip. A positive distance moves content up.
  Repaint that strip even if it spans the whole view. After a successful
  `client-clip`, pair any `client-shift` calls with one `client-unclip`.
  Drop cached image tiles before changing their source. Close the backing
  bitmap with `client-close` when the host exits.
* For a moving selection, call `client-minus old new out` and then
  `client-minus new old out` to get areas to clear and fill respectively.
  Each input has four signed 32-bit coordinates in the same units. Consume
  the first result before reusing the 64-byte output buffer. Each call
  returns a count of zero to four disjoint half-open rectangles.
  A host can apply `client-toggle` to these device rectangles with a
  fixed COLORREF mask. It uses a reversible XOR pattern on the retained
  bitmap. Repeat with identical bounds and mask to remove the highlight.
  Draw the base first and reapply the current selection on fresh pixels.
* When an opaque layer will cover the background, use `client-cover` with
  logical bounds to exclude its interior from background fills. On success
  call `client-unclip` before painting the layer itself.
* Select the same font for measuring, wrapping, hit testing and drawing.
  `client-text-width` and `client-text-fit` take a UTF-16 buffer and unit
  count. `client-text-hit` returns a position in the validated UTF-8 run.
  Cursor movement handles common combining marks, joined emoji and flag
  pairs. These helpers do not implement all Unicode segmentation rules.
* Keep a separate remainder for each scroll target when using
  `client-wheel`. For incremental layout, save progress and yield at
  `client-yield-due` using a deadline from `client-micros`. Resume in a
  later message to let input run first.

On Windows, [the surface test](../tests/aot/surface-host.eva) checks
transfers, clipping, text positions, wheel accumulation and GDI object
counts without opening a visible window. The viewer test runs it as well.

```powershell
.\eva.exe build --host tests/aot/surface-host.eva tests/aot/surface.eva -o bin/surface.exe
.\bin\surface.exe
```

### Large documents and input latency

[Native memory](../evaui/native/memory.eva) opts a trusted Windows x64
host into demand paging via `HOST-DEMAND-PAGED`. A virtual address
reservation can be much larger than private committed memory. Keep tagged
values in the normal GC heap. A host that keeps a second document arena
must explicitly call `client-document-grow` with the exclusive end before
writing it. Call `client-memory-idle` only when no callback can still
reference storage above the new retained end. Use `client-block` for
temporary external buffers, keep successful offsets in 64-bit locals and
release them with `client-release-block`. Preserve the original address
until release. Never put a raw pointer in a GC root.

For temporary parsers that need 32-bit offsets, save `client-stage-mark`,
use `client-stage-take bytes`, check for zero, copy any accepted data out
and call `client-stage-rewind mark` on every path. The optional staging
reservation does not overlap the retained document or the collector.
A nested rewind invalidates only its own tail. Test the failure path even
on hosts that usually have enough address space.

A managed-only desktop host can instead call `client-managed-begin` once
before collection and let `client-managed-idle` collect between messages.
This mode uses both halves of the address range for copying GC and rules
out a retained native document there. At each collection, keep all live
tagged values in roots. Native frames, tables and pools are not scanned.

After processing an input message and marking damage, call
`client-input-frame window msg wp` once. It lets a visible window service
pending paint during long wheel, left-button or middle-button drags.
Repaints can coalesce for 8 ms between events. Button release requests the
last pending update. This is a scheduling budget. A long event handler can
still miss it. Split indexing and layout into bounded slices and check
`client-yield-due` between slices.

### Native controls, files and pages

* [Growable storage](../evaui/native/memory.eva) keeps small records
  independent of the active document. Allocate a `client-vector stride`
  handle before the scratch mark. Call `client-vector-room v count`
  before adding an item. Failure preserves the previous allocation.
  Reacquire `client-vector-at v index` after growth. Indices are checked
  against capacity, so the host must track its live count. Use full-width
  offsets for heap storage. Free any owned children using `client-dispose`
  before calling `client-vector-close`.
  For records whose addresses must survive vector growth, create a
  `client-pool` before the same scratch mark. `client-pool-take pool bytes`
  returns an aligned, zeroed native offset or zero on failure. Keep offsets
  in 64-bit slots. Growing the pool leaves prior allocations in place.
  `client-pool-close pool` releases all of them together. A pool owns bytes,
  so close any resources referenced by those bytes first.
  A `client-table stride` allocates pages on demand. Use
  `client-table-at table index create` with a zero flag for lookup only.
  Pointers remain valid until `client-table-close table`. For navigation
  history, `client-stack-push stack data bytes` copies one record.
  `client-stack-top` is valid until pop or clear. Release referenced
  resources before dropping the record.
* [File selection](../evaui/native/folder.eva) exposes the Windows
  `IShellItemArray` directly. `client-many-open title` returns zero for
  cancellation, −1 on failure, or an owned collection. Check
  `client-many-count items` and each `client-many-path items index` for
  failure. Copy the paths before rewinding scratch space. Always call
  `client-many-close items` on the same thread before dispatching the
  files to a component that may require another COM apartment.
* The older [packed file input](../evaui/native/input.eva) requires the
  names to fit a single buffer. With
  `multi` set to 1, `pick-file-buffer` returns a scratch UTF-16 path or a
  directory followed by NUL-separated names and a second NUL. Cancellation
  returns 0 and dialog errors return −1. For a drop, get the file count
  with `DropQuery handle -1 0 0`, read each `dropped-file handle index`,
  and call `EndDrop handle` once. Validate each path before use.

* [Text controls](../evaui/native/multiline.eva) wrap Windows Rich Edit
  for plain text with IME, selection, undo and redo. Selection uses UTF-16
  offsets. Exchange document bytes as UTF-8 with LF and preserve any
  original newline or BOM policy separately.
* [Record search](../evaui/native/input.eva) reuses one UTF-16 prefix
  table for many independent UTF-8 records. Lowercase the query with
  `LowerWide`, set the first table entry to zero and call
  `kmp-table query table units 1 0`. Supply a table of four bytes per
  query unit, a zero-terminated query, and two extra UTF-16 scratch units
  for `input-contains-record`. The helper returns false on malformed
  input or insufficient space. Record boundaries always end a match.
* [Guarded saves](../evaui/native/save.eva) support create-only output
  and explicit revision checks. Capture a file with `save-revision` and
  a fresh `SAVE-STAMP-SIZE` buffer. A successful `save-guarded` returns
  1. Capture a new stamp before the next update. A returned -1 indicates
  a conflict and 0 indicates a lock, I/O error or unsupported target.
  Preserve the user's draft on either failure. Hosts remain responsible
  for allowed locations, extensions, size limits and user consent.
* [Pictures](../evaui/native/picture.eva) take a bounded PNG or JPEG
  byte range and a caller-selected pixel budget. Delete the returned
  HBITMAP once it is deselected. [Paragraphs](../evaui/native/paragraph.eva)
  provide layout helpers and [glyphs](../evaui/native/glyph.eva) provide
  coverage masks for text export.
* [Printing](../evaui/native/print.eva) separates the system dialog from
  starting a print job. Open the dialog only on request. Check for
  cancellation and render the selected page range to a bitmap. Use
  `paper-begin`, `paper-sheet` and `paper-end`, aborting on any failure.
  Release the dialog resources with `paper-close`.
