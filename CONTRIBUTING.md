# Contributing to EvaScript

Reports and pull requests in English or Chinese are welcome. Use English for code identifiers and source comments. User interface text can live in locale files.

## Start with a small example

1. Check [existing issues](https://github.com/evascript-org/evascript/issues). If the report involves a vulnerability or private data, use [private reporting](SECURITY.md).
2. Show the shortest synthetic `.eva` input that captures the behavior. Include the compiler version, the selected target and the expected and observed results.
3. For a language change, describe what happens to existing programs, how errors are reported and how the behavior differs across targets.
4. Keep discussion about the code. Treat contributors respectfully and give concrete feedback.

## Check a change

The compiler host is Windows x64. Review [the bootstrap process](bootstrap/README.md), then run these commands at the root.

```powershell
.\tools\check.ps1
.\tools\check.ps1 -Full
```

The first command verifies the seed and compiles a fresh compiler under `bin/check`. It checks language examples, WebAssembly, Linux ELF output, the viewer, the calculator and the service. The full check additionally uses Node.js 22 or newer as an independent test host. It tests HTTP behavior on loopback and rebuilds programs in a temporary directory with an empty PATH. No npm install is required.

| Change | Useful focused checks after building |
| --- | --- |
| Language or compiler | `node tests/aot/suite.cjs bin/check/eva.exe` |
| Behavior review and shipping routes | `node tests/aot/review.cjs bin/check/eva.exe` |
| Review UI and CLI evidence | `node tests/aot/review-ui.cjs bin/check` |
| Protected acceptance, tampering and replay | `node tests/aot/guard.cjs bin/check/eva.exe` |
| EvaGuard and captured evidence | `node tests/aot/guard-ui.cjs bin/check` |
| Repair, live protocol test double and recorded replies | `node tests/aot/repair.cjs bin/check/eva.exe` |
| EvaRepair and the recorded model run | `node tests/aot/repair-ui.cjs bin/check` |
| Approved shipping policy | From a trusted checkout, run `.\tools\check-approval.ps1 -Project <proposed-directory>` |
| JSON | `node tests/aot/json.cjs bin/check/eva.exe` |
| Parallel workers | `node tests/aot/workers.cjs bin/check/eva.exe` |
| Server | `node tests/aot/server.cjs bin/check/EvaLocal.exe` |
| Viewer on Windows | `node tests/aot/viewer.cjs bin/check/eva.exe bin/check/EvaView.exe` |
| Native review, case replay and decisions | `node tests/aot/viewer-review.cjs bin/check/eva.exe bin/check/EvaView.exe` |
| Game on Windows | `node tests/aot/game.cjs bin/check` |
| Linux target | [Build the local image](examples/server/docker/README.md) and run `.\tests\aot\linux.ps1` |

For a runtime or compiler change, add a regression test. Include both native and WebAssembly coverage when both support the feature. If you add an SDK input, update [compiler/sdk.txt](compiler/sdk.txt) or [compiler/sources.txt](compiler/sources.txt). Keep the seed source frozen unless intentionally replacing the bootstrap compiler.

The [protected shipping check](docs/guard.md) uses the base revision's approval on pull requests. Keep policy implementation changes separate from changes to the specification, scope and examples. If the requirements change, document the new expectation for independent review before updating the approved snapshot and pin. Do not regenerate the lock in order to make a failing implementation pass.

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
