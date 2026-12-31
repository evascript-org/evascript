# EvaScript

**AI writes EvaScript. People explore how the program works.**

[简体中文](README.zh-CN.md) · [Getting started](docs/projects.md) · [Language tour](docs/tour.md) · [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)

EvaScript is a self-hosted language with Lisp-style syntax. Write ordinary `.eva` files, compile them to Windows x64, Linux x86-64 or WebAssembly. Generate [Android native sources](docs/android-native.md) for NDK Clang. Then use the native EvaView workbench to follow an action from the UI to the decision and the data it changed.

## 5.0.0-preview.4 · Write a goal and verify the generated program

A service has four slots and two queues. Both `[1,3]` and `[2,2]` minimize
the squared backlog for demand `[2,3]`. The second preference favors the
interactive queue. EvaScript catches the first allocation, derives a
replacement from that counterexample and checks all 625 input/output pairs.
Run the [program](examples/continuity/capacity.eva) with
`eva run examples/continuity/capacity.eva`.

Start with an [English](examples/continuity/dispatch.goal) or
[Chinese](examples/continuity/dispatch.zh-CN.goal) rule file. Choose the
input and output ranges, constraints and preferences. The compiler generates
an ordinary decision module under `build/goal/`. Changing the rules triggers
verification and, when necessary, repair on the next project command.

```text
eva new Orders --template goal
eva test Orders
eva goal Orders/assets/dispatch.goal --run "[5,3]"
eva pack Orders
```

