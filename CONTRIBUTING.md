# Contributing to EvaScript

Reports and pull requests in English or Chinese are welcome. Use English for code identifiers and source comments. User interface text can live in locale files.

## Start with a small example

1. Check [existing issues](https://github.com/evascript-org/evascript/issues). If the report involves a vulnerability or private data, use [private reporting](SECURITY.md).
2. Show the shortest synthetic `.eva` input that captures the behavior. Include the compiler version, the selected target and the expected and observed results.
3. For a language change, describe what happens to existing programs, how errors are reported and how the behavior differs across targets.
4. Keep discussion about the code. Treat contributors respectfully and give concrete feedback.

## Check a change

The full suite starts on Windows x64. Review [the bootstrap process](bootstrap/README.md), then run these commands at the root. The [Linux host test](docs/targets.md#reproduce-the-evidence) rebuilds the compiler and compares the resulting programs on Linux x86-64.

```powershell
.\tools\check.ps1
.\tools\check.ps1 -Full
```

The first command verifies the seed and compiles a fresh compiler under `bin/check`. It checks language examples, WebAssembly, Linux ELF output, the viewer, the calculator and the service. The full check additionally uses Node.js 22 or newer as an independent test host. It tests HTTP behavior on loopback and rebuilds programs in a temporary directory with an empty PATH. No npm install is required.

Release maintainers can build the two small CLI downloads from a fresh
offline SDK using PowerShell 7.4 or newer. Start in the repository root
after the full check. The SDK directory must be new.

```powershell
.\bin\check\eva.exe run --tools tools/make-sdk.eva -- bin/release
.\tools\make-cli.ps1 -Sdk bin/release/EvaScript-5.0.0-x64.zip
```

Extract each download on its matching system and run `tests/aot/apps.cjs`
with Node and the extracted compiler path. The [project guide](docs/projects.md)
also covers the four end-user commands and the optional Android toolchain.

### Build the Windows installer

Use [tools/make-msi.ps1](tools/make-msi.ps1) on Windows x64 with PowerShell 7.4+
and a verified **stable** SDK. For 3.5.1, build the SDK from the `v3.5.1` source
tag using the commands above from that version. Run the installer script from
this checkout, supplying the resulting ZIP and a new output directory.

```powershell
.\tools\make-msi.ps1 -Sdk .\EvaScript-3.5.1-x64.zip `
    -Sha256 34b7e1c188bb531b37e1c40096c07eeaee5578d115167dd963ff6de814bce0cb `
    -OutputDirectory .\bin\installer
```

The script checks the archive digest and the manifest entries it packages.
It rejects preview versions. The MSI uses Windows Installer for per-user
installation, repair and removal. Each build gets a new package code, so
compare installed file hashes when reproducing a release. Publish the hash
of the exact MSI you tested and state whether it is signed.

The Windows installation job uses a clean hosted runner and the pinned
4.0.0 installer. It exercises upgrade, refusal of a downgrade, repair and
uninstall in both the default directory and a personal bin directory.
It also tests a fresh install. The release MSI is the one from that job.
Only run `tests/aot/installer-upgrade.ps1` on a disposable Windows account.

### Goal service stability

Run a short, local service test with
`node tests/aot/goal-service/run.cjs bin/check/eva.exe`. On Linux, supply the
Linux compiler path. The client checks every reply against a separate
enumeration of feasible assignments. An accepted repair must leave the
server's original policy available to subsequent requests.

For the extended Windows test, run
`./tests/aot/goal-service/monitor.ps1 -Compiler bin/check/eva.exe` in PowerShell 7.4+.
The default test holds one process open for at least two hours. It sends
345,600 requests in 14,400 waves and samples the server's private memory,
working set, handles and threads. Failed responses, unreclaimed request
allocations and handler errors fail the test. After warm-up the last fifth
of samples may grow by at most 4 MiB of median private memory, four handles
or one thread compared with the second fifth. Review the samples for trends.

### Focused checks

| Change | Useful focused checks after building |
| --- | --- |
| Language or compiler | `node tests/aot/suite.cjs bin/check/eva.exe` |
| App projects and packaging | `node tests/aot/apps.cjs bin/check/eva.exe` |
| Behavior review and shipping routes | `node tests/aot/review.cjs bin/check/eva.exe` |
| Review UI and CLI evidence | `node tests/aot/review-ui.cjs bin/check` |
| Protected acceptance, tampering and replay | `node tests/aot/guard.cjs bin/check/eva.exe` |
| EvaGuard and captured evidence | `node tests/aot/guard-ui.cjs bin/check` |
| Repair, live protocol test double and recorded replies | `node tests/aot/repair.cjs bin/check/eva.exe` |
| EvaRepair and the recorded model run | `node tests/aot/repair-ui.cjs bin/check` |
| Four protected projects | From a trusted checkout, run `.\tools\check-approval.ps1 -Project <proposed-directory>` |
| JSON | `node tests/aot/json.cjs bin/check/eva.exe` |
| Parallel workers | `node tests/aot/workers.cjs bin/check/eva.exe` |
| Server | `node tests/aot/server.cjs bin/check/EvaLocal.exe` |
| Viewer on Windows | `node tests/aot/viewer.cjs bin/check/eva.exe bin/check/EvaView.exe` |
| Native review, case replay and decisions | `node tests/aot/viewer-review.cjs bin/check/eva.exe bin/check/EvaView.exe` |
| Game on Windows | `node tests/aot/game.cjs bin/check` |
| Linux target | [Build the local image](examples/server/docker/README.md) and run `.\tests\aot\linux.ps1` |
| Language and installed library | `node tests/aot/language.cjs bin/check/eva.exe` and `node tests/aot/catalog.cjs bin/check/eva.exe` |
| Linked application review | `node tests/aot/journey.cjs bin/check/eva.exe bin/check/EvaView.exe` |
| Multi-process storage and recovery | `node tests/aot/appointments.cjs bin/check/eva.exe bin/check/EvaView.exe` |
| Native desktop and service | `node tests/aot/desktop.cjs bin/check/eva.exe` |
| Target comparison | `node tests/aot/targets.cjs bin/check/eva.exe bin/check/EvaView.exe bin/proof` using a new proof directory |
| Offline SDK and inventory | `.\tests\aot\portable.ps1 -Compiler .\bin\check\eva.exe` |

The [public release inventory](tools/sdk-files.eva) and [application list](tools/studio-files.eva) are explicit. Include new shipped files there and test a clean extraction. Keep local data, raw logs, participant responses and credentials outside of every list.

For a runtime or compiler change, add a regression test. Include both native and WebAssembly coverage when both support the feature. If you add an SDK input, update [compiler/sdk.txt](compiler/sdk.txt) or [compiler/sources.txt](compiler/sources.txt). Keep the seed source frozen unless intentionally replacing the bootstrap compiler.

The [original protected checks](docs/guard.md) and [matrix checks](docs/audit.md) use the base revision's approval on pull requests. Keep policy implementation changes separate from changes to the specification, scope and examples. If the requirements change, document the new expectation for independent review before updating the approved snapshot and pin. Do not regenerate the lock in order to make a failing implementation pass.

## Before opening a pull request

Stage only the files you meant to change. Review the exact staged diff, inspect your configured Git author identity locally, and run the tracked-file check.

```powershell
git diff --cached --stat
git diff --cached --check
git diff --cached
node tools/check-tree.cjs
```

The check reads Git blobs from the index. It detects common secret formats, workstation paths, personal email addresses, generated files and unreviewed binaries. It cannot recognize every private value. Review file names, commit messages, author details and any images yourself. Never paste tokens, machine names, customer data, absolute personal paths, raw logs or unsanitized screenshots into a public issue.

Describe the behavior change, list the tests you ran and note unsupported platforms. For performance reports include the workload, build mode, concurrency, repeats, latency and errors. Keep performance comparisons reproducible.

Contributions are distributed under the [MIT License](LICENSE). Submit only work you have the right to contribute.
