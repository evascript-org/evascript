# Rehearsing a release across two projects

EvaScript 2.0 connects the [protected verifier](guard.md), [repair controller](repair.md), a native EvaView decision window and two versions of an HTTP service. The same commands work for shipping and [checkout and returns](../examples/returns/README.md). The supervisor runs on Windows x64 and uses loopback only. The business services also compile to Linux x86-64.

## Try a complete rehearsal

Build `eva.exe` using the [Windows instructions](../README.md#build-on-windows-x64). In the trusted project root, run either command.

```powershell
.\eva.exe run --tools tools/release.eva -- demo returns auto recorded
.\eva.exe run --tools tools/release.eva -- demo shipping auto recorded
```

`auto` allocates a fresh directory under `bin/pilot`. Recorded mode replays public exchanges with zero model requests. The supervisor verifies the work and opens EvaView. The four tabs show business changes, individual cases, repairs and the cutover plan. Select return, clarify or approve and confirm the decision. Closing the window without confirming leaves the proposal pending. Approval covers one local cutover followed by a rollback. The result opens in a read-only window.

| Project | Independent checks | Intended changes | Preserved | Initial discrepancies |
| --- | ---: | ---: | ---: | ---: |
| Shipping | 404 | 20 | 384 | 22 |
| Checkout and returns | 680 | 12 | 668 | 7 after a syntax retry |

These counts describe the two recorded runs. Shipping starts from a deliberate regression. The second project starts from an actual DeepSeek edit to the previously deployed policy. Its acceptance lock predates the first model call. The remaining service code and the acceptance oracle are outside the editable policy. See the [published exchanges](../examples/returns/record/trace.json).

## Separate the roles

```powershell
.\eva.exe run --tools tools/release.eva -- prepare returns bin/proposal recorded
.\eva.exe run --tools tools/release.eva -- verify returns bin/proposal
.\bin\proposal\package\EvaView.exe --release bin/proposal/plan.json --page cases --case 200
.\eva.exe run --tools tools/release.eva -- gate returns bin/proposal
```

- `prepare` creates a new worktree under `ai` and rebuilds the plan under `package`. It prints a release ID and never changes traffic.
- `verify` independently reconstructs the plan using a new `check-*` directory. It can run again while a vote is pending.
- `gate` rechecks the plan, launches a digest-checked viewer and accepts a decision only from that supervised process. Inspecting a file, taking a snapshot and running a hidden window test grant no authority.
- A person reviewing in another interface may record a decision with `approve`, `decline` or `clarify` followed by the project, directory and **full current release ID**. These commands are local operator attestations. Anyone who can run trusted tools under this account has this power. There is no remote signer or identity proof.
- A decline or clarification consumes that candidate without a deployment. For a changed requirement, review the contract and generate a new approval separately. No input from the model or reviewer automatically rewrites the lock.
- A crash after claiming the decision consumes the run. Inspect the retained evidence, then prepare a new candidate. Never delete a receipt to resume a release.

For CI and training, `exercise` deliberately runs an **unapproved simulation** on a disposable local deployment. `fault` adds a failing HTTP health probe and exits with failure after rolling back. Each command needs its own fresh plan. Neither command invokes a human decision or accesses external infrastructure.

```powershell
.\eva.exe run --tools tools/release.eva -- prepare returns bin/lab recorded
.\eva.exe run --tools tools/release.eva -- exercise returns bin/lab
.\bin\lab\package\EvaView.exe --release bin/lab/result.json --page rollout
```

## Live DeepSeek calls

Use an explicit `deepseek MODEL` choice to contact `https://api.deepseek.com/v1/chat/completions` directly from EvaScript. The transport uses HTTPS, a fixed destination, no automatic redirects and a 60-second request timeout. The controller requests [JSON output](https://api-docs.deepseek.com/guides/json_mode) and validates the returned edits. The recorded run used `deepseek-flash`. Other models may return different edits or stop without an accepted proposal.

Only use this option for material that may be sent to that service. The request includes the synthetic task, numbered policy source and, for repairs, selected observations or earlier rejected edits. Read the [draft request](../examples/returns/record/draft-request.json), [syntax request](../examples/returns/record/syntax-request.json) and [repair request](../examples/returns/record/repair-request.json). The provider can charge for requests. A syntax retry is limited to closing delimiters and whitespace. The repair controller defaults to three rounds.

In PowerShell 7, supply the credential to this process without placing it in a script or command argument. Run only trusted tools in the credential-bearing process. Do not save your key or raw live directory in Git.

```powershell
$key = Read-Host 'DeepSeek API key' -AsSecureString
try {
    $env:DEEPSEEK_API_KEY = [Net.NetworkCredential]::new('', $key).Password
    .\eva.exe run --tools tools/trial.eva -- returns bin/live/ai deepseek deepseek-flash
} finally {
    $env:DEEPSEEK_API_KEY = $null
    $key.Dispose()
}
```

When the trial passes, clear the credential as shown above before building the candidate. The next steps make no model requests.

```powershell
.\eva.exe run --tools tools/release.eva -- prepare returns bin/live evidence
.\eva.exe run --tools tools/release.eva -- gate returns bin/live
```

If the first draft was captured before an interruption, a fresh trial may take the previous AI directory as a last argument after `deepseek-flash`. It requires an identical request and revalidates the saved draft before applying any retry. This is how the recorded draft was resumed. The call count shown in the UI covers the whole exchange, including the resumed draft. Trust and inspect the prior capture before reusing it. Model identity and call origin are recorded by the local controller. Offline checks reproduce the edits and verdicts, not the provider's identity.

The standalone repair command also accepts `--deepseek MODEL` instead of `--model MODEL --port PORT` or `--fixture FILE`. Provider options are mutually exclusive. The legacy loopback client remains available. No command automatically installs or downloads weights.

## What the release ID covers

[The release library](../stdlib/release.eva) hashes the canonical JSON packet with SHA-256. Each plan has a fresh random instance ID. The packet binds the project, source snapshot, independent policy pin, ordered oracle records, working copy, approved baseline, proposed module, controller sources, viewer sources, compiler version and compiler bytes, model evidence, full acceptance report, gateway, viewer and both Windows and Linux service images.

[Provenance checks](../stdlib/provenance.eva) start from an external project profile. They rebuild the first draft, check the compile failure if present, reapply the actual replies in a new directory and compare the initial report, counterexample replay and full verification. Another full review of the exact selected source precedes compilation. Rebuilding at decision time rejects even a forged packet with a newly computed checksum. Only a trusted local controller and checkout can supply this guarantee. Imported JSON and a SHA-256 value alone cannot authenticate a person.

`decision.json` is created once with exclusive file creation after the decision. The controller rechecks the inputs after the viewer returns. An executable is opened without write or delete sharing and its bytes are checked before starting it. [The Windows supervisor](../runtime/scoped.eva) runs child services on ephemeral loopback ports in kill-on-close jobs. Native tools have disk and process privileges. Never run an untrusted checkout with `--tools`, and never give a pull request a model key or deployment credentials. The protected CI job uses the base checkout for both pins and compiler. General tests run in separate disposable jobs with read-only permissions.

## Traffic and rollback

Both builds must reproduce the oracle's corresponding results over real sockets before a switch. A [single gateway](../tools/pilot/gateway.eva) stays at the same address through the demonstration. Creating the activation marker routes subsequent requests to the candidate. Creating the restoration marker routes them to the original process. The [scenario runner](../tools/pilot/story.eva) records assertions through the gateway. Each service also receives the full protected set directly before activation or after restoration. The three sets account for 2,040 service requests for returns and 1,212 for shipping. Gateway checks are counted separately.

In the returns flow, `POST /orders` captures a basket, `POST /refunds` checks the saved payment and prior credits, `POST /freeze` changes order state, and `GET /orders/:id` reads the latest revision. Only successful mutations add a revision. The old and new versions share a single-writer journal. A 75 CNY receipt with 51 CNY refunded has 24 CNY left after rollback. The same key cannot credit it twice. A 24.01 CNY request fails and 24 CNY succeeds. The retained `run` directory contains the journal and observed HTTP results. The service processes exit at the end.

This is a controlled local exercise. There is no external payment, production identity, traffic manager, independent signer, distributed writer or crash-consistent database. The earlier policy returns after rollback, including its per-request agent limit. A process crash may prevent a restoration report. Check `result.json` for explicit evidence of restoration. Passing these finite domains does not establish correctness for arbitrary inputs or missing business rules.

## Adapting the pipeline

1. Define the baseline, independent oracle, input domain, production routes and one editable policy. Review and pin the contract outside the candidate checkout.
2. Register a [trusted profile](../tools/projects.eva), pinned starting input, entry point, model context and approved synthetic records. Keep domain logic in the example.
3. Supply a transport adapter, gateway scenario and business labels for the reviewer. The existing UI recognizes the two published scopes and lists up to 64 changed or initially failing observations.
4. Add the project to the trusted CI policy list and run independent socket tests on each target. See [the release tests](../tests/aot/release.cjs) and [the platform-neutral HTTP checks](../tests/aot/returns.cjs).
