# Target checks and native Linux builds

A target is a choice of runtime and entry contract. A lock fixes the local sources, imports, manifests and declared effects. A comparison identifies the compiler separately. EvaView reads the resulting data locally and never launches a reported artifact.

## Run the sample

From the checkout after the [quick check](https://github.com/evascript-org/evascript/blob/main/tools/check.ps1) on Windows x64, use a fresh output name for every report.

```powershell
$eva = '.\bin\check\eva.exe'
$app = 'examples/appointments'
& $eva package targets "$app/eva.lock" --root $app --plan "$app/targets.plan.json" -o bin/preflight.json
.\bin\check\EvaView.exe --folder $app --graph targets --case 4
```

The [plan](../examples/appointments/targets.plan.json) includes both desired builds and desired rejections. The 3.3.0 sample reproduces 12 images in two independent trees and rejects 7 unsupported combinations before building. In the saved view row 4 shows the Linux HTTP server. Row 5 follows the same entry to the missing listener capability on WASM. A green byte comparison and a test observation answer different questions. An empty observation means that these hosts supplied no comparable behavior sample for this entry.

All 12 images match the 3.2.0 builds byte for byte. The [original 103 observations](../examples/appointments/targets.tests.json) remain bound to eight matching image digests. Windows, Linux and Wasm each checked seven quote boundaries. Windows and Linux each served 29 loopback requests. Windows, a Wasm test host and Playwright Headless Shell each checked eight UI states. The 3.3 Windows check repeated the quote, HTTP and native and Wasm UI cases. An isolated Linux x86-64 guest repeated the quote and 29 loopback cases, verified all 12 images, rebuilt the Windows host and matched both Android source pairs. The browser observations come from the unchanged 3.2 web image. The [performance data](performance-v3.1.md) still describes the separately measured 3.1 builds.

The [paired report](../examples/appointments/targets.json) identifies the 3.3.0 Windows compiler by its full digest `31f5ed5f81a651ebcbc920ee2bb8c92fd01019353747362ba1203f09cd653daf`. The corresponding Linux compiler has SHA-256 `5eee6d723806d1699d702e7eb91630a73bf9f6f8fc50e1ab75598b65dd27d905`. Keep a matching compiler and sample together. When image bytes change, collect new observations for the changed images.

The Linux host check also compares four Android source files against `host-android.sha256` from Windows. It generates both the counter UI and a kernel with explicit UTF-8 imports, using the incoming compiler and a fresh self-build. The [Android guide](android-native.md) covers native linking and APK verification separately.

For an independent build, make a second fresh copy of the locked input directory. No change to either source tree is required.

```powershell
Copy-Item -Recurse -LiteralPath $app -Destination bin/second-tree
& $eva package targets "$app/eva.lock" --root $app --against bin/second-tree --plan "$app/targets.plan.json" --observed "$app/targets.tests.json" -o bin/compared.json
```

The Windows controller checks distinct directories using [directory handle identity](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-getfileinformationbyhandle), resolves both inventories, runs the same compiler separately, compares immutable byte arrays, then checks the input inventories and lock again. The caller supplies clean trees. Compare unsigned artifacts in isolation and keep the trees read-only during a real check. These consistency checks do not exclude an adversary changing files during execution. Package checks read the project and invoke only the toolchain. They do not execute the proposed program.

- `evascript.targets/v1` uses up to 24 unique triples of locked entry, profile and expected result. The expected values are `build`, `unsupported_target`, `unsupported_capability`, `ui_entry_required` and `incompatible_capabilities`. Static eligibility does not establish successful compilation. A required rejection is an explicit expectation.
- `evascript.target-tests/v1` binds each run to an input lock and the exact image hash. Rows hold an entry, target, artifact SHA-256 and 1–256 ordered samples. Each entry requires at least two different targets with equal sample counts. The controller compares every index, including zero. Each reported index differs on at least one host. Supply synthetic or redacted examples only. An observation is supplied data, never an approval or a signed receipt.
- `--against` enables compilation. Without it only graph checks run and observations are rejected. A mismatch in expected support, bytes or samples produces a diagnostic report and exit 4. Bad input, stale hashes or occupied output paths are rejected. Host interruptions return an incomplete result. The viewer checks the report content, source hashes, `eva.lock` and `targets.plan.json` before showing the data. It recomputes the displayed comparison from embedded observations. Repeat the check to verify a different compiler.

## Targets and dependencies

| Profile | Output | Host requirements |
| --- | --- | --- |
| windows | x64 PE | Windows x64. Console, native EvaUI, HTTP server and client, worker tasks. |
| storage | x64 PE | Windows with the optional system SQLite library. Explicit `--storage` grants access to the driver. |
| tools | x64 PE | Windows file and build primitives. Builds from scripts require an Eva compiler. |
| linux | x64 ELF | Linux x86-64 kernel. Static console and HTTP programs, including the Linux compiler. No native desktop, Windows client, SQLite adapter or Windows worker pool. |
| wasm | wasm32 | An embedding host for console output or the EvaUI event/render contract. |
| web | HTML with WASM | A browser supporting WebAssembly, a DOM and an EvaUI entry. |

[Android native emission](android-native.md) has a directory output containing a C source and an ABI header. Use direct `build --android` or `check --android`. The package planner above handles the single-file targets in the table. Its twelve-image comparison does not certify Android layouts or APKs.

For direct compilation choose `--windows`, `--linux`, `--wasm` or `--web`. The tools and storage profiles are Windows switches. A Linux host can produce their Windows executables using `--windows --tools` or `--windows --storage`. A module can require a narrower target list than the application. Static grants describe possible uses, with entry-specific restrictions on combining UI and listener or worker code.

## Bootstrap and Linux CLI

Verify the [pinned Windows seed](https://github.com/evascript-org/evascript/blob/main/bootstrap/README.md) before using it. A checkout can create the first Linux compiler without installing a Linux language runtime.

```powershell
.\bin\check\eva.exe self --linux -o bin/eva-linux.elf
```

On Linux copy the ELF and the example tree, then work offline.

```sh
chmod +x bin/eva-linux.elf
bin/eva-linux.elf check examples/appointments/main.eva
bin/eva-linux.elf run examples/appointments/quote.eva
bin/eva-linux.elf build examples/appointments/main.eva -o bin/service.elf
bin/eva-linux.elf sdk -o extracted-sdk
bin/eva-linux.elf self --sdk extracted-sdk -o bin/eva-next.elf
bin/eva-next.elf self --windows -o bin/eva-roundtrip.exe
sha256sum bin/eva-linux.elf bin/eva-next.elf
```

The ELF contains the full compiler source SDK, including both command drivers. From that point a trusted Linux compiler can rebuild successive versions on Linux without Windows. The initial trust path in this repository still starts from the pinned Windows binary. `sdk` requires a new directory. `run` needs an executable private directory under `/tmp`. The Linux CLI supports native checks, runs, SDK extraction, the four image emitters and [Android source generation](android-native.md). Project indexing, package and approval controllers, [dual-version timelines](timeline.md), interactive debugging and EvaView currently run on Windows.

[Linux host code](../compiler/src/linux-driver.eva) passes arguments directly to [execve](https://man7.org/linux/man-pages/man2/execve.2.html). [File operations](../runtime/linux-files.eva) use the [x86-64 syscall table](https://github.com/torvalds/linux/blob/master/arch/x86/entry/syscalls/syscall_64.tbl) and [stat layout](https://github.com/torvalds/linux/blob/master/arch/x86/include/uapi/asm/stat.h). Source reads check file type and size. Output uses a newly created sibling, a complete write, sync and rename. Failure does not truncate the prior image. The Linux process ABI here covers x86-64 only.

## Reproduce the evidence

[Windows tests](../tests/aot/targets.cjs) use two new source trees, direct and locked builds, separate SDK extractions, native and WASM execution, and 29 synthetic loopback responses. [Linux tests](../tests/aot/linux-host.sh) rebuild the compiler from the checkout and extracted SDK, return to the Windows host, rebuild every allowed artifact, and compare real Linux loopback replies. CI transfers a single test compiler, fixed digests and synthetic samples. It requires Node on Windows and a POSIX shell, core utilities and curl on Linux. These are independent test hosts.

To record an updated sample, choose an empty proof directory and run these commands from the repository on the corresponding systems, sharing just that directory. The optional browser pass uses the default Playwright headless shell with isolated offline contexts. The test needs an installed matching shell. Never use a personal browser profile.

```text
node tests/aot/targets.cjs bin/check/eva.exe bin/check/EvaView.exe bin/proof --collect
sh tests/aot/linux-host.sh bin/proof --collect
node tests/aot/preview-browser.cjs bin/proof --collect
node tests/aot/target-record.cjs bin/proof
```

Review the new `bin/proof/targets.tests.json` before supplying it to the comparison command. Replace the `--observed` argument with this newly collected file and choose a new output path. The sample checks seven cancellation boundaries on Windows, Linux and WASM, 29 HTTP status/body pairs on Windows and Linux, and eight UI states on Windows, an independent WASM host and the browser. A separate [component suite](evaui.md) exercises the full preview graph. A regression using the storage entry also compares relative and absolute entry paths. The SDK now emits the same source locations in both cases.
