# Appointment studio

All records are synthetic. A standard booking needs at least 1,440 minutes of notice for free cancellation. A member needs 720. The minute immediately below the threshold still incurs the fee.

## From a request to its effects

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page rules --case 60
```

Follow the path to `minutes >= threshold`. Compare the two matching events at 719 and 720 minutes. Switch to `failures` for `:fee-required` and `effects` for `UPDATE slots`. These are [possible paths](../../docs/evaview.md#behavior-map). Check the transaction view for the recorded outcome.

The 3.1 service opts into [worker-local SQLite connections](../../docs/storage.md#worker-connections) and sets a 128-connection ceiling. Receipt, booking and seats are read from one snapshot. Rejections and duplicate receipts can return immediately. An actual change is re-evaluated under `BEGIN IMMEDIATE` before any seat moves. A writer in another process may have won in between. Schema 2, prior receipts and the cancellation thresholds remain compatible.

The [five-service comparison](../../docs/performance-v3.1.md) includes the unchanged 3.0 executable and a second 3.0 build that only raises the connection limit. The offline SDK ships EvaBench for inspecting the same data without running a server.

## Start with one booking

In the checkout or extracted SDK, run `.\EvaView.exe --folder examples/appointments`. Compare the two minute presets in **场景总览**. Follow the bottom cards to the button, the recorded decision, the database write and the independent check. Choose the call graph to find `free?`. The cards link separate, reproducible experiments using the same inputs. They do not monitor a running server.

| Selection | UI | Trace | Database | Audit |
| --- | --- | --- | --- | --- |
| `--case 0` | Keep R-01 | Step 980, 719 < 720 | 0 free in B, 2 events | 1439, unchanged |
| `--case 1` | Cancel R-01 | Step 1318, 720 ≥ 720 | 1 free in B, 3 events | 1441, intended |

```powershell
.\EvaView.exe --folder examples/appointments --graph journey --case 0 --step debug
.\EvaView.exe --folder examples/appointments --graph journey --case 1 --step data
```

## Use the desktop and real storage

On Windows x64 the extracted SDK already includes the app. From a source checkout, build once with `.\eva.exe run --tools tools/build-appointments.eva`. For a second build, specify a fresh directory with `-- bin/another-demo`.

```powershell
$open = '.\bin\v3.6.0-preview.1\appointments\OpenAppointments.exe'
& $open
```

1. Press **1** to book A, then **R** to repeat the request. Only one seat is used.
2. Press **2** to move to B, then **Left**, **3** to request cancellation at 719 minutes. The booking remains confirmed.
3. Close the window. Run `& $open --read-only`. The older service can still read R-01. It cannot write. Close the window.
4. Run `& $open`, then **Right**, **3**, **R**. At 720 minutes B reopens and the retry returns the original receipt. Reopening shows the cancelled booking and three events.

The native [launcher](../../tools/appointments/host.eva) starts its own loopback service on an OS-assigned port, waits for its startup message, and passes only the validated port to the Windows client. Closing the window ends the service. The database lives in `session-demo/appointments.db` beside the launcher. To begin again without deleting records, run `& $open --session second` and later `& $open --read-only second`. Use 1–32 ASCII letters, digits, hyphens or underscores. Pick a writable, trusted local folder. The example has no authentication, payment handling or remote access.

For noninteractive exercises, pipe `& $open --exercise example1 | Out-String` to capture the eight desktop states. This command requires a new session. `--probe example1` and `--probe-read-only example1` inspect an existing session without submitting an action. The standalone `Preview.exe` and `Preview.html` use in-memory data and have no service connection.

The [desktop check](../../tests/aot/desktop.cjs) starts two independent
sessions and follows the links in EvaView's two cancellation cards. It
compares each live HTTP result with the selected preview and the seat,
booking and event counts before and after the write. It also opens the
database with a separate reader and checks both final snapshots.

## Reproduce acceptance

Run the [reproduction tool](../../tools/recheck-appointments.eva) in this
trusted repository or the extracted SDK. Pick a new folder under `bin`.

```powershell
.\eva.exe run --tools tools/recheck-appointments.eva -- bin/review
```

The tool compares the package report, the two full minute grids, all
1,422 trace steps, the captured component graph, ten transaction records
and the linked overview against the supplied bytes. Both checks use the
same pinned rule. The rounding substitution is confined to `bin/review/rounding`.
The new database stays under `bin/review/transactions`. Each run uses
a fresh directory. `verified.json` is the final receipt and is absent if a
comparison fails. It has no release authority. A separate trusted checkout
is required for independent approval of someone else's change. The performance
and platform samples have their own [measurement](../../docs/runtime.md)
and [comparison](../../docs/targets.md) procedures.

To run individual steps, use the commands below.

Run from the repository or portable SDK root on Windows x64.

```powershell
$dir = "examples/appointments"
$pin = "4d3801100f2eaa54d3e01d68d2c3a4e8ce9e09c3f41b481bb89ff774e50a3df6"
$lock = "$dir/acceptance/approved.lock"
.\eva.exe audit verify $lock --pin $pin --root $dir --report "$dir/audit.json"
.\EvaView.exe --folder $dir --graph changes --case 1441
.\eva.exe audit replay $lock --pin $pin --root $dir --case 1439
```

The included pin is for this synthetic exercise. Independently review a real policy before pinning it. Case 1439 is the member at 719 minutes. Case 1441 is the same member at 720 minutes. The latter changes from a fee to free cancellation. The [controller](../../docs/audit.md) checks 2,882 cases across six batches. There are 720 intended changes, 2,162 unchanged and no unexpected results.

The [rounding regression](acceptance/rounding.eva) rounds notice up to a full hour. The integration test copies the project, substitutes it for the policy with the import rebased, compares 50 hourly checks with the full minute grid, finds all 59 errors, checks a larger 4,098-input scope, and reuses the same CLI and viewer for an unrelated metering project.

```powershell
node tests/aot/audit.cjs .\eva.exe .\EvaView.exe
```

## Shared local package

The desktop preview, HTTP quote endpoint and portable calculation all import the same policy. Build them offline from the [reviewed package lock](eva.lock). The compiler writes only to new paths.

```powershell
.\eva.exe package check "$dir/eva.lock" --root $dir
.\eva.exe package build "$dir/eva.lock" --root $dir --entry preview.eva --target windows -o Preview.exe
.\eva.exe package build "$dir/eva.lock" --root $dir --entry main.eva --target windows -o Cancellation.exe
.\eva.exe package build "$dir/eva.lock" --root $dir --entry quote.eva --target wasm -o Quote.wasm
.\EvaView.exe --folder $dir --graph packages --case 1
```

Run `Cancellation.exe` on loopback port 8793 and POST `{"minutes":720,"member":true}` to `/cancellation`. The quote endpoint is read-only. Use [the local package guide](../../docs/packages.md) for diagnostics, version rules and upgrade reports.

## Interactive preview

Open `EvaView --folder examples/appointments --graph components`. Click the red
cancellation button, then select the 719-minute preset and try again. Select
the tree or dirty-region tab to see the actual controls. Every click selects a
previously recorded frame, with no writes to the live service. See
[EvaUI](../../docs/evaui.md) for capture instructions and the standalone app.

For allocation, cancellation and timing, see the [runtime guide](../../docs/runtime.md)
and open `EvaView --folder examples/appointments --graph tasks`.

## Durable appointments

The stateful service uses the optional [SQLite adapter](../../docs/storage.md). Run each exercise in a new directory. The service creates `appointments.db` in its working directory. It is an unauthenticated loopback demonstration for synthetic records only.

```powershell
.\eva.exe package build "$dir/eva.lock" --root $dir --entry service.eva --target storage -o BookingService.exe
.\EvaView.exe --folder $dir --graph data --case 4
.\eva.exe run --tools --storage tools/appointment-log.eva -- bin/new-transaction-demo
node tests/aot/appointments.cjs .\eva.exe .\EvaView.exe
```

Start the service with `BookingService.exe 8794 0 60 4`. Run `AppointmentDesk.exe --port 8794` in another window to use it. Arguments for the service are the port, request limit, idle timeout in seconds and worker count. Inspect `GET /slots` and `GET /appointments/R-01`. Send each of these JSON objects as a separate `POST /appointments` request with content type `application/json`.

```json
{"key":"K-01","id":"R-01","action":"book","slot":"A"}
{"key":"K-02","id":"R-01","action":"reschedule","slot":"B"}
{"key":"K-03","id":"R-01","action":"cancel","minutes":720,"member":true}
```

The first successful response for each key is durable. Replay the same request to retrieve it without another debit. Reordering JSON fields leaves the request unchanged. Reusing the key for a different request returns HTTP 409. A cancellation with a fee returns `fee-required` and preserves the booking. The demo never collects payments. Build `previous.eva` as a read-only fallback to look up a booking with the version-one schema. The service version and the schema version are independent.

The checked-in data view is generated from an isolated database. It captures an injected failure between updating the booking and writing its receipt. Only the local exercise can request this fault. The integration test separately creates concurrent HTTP clients, restarts the server and compares the database bytes on both sides of a real fallback.

The [concurrency test](../../tests/aot/appointments.cjs) also sends 160 requests in pairs to two live services sharing a database. Across 16 races, each pair of contenders wins one seat in total. Each winner moves and cancels exactly once. The fixture interrupts a separate writer after changing slots and bookings inside a transaction. Reopening the service must recover all 48 events and receipts without keeping the pending booking.

The same test races two different requests with one idempotency key. One succeeds and the other must return `key-conflict`. Both services then read `GET /workspace/:id` while they take turns moving the winner 32 times. Each of the 64 reads must match a complete snapshot from before or after the concurrent move. A slot from one revision paired with a seat count from another fails the test.

A separate [desktop test](../../tests/aot/desktop.cjs) exercises two isolated launcher sessions and a lost response after commit.

[Linked report format](../../docs/contracts.md) · [Target comparison](../../docs/targets.md) · [Database limits](../../docs/storage.md)
