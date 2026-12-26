# Appointment studio

All records are synthetic. A standard booking needs at least 1,440 minutes of notice for free cancellation. A member needs 720. The minute immediately below the threshold still incurs the fee.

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
.\eva.exe package build "$dir/eva.lock" --root $dir --entry service.eva --target storage -o Appointments.exe
.\EvaView.exe --folder $dir --graph data --case 4
.\eva.exe run --tools --storage tools/appointment-log.eva -- bin/new-transaction-demo
node tests/aot/appointments.cjs .\eva.exe .\EvaView.exe
```

Start the service with `Appointments.exe 8794 0 60 4`. Arguments are the port, request limit, idle timeout in seconds and worker count. Inspect `GET /slots` and `GET /appointments/R-01`. Send each of these JSON objects as a separate `POST /appointments` request with content type `application/json`.

```json
{"key":"K-01","id":"R-01","action":"book","slot":"A"}
{"key":"K-02","id":"R-01","action":"reschedule","slot":"B"}
{"key":"K-03","id":"R-01","action":"cancel","minutes":720,"member":true}
```

The first successful response for each key is durable. Replay the same request to retrieve it without another debit. Changing the payload with the same key returns HTTP 409. A cancellation with a fee returns `fee-required` and preserves the booking. The demo never collects payments. Build `previous.eva` as a read-only fallback to look up a booking with the version-one schema. The service version and the schema version are independent.

The checked-in data view is generated from an isolated database. It captures an injected failure between updating the booking and writing its receipt. Only the local exercise can request this fault. The integration test separately creates concurrent HTTP clients, restarts the server and compares the database bytes on both sides of a real fallback.
