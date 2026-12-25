# Changelog

## 1.6.0 · Behavior review and acceptance

- Added [`eva review` and `std/review`](docs/review.md) for comparing a baseline and a proposal with an independent expectation over a finite domain.
- Added separate results for unexpected changes, missed changes, wrong values, open questions and incomplete checks. Exit codes and versioned JSON support automated callers.
- Added a [shipping demonstration](examples/shipping-review/README.md) with intentionally flawed proposals, an EvaUI desktop and offline web comparison, and independent loopback tests of 808 GET and POST responses.
- Added cross-target tests and the [v1.6 through v2.0 development plan](docs/roadmap.zh-CN.md).

## Initial public source snapshot · 1.5.0+linux

- Self-hosted compiler for Windows x64, with the original 1.0 seed and its recovered SDK sources.
- Native Windows and WebAssembly output, offline HTML applications and an experimental Linux x86-64 console target.
- Modules, closures, pattern matching and executable intent checks over finite domains.
- Standard modules for JSON, routing, HTTP, ZIP archives, intent solving and parallel tasks.
- Windows worker threads, an experimental Linux multi-process listener and a local Docker example.
- EvaView, EvaCalc, Flux Drop and a shipping service with an independent set of order checks.
- Offline build verification, an independent test suite and a tracked-file privacy check.

This is a source snapshot of the current development tree. Version 1.5.0+linux identifies this compiler build. The Linux port is limited to the capabilities listed in [platform support](README.md#platform-support).
