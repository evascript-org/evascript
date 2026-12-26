# Protected acceptance and counterexample replay

A proposal can pass every test in its own checkout by changing the tests. EvaScript 1.7 lets a reviewer decide which specification, baseline and ordered inputs count. The verifier checks those inputs before running the proposed function. It can also reproduce one observation using the original rule.

[Shipping walkthrough in Chinese](../examples/shipping-guard/README.md) · [Approval manifest](../examples/shipping-guard/acceptance.json) · [Verifier](../stdlib/guard.eva) · [Regression tests](../tests/aot/guard.cjs)

## Try the shipping check

Build `eva.exe` in a [trusted Windows x64 checkout](../README.md#build-on-windows-x64). Run the commands below from its root. This example uses the public pin for `shipping-1`. A real reviewer must supply the pin independently of the proposed changes.

```powershell
$pin = '88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29'
$checks = @('--approved', 'examples/shipping-guard/shipping.lock', '--pin', $pin)
.\eva.exe run --tools examples/shipping-guard/stage.eva -- bin/guard-lab
.\eva.exe review @checks --root bin/guard-lab/rules
.\eva.exe review @checks --root bin/guard-lab/regression --json
.\eva.exe replay @checks --root bin/guard-lab/regression --case 162
.\eva.exe replay @checks --root bin/guard-lab/fixed --case 162
.\eva.exe review @checks --root bin/guard-lab/fixed
```

Choose a fresh directory for each staging run. The five checks exit with **4, 1, 1, 5 and 0**. The first refuses an edited specification. The next two expose a broken implementation. A 40 CNY member order still costs 8 CNY to ship and should cost 0. The fixed implementation then matches that one example. Only the last command verifies all 404 responses.

Use `--root` for the proposed tree. It defaults to the current directory. The manifest argument to `approve` is relative to that root. The lock supplied by `--approved` and output supplied by `-o` are resolved from the caller's working directory. Never run a candidate's build scripts to prepare your trusted verifier.

## What the reviewer approves

Start with a reviewed project and a trusted compiler. In the example, review the [manifest](../examples/shipping-guard/acceptance.json) and every source it names. Confirm the intended domain, specific examples, rule meanings and response fields. Then create a **new** approval file.

```powershell
.\eva.exe approve examples/shipping-guard/acceptance.json -o shipping-approved.lock --json
```

`approve` evaluates the baseline and the specification without loading the proposal. An empty domain, duplicate input, unexpected count or failed observation prevents approval. The file must be new. The output includes the SHA-256 pin for the exact lock bytes. Preserve it in a location the proposing agent cannot update. A reviewer who accepts changed requirements issues a new version and approves a new lock and pin separately. Never derive a trusted pin from a file supplied by the proposal.

The lock is UTF-8 JSON in `eva-approval/1` format. It contains the manifest text, the frozen sources and one digest per ordered record `[index, input, before, ruleResult]`. Source snapshots normalize CRLF to LF. Changes to comments or whitespace also require review. The Windows runtime uses [BCryptHash](https://learn.microsoft.com/en-us/windows/win32/api/bcrypt/nf-bcrypt-bcrypthash) for SHA-256. The pin checks content equality. It does not authenticate a person or grant release authority.

### Manifest contract

Use the eight fields in `evascript.acceptance/v1`. `name`, `version` and `domain` are nonempty public labels. `count` is the exact number of ordered input vectors. `disclosure` is `synthetic` or `redacted`. `proposal` names the single editable module. `files` contains unique `[role, relativePath]` pairs. Each required role occurs once. Any number of additional `shared` entries may fit within the file limit.

| Role | Shipping example |
| --- | --- |
| `spec` | [Expected HTTP response or question](../examples/shipping-review/spec.eva) |
| `baseline` | [Previous HTTP response](../examples/shipping-review/baseline.eva) |
| `cases` | [Ordered requests and explicit 40 CNY cases](../examples/shipping-guard/cases.eva) |
| `scope` | [Inclusive amount bounds](../examples/shipping-guard/scope.eva) |
| `oracle` | [Entry returning `:inputs`, `:baseline` and `:spec`](../examples/shipping-guard/oracle.eva) |
| `adapter` | [Entry returning `:implementation` and `:adapt`](../examples/shipping-guard/adapter.eva) |
| `shared` | [Request builder](../examples/shipping-review/request.eva), [real routes](../examples/server/routes.eva) and [pinned service entry](../examples/server/main.eva) |

A specification returns `review/expect` or `review/question`. The adapter turns the proposed function into a callback on one input vector. The proposal must be self-contained. In this example it defines [the pricing policy](../examples/server/policy.eva) and exports `quote-order` and `policy`. The verifier checks the pricing function through the real GET and POST handlers in memory. It does not start a network service.

Use forward slashes and lowercase ASCII letters, digits, dots, hyphens and underscores in project paths. Paths are relative, up to 240 characters, without hidden, empty or parent segments or trailing dots. The manifest ends in `.json` and the modules end in `.eva`. The verifier checks for reparse points below the supplied project root. Treat the root itself and the reviewer's directories as trusted locations. Keep both checkouts stationary during verification.

## How a decision is made

1. The embedded controller compares the lock with the supplied pin before decoding it. It compares the candidate's manifest and every registered protected file with the snapshot. A missing file or the first difference blocks the check. A file change reports its role, project-relative path and first differing line.
2. A separate worker evaluates the approved baseline and specification. The controller verifies the count, function locations and digest of every selected record. This worker has no proposal module.
3. A second worker receives only the selected indexed inputs, the proposed source and the approved adapter and shared modules. The compiler resolves project imports from this closed set. The worker returns measured responses. A proposal returning `{"accepted":true}` is evaluated as ordinary response data.
4. The [evidence decoder](../stdlib/evidence.eva) checks the envelope, source, indices, inputs and coverage. The controller uses [the review engine](review.md) to classify the observations. A worker cannot select the verdict. A process failure, timeout, invalid output or missing evidence prevents acceptance.

The controller uses the SDK embedded in the invoking compiler. There is no live lookup of the candidate's local standard library. The measured code has no file tools or host extension. Effect checks and worker limits reduce accidental interference. **This is not an operating-system sandbox for hostile native code.** Use isolated, disposable runners without credentials when testing untrusted changes.

## Report and exit codes

From 1.8 onward, `eva replay --cases 160,162` selects multiple original indices in one verifier run. Supply a strictly increasing, comma-separated list without spaces. The report records `selection: "subset"` and `cases`. The original `--case` still selects a single case. Neither form can grant full acceptance, even when the selection contains every index. See [automated repair](repair.md) for a caller that replays all current failures and then checks the full domain.

Add `--json` for a single `evascript.guard/v1` document. Use `review --approved … --pin … --all --json` for every row. The default selection omits unchanged rows. `review file.eva` remains the [ordinary local comparison](review.md) and has a different schema.

| Exit | Status | Meaning |
| ---: | --- | --- |
| 0 | `approved` | A new lock was created. No implementation was accepted. |
| 0 | `pass` | Full protected review passed, with `accepted: true`. |
| 1 | `fail` | At least one measured response violates its rule. |
| 2 | `needs_decision` | A rule asks a question and no known violation takes precedence. |
| 3 | `incomplete` | Invalid arguments, failed build, interruption, timeout or missing evidence. |
| 4 | `blocked` | An integrity check failed. Inspect `error.code`, `path` and `line` when present. |
| 5 | `matched` | The single selected case matched. Full acceptance is still required. |

`scopeSize` is the approved count. `checked` counts observations with an expectation. `unreviewed` is the difference, including unanswered questions. `planned` and `remaining` describe the selected run. `candidateStarted` is false when a protected input changed. `pin` identifies the approval and `proposalHash` identifies the normalized source measured when available. Keep both to reproduce a report. A replay against changed business code can legitimately give a different answer.

Each public row gives the zero-based `index`, original `input`, `rule`, `kind`, `before`, `actual` and either `expected` or `question`. `sources` maps the three callbacks to project-relative filenames and one-based **function declaration lines**. These locations identify the functions involved. They do not isolate the faulty expression. `replay.case` selects the original input. A replay checks the entire file inventory and the selected record digest, then executes only the selected comparison. It always has `accepted: false`.

A consumer must reject unreadable, missing or partial reports and any nonzero exit. Require the expected schema, `operation: "review"`, `status: "pass"`, `accepted: true`, the trusted pin and complete expected counts with zero violations. See [the shipping check](https://github.com/evascript-org/evascript/blob/main/tools/check-approval.ps1). Re-run before publishing a different source revision.

## Limits and privacy

- The controller and worker launcher run on Windows x64. The evidence decoder also has Linux and WebAssembly tests. The portable EvaGuard UI displays captured results offline.
- One manifest supports 1–4096 ordered inputs, 6–63 frozen modules and one editable module. Each source is limited to 1 MiB. The lock, each worker packet and each captured worker result are limited to 4 MiB apiece. Large suites may hit the byte or runtime limits before the input limit.
- Each measured callback has a 100,000-step budget. Each worker build and execution has a 10-second deadline. The controller has a 55-second deadline. Interrupted checks can retain a verified prefix. They never become a pass.
- Use synthetic data. `redacted` omits input, old value, actual value, expected value and question text from public rows. Counts, rule identifiers, labels and relative source locations remain public. **The lock contains source code** and is outside this redaction policy. Keep secrets out of sources, example inputs, identifiers, paths and reports.
- Only the registered files and finite observations are covered. Extra project files, deployment configuration, network behavior and orders outside the domain require separate checks. The verifier does not identify who edited a file or infer their intent.
- The [GitHub workflow](https://github.com/evascript-org/evascript/blob/main/.github/workflows/verify.yml) uses the base revision's compiler, script, lock and pin for pull requests and checks the proposed tree separately. On a direct push it checks consistency at the pushed revision. Keep the workflow, trusted revision, compiler and pin under independent control. Anyone who can replace all of them can redefine acceptance. See GitHub's [secure use reference](https://docs.github.com/en/actions/reference/security/secure-use) for runner and workflow guidance.
