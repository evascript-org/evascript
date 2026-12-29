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

## Bring dependencies to another project

The Windows CLI can transfer the complete dependency set of a checked project. Start with a reviewed lock. For an existing consumer, keep its own `eva.json`, its application sources and a fresh destination with no `packages` directory.

```powershell
$dir = "examples/appointments"
.\eva.exe package bundle "$dir/eva.lock" --root $dir -o deps.evapkg
```

Share the artifact and communicate the reported `sha256` through a trusted channel. A digest computed from an untrusted download alone cannot authenticate it. To try this locally, create a fresh test folder with the original app's declared modules. The following example reads the digest from the producer's original output file.

```powershell
$sha = (Get-FileHash -Algorithm SHA256 -LiteralPath deps.evapkg).Hash.ToLowerInvariant()
$copy = "booking-copy"
New-Item -ItemType Directory -Path $copy -ErrorAction Stop
Copy-Item "$dir/eva.json" $copy
foreach ($file in (Get-Content "$dir/eva.json" -Raw | ConvertFrom-Json).modules) {
    Copy-Item -LiteralPath (Join-Path $dir $file) -Destination $copy
}
.\eva.exe package vendor deps.evapkg --root $copy --sha256 $sha
.\eva.exe package check "$dir/eva.lock" --root $copy
```

For a different application, declare the same package set, including transitive requirements, in its own manifest. Run `package lock` there and review the resulting lock. This command never edits the consumer's manifest. `package check` validates the application imports. Vendoring verifies the dependency set independently of the application sources.

- A bundle contains only each package's `package.json`, listed UTF-8 modules and optional sibling `LICENSE`. It preserves source bytes, including line endings. The application and miscellaneous files stay local. The bundle digest includes the licenses, which are outside the source lock. Check any additional redistribution requirements separately.
- A transport is UTF-8 JSON (`evascript.bundle/v1`) limited to 1 MiB, 48 dependencies, 576 files and 512 directories. A package row holds its ID, manifest text, license text or `null` and an array of source texts in manifest order. No executable installer or arbitrary destination paths are accepted.
- The importer checks the exact digest before decoding, validates package identities, dependency ranges and cycles, and indexes imports, permissions and exports in a fresh staging directory. Publication renames the validated directory without replacing any existing destination. It never runs the third-party application. Use a stable local workspace without concurrent writers. An interruption can leave a `.eva-vendor-*` staging directory. Review before removal.

## Library targets

Use `library` for a C implementation and `library-wasm` for a WebAssembly library. Declare the `extension` capability for `std/extension` imports. `package build` produces one locked `.c` or `.wasm` file. Compile the C output with the matching SDK's `runtime/eva_library.h` on the include path. For example, use `-Iruntime` from the SDK root. The ordinary [library command](extensions.md) emits both C and header in a new directory. Package builds and two-root comparisons use the same compiler settings.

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
