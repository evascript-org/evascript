# Compare two executions on one timeline

[简体中文](timeline.zh-CN.md) · [EvaView](evaview.md) · [Migration](migration.md)

## Read the example

Verify the ZIP against an independent digest, extract it and double-click **OpenReplay.exe** on Windows x64. It checks its sibling viewer and a fixed record against embedded digests. It then opens step 14 in the native viewer, without starting the compiler, a server or the application.

Both versions replay the same successful receipt for P1 at step 14. A has five committed events, B has seven. Follow **上一关键步** to step 6. P3 gets a full-slot refusal on A and a booking on B. Return to step 4. A requires a fee to cancel with 719 minutes of notice. B accepts the cancellation, freeing slot A. **静态定义** shows `notice` in both source trees and the comparison in `free?`. A uses 720 and B uses 719. Both use `>=`.

- The first equal input at step 1 is a navigation hint. Check the request key and the receipt to establish a connection.
- A key step starts a state divergence or has a response difference and a state change on at least one side. Use the arrow keys for adjacent steps. Click the first response or state difference to jump to it.
- Click a field for the entire JSON value. Scroll through the text and press Esc to return. `∅` denotes absence. `null`, `false`, `""` and `"null"` are distinct. `["x.y"]` addresses a literal key, `x.y` a nested one. Large subtrees collapse into readable values.
- The receipt is the answer to that request. Before and after are stored states. A source link is a possible static call, with `branchTrace:false`. Use [debugging](debug.md) for execution traces.

Run these commands from an extracted SDK. The pin in the package is useful after independently verifying the archive. Keep a separate trusted copy for later verification. Someone who can rewrite both a file and its pin can substitute another record.

```powershell
$base = 'examples/timeline'
$record = "$base/719.record.json"
$pin = (Get-Content "$base/719.sha256" -Raw).Trim()
.\eva.exe timeline verify $record --pin $pin
.\EvaView.exe --timeline $record --pin $pin --project "$base/booking" --step 4 --definition 'free?'
.\EvaView.exe --timeline $record --step 14 --field 'receipts.k03[0]' --dump | Out-String
.\OpenReplay.exe --dump | Out-String
```

A viewer can read an unpinned record without source links. A supplied pin that fails to match blocks opening. Pass the plan directory with `--project` to match the source files. Missing, changed or unindexable files disable source navigation while the original data remains available. Use `--page summary|response|before|after|source`, `--step 0..N` and optionally `--definition name` or `--field path`. The default step is the last one. A positional `.json` path can be detected automatically. Use `--timeline` explicitly for other extensions. `--dump` describes one selection as `evaview.timeline/v1`. The viewer never runs an entry point.

## Compare records from different builds

On Windows, use trusted pins for **both** complete execution records. Save the
SHA-256 values at the time of each run and keep them separately. For example,
if the old SDK and the new one each produced a 719-minute record, run this
command with the 4.0 compiler.

```powershell
.\eva.exe timeline compare old.json --pin $oldDigest --against new.json --against-pin $newDigest
```

The command rechecks both records, the initial state and the ordered input
stream. It compares old A with new A and old B with new B. A successful
comparison exits with 0 even when behavior changed. Check `equal` in the JSON
to gate a build. Errors such as `PIN_MISMATCH` or `INPUT_MISMATCH` exit with
3. All comparisons are read-only with `driverCalls: 0`.

Each side reports independent response and state counts, first differences
and equality at the last step. An equal final state can follow different
earlier states. `sameId`, `sameProgram`, `sameCompiler` and `sameBuild` track
provenance separately. A path lists literal keys and numeric array indices.
The first differing leaf follows left key order, then right-only keys.
An empty path refers to the whole value. `present: false` means missing,
distinct from a present JSON null. Values over 256 encoded JSON bytes and
keys over 120 UTF-8 bytes are shown by digest. The output can contain
application data. These are observed differences, without causal inference.

