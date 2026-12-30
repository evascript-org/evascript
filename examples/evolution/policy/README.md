# Finite takeover policy experiment

Use the Windows EvaScript 4.0 tools profile. From the repository root run

```powershell
.\eva.exe run --tools examples/evolution/policy/main.eva -- examples/evolution/policy/tests/takeover.json
```

The input is data. The program never loads an application, executes an action, or changes a live service. It prints one JSON object with schema `evascript.policy-result/v1`. Only `status == "ok"` produces a candidate for independent verification. On `conflict`, `ambiguous`, `unknown` or `invalid`, `decisions` is empty and `witness` explains why.

## Wire contract

See [the takeover model](tests/takeover.json). The input schema is `evascript.policy/v1`.

- `states` declares distinct state names. `initial` names the start. `mustReach` is a nonempty set of terminal names. Every possible execution must eventually reach one of them. A terminal has no outgoing command.
- `actions` declares capabilities. Each has an `id`, a list `from` of source states and an `on` map from possible outcome names to target states. The host controls outcomes. No outcome is assumed to be successful or fair.
- An optional `once` token is shared across all actions with that token. `used` lists initially spent tokens. Every outcome consumes the token, including failures. Model an uncertain delivery explicitly as an outcome.
- `rules` constrain capabilities. Each has a unique `id` and optionally `at` (a list of states, all by default). `allow` intersects eligible action IDs, `forbid` removes IDs and `ensure` requires named outcomes with the given targets. These constraints are hard. `prefer` names actions with an explicit positive integer `priority`. The highest matching priority wins among feasible choices. The default score is zero. Equal best scores stop synthesis.
- Optional `budget` limits work. Exhaustion cannot certify an action. JSON keys are case sensitive.

## Consuming a certified decision

Start at the returned `initial` with the returned `used`. Match exactly one row of `decisions` by `state` and the **set** of `used` tokens. Each row includes `action`, `on`, `once` (a string or null) and `rank`. For a non-null token, atomically reserve it durably before invoking the effect. Refuse an existing reservation. Include the token in the next state's set even if the action fails. For a declared outcome `event`, enter `row.on[event]`. Ranks strictly decrease. Stop at a listed `terminals` entry. Reject an unknown outcome, missing row, stale input or inconsistent history. Never interpret an absent row as success.

The host must keep the previous instance until cutover, bind the plan to the actual application versions and fence competing writers. A crash between reservation and dispatch needs reconciliation. This model does not promise exactly-once delivery or validate real application code.

## Independent verification

Run the following from the repository root in a UTF-8 PowerShell session. This exercise assumes the checked-in model was reviewed before taking its digest. It removes its one temporary file afterwards.

```powershell
$lab = 'examples/evolution/policy'
$spec = "$lab/tests/takeover.json"
$sha = [System.Security.Cryptography.SHA256]::Create()
try {
    $bytes = [System.IO.File]::ReadAllBytes("$PWD/$spec")
    $pin = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '')
} finally {
    $sha.Dispose()
}
$record = [System.IO.Path]::GetTempFileName()
try {
    $line = .\eva.exe run --tools "$lab/main.eva" -- $spec
    if ($LASTEXITCODE -ne 0) { throw 'Policy generation failed' }
    Set-Content -Encoding utf8 -LiteralPath $record -Value $line
    .\eva.exe run --tools "$lab/verify.eva" -- $spec $record --pin $pin
} finally {
    Remove-Item -LiteralPath $record
}
```

To inspect an existing pair, run `eva run --tools examples/evolution/policy/verify.eva -- spec.json result.json`. The verifier reads each file once. It emits one JSON object with schema `evascript.policy-verification/v1`. Require a successful process exit, a well-formed response with that schema and **`verified == true`**. A rejected request can still exit normally. A non-OK result, even a genuine conflict report, cannot authorize a takeover.

