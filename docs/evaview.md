# EvaView

## Inspect CPU, memory and concurrency

Run `eva run --profile sample.json examples/profile.eva`, then open
`EvaView.exe --profile sample.json`. The [profiling guide](profile.md)
explains self time, memory changes and worker counters. Linux and Windows
produce the same record format with different CPU units.

## Inspect an expression macro

`EvaView.exe --expansion examples/macros/expanded.json --step 3` opens a
saved [expansion report](macros.md). It shows the parent, both source
locations, the immediate result and the final body. Omit `--step` to
see every invocation. Add `--dump` to print the same view offline.
`EvaView.exe --view visual examples/macros/rules.eva` shows the macro
definitions and their templates. Neither action runs the example.

## Read two versions side by side

Open **OpenReplay.exe** in the Windows SDK to compare recorded responses, states before and after each step, and static definitions. The [timeline guide](timeline.md) explains the 14 → 6 → 4 example, pins, stale source handling and imported observations. Opening the timeline does not run a driver. The bundled 719-minute example changes a single constant in one version. The older journey below uses a separate rounding regression and its own evidence.

## Review an action without opening source

Use `.\EvaView.exe --folder examples/appointments`. With the **719** preset selected, one version of the cancellation policy waives the fee too early. The current policy refuses to cancel. Choose **720** to see the decision change, the transaction commit and slot B return to inventory.

| View | Command after `--folder examples/appointments` | Evidence |
| --- | --- | --- |
| 场景总览 | `--graph journey --case 0` | Compare the baseline, a deliberate regression, the current policy and the independent expectation. |
| 界面联动 | `--graph journey --case 1 --step components` | Jump to the recorded control, event and redraw. |
| 调试回放 | `--graph journey --case 0 --step debug` | Inspect the branch and values recorded by the compiler. |
| 数据事务 | `--graph journey --case 1 --step data` | Compare available seats and events before and after a commit. |
| 行为变更 | `--graph journey --case 1 --step changes` | Follow the corresponding input to a verified batch. |
| 函数调用 | `--graph journey --case 0 --step calls` | Find possible callers of the cancellation rule. |
| 本地包 | `--graph packages` | Inspect the locked dependency path and declared capabilities. |
| 任务性能 | `--graph tasks` | Inspect worker outcomes, timings and memory counters. |
| 构建目标 | `--graph targets` | Distinguish preflight eligibility, reproducibility and observed behavior. |

The overview uses zero-based case numbers. Use its tabs and cards to change the selection. Press F5 after updating the underlying files. Stale links cannot be followed. See [the report contract](contracts.md) and [the appointment exercise](../examples/appointments/README.md). Reports represent separate runs and confer no release authority. The [equipment loans exercise](../examples/loans/README.md) has no UI capture. It uses the same viewer.

For an unfamiliar project, static graphs work directly from source. Execution, data, checks and previews need their own recordings. Opening a folder never generates these by running untrusted code.