For an end-to-end check, `node tests/aot/version-replay.cjs ./eva.exe` runs
local examples including reconvergence. Add `--previous <trusted-exe>
--previous-sha256 <digest> --evidence <fresh-directory>` to **execute** the
same three booking plans with both Windows compilers and check every
snapshot. Use an earlier trusted compiler supporting timeline v1. The
old compiler must differ from the new one. A read-only comparison never
authorizes restoring a snapshot under another compiler.

## Run and resume

These operations compile trusted code. Use a fresh output name each time. A checkout contains the input plans and sources. Building the [offline SDK](migration.md) generates the record, its digest, the full A6 snapshot and the launcher.

```powershell
.\eva.exe timeline resume "$base/booking/719.json" --record $record --pin $pin --side A --step 6 --snapshot "$base/719.A6.json" -o resumed-A6.json
.\eva.exe timeline run "$base/booking/718.json" -o run-718.json
.\eva.exe timeline run "$base/booking/719.json" -o run-719.json
.\eva.exe timeline run "$base/booking/720.json" -o run-720.json
```

The 718 and 720 plans have no differences. With 719 the responses differ at steps 4 through 7 and states at 4 through 14. Restoring A6 returns the anchor and eight recomputed transitions. Changing only `--side` to B rejects the snapshot with `VERSION_MISMATCH` and zero driver calls.

For a smaller [counter](../examples/timeline/counter/plan.json), step 1 adds 3 to 8. Both respond `accepted` but A reaches 11 and B stops at 10. Step 2 reads the value and clears the state. Only the response differs now.

```powershell
$run = .\eva.exe timeline run examples/timeline/counter/plan.json -o counter.json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Counter run failed' }
.\EvaView.exe --timeline counter.json --pin $run.sha256 --project examples/timeline/counter --step 1
$doc = Get-Content counter.json -Raw -Encoding UTF8 | ConvertFrom-Json
$point = $doc.B[1] | ConvertTo-Json -Depth 64 -Compress
[IO.File]::WriteAllText("$PWD/point.json", $point, [Text.UTF8Encoding]::new($false))
.\eva.exe timeline resume examples/timeline/counter/plan.json --record counter.json --pin $run.sha256 --side B --step 1 --snapshot point.json -o counter-tail.json
```

## Driver contract

Both entries export a deterministic `step` that takes the previous JSON state and one request, returning `[next-state response]`. Object keys in the next invocation are strings. Supply external events, time or randomness as data. Keep side effects outside these adapters. Only use trusted code, even with restricted imports, execution budgets and separate worker processes.

```eva
(fn step [state request]
  [(+ state request) "accepted"])
(export step)
```

```json
{
  "schema": "evascript.timeline-plan/v1",
  "initial": 8,
  "count": 1,
  "inputs": [{"step": 1, "request": 3}],
  "A": {"id": "original", "entry": "a.eva", "files": ["a.eva"]},
  "B": {"id": "limited", "entry": "b.eva", "files": ["b.eva"]}
}
```

| Boundary | Contract |
| --- | --- |
| Host | The CLI controller, launcher and native timeline viewer require Windows x64. Existing Linux and Wasm build targets remain available. |
| Inputs | 0–512 consecutive requests starting at 1, plus the initial state at 0. |
| Files | List 1–32 source files per side, including the entry and every local dependency. Each is at most 1 MiB. Use relative `.eva` paths of 5–200 ASCII characters with letters, digits, `-_.` and `/` separators. No leading or trailing dots per component. `timeline-root.eva` is reserved. |
| Version IDs | Display labels of 1–80 Unicode characters, including Chinese. Pure ASCII spaces, control characters and directional overrides are rejected. No path lookup uses an ID. |
| JSON | At most 4 MiB per timeline file, 262,144 values, 64 levels and 4,096 keys per object. Both full histories must fit in one report. Ordinary `std/json` retains 1 MiB and 65,536 values. Worker execution and memory limits also apply. |
| Exit | `evascript.timeline-result/v1` and status 0 on success, status 3 for a blocked or incomplete operation. Validation failures have `driverCalls:0`. Unknown partial execution uses `null`. Oversized outputs may be detected after execution. |

