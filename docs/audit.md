# Auditing a change across modules

The Windows compiler ships the controller, the two measurement drivers and the report generator. No service, model, prompt, source history or deployment adapter is required. The [appointments example](../examples/appointments/README.md) includes synthetic data.

```powershell
$dir = "examples/appointments"
.\eva.exe audit seal acceptance/matrix.json --root $dir -o review.lock
# Independently review the scope, baseline, expected rules, adapters and lock.
# Copy the approval digest from the trusted reviewer, outside the work tree.
.\eva.exe audit check review.lock --pin $pin --root $dir -o measured.json
.\eva.exe audit verify review.lock --pin $pin --root $dir --report measured.json
.\eva.exe audit replay review.lock --pin $pin --root $dir --case 1441
```

Sealing creates a **candidate** scope. It grants no authority. Save the digest outside the candidate repository only after independent review. Never adopt a new pin just because a candidate supplies it. Keep a trusted compiler and review both the specification and the measurement adapters. Ordinary scripts and the compiler are native code. Process separation is an integrity check for this finite comparison, not a general sandbox for hostile binaries.

## Scope and evidence

- `evascript.matrix/v1` declares a name, a version, a disclosure policy, an ordered column list, one integer axis with a unit and boundaries, a vector of unique variants, the exact total, a batch size, editable modules and protected roles. See [matrix.json](../examples/appointments/acceptance/matrix.json). Optional display strings translate the heading, input columns and boolean results. A project without them uses the literal field names and values.
- The inclusive range must land exactly on the endpoint. Multiply its length by the number of variants. Global id zero is the first value and first variant. The variant index changes fastest. The controller suggests the previous integer, exact boundary and next integer. Out-of-scope suggestions never enter the approved domain automatically.
- Declare one each of `baseline`, `spec`, `oracle`, `adapter` and optionally several `shared` modules. Paths are portable lower-case relative paths. The adapter must expose an implementation from the first editable file. Up to 16 editable modules can import each other. The candidate cannot load arbitrary adjacent files or import a protected oracle. Modules outside this inventory cannot affect a measurement. The controller does not police unrelated edits elsewhere in the repository.
- The oracle exports a definition with unary baseline and rule functions. The rule returns `review/expect` or `review/question`. The adapter exports a definition containing the real function and a wrapper from an input vector to its call. Neither receives the other process's private code. Seal captures the normalized LF protected sources and the digest of each independent oracle batch. Check recomputes all batches and rereads the project before reporting.
- Batches contain 1 to 1,024 inputs, up to 64 batches and 32,768 inputs. Limits also apply to the JSON document (1 MiB and 65,536 nodes), protected source packet and execution budgets. The first limit reached stops the operation with incomplete evidence. Use small result shapes and partition larger suites into separately approved scopes. Empty, interrupted and partial runs never pass.
- Each row is `[id, kind, input, baseline, actual, expected, rule, question]`. With `redacted`, only id and kind remain visible. Scope, module names, digests and counts are still public. Use synthetic data when sharing. The lock contains protected source text. Do not put private examples or secrets into a published inventory.
- A complete run exits 0 only on pass. Mismatch exits 1, an unresolved question exits 2, incomplete evidence exits 3 and a blocked integrity check exits 4. A matching single-case replay exits 5 and never counts as acceptance. A successful seal exits 0 with `accepted:false`. New output files must not already exist.
- `verify` re-executes the approved project, compares the exact canonical report bytes, and preserves its verdict. A forged summary, mixed version, duplicate, missing or reordered batch fails. The recorded hash alone cannot authenticate a file.

## EvaView

Place the canonical report in the project root as `audit.json`. Open the folder and choose the application review tab. The changes page checks the indexed source locations, batch sequence, hashes, counts and visible classifications before displaying values. It handles every row, filters, paging, one case by id, result replay and source jumps. The three stage buttons reveal the recorded baseline, candidate and rule. Use the CLI replay command to actually execute an individual case. A folder is never executed automatically.

```powershell
.\EvaView.exe --folder examples/appointments --graph changes --page changed --case 1441
.\EvaView.exe --folder examples/appointments --graph changes --page failures --dump
```

The viewer is deliberately read-only. A local file can be entirely replaced, so run independent verification with a trusted pin before relying on it. The two earlier deployment demos have their own locked registries, local-only decision protocol and artifact checks. They still enforce their original scopes of 404 and 680. A workbench document cannot authorize either deployment.
