# Embedding an EvaScript library

Compile an ordinary handler for an application that already has a host. The compiler generates portable C99 or a WebAssembly module. The handler can call an operation provided by that host. No native code is loaded by name.

## Build once per target

From the SDK root, choose a fresh C output directory.

```sh
eva build --library examples/library/service.eva -o service
eva build --library --wasm examples/library/service.eva -o service.wasm
```

[The example](../examples/library/service.eva) ends with the name of a two-argument function. The first argument is the operation name. The second is either a string or immutable bytes. Return the same kind of value as the second argument. For instance, calling `total` with `"ABC"` returns `"198"`. To pass a record, encode it as JSON and validate it in the handler.

The module initializes once per instance. Calls reuse the initialized definitions and reclaim transient allocations on entry to the next call. Put state that must change between calls in the host or pass it back explicitly. Each instance reserves 128 MiB of address space. Standard portable modules, macros, buffers and byte columns work here. UI entry points, disk tools, native worker threads and system kernels use separate profiles. The [kernel ABI](../runtime/eva_kernel.h) still handles raw i32 exports and manual memory.

## C host

Include [eva_library.h](../runtime/eva_library.h) from the generated directory and compile the generated C with [host.c](../examples/library/host.c). Use one command for your platform. The sample prints `#Eva`.

```sh
cc -std=c99 -O2 -ffp-contract=off -Iservice service/eva_library.c examples/library/host.c -lm -o host
cl /std:c11 /O2 /utf-8 /fp:precise /Iservice service\eva_library.c examples\library\host.c /Fe:host.exe
```

For Android, add `eva_library.c` to a native target and include the generated directory in its header search path. The same functions work behind an existing JNI bridge. No Activity, packaging or UI is generated. A shared library can set `EVA_LIBRARY_API` to its platform export annotation. Link one generated implementation per symbol namespace.

1. Check `eva_library_abi() == 1`. Pass `NULL` to `eva_library_create` for an isolated library, or supply a host with `abi = 1` and `size = sizeof(EvaLibraryHost)`. The struct is copied. Keep user data and callbacks alive until destruction. Failed initialization returns `NULL`.
2. Call `eva_library_call`. A method is 1–255 valid UTF-8 bytes with no NUL. A payload is 0–1,048,576 bytes. Text must be UTF-8 and may contain NUL. Bytes are unrestricted. All lengths are byte counts. A null payload pointer is allowed only at length zero.
3. Success returns zero. Copy the borrowed result before the next call or destruction. Error codes are `-1` for bad input, `-2` for a wrong or oversized result, `-3` for a failed instance and `-4` for reentry. An error leaves the output descriptor untouched. Read `eva_library_error` for the last diagnostic, except on reentry. Recreate an instance after a trap. A failed result does not roll back host effects.
4. Call `eva_library_destroy` after the last invocation. Use an instance from one thread at a time. Separate instances do not share guest memory. Reentrant calls fail and destruction during a call is ignored.

## WebAssembly host

Import the [small ES module](../runtime/eva-library.mjs) in a browser or Node. It copies returned data. Use a string or a `Uint8Array`. The optional `write` callback receives a copy of the printed bytes.

```js
import { readFileSync } from "node:fs";
import { openLibrary } from "./runtime/eva-library.mjs";

const app = openLibrary(readFileSync("service.wasm"), {
  invoke(method, value) {
    if (method === "label" && typeof value === "string") return "#" + value;
  }
});
console.log(app.call("label", "Eva"));
```

A direct host supplies `eva.write(p,n)`, a non-returning `eva.stop(code)` and, when imported, `eva.invoke(kind,key,k,p,n,dst,capacity)`. Call `main()` once and expect ABI 1. Write the method to `eva-input()` and the payload to that address plus 256. Call `eva-call(kind,k,n)` with kind 0 for text or 1 for bytes. A nonnegative result is the byte length at `eva-output()`. Negative values indicate invalid input or result. Discard the module instance if a trap or host exception escapes. An isolated module has no `invoke` import.

## Third-party operations

Import `std/extension` and call `(host/call "label" text)` to forward an operation to the embedding host. The C and Wasm callbacks receive borrowed input ranges. Write the response in the supplied destination, return its byte length, or return `-1` to decline. Declining gives EvaScript `nil`. Invalid lengths or malformed callback text trap the instance. No callback is installed by default.

Use a short allowlist and bound work in each callback. A callback can have external effects even during module initialization. Treat a C callback as trusted application code and never let exceptions cross the C boundary. These ABI checks cover the call contract. They cannot make an arbitrary native library safe to load.

Run `node tests/aot/extension.cjs ./eva.exe` to exercise both targets. Pass `--portable` to skip the local C toolchain, or add `--ndk <ndk-root>` for two Android API 26 shared-library builds.