[Goal programming guide](docs/goals.md) · [API](docs/library.md#stdgoal).
This preview supports finite integer decisions and fixed rule syntax.
Ambiguous goals and incomplete searches leave the previous module in place.

### Discover missing state and connect modules

[What does a replacement need to remember?](docs/discovery.md)
The packing line finds two missing state fields by testing whether its
display can be wrong. The school rebuilds two services separately, then
uses just two probes to learn their order and state columns. It verifies
all 39 declared histories before switching. A tie leaves the old system running.

The [inventory example](docs/synthesis.md) starts without a candidate or training rows.
Four counterexamples teach it to handle stock limits and issue consecutive receipts.
Only a candidate that passes the live contract and both independent starts can take over.
The [queue example](docs/evolution.md) compares handwritten versions.

Use the verified SDK artifact from a successful [main build](https://github.com/evascript-org/evascript/actions/workflows/verify.yml) or build locally on Windows x64 with `pwsh -File tools/check.ps1` and run the compiler under `bin/check/`. The 4.0 downloads below remain stable.

```text
eva new Depot --template evolution
eva test Depot
eva run Depot/src/rebuild.eva
eva run Depot/src/discover.eva
eva run Depot/src/connect.eva
```

## Create your first app

**EvaScript 4.0.0** · [Windows x64 installer](https://github.com/evascript-org/evascript/releases/download/v4.0.0/EvaScript-4.0.0-windows-x64.msi) · [Full offline SDK](https://github.com/evascript-org/evascript/releases/download/v4.0.0/EvaScript-4.0.0-x64.zip) · [Release notes and SHA-256 checksums](https://github.com/evascript-org/evascript/releases/tag/v4.0.0)

On Windows, double-click the MSI to install for your user account. It updates PATH and upgrades a previous 3.5.1 installation. Open a new terminal and run `eva --version` to confirm it prints `EvaScript 4.0.0`. The installer is unsigned.

To keep an older compiler, extract the SDK into a new directory. Run `.\eva.exe --version` there on Windows. On Linux x86-64, run `chmod +x eva-linux.elf` and `./eva-linux.elf --version`. Use the path to your compiler in place of `eva` below if it is not on PATH.

```text
eva new Counter
cd Counter
eva build
eva test
eva pack
```

Open `dist/web/Counter.html` and try the buttons. Share `dist/packages/Counter.zip`. The [project guide](docs/projects.md) covers console, native Windows and Android apps, the optional APK toolchain and running without changing PATH.

## Try macros and profiling

Run these commands from the extracted SDK on Windows, or [build from source](#build-on-windows-x64). The SDK includes the sample files and EvaView.

```text
.\eva.exe run examples/macros/main.eva
.\eva.exe expand examples/macros/main.eva
.\EvaView.exe --expansion examples/macros/expanded.json --step 3
.\eva.exe run --profile sample.json examples/profile.eva
.\EvaView.exe --profile sample.json
```

The [inventory example](examples/macros/README.md) shows when a macro
evaluates an expression twice. The [profiling example](docs/profile.md)
separates a function's own work from calls and time waiting for tasks.
Choose a new report name for each run. The [4.0 guide](docs/v4.md)
lists the supported targets, optional optimizations, library interface and
cross-build comparison tools.

## Our vision

Our goal is a high-performance, general-purpose language that coding assistants can write efficiently and people can understand by inspecting program behavior. You or your existing assistant edit `.eva` files directly. EvaScript compiles the program and checks it against independently defined rules. People use EvaView to review the results, resolve ambiguity and decide what may ship.

The [4.0.0 source build](docs/migration.md) includes an offline SDK, a persistent appointment application and a second exercise for [equipment loans](examples/loans/README.md). Work on ordinary scripts and review their results without connecting a model. The [roadmap](docs/roadmap-v3.md) keeps independent onboarding and a [five-person usability study](docs/study.md) open.

## Build a native Android checklist

[Pocket](examples/pocket/page.eva) uses EvaScript to add, complete, edit and
undo tasks. Try adding “Buy milk 🥛”, mark it complete, then close and reopen
the app. Saved tasks survive a cold start. Unsubmitted drafts stay in memory.

[Build the compiler on Windows](#build-on-windows-x64), install the
[Android tools](docs/android-native.md) and run this command at the repository root.

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/pocket/page.eva -ApplicationId org.evascript.demo.pocket -Title Pocket
```

NDK Clang builds arm64-v8a and x86_64 libraries. An Android text field works
with the system keyboard. EvaUI delivers `:input` events to the reducer and the
application chooses what to save with `:checkpoint`. The [host](android/README.md)
also runs the [counter](examples/ui/counter.eva) and the
[calculator](examples/calculator/eva06.eva). Custom renderers can use the
[kernel interface](docs/android-native.md#kernel-abi-1).


## Why do identical receipts hide different states?

On Windows x64, open **OpenReplay.exe** in the extracted SDK. At step 14 the same receipt accompanies five committed events on A and seven on B. Click **上一关键步** twice to find the extra booking at step 6 and the first disagreement at step 4. Compare the two notice thresholds in **静态定义**.

The [timeline guide](docs/timeline.md) covers read-only inspection, running both versions and continuing from a verified snapshot.

## Follow a request

Open [the behavior map](docs/evaview.md#behavior-map) after [building on Windows](#build-on-windows-x64). Start at the POST handler. Select the comparison of notice to the cancellation threshold. The two recorded steps show why 719 minutes fails and 720 passes. You can also follow a possible path to `UPDATE slots` or to the fee refusal.

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page rules --case 60
.\eva.exe inspect examples/calculator --json
```

The map reads ordinary projects without running them. Paths come from source. Actual values require a matching recording. Windows services now [commit memory on demand](docs/runtime.md#committing-worker-memory) and can [reuse SQLite connections](docs/storage.md#worker-connections) across requests.

The [appointment comparison](docs/performance-v3.1.md) covers 3.1, 3.0, Rust, Go and Python. Explore throughput, tail latency, durable commits, working set and private memory. [Reproduce the measurements](benchmarks/appointments/README.md) or build the offline viewer from the saved results.

```powershell
.\eva.exe run --tools benchmarks/appointments/view/build.eva
.\bin\EvaBench.exe
```

## Review one minute of difference

[Build EvaScript and EvaView on Windows](#build-on-windows-x64). Then open the appointment project from the checkout root.

```powershell
.\EvaView.exe --folder examples/appointments
```

A member wants to cancel booking **R-01**. The new rule allows free cancellation with 12 hours of notice. Select **719** and **720** at the upper right, then follow the four cards along the bottom. EvaView currently uses a Chinese interface.

| Evidence | 719 minutes | 720 minutes |
| --- | --- | --- |
| Click **取消预约** in the preview | Booking stays active | Cancellation succeeds |
| Open **执行判断** | Step 980 returns false | Step 1,318 returns true |
| Inspect slot B | 0 seats available, still 2 events | 1 seat available, 3 events |
| Compare with the independent rule | Case 1,439 retains the fee | Case 1,441 changes to free |

A mistaken implementation rounds up to the next hour. It passes all 50 whole-hour checks. Testing every minute exposes **59 incorrect decisions**, including 719. The corrected policy passes all 2,882 checks, with 720 intended changes and 2,162 preserved results. The overview joins separate synthetic runs. Opening a folder reads evidence locally and never starts the service.

Recheck the complete example with `.\eva.exe run --tools tools/recheck-appointments.eva -- bin/review`. It creates a fresh, isolated folder, reruns both policies, records new evidence and compares seven files byte for byte. Use a new directory for each run.

To try the real [desktop application and SQLite service](examples/appointments/README.md), build once into a fresh output directory. The launcher picks a private loopback port and keeps the database beside the application in `session-demo`. Only use synthetic data.

```powershell
.\eva.exe run --tools tools/build-appointments.eva
.\bin\v4.0.0\appointments\OpenAppointments.exe
```

[Language reference](docs/language.md) · [Standard library](docs/library.md) · [Diagnostics and trace formats](docs/contracts.md) · [Visual review guide](docs/evaview.md) · [Offline SDK and migration](docs/migration.md)

## Debug a booking step by step

Why does one minute change the fee? [Build the compiler](#build-on-windows-x64), then run the following commands from the checkout root. `eva debug` compiles a trusted script and pauses its native process at the comparison in the [booking policy](examples/booking/policy.eva#L15). The compiler records these steps automatically.

```powershell
.\eva.exe run --tools tools/build-viewer.eva
.\EvaView.exe --folder examples/booking --graph debug --case 2 --step 24 --compare 1
.\eva.exe debug --at policy.eva:15 examples/booking/main.eva
```

| Case | What arrived | Where the decision ended |
| --- | --- | --- |
| 1 | 719 minutes | The member pays. The threshold is 720. |
| 2 | 720 minutes | Cancellation is free. |
| 7 | `"720"` as text | Input validation returns `Err` before the fee calculation. |
| 10 | An already checked-in customer | Validation succeeds. The cancellation rule returns `Err`. |

In the live window, **→** binds `free` to `false`. Select **继续执行** to see the same expression evaluate to `true` for the next booking. The replay window compares two saved executions. Use **←** to inspect earlier bindings, **F10** to step over a call and **F12** to see the source. Opening a folder only reads local data.

The [debugging guide](docs/debug.md) covers recording arbitrary console scripts, limits and data privacy. See [records and results](docs/records.md) for the input contract and field relationships.

## Explore a project in EvaView

After [building on Windows](#build-on-windows-x64), open a folder to see the **project structure**, **module dependencies** and **function calls**. EvaView builds these graphs from the selected sources without running the project. It works offline.

```powershell
.\eva.exe --view examples/calculator
.\EvaView.exe --folder examples/fluxdrop --graph calls --focus game.eva::play
.\eva.exe inspect examples/calculator --json
```

Select `evaluate` in the calculator and follow `calculate` to the arithmetic module. In FluxDrop, inspect the six functions reached directly from `play`. Click a line number to open the call site, then press Ctrl+5 to return. Static edges show possible calls. Callback references, dynamic targets and dependencies outside the folder are identified separately. See the [index format and limits](docs/project-index.md) and [EvaView guide](examples/viewer/README.md).

## Review a business change

Two earlier examples also support a local release decision. In [checkout and returns](examples/returns/README.md), a support agent had already refunded 25 CNY and asked to refund another 49.99. DeepSeek's first runnable draft allowed it. The limit is 50 CNY per order, so a supervisor must decide. EvaScript found seven such failures. The repaired policy passed all 680 checks.

After [building on Windows](#build-on-windows-x64), try the recorded run. The desktop review opens with the source hidden. No API key, model download or external deployment is involved.

```powershell
.\eva.exe run --tools tools/release.eva -- demo returns auto recorded
```

Inspect case 200, compare the model's attempts and decide whether to allow the switch. After approval, a local gateway routes orders to the new service and back. The earlier service must honor an order captured at the new price. [Reproduce the release](docs/release.md) or use `shipping` in the same command for the 404-check shipping example.

The optional [repair controller](docs/repair.md) accepts recorded edits, a loopback model or an explicitly selected DeepSeek API model. A reviewer pins the rules, baseline and inputs. The model proposes line edits. EvaScript replays the original counterexamples and independently checks the entire approved scope, including cases the model never saw.

[Protected acceptance and replay](docs/guard.md) · [Behavior review](docs/review.md) · [Development roadmap through v2.0, in Chinese](docs/roadmap.zh-CN.md)

## A rule that looks right until you test it

Members get free shipping from 40 CNY. Everyone else keeps the existing threshold of 50 CNY. Two member examples alone can't distinguish a correct change from one that gives everyone free shipping at 40.

Here is a complete, runnable EvaScript program.

```eva
(fn fee [amount threshold] (if (>= amount threshold) 0 8))

(intent shipping
  (input [amount member] [[39 true] [40 true] [40 false] [50 false]])
  (candidates plan [[39 50] [40 50] [40 40]])
  (predict (fee amount (get plan (if member 0 1))))
  (example [39 true] 8)
  (example [40 true] 0)
  (preserve :regular-unchanged (not member) (fee amount 50)))

(print (solve shipping))
(print (get (counterexample shipping [40 40]) :input))
```

```text
[[40 50]]
[40 false]
```

The second line identifies a non-member ordering exactly 40 CNY. The rejected plan would charge 0 instead of 8. EvaScript checks the candidate rules against the inputs you declared. A successful check covers that finite set.

The [HTTP example](examples/server/policy.eva) expands the input set to 202 orders, requires a unique verified policy before listening, and uses the chosen rule for each request. The [interactive example](examples/intent.eva) shows how `ask` selects an input that separates surviving candidates.

## Build on Windows x64

Use PowerShell from a source checkout. The [bootstrap notes](bootstrap/README.md) explain the included seed executable, its source and its expected hash. Review those inputs before running them.

```powershell
git clone https://github.com/evascript-org/evascript.git
Set-Location evascript
.\bootstrap\eva-1.0-windows-x64.exe self --sdk . -o eva.exe
.\eva.exe run examples/hello.eva
.\eva.exe run examples/shipping-rule.eva
.\eva.exe run examples/booking/main.eva
.\eva.exe run --tools tools/build-viewer.eva
```

The compiler, runtime and application build tools are written in EvaScript. The compiler embeds the SDK. You can build and run these examples offline without Go, Python or Node.js.

Use `.\eva.exe run --tools tools/make-sdk.eva -- bin/portable` to build the full developer kit in a **new** directory. Extract `bin/portable/EvaScript-4.0.0-x64.zip` and run `.\eva.exe run --tools tools/verify-sdk.eva` from the extracted root. Use `--tools` or `--host` only with trusted code.

## Review an AI change without reading code

```powershell
.\eva.exe run --tools tools/build-viewer.eva
.\EvaView.exe --review
```

The native window opens a recorded shipping trial in Chinese. **Select order #162**, a member spending 40 CNY. The approved requirement makes shipping free. Switch from the first attempt to the second to see the fee fall from 8 to 0. Each order has GET and POST coverage.

| Recorded attempt | Old failures fixed | All requests matching | Orders charged incorrectly |
| --- | ---: | ---: | ---: |
| Original proposal | — | 402 / 404 | 1 / 202 |
| First model edit, discarded | 2 / 2 | 384 / 404 | 10 / 202 |
| Second model edit, retained | 2 / 2 | 404 / 404 | 0 / 202 |

Open **需求追问** to try an alternative rule for the 40 CNY boundary. **无源码盲测** hides the verdicts until you judge three changes. Decisions stay local. The exercise measures individual performance. The [independent user pilot](docs/roadmap.zh-CN.md) is still pending.

## Can a patch fix every counterexample and still be wrong?

Yes. In one shipping trial, a local model swapped the two possible fees. All **22 old failures** matched the expected answers. The independent review caught **382 new errors** in the other requests and discarded the patch. The same approved rules also let us check the model's successful repair.

EvaRepair opens with a [real two-attempt run](examples/shipping-repair/record/retry-trace.json). The first edit fixed a regular customer's fee but broke 20 member requests. The verifier supplied two new counterexamples. The second edit passed all 404 checks. Switch tabs to see the other two trials. The last command below reapplies both model replies and runs the checks locally without a model.

```powershell
.\eva.exe run --tools examples/shipping-repair/build.eva
.\bin\v4.0.0\EvaRepair.exe
.\eva.exe run --tools examples/shipping-repair/experiment.eva -- bin/recheck retry
```

[Live model setup and trust boundary](docs/repair.md) · [Shipping experiment](examples/shipping-repair/README.md) · [Accepted run](examples/shipping-repair/record/trace.json) · [Rejected run](examples/shipping-repair/record/rejected-trace.json)

## What if the agent edits the tests?

In the [shipping demo](examples/shipping-guard/README.md), deleting the two failing boundary cases makes all 402 remaining checks pass. Lowering the maximum order to 39 CNY makes all 160 remaining checks pass too. Both proposals are blocked before execution, as is a third proposal that rewrites the rule to match its own mistake.

```powershell
.\eva.exe run --tools examples/shipping-guard/build.eva
.\bin\v4.0.0\EvaGuard.exe
```

The build records five comparisons and four single-case replays. EvaGuard displays the captured evidence on the desktop or in `bin/v4.0.0/EvaGuard.html`. [Run the verifier directly](docs/guard.md#try-the-shipping-check) to check another implementation. Keep the verifier and the expected approval digest outside the proposing agent's control. A single matching replay cannot pass the full check.

## Catch an incorrect change and a missing change

The [shipping review](examples/shipping-review/README.md) includes a deliberately faulty proposal. On a 40 CNY order it incorrectly waives the non-member's 8 CNY fee and still charges the member 8 CNY. The second error is invisible if you only compare the old and new implementations.

```powershell
.\eva.exe review examples/shipping-review/api-regression.eva
.\eva.exe review examples/shipping-review/api.eva
.\eva.exe run examples/shipping-review/demo.eva
```

The first command **should fail** with exit 1. It finds 20 unexpected changes and two missed changes. The second checks the service's verified pricing policy and passes all 404 responses. The last command opens an EvaUI comparison of both runs. The review covers integer amounts from 0 through 100 CNY, two membership states and two HTTP methods. Add `--json --all` to either review command to inspect every response.

## Try a project

| Project | Command from the checkout |
| --- | --- |
| [Explore a policy with ambiguous examples](examples/intent.eva) | `.\eva.exe run examples/intent.eva` |
| [Verify 404 quotes without a socket](examples/server/check.eva) | `.\eva.exe run examples/server/check.eva` |
| [Run a calculator](examples/calculator/eva06.eva) | `.\eva.exe run examples/calculator/eva06.eva` |
| [Build EvaView for source and behavior review](examples/viewer/README.md) | `.\eva.exe run --tools tools/build-viewer.eva` |
| [Build Flux Drop as offline HTML](examples/fluxdrop/main.eva) | `.\eva.exe build --web examples/fluxdrop/main.eva -o bin/FluxDrop.html` |
| [Build a Linux HTTP server](runtime/http-linux.eva) | `.\eva.exe build --linux examples/server/main.eva -o bin/shipping.elf` |

After building EvaView, run `.\eva.exe --view examples/server`. The viewer opens files as text and provides source, compact and diagram views. Run only programs you trust. The compiler and native applications are not sandboxes.

### Make a request

Start the Windows service in one terminal. The second argument limits this example to two requests. Use a free local port if another server is using 8787.

```powershell
.\eva.exe build --windows examples/server/main.eva -o bin/shipping.exe
.\bin\shipping.exe 8787 2 60 4
```

In another PowerShell terminal, run the client.

```powershell
.\eva.exe run examples/server/client.eva
```

For the same 42 CNY order, the client receives totals of 42 for a member and 50 for a non-member. The service then exits. For a persistent local container, use [Docker Desktop](examples/server/docker/README.md) instead.

## Platform support

| Target | Supported in this checkout |
| --- | --- |
| Windows x64 | Full CLI, native EvaView and EvaUI, worker tasks, file tools, HTTP client and server, opt-in SQLite |
| Linux x86-64 | Native compiler, self-build, checks, console programs, multi-process HTTP server and cross-compilation |
| WebAssembly | Console modules with host imports and offline browser applications |

The [Linux CLI](docs/targets.md) can rebuild itself from source. This checkout uses a pinned Windows seed to produce the first compiler. The [target matrix](docs/targets.md#targets-and-dependencies) lists platform-specific capabilities. HTTP examples use loopback and supply no TLS or authentication.

## Build confidence

```powershell
.\tools\check.ps1
node tools/check-tree.cjs
.\tools\check.ps1 -Full
```

The first command verifies the seed, rebuilds the compiler twice, runs language tests, and builds the sample applications. Node.js is used for the optional repository check and the full independent test suite. See [contribution guidelines](CONTRIBUTING.md) and [security reporting](SECURITY.md).

[Compiler](compiler/src) · [Runtime](runtime) · [Standard library](stdlib) · [Examples](examples) · [Tests](tests/aot) · [Changes](CHANGELOG.md)
