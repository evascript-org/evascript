# Android native compilation

[简体中文](android-native.zh-CN.md) · [EvaUI](evaui.md) · [Build the SDK](migration.md)

An existing EvaUI app can keep the same state, layout, update function and
bindings on desktop, Web and Android. The host supplies input, drawing and
timers. EvaScript decides which controls changed and what they display.

## Build a debug APK

Use PowerShell 7.4 or later on Windows x64. Install JDK 17, Android SDK
Platform 36, Build Tools 36.0.0 and NDK 27.0.12077973. Set `JAVA_HOME` and
`ANDROID_SDK_ROOT`, or pass `-Jdk`, `-Sdk` and `-Ndk` with their local
directories. With the NDK under the SDK's `ndk/27.0.12077973` folder,
the script finds it automatically. No download or emulator is required.

From the extracted SDK root, or a checkout with a freshly built `eva.exe`,
run the following command.

```powershell
pwsh -NoProfile -File ./android/Build.ps1 -Source examples/ui/counter.eva -ApplicationId org.evascript.demo.counter -Title Counter
```

For the calculator, use `-Source examples/calculator/eva06.eva` and give it
a separate application ID. The [build script](../android/Build.ps1) copies
the project-relative imports, calls the compiler and links the UI with the
[JNI bridge](../android/native/bridge.c). The [Android host](../android/host/EvaActivity.java)
draws through View and Canvas. The APK targets API 36 and runs on API 26+
with arm64-v8a or x86_64. It requests no Android permissions.

Read `Apk`, `SourceReport` and `Report` in the command result. Each invocation
uses a fresh directory under `out/` and deletes its temporary signing key.
The debug APK and signature can change between builds. Compare the C,
headers and two native libraries separately. Use a distinct application ID
for tests. The script never installs or removes an application.

Run `pwsh -NoProfile -File ./android/Test-Build.ps1` to check input digests,
missing imports, both native libraries, alignment and signing. Add
`-GenerateOnly` to run the compiler checks without Android tools.
For another project use `-ProjectRoot` and a source relative to that root.
The script supports local relative modules. A custom kernel needs its own
adapter. See the [host notes](../android/README.md) and [license](../android/LICENSE).

## Generate native source

From an extracted SDK on Windows x64, choose two new output directories.

```powershell
.\eva.exe check --android --json examples/ui/counter.eva
.\eva.exe build --android examples/ui/counter.eva -o bin/counter-native
.\eva.exe build --android --kernel examples/systems/kernel.eva -o bin/kernel-native
```

The first command reports `target: "android"` without executing the entry or
writing files. The other commands write one C file and one header each. The
compiler carries its source templates. Generating this pair requires no NDK,
browser, JavaScript engine, Go or Python installation. Use `./eva-linux.elf`
in place of `.\eva.exe` on an x86-64 Linux compiler host.

| Input | Files | Entry point for a host |
| --- | --- | --- |
| Ordinary EvaUI | `eva_native.c`, [eva_native.h](../runtime/eva_native.h) | Create an instance, then start it. |
| Kernel with `--kernel` | `eva_kernel.c`, [eva_kernel.h](../runtime/eva_kernel.h) | Call a declared function by name. |

Use `--ui` when an expression computes the final application map. The compiler
recognizes a literal map with `:view`, `:bind` and `:update` automatically. A
host still needs to validate the result of a computed entry at runtime.
The Android source target rejects `--host`, `--storage`, `--tools` and native
Windows system primitives. Choose one target at a time. Existing
`--web` and `--wasm` output formats stay available.

## Compile the core with the NDK

The following Windows example uses the NDK selected by `ANDROID_NDK_HOME`.
The source command produces an ABI library input. For a custom Java host,
link the JNI adapter with this file in the same shared library. Keep debug
keys and build directories outside the source and SDK inventories.

```powershell
$cc = Join-Path $env:ANDROID_NDK_HOME 'toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe'
foreach ($cpu in 'aarch64','x86_64') {
    & $cc "--target=$cpu-linux-android26" -std=c99 -O2 -ffp-contract=off -fPIC -shared `
        '-Wl,--no-undefined,-z,max-page-size=16384' bin/counter-native/eva_native.c `
        -o "bin/counter-native/$cpu.so"
    if ($LASTEXITCODE) { throw "NDK build failed for $cpu" }
}
```