Each side and its generated adapter, file names and framing must fit a 4 MiB compiler packet. The worker compilation and execution deadlines are 10 seconds each. Source navigation has additional index budgets, including 512 KiB per file, 2 MiB total, 512 functions and 8,192 use sites. A record remains readable when the source exceeds the index limits.

## Verification and identity

1. `run` records `evascript.timeline/v1` with `mode=executed`, `programs`, `initial`, `inputs`, `count`, `A`, `B` and `diff`. Each side starts with a synthetic initial point followed by actual transitions. Independent `responseChanged` and `stateChanged` flags compare the two versions at the same index. Preserve the exact original bytes and save the SHA-256 independently. Records can contain private project data.
2. `verify` checks the raw byte pin and validates the manifest, ordered input, every point and derived flags without compiling or running project code. It reports `mode=recorded`. This ensures consistency with the trusted record. It cannot establish who created the original or whether the business rule was desirable.
3. `resume` compares both source closures and compiler, the initial value, the full input sequence, the requested side and step, and a full point including its `source`. It also rebuilds the selected image and checks its byte digest before launching. The suffix must match the stored points. `evascript.timeline-resume/v1` includes the anchor and has `mode=resumed`, or `verified-end` with no driver call at the final step. Use the original execution record for any subsequent restore.
4. `source` binds the version label, side, program, compiler, actual executable digest, initial state, complete inputs, step, chained input prefix and a digest of `[step,request,response,state]`. Prefix 0 hashes `[]`. Each next prefix hashes `[previousDigest,inputRow]`. The program hashes `["eva-step/1",entry,orderedFileHashes]`. These use UTF-8 EvaScript JSON. Preserve object order and use the same compiler and sources. A self-reported snapshot hash alone is insufficient.
5. `INPUT_ORDER_MISMATCH` and `INPUT_COUNT_MISMATCH` include the first broken `position`, `expected` and `actual`. Missing endpoints use `null`. For a plan, record or snapshot, size errors identify the role and the limit with `TIMELINE_TOO_LARGE`, `TIMELINE_NODE_LIMIT`, `TIMELINE_DEPTH_LIMIT` or `TIMELINE_KEY_LIMIT`. If storing the initial state and requests three times alone would exceed 4 MiB, the CLI returns `OUTPUT_TOO_LARGE` before running any transitions. After execution the actual report may still trigger `OUTPUT_TOO_LARGE` or `OUTPUT_JSON_LIMIT`. These errors leave no successful report.

## Observations

`evascript.timeline-observations/v1` is a separate, read-only viewer input. It has no source navigation or recovery. The producer supplies state digests. EvaView compares the submitted summaries and reports the first metric difference separately. This synthetic row illustrates the shape.

```json
{
  "schema": "evascript.timeline-observations/v1",
  "readOnly": true,
  "title": "Example",
  "provenance": {"kind": "synthetic"},
  "rows": [{
    "step": 0, "gameStep": 0, "tick": 0, "phase": "initial", "input": null,
    "A": {"response": null, "state": {"sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "metrics": {"items": 0}}},
    "B": {"response": null, "state": {"sha256": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "metrics": {"items": 0}}}
  }]
}
```

Use 1–8,192 rows within the JSON limits, `step` consecutive from 0, nonnegative integer `gameStep` and `tick`, and nonempty `title` and `phase` of up to 240 characters. Keep after-input and end-of-step rows separate even if they share a game step. Use `null` for no receipt. State digests use 64 lowercase hexadecimal characters. Extra rows produce `OBSERVATION_COUNT_LIMIT`.
