// Library ABI 1. Use in a browser or Node without a compiler or a file system.
// Drop the returned object to release the instance. There is no global memory.
const max = 1048576;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true});
function encode(value, kind, limit) {
  if (kind === 0 ? typeof value !== "string" : !(value instanceof Uint8Array))
    throw new TypeError("Expected text or Uint8Array of the requested kind");
  if (value.length > limit) throw new RangeError("Library size limit exceeded");
  const bytes = kind === 0 ? encoder.encode(value) : value;
  if (bytes.length > limit) throw new RangeError("Library size limit exceeded");
  if (kind === 0 && decoder.decode(bytes) !== value)
    throw new TypeError("Unpaired surrogate");
  return bytes;
}
export function openLibrary(source, {invoke, write} = {}) {
  const mod = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
  let api, active = false, failed = false;
  const view = (p, n) => new Uint8Array(api.memory.buffer, p, n);
  const read = (p, n, kind) => kind === 0 ? decoder.decode(view(p, n)) : view(p, n).slice();
  const host = {
    write(p, n) { if (write) write(read(p, n, 1)); return n; },
    stop(code) { throw new Error("EvaScript stopped (" + code + ")"); },
    invoke(kind, key, k, p, n, dst, capacity) {
      if (!invoke) return -1;
      const reply = invoke(read(key, k, 0), read(p, n, kind));
      if (reply == null) return -1;
      const result = encode(reply, kind, capacity);
      view(dst, result.length).set(result);
      return result.length;
    }
  };
  api = new WebAssembly.Instance(mod, {eva: host}).exports;
  if (!["eva-call","eva-input","eva-output","main"].every(k => typeof api[k] === "function")
      || !(api.memory instanceof WebAssembly.Memory) || api.main() !== 1)
    throw new TypeError("Expected an EvaScript library ABI 1 module");
  function call(method, value) {
    if (active) throw new Error("Library is busy");
    if (failed) throw new Error("Discard the failed library");
    const key = encode(method, 0, 255);
    if (!key.length || method.includes("\0")) throw new TypeError("Invalid library method");
    const kind = typeof value === "string" ? 0 : 1;
    const body = encode(value, kind, max);
    let size;
    active = true;
    try {
      const p = api["eva-input"]();
      view(p, key.length).set(key);
      view(p + 256, body.length).set(body);
      size = api["eva-call"](kind, key.length, body.length);
      if (size >= 0) return read(api["eva-output"](), size, kind);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      active = false;
    }
    throw new TypeError(size === -1 ? "Invalid library request" : "Invalid library result");
  }
  return Object.freeze({abi: 1, call});
}
