# Local packages and locked builds

Use a folder with [eva.json](../examples/appointments/eva.json), its sources and a local `packages/<name>/package.json` for each dependency. There is no registry lookup, network installation, cache, executable manifest or post-install step. The Windows CLI embeds its controller. Existing relative imports and `std/` imports keep working without a package command.

```powershell
$dir = "examples/appointments"
.\eva.exe package lock --root $dir -o fresh.lock
.\eva.exe package check fresh.lock --root $dir
.\eva.exe package check fresh.lock --root $dir --target linux --entry main.eva
.\eva.exe package build fresh.lock --root $dir --target windows --entry quote.eva -o Quote.exe
.\eva.exe package build fresh.lock --root $dir --target wasm --entry preview.eva -o Preview.wasm
.\eva.exe package report fresh.lock --root $dir -o new-packages.json
.\EvaView.exe --folder $dir --graph packages --case 1
```

Every output must be new. Keep the previous reviewed lock, inspect changes and select the reviewed replacement explicitly. The viewer reads `packages.json` at the folder root. Use `--previous older.lock` with report to compare versions, interfaces and declared capabilities. Replacing both a lock and its sources is possible. A lock is a reproducibility input, not an authorization.

## Manifest

`evascript.package/v1` has eight shared keys. The application additionally lists its local `packages`. One solver selects exactly one version per name. All packages must be reachable through `requires`. Cycles, missing dependencies, undeclared imports, duplicate ownership and conflicting requirements are errors. Successful lock output contains only project-relative paths and digests.

| Field | Contract |
| --- | --- |
| schema, name, version | Format above, portable lower-case identifier, three decimal components without leading zeroes. No prerelease or build suffixes. |
| modules | Ordered list of owned source files, relative to the manifest. Imports must stay in this closed set or resolve to embedded standard modules. |
| exports | Pairs of module path and the full public name list. Private modules may be imported inside their own package. An import across package boundaries requires an explicit public module and a dependency declaration. |
| requires | Pairs of package name and version. Plain or `=` means exact. Tilde stays within a minor version. Caret preserves the leftmost nonzero component and never permits a downgrade. |
| targets | Permitted build modes. A reachable dependency can narrow them. |
| capabilities | Upper bound on the detected external dependencies. The compiler still enforces its own host and target rules. |

The closed inventory covers the named applications and packages. Standalone fixtures in the same folder can have separate manifests, such as the [independent audit](audit.md). The check uses the compiler's lexical index and includes source bytes, import edges, standard module names, public interfaces, selected versions and manifest digests. The compiler checks the snapshot again after building into a private directory and publishes only after successful comparison. Use an isolated, stable checkout and an independently trusted compiler when building untrusted changes. Neither a static scan nor pre/post checks provide filesystem isolation against concurrent writers. The tool does not launch the resulting program.

`package check --entry ... --target ...` follows the requested application's transitive imports and reports the path to an unsupported target before compilation. A build records the binary size, SHA-256 and compiler identity. The local build controller reads index documents up to the JSON limit and accepts artifacts up to 4 MiB. Exit 4 indicates a rejected input. Exit 3 means evidence could not be completed.

### Three kinds of information

1. The manifest declares capabilities such as network listener, network client, build tools, UI, workers and native host.
2. The index records standard imports, lexical references to privileged file primitives, window declarations and host forms. It includes the module and source location. Unused imports can still appear. A shadowed local variable with the same name as a primitive does not count.
3. A supplied session can record a subset of the indexed sites. Use `--observed session.json` with report. A document has schema `evascript.observed/v1`, `lock` equal to the exact lock digest, and `events` from its `access` list in the form `[file,line,name,capability]`. Without a session the view says no observations. A declaration never stands in for an execution. Matching a site and digest does not prove who supplied a trace.

## Standard library additions

- `std/collections` has ordered indices, reverse, concat, append, map-indexed, flat-map, zip, find returning Option, every?, any?, contains?, unique, group-by and index-by. Builders for indices, reverse and concatenation are linear. Indices and joined results are bounded at 1,048,576 elements.
- `std/date` converts Gregorian dates between years 1 and 9999 to and from UTC days. Day zero is 1970-01-01. Weekdays run from 1 for Monday to 7 for Sunday. Conversion failures return Err.
- `std/time` handles whole UTC seconds, days, durations, clocks, remaining time and explicit deadlines. Negative timestamps use floor division. Business logic receives its clock value from its caller. Local time zones, daylight saving and leap seconds are outside this API.
- `std/path` normalizes relative project paths, checks lexical escapes, joins components and extracts parent, name and extension. It makes no filesystem calls and provides no symlink protection.
- `std/test` offers named checks, comparisons, tables, data-only summaries and a failing runner. Empty test runs do not pass. [Executable examples](../tests/aot/library.eva) are compared between native and WASM.
- `std/ui` embeds EvaUI. The existing relative file stays available. `std/insight` constructs data-only reports. A trusted producer supplies its hash function. Opening one in EvaView never executes project code.
