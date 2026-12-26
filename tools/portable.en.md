# EvaScript 3.0.0 · Offline SDK

[简体中文](README.zh-CN.md) · [Migration](docs/migration.md) · [Language](docs/language.md) · [Library](docs/library.md) · [MIT license](LICENSE)

This candidate includes a self-hosted compiler, native EvaView, applications
and synthetic data. Compare your ZIP hash to a trusted source before running
its programs. Extract into a writable directory and start in the extracted root.

```powershell
.\eva.exe run --tools tools/verify-sdk.eva
.\EvaView.exe --folder examples/appointments
```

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
`bin/v3.0.0/appointments/OpenAppointments.exe`. Press **1**, **R**, **2**,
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
Get-FileHash .\bin\rebuilt\EvaScript-3.0.0-x64.zip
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