## Behavior map

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page rules --case 60
.\EvaView.exe --folder examples/calculator --graph behavior --focus model.eva::evaluate
.\EvaView.exe --folder examples/fluxdrop --graph behavior --focus game.eva::play --page results --dump | Out-String
```

In **行为地图**, select a rule to display one shortest path from the chosen symbol. Follow the possible callback through storage to the cancellation policy. The comparison `minutes >= threshold` has two matching events in this sample. Click the first or last recording to see the actual inputs at steps 980 and 1318. Return to the map and select **外部操作** (`effects`) to find `UPDATE slots`, then **失败** (`failures`) to locate `:fee-required`. A reachable write can still be skipped or rolled back.

For other projects, open a folder, select a symbol in the call graph and switch to the map. Use Up/Down to select a site and Page Up/Down to move by a page. Filter with `--page all|rules|failures|reads|effects|results|unknown`. `--case` is **one-based within this filter**. The position can change after an edit. Select by symbol and inspect the displayed operation again.

A recording is optional. The map checks `trace.json` against the project, then matches events on the selected source line. Two calls on the same line may share a link. A line match alone cannot tell you which caller ran, or which expression on that line produced a value. A stale or malformed capture disables the jump. The map still works when there is no trace. See the [export fields and limits](project-index.md#behavior-sites).

## Explore an EvaScript project

Open a folder using **Ctrl+Shift+O**, drag a folder onto the viewer, or run `.\eva.exe --view examples/calculator`. The structure, dependency and call views share one read-only [index](project-index.md). Use the left and right arrow keys to switch views, Ctrl+F to narrow the list, F12 to read a definition, Ctrl+5 to return, and F5 to refresh. The [Chinese guide](../examples/viewer/README.md) covers the native controls and examples.

## Debug a script

Use `.\eva.exe debug --at policy.eva:15 examples/booking/main.eva` for a live session. The debugger tab uses **←** and **→** to step, **F9** to mark a pause point, **F10** to step over a call and **F12** to open the source. To compare recorded cases offline, use `.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1`. Click a binding to see when it appeared. The [debugger guide](debug.md) covers the recording format, flags and privacy boundaries.

## Follow a field

Use `.\EvaView.exe --folder examples/booking --graph fields --case 2 --field Quote.free`. Choose a field to see its declaration, inferred reads, recorded values and output. Click a line badge to navigate, then Ctrl+5 to return. Select the failure filter or add `--page failures --case 7` in place of the current case and field. The one-based case numbers stay stable while filtering. Select cases with Up and Down and fields with Page Up and Page Down.

The [field guide](records.md#following-a-field-in-evaview) documents local evidence, limits and the JSON export. The viewer never generates observations by executing an opened project. The [booking example](../examples/booking/README.md) includes a recording from synthetic inputs.

## Review a shipping change

For the 2.0 release workflow, see [rehearsing a release](release.md). Run `.\eva.exe run --tools tools/release.eva -- demo returns auto recorded` to open a supervised review. `EvaView.exe --release plan.json` and `--release result.json` open read-only views. The earlier shipping study and report viewer below remain independent of the release gate.

EvaView 3.6 preview runs natively on Windows x64 with Chinese labels. The shipping review can hide source and runs offline. The example covers integer CNY amounts from 0 through 100, two membership states and GET and POST requests, for 404 requests across 202 distinct orders. These counts do not measure traffic or money lost.

From the repository root with a [built compiler](../README.md#build-on-windows-x64), run the following commands.

```powershell
.\eva.exe run --tools tools/build-viewer.eva
.\EvaView.exe --review
```

Use **Ctrl+4** in the source viewer to switch to review. The current document is preserved. An open source file is never submitted for review or executed. The bundled example is separate from the document.

## Follow a single order

Open **行为差异**. Select 40 in the member row (会员). The receipt compares the original business rule, required fee and proposed fee. The line under the total tracks this order from the faulty submission through each repair. Switch between GET and POST to inspect #162 and #163. Use the arrows above the grid for other amounts. Pick a round at the top to keep the same order selected.

| Attempt | Regular customer, 50 CNY | Member, 40 CNY | All matching requests |
| --- | ---: | ---: | ---: |
| Approved fees | 0 | 0 | 404 required |
| Original | 8 | 0 | 402 |
| First edit | 0 | 8 | 384 |
| Second edit | 0 | 0 | 404 |

Open **反例重放**. The prior failures are #200 and #201. They both match after the first edit. All 20 member requests between 40 and 49 CNY now fail. Check one request, a group, the previous failures or the full set. Arrows and the mouse wheel move within the current group.

Open **AI 修复过程**. The three tabs show a one-round fix, a successful retry and a repeated failure. The retry fed #162 and #199 back to the model. In the failed run the model fixed all 22 known failures but introduced 382 others. The controller discarded both proposals. Its retained version still had 22 errors.

These attempts come from [recorded model calls](../examples/shipping-repair/README.md). EvaView reruns the bundled pricing functions against the frozen baseline and specification through `std/review`. Both request labels use the same fee function. Local replay does not call a model, start a server or repeat the isolated HTTP checks. The [independent tests](../tests/aot/viewer-review.cjs) reapply the saved replies and compare each displayed result to the protected verifier, including the real route handlers.

## Decide or ask

- **退回修改** records a request for changes. **确认符合** is available for a matching built-in full check with no pending clarification. Decisions are separate for each built-in attempt. **撤回决定** clears the current choice.
- **先追问** opens **需求追问**. In this draft the membership examples at 39 and 41 CNY leave two possible rules. The language's `ask` operation chooses 40. Selecting 0 or 8 invokes `observe` and `verify`, excludes one rule, checks 202 orders and compares available requests with the draft.
- A fee of 8 moves the threshold to 41. It conflicts with the approved rule only at #162 and #163. The second repair still matches 404 approved requests and matches 402 under that draft. **撤回回答** removes the draft. **重新核对草案** repeats the comparison.
- **复制决定** explicitly places a JSON receipt on the clipboard. It records the approval pin, proposal hash, case, evidence, choice and draft. The receipt has `accepted: false`. No button publishes a change, edits a lock, overwrites a project or grants approval. Session decisions disappear on exit.

## Open new evidence

The following offline experiment creates a new local directory. Choose a fresh directory on subsequent runs.

```powershell
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/view-review retry
.\EvaView.exe --report bin/view-review/strict-regular/trial/result.json
.\EvaView.exe --report bin/view-review/strict-regular/trial/round-1/full.json
.\eva.exe --view bin/view-review/strict-regular/trial/round-1/replay.json
```

Use **打开报告**, drag a JSON file onto EvaView, or pass a file to `--report`. For complete runs, keep the original local directory structure. The viewer loads only `result.json`, `initial.json` and the fixed files `round-N/replay.json` and `round-N/full.json` for one to five completed attempts. It checks the starting hash, previous failures, replay coverage, full results, discard decisions and retained hash. A run that stopped before producing every report can be inspected by opening a completed guard report separately.

Individual reports must use `evascript.guard/v1` for the pinned shipping-1 scope. Use `eva review ... --all --json` or `eva replay ... --json`. A subset shows uncovered cases and never passes full review. Each file must be UTF-8 JSON up to 1 MiB and pass the standard JSON depth and node checks. The fee-only viewer checks complete HTTP 200 replies, integer shipping fees from 0 through 1,000,000 CNY, identity, currency and totals. Invalid, redacted, truncated or unsupported reports are refused. A currency or total bug requires the original guard report for diagnosis.

**Imported data is untrusted.** The viewer checks consistency, without authenticating who ran the verifier. It cannot execute a referenced program or follow a report-supplied path. Rechecking imported rows uses the recorded values. A fresh [protected check](guard.md) remains necessary before release. A different approval, domain or response shape needs its own adapter.

## Run a blind exercise

Start a new participant at `.\EvaView.exe --review --page study`. Use **开始三题盲测** to begin. Three tasks appear in shuffled order. The displayed price ranges are checked against all 404 measured values. Optional source inspection is tracked. The reference decisions are revealed only after the last answer.

The local summary shows incorrect approvals, correct answers, source views and median decision time. **复制匿名结果** copies a JSON record with three answers and elapsed milliseconds. There are no names, automatic uploads or background collection. Use first attempts by independent participants for the [pilot](roadmap.zh-CN.md). Rehearsals and automated checks do not count as human evidence.

## Inspect without opening a visible window

```powershell
.\EvaView.exe --review --stage flat --page orders --replay prior --inspect | Out-String
.\EvaView.exe --review --stage restored --answer 8 --dump | Out-String
.\EvaView.exe --review --stage repeat --page repair --snapshot bin/attempt.png
.\EvaView.exe --review --window-test | Out-String
```

`--inspect` includes all per-case fees and classifications. `--dump` prints the compact local receipt. Neither action exports source text. Use `--help` for stage names, page names, case IDs and the round selector for imported histories. Run `node tests/aot/viewer-review.cjs eva.exe EvaView.exe` for the optional independent regression checks.
