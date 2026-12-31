# EvaScript 5.0.0-preview.4 · Offline SDK

[简体中文](README.zh-CN.md) · [Migration](docs/migration.md) · [Language](docs/language.md) · [Library](docs/library.md) · [MIT license](LICENSE)

## Write and verify a decision

Run the [goal project](docs/goals.md) from the extracted folder. Edit
`Orders/assets/dispatch.goal` and rebuild to change the objective.

~~~powershell
.\eva.exe new Orders --template goal
.\eva.exe test Orders
.\eva.exe goal Orders/assets/dispatch.goal --run "[5,3]"
.\eva.exe pack Orders
.\eva.exe run examples/continuity/capacity.eva
~~~

## Try module handoff in 5.0

In the extracted directory, use PowerShell to run the [queue example](docs/evolution.md).
It finds the shortest input sequence that calls the wrong ticket and hands
the current state to the one implementation that passes.

~~~powershell
.\eva.exe new Relay --template evolution
.\eva.exe test Relay
.\eva.exe run Relay/src/main.eva
.\eva.exe build Relay
.\eva.exe run Relay/src/rebuild.eva
.\eva.exe run Relay/src/discover.eva
.\eva.exe run Relay/src/connect.eva
.\eva.exe synth Relay/assets/school.json -o Relay/build/connected.eva
.\eva.exe check Relay/build/connected.eva
.\eva.exe synth Relay/assets/reservations.json -o Relay/build/recovered.eva
.\eva.exe check Relay/build/recovered.eva
~~~

The [packing line and school](docs/discovery.md) show how to find missing
fields and distinguish two routes. The school uses two probes to order
two learned services and checks 39 histories before switching. The JSON
example produces the same standalone module.

The [inventory example](docs/synthesis.md) starts with zero samples. Failing
orders refine the candidate, which must pass the live session and two more
starting states. The next two orders reserve five and three units. The last
two commands build and check source from a separate file of observations.
Use a new output name each time.

## Profiling introduced in 4.0

Run `.\eva.exe --version` from this directory. To see how the profiler
accounts for nested calls and parallel tasks, run
`.\eva.exe run --profile sample.json examples/profile.eva` with a new
filename and open `.\EvaView.exe --profile sample.json`. See the
[4.0 guide](docs/v4.md) for CPU options, buffers, offline dependencies
and the C and WebAssembly library interfaces.

## Try expression macros

Use `.\eva.exe run examples\macros\main.eva` and `.\eva.exe expand examples\macros\main.eva` to compare execution and expansion. Inspect a saved step with `.\EvaView.exe --expansion examples\macros\expanded.json --step 3`. See [expression macros](docs/macros.md).

## Create an app

```powershell
.\eva.exe new Counter
.\eva.exe build Counter
.\eva.exe test Counter
.\eva.exe pack Counter
```

Open `Counter/dist/web/Counter.html` and share `Counter/dist/packages/Counter.zip`.
The compiler includes all four [project templates](docs/projects.md).

This SDK includes a self-hosted compiler, native EvaView, applications
and synthetic data. Compare your ZIP hash to a trusted source before running
its programs. Extract into a writable directory and start in the extracted root.

```powershell
.\eva.exe run --tools tools/verify-sdk.eva
.\OpenReplay.exe
```

## Build an Android APK

Set up the local [JDK, Android SDK and NDK](docs/android-native.md). Compile the same counter for arm64-v8a and x86_64 from this folder.

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/ui/counter.eva -ApplicationId org.evascript.demo.counter -Title Counter
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/pocket/page.eva -ApplicationId org.evascript.demo.pocket -Title Pocket
```

The second command builds [Pocket](examples/pocket/page.eva). Add and check off a task, close the app, then open it again. Only committed tasks are saved.

For a source-only check without Android tools, use `pwsh -NoProfile -File ./android/Test-Build.ps1 -GenerateOnly`. The [kernel interface](docs/android-native.md#kernel-abi-1) supports custom hosts.

## Compare two versions

Double-click **OpenReplay.exe**. Both versions return the same receipt at step 14. Why do they have five and seven committed events? Click **上一关键步** twice to visit steps 6 and 4. Open **静态定义** to compare the two thresholds. Viewing a record runs no project code. The [timeline guide](docs/timeline.md) explains the counter, explicit execution and recovery from step 6.

## Browse a project

```powershell
.\EvaView.exe --folder examples/appointments
```

Use the [behavior map](docs/evaview.md#behavior-map) to follow a possible path from the request to the cancellation threshold, then open the two recorded steps.

```powershell
.\EvaView.exe --folder examples/appointments --graph behavior --focus service.eva::post --page rules --case 60
```

## Compare five appointment services (3.1 measurements)

Open `bin/v5.0.0-preview.4/EvaBench.exe` or the adjacent offline `EvaBench.html`.
Press **1–5** to switch groups, then Left or Right to change workloads.
Select a column to chart a metric. Page **3** counts real commits. Page
**4** isolates SQLite reuse in the first two rows. The application displays
[recorded results](docs/performance-v3.1.md) without starting a load test.

## Follow a booking

A member may cancel for free at least 12 hours in advance. Compare **719** and
**720** at the upper right. Use the four cards to open the recorded control,
the actual branch, the transaction and the acceptance row. EvaView has a
Chinese interface. The [guide](docs/evaview.md) maps labels to commands.
Opening a folder never starts the service.

Run `.\eva.exe run --tools tools/recheck-appointments.eva -- bin/review`
to reproduce seven reports, including the 59 incorrect waivers. Use a new
output directory each time. See [reproduction steps](examples/appointments/README.md#reproduce-acceptance).

To try the desktop application, open
`bin/v5.0.0-preview.4/appointments/OpenAppointments.exe`. Press **1**, **R**, **2**,
**Left**, **3** to book, retry, move and attempt a cancellation one minute too
early. **Right**, **3** now frees the slot. Close the window and reopen it
to check persistence. This example uses a private loopback service with no
authentication. Keep all data synthetic.

[Use a different session or an older service](examples/appointments/README.md) ·
[Explore equipment loans](examples/loans/README.md) ·
[Inspect the calculator](examples/calculator/README.md) ·
[Run FluxDrop](examples/fluxdrop/README.md)

## Build on Windows x64

Use the included compiler. You can work offline with an empty search path.
Choose new output directories for the SDK and locked application builds.

```powershell
.\eva.exe run examples/hello.eva
.\eva.exe check --json examples/appointments/desktop.eva
.\eva.exe run tests/aot/language.eva
.\eva.exe run --tools tools/make-sdk.eva -- bin/rebuilt
Get-FileHash .\bin\rebuilt\EvaScript-5.0.0-preview.4-x64.zip
```

Only enable `--tools`, `--storage` or `--host` for trusted sources.
The [source checkout](https://github.com/evascript-org/evascript) includes
the original Windows seed, CI workflows and repository checks.

## Platform support

- Windows x64 provides the full command line, desktop tools and the optional SQLite adapter.
- Linux x86-64 provides a native compiler, console programs and a multi-process
  HTTP server. Run `chmod +x eva-linux.elf` then `./eva-linux.elf run examples/hello.eva`.
- WebAssembly modules need a host. The supplied HTML applications open offline.

[Target matrix](docs/targets.md) · [Evidence formats](docs/contracts.md) ·
[Open independent review checks](docs/study.md)