The compiler uses its existing portable instruction selector, whose
function bodies use WebAssembly instruction encodings. During the build it
translates all operations into C expressions, local slots, branches and
calls. The generated data block contains constants and initial data. NDK
Clang emits machine code for the selected CPU. Execution needs no Wasm
module, interpreter, JIT, JavaScript or WebView. The C templates use the
platform C library, virtual memory and a protected error boundary.

## EvaUI ABI 1

1. Pass the ABI number, a user pointer and non-null `open`, `paint` and
   `frame` callbacks to `eva_native_create`. The `write` callback is optional.
   Creation copies the host fields and does not run the application.
2. Call `eva_native_start` once. Use the logical dimensions supplied to
   `open`. Retain controls by index. Apply each of the 15 fields from
   `EvaPaint` and copy all strings you retain before returning from the callback.
   A new frame can replace only a few controls. Draw them in index order.
3. Send button indexes with `eva_native_click`. Use `eva_native_key` for
   1–1023 bytes of standard UTF-8 and a repeat flag of 0 or 1. JNI modified
   UTF-8 encodes supplementary characters differently. Use standard UTF-8
   byte arrays for keys and text. A frame delay of zero cancels the timer.
   Preserve a pending timer when `keep` is set. Use `eva_native_tick` on expiry.
4. Nonnegative status includes ignored input. A negative status has a
   message in `eva_native_error`. Invalid arguments are recoverable.
   Destroy and recreate a trapped instance. Other instances keep their state.
   `eva_native_heap` reports bytes in use in the active value space after
   dispatch. It excludes host graphics, native stacks and unused virtual pages.

## Kernel ABI 1

All kernel functions appear under their original UTF-8 names, including
hyphens. External functions appear only in the import list. Inspect
`eva_kernel_import_count`, `eva_kernel_import`, `eva_kernel_export_count` and
`eva_kernel_export` before binding a host. The descriptors are immutable.

Supply one callback per distinct declared module and function name with
the exact argument count. Extra, duplicate or missing imports fail creation.
Only a kernel with no imports accepts a null host. The instance copies the
callbacks and user pointer. Keep the referenced user data alive.

`eva_kernel_call` accepts 0–32 signed 32-bit arguments and a result pointer.
It returns zero on success. Even a negative function result is valid. On
failure the result stays unchanged. Creation never calls `main`. For the
example above, explicitly calling `main` with zero arguments returns 47.
A library can also expose named functions without a `main`.

Use `eva_kernel_memory` to check the complete offset and byte length before
reading or writing. The address space is little endian. Check multiplications
such as width × height × bytes per pixel in a wider integer first. A host
callback may access memory and errors. A nonzero callback status or a bad
range during a callback traps the instance after control returns to EvaScript.

## Boundaries and checks

- Each instance reserves a separate 128 MiB logical address space. EvaUI
  collects live values between events using two 63 MiB regions. A kernel
  controls its own offsets. Calls on one instance must be serialized.
  Do not reenter an instance or destroy it from a callback.
- Signed division errors, invalid memory accesses and excessive non-tail
  recursion are contained by the calling instance. Self-tail calls reuse
  the same C frame. The compiler limits estimated frame storage to 32 KiB
  and the runtime accounts for a 192 KiB call budget. The C compiler and
  host determine actual stack use. An infinite loop can still block a thread.
  Native code is trusted code. These checks do not sandbox a faulty host.
- One source file is limited to 8 MiB and the generated C buffer to 16 MiB.
  Use fresh destinations. A failed NDK link or successful C build alone
  cannot establish that an APK launches or renders correctly.
- For source and ABI regression tests, run
  `node tests/aot/android.cjs ./eva.exe` on Windows with Visual Studio C++
  Build Tools and the Windows SDK. Add `--ndk <directory>` to check both
  API 26 ELF targets and 16 KiB segment alignment. `--portable` runs just
  the paired source generation and diagnostics without a C toolchain.
  These independent tests use Node to compare the existing portable target
  with native results. The application does not load the test runner.