- `main.eva` records the exact UTF-8 file digest in `specSha256`. Regenerate any older result that lacks this binding. A different model, byte order mark, line ending or whitespace changes the digest. The pure `policy/synthesize` API does not read or hash files.
- Supply `--pin <spec-sha256>` and optionally `--result-pin <result-sha256>` from an independent trusted source to bind either or both files to previously approved bytes. Both flags accept 64 hexadecimal digits, in either case. A self-reported digest alone cannot detect joint replacement of the model and its result. Keep reviewed digests separate from untrusted files.
- For parsed pairs, the response includes both computed digests and the booleans `specPinned` and `resultPinned`. Use the same immutable bytes for dispatch. Without a result pin, semantically equivalent row orders and JSON formatting are allowed. Missing, duplicated, forged or unreachable rows fail the check.
- On failure check `code` and `witness`. For example, removing a failure outcome gives `OUTCOMES_MISMATCH` with the state, action, missing event and required target. Reusing a spent token through another command gives `TOKEN_ALREADY_USED`. An altered counter gives `COVERAGE_MISMATCH` with the field and required value.

### What is proved

The verifier shares the input vocabulary with the generator. It has no import of the synthesis, arena or forward ranking modules. [The independent graph](../../../stdlib/policy/audit-graph.eva) rebuilds the reachable product of states and spent tokens from the model alone. [The certificate reader](../../../stdlib/policy/certificate.eva) then audits the two external tables. Each true check records a completed proof. A false check may also mean an earlier failure prevented that step.

1. `checks.hardConstraints` requires an eligible action at each reachable nonterminal, the exact reservation and the complete outcome map. All successor configurations must be present, including the spent token after any refusal. Every terminal has rank zero. Each other rank equals one plus the largest successor rank, so even an adversarial host cannot create a loop within this model.
2. `checks.uniqueLocalBest` compares feasible alternatives in breadth-first order, with outcome names sorted by UTF-8 bytes. Earlier decisions stay fixed. For a competing action at a point, temporarily remove that point and propagate reachability **backwards** from terminals. All of the action's targets must still be able to force a goal. This rules out justifying an action by returning to the same point and changing one's mind. A lower-scored choice can satisfy the hard constraints and still fail with `LOWER_PRIORITY`. An equally good rival gives `EQUAL_PRIORITY`. The check concerns the unique best choice at each reached point under this ordering. It does not imply that only one safe strategy exists or that the plan maximizes a global reward.
3. `checks.coverage` requires exact agreement on all 12 fields including the work budget. The verifier reconstructs the counts from its own graph and reverse distances. For the takeover fixture it checks 8 configurations, 5 decisions, 3 terminal configurations and 10 selected outcomes. There are 17 applicable actions across expanded configurations, 10 blocked actions, 14 allowed transitions and 171 work units spent.

The scope is `finite-model`. `checks.runtime` and `checks.signature` are always false. The verifier cannot establish that the action catalogue is complete, that host code obeys it or that a real handover took place.

### Limits and work accounting

The spec is limited to 131,072 UTF-8 bytes. Results must fit the standard JSON reader's 1 MiB and 65,536-value limits. The generator leaves five bytes for an optional BOM and CRLF. If the evidence would exceed a reader limit, the CLI returns `unknown` with `EVIDENCE_LIMIT` and no executable rows.

The model permits at most 256 states, 256 actions, 256 rules, 16 replies per action or required outcome map, and 256 expanded configurations. Names are case-sensitive strings of 1 to 96 characters, without ASCII controls or leading or trailing ASCII spaces. Reply names also exclude quotes and backslashes. Priorities are positive integers up to 536,870,911. Budgets range from zero to that same upper bound, defaulting to 65,536.

Expansion costs one unit per configuration and one plus the number of declared replies per applicable action, including blocked actions. Expansion has an additional ceiling of 8,192 units. A reachability wave costs the number of expanded configurations. Count a wave for each nonzero rank level and one final stable wave if any point remains losing. Charge the initial proof, each alternative check with multiple initially winning options and the final proof with all selected actions fixed. This is a reproducible model cost, independent of machine time.

## Regression checks

```powershell
.\eva.exe run --tools examples/evolution/policy/tests/check.eva
.\eva.exe run examples/evolution/policy/tests/oracle.eva
.\eva.exe run --tools examples/evolution/policy/tests/evidence.eva
```

The first suite runs 62 checks. It exercises synthesis, [conflicting edits](tests/merged.json), [uncertain delivery](tests/outbox.json) and budget failures. The oracle independently enumerates complete controllers for all 1,296 tiny two-source games. The evidence suite runs 72 checks. It sends valid JSON records and altered copies through the independent checker. It prints the lower-priority and equal-priority witnesses, including the distinction between safe behavior and a verified decision.
