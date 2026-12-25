# Repairing a proposal from counterexamples

EvaScript 2.0 also supports a directly selected DeepSeek API model. Use [the release walkthrough](release.md#live-deepseek-calls) for the credential boundary, data sent and a complete recorded example. The loopback instructions below apply when using `--model` and `--port`.

EvaScript 1.8 adds `eva repair`, a Windows x64 controller written in EvaScript. It asks a local model for line edits, applies them in a new project directory, replays the failures and runs an independent protected review. The original checkout stays intact.

[Shipping walkthrough](../examples/shipping-repair/README.md) · [Recorded model exchange](../examples/shipping-repair/record/trace.json) · [Controller](../stdlib/repair.eva) · [Edit validation](../stdlib/patch.eva) · [Integration tests](../tests/aot/repair.cjs)

## One-command shipping experiment

After building `eva.exe`, use a fresh directory for each command. The first three runs work offline. The live commands require a compatible local server and an explicit model identifier and port.

```powershell
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/recheck recorded
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/feedback retry
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/reject rejected
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/live live Qwen3.5-4B-Q4_K_M 18080 pairs
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/boundary live Qwen3.5-4B-Q4_K_M 18080 strict-regular
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/batch suite Qwen3.5-4B-Q4_K_M 18080
```

[The runner](../examples/shipping-repair/experiment.eva) creates an isolated project, supplies the public pin, describes the input positions and requests `body.shipping` as the focus. The `suite` mode uses the original example and all twelve additional defects. It writes `summary.json`, with per-case evidence under `<name>/trial`. No experiment deploys the code. A successful experiment command in `rejected` mode means the expected rejection was reproduced. In `suite` mode it means the experiment finished. Always use the individual controller reports and their `accepted` values for verification.

`retry` replays a real two-attempt repair of the `strict-regular` defect. The first patch passes both replays and introduces 20 new failures. The second request includes the rejected edit and new evidence from cases 162 and 199. The final patch passes. Select `strict-regular` for a new live attempt at that defect. `pairs` selects a more specific prompt for the original regression or a suite, telling the model how to interpret the adjacent observed values. It supplies no numeric thresholds. Use the [corresponding server settings](../examples/shipping-repair/README.md) to compare experiments.

## Run a live trial

Use a trusted [Windows build](../README.md#build-on-windows-x64) and an independently held [approval and pin](guard.md). The sample uses a public, synthetic shipping project. It has two deliberate errors. The regular threshold changed unintentionally and the member threshold excludes the exact boundary.

```powershell
.\eva.exe run --tools examples/shipping-repair/stage.eva -- bin/faulty
$pin = '88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29'
$checks = @('--approved', 'examples/shipping-guard/shipping.lock', '--pin', $pin)
.\eva.exe repair @checks --root bin/faulty -o bin/trial --model Qwen3-4B-Q4_K_M --port 18080 --json
```

Use a fresh output directory for each trial. The server must already be listening on the specified loopback port with the requested model name. The [llama.cpp server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) is one compatible host. Inference runs outside the language runtime. No provider account, model weights, network service or AI library is needed to build the compiler or run the offline regression tests.

The controller sends one non-streaming POST per model attempt to `http://127.0.0.1:<port>/v1/chat/completions`. It requests structured output using `response_format.type = json_schema`, temperature 0.6, top-p 0.95, seed 42 and a maximum of 3584 generated tokens. The adapter expects a successful JSON response with the requested `model`, one `choices` entry, `finish_reason` equal to `stop` and an assistant message containing a JSON string. It supplies no credentials. Use a trusted local server. A local server could itself forward the data elsewhere.

## What the model can see and change

- `--context "..."` adds up to 1024 UTF-8 bytes of operator-provided background such as the meaning of each input position to the system message. Keep these instructions separate from any untrusted files. The description is visible in the command line, local request and evidence. Keep it synthetic. It has no authority over acceptance.
- `--focus body.shipping` projects a nested output field into the model prompt. If any sampled failure would become invisible or a field is missing or null, the controller sends complete observations. When focused, the prompt also highlights up to eight observed output changes across neighboring integer inputs with all other coordinates held fixed. Regression feedback includes complete values. This option never narrows the independent verification.
- The request includes the editable module as numbered source lines, an approved domain label, the number of violations and a short sample of observations. For each of up to six failing rules, the controller includes its first and last failing input and up to two nearby passing inputs on each side when available. It prefers passing inputs for that rule and falls back to neighboring rules. Duplicate indices are removed. Each failing observation includes the rule, original input, actual value and expected value.
- The controller does not include the correct implementation, frozen specification, entire lock or repository paths outside the manifest. It only handles manifests declaring `synthetic` data. **Review the entire editable source and its comments for secrets** before using the command. A disclosure label cannot detect private content.
- The only accepted reply shape is one object with `path` and `edits`. Each edit contains `line` and `replacement`. Use unique one-based line numbers relative to the current draft. An empty string leaves a blank line. The reply cannot select other files, commands, tests or approval values.
- A trial accepts 1–32 line replacements of at most 4096 UTF-8 bytes each, with no embedded newline, carriage return or NUL. Each draft stays within 512 lines and 32 KiB. Request and response content are each limited to 64 KiB. The transport uses the native HTTP client's 60-second operation timeouts. The outer repair process has a ten-minute deadline.

Here is the shape of a small edit to an unrelated example.

```json
{"path":"example.eva","edits":[{"line":3,"replacement":"(def rate 3)"}]}
```

## What counts as a fix

1. The controller validates the approval pin, frozen inventory and disclosure policy. It runs a separate `eva review --approved … --all --json` on the original project. A pass, integrity problem, interrupted check or unanswered requirement stops before a model call.
2. On a completed failure it requests edits. A path or edit violation stops the run. It checks the original tree again and materializes the approved sources and candidate in a fresh trial directory. Neither the original nor an earlier attempt is patched in place.
3. Another verifier process runs `eva replay --cases` on **all** previously failing indices. A replay always has `accepted: false`, including when every selected input matches.
4. A separate full review checks the approved scope, including inputs absent from the model prompt. It must agree with the replay on every selected row. The controller checks the child exit codes, source and approval digests, scope, ordered indices, completed counts and final disposition. It checks the frozen files and proposal again before selecting a result.
5. A draft advances only if the remaining failures are a strict subset of the prior failures. A regression is discarded. If it exposes new counterexamples and budget remains, another request starts from the retained source and includes the rejected patch and a sample of the new failures. Repeated regressions, identical source or no progress stop the loop. A compiler rejection tied to the exact proposed source and replay selection permits one retry from the current retained source. The controller never accepts a draft without a complete replay and full review. The default is three attempts. `--max-rounds` accepts 1–5.
6. Only a complete, successful protected review can return `accepted: true`. A matching finite set does not prove correctness outside that set. Use isolation for unfamiliar source. The child processes, effect guards and timeouts do not constitute a hostile-code sandbox.

A human must resolve an unanswered rule. The [decision example](../examples/shipping-repair/decision.eva) uses `ask` and `observe` to distinguish the two boundary policies and report a conflict if neither fits. A decision does not refresh the verifier's approval. Have a reviewer confirm the new standard and issue a new lock and pin, then run a new trial.

## Reports and independent reproduction

On Windows, [EvaView](evaview.md) reads complete, fee-only shipping runs. Open the local `result.json` in its original directory. The viewer checks the fixed companion reports, distinguishes discarded attempts from the retained version and keeps source code hidden by default.

`--json` emits one `evascript.repair/v1` document. A successfully created output directory contains `result.json` and, when the initial check ran, `initial.json`. Each `round-N` contains the available request, validated reply, source snapshot in `project`, replay and full JSON reports, and a timing summary in `trace.json`. Rejected or missing replies may leave only a partial set of files. A controller crash or hard timeout can leave the directory incomplete. Reject missing evidence.

| Exit | Status | Interpretation |
| ---: | --- | --- |
| 0 | `pass` | `already_correct` or `repaired`. A full protected review succeeded. |
| 1 | `stopped` | No improvement, regression, exhausted attempts or no further fixture replies. |
| 2 | `needs_decision` | A person must resolve at least one approved question. |
| 3 | `incomplete` | Invalid invocation, inference failure, interrupted verifier or inconsistent evidence. |
| 4 | `blocked` | An integrity, edit-scope or disclosure restriction prevented further work. |

`initial` and `final` summarize the original and best verified results. `bestProject` is `original` or a path relative to the trial directory. It may point to an improved but failing draft after a stop. Check the exit code, `accepted` and the independently confirmed pin before relying on a result. `rounds` records the attempts, including any rejected draft. `modelCalls` counts requests attempted, including failed connections.

To check the public model's submitted edits locally, use a fresh directory. This runs no model. It re-applies the stored replies and re-executes the verifier.

```powershell
.\eva.exe repair @checks --root bin/faulty -o bin/reproduced --fixture examples/shipping-repair/record/replies.json
$run = Get-Content -Raw bin/reproduced/result.json | ConvertFrom-Json
.\eva.exe review @checks --root (Join-Path bin/reproduced $run.bestProject)
```

`--fixture` takes a JSON array of replies. It is mutually exclusive with `--model` and `--port` and always reports `mode: "fixture"` and `modelCalls: 0`. The [two-round sequence](../examples/shipping-repair/fixtures/two-rounds.json) is a separate hand-written regression test. Neither an offline rerun nor a server's model identifier attests the identity of a remote model. The hashes make the recorded inputs, patch and results independently comparable. They are not signatures. No command deploys an application or changes the trusted approval.
