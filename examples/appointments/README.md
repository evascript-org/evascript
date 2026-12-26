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
