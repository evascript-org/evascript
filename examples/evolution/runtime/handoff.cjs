"use strict";

// Synchronous handoff at a host dispatch boundary. No files, workers or timers.
const {createHash} = require("node:crypto");
const {types} = require("node:util");
const freeze = Object.freeze;
const claimed = new WeakSet();
const refusals = new WeakMap();
const natural = n => Number.isSafeInteger(n) && n >= 0;
const label = s => typeof s === "string" && s.trim().length > 0;
class Refusal extends Error {
  constructor(code) { super(code); this.code = code; refusals.set(this, code); }
}
function requireThat(ok, code) { if (!ok) throw new Refusal(code); }
function call(fn, ...args) {
  requireThat(typeof fn === "function", "adapter");
  requireThat(!types.isAsyncFunction(fn) && !types.isGeneratorFunction(fn), "async");
  const result = fn(...args);
  if (types.isPromise(result)) {
    // A rejected Promise must not later crash a still-running old host.
    Promise.prototype.then.call(result, undefined, () => {});
    throw new Refusal("async");
  }
  requireThat(typeof result?.then !== "function", "async");
  return result;
}
function identity(spec) {
  const {id, schema, version} = spec ?? {};
  requireThat(label(id) && (label(schema) || natural(schema)) && natural(version), "metadata");
  return freeze({id, schema, version});
}
function matches(actual, expected) {
  return expected != null && Object.keys(actual).every(key => actual[key] === expected[key]);
}
function independent(vm, unwrap, requireWasm) {
  requireThat(vm !== null && typeof vm === "object" && !types.isProxy(vm), "instance");
  const objects = [vm];
  const raw = unwrap ? call(unwrap, vm) : vm;
  const wasm = raw instanceof WebAssembly.Instance;
  requireThat(wasm || !(requireWasm || unwrap), "instance");
  if (wasm) {
    objects.push(raw);
    // Reject shared exported state before restore could write to live memory.
    for (const item of Object.values(raw.exports)) {
      if (item instanceof WebAssembly.Memory) {
        requireThat(!types.isSharedArrayBuffer(item.buffer), "shared-memory");
        objects.push(item);
      } else if (item instanceof WebAssembly.Global || item instanceof WebAssembly.Table) {
        objects.push(item);
      }
    }
  }
  requireThat(!objects.some(obj => claimed.has(obj)), "not-independent");
  for (const obj of objects) claimed.add(obj);
  return wasm;
}
// A retained import can neither replay staging traffic nor reach a later VM.
function gate() {
  const state = {send: null, blocked: 0};
  state.imports = freeze({emit(...args) {
    if (!state.send) { state.blocked++; return false; }
    call(state.send, ...args);
    return true;
  }});
  return state;
}
function open(spec, meta, output, unwrap, old) {
  const provided = spec.instance;
  requireThat(provided === undefined || (!old && spec.create === undefined), "factory");
  const vm = provided === undefined ? call(spec.create, output.imports) : provided;
  const wasm = independent(vm, unwrap, old?.wasm);
  return {vm, meta, output, wasm};
}

function createHandoff({initial, save, restore, tick, emit, dispose, decide, identify, validate, unwrap,
                        maxBytes = 64 * 1024 * 1024}) {
  for (const f of [save, restore, tick]) requireThat(typeof f === "function", "adapter");
  for (const f of [emit, dispose, decide, identify, validate, unwrap])
    requireThat(f === undefined || typeof f === "function", "adapter");
  requireThat(natural(maxBytes) && maxBytes > 0, "limit");

  let active = open(initial, identity(initial), gate(), unwrap);
  let generation = 0, revision = 0, attempt = 0;
  let busy = false, reentered = false;
  function enter() {
    if (busy) { reentered = true; throw new Refusal("busy"); }
    busy = true;
    reentered = false;
  }
  function guard() { requireThat(!reentered, "busy"); }
  function read(slot, gen, rev) {
    const {vm, meta} = slot;
    if (identify) requireThat(matches(meta, call(identify, vm)), "identity");
    const time = call(tick, vm);
    requireThat(natural(time), "tick");
    const view = call(save, vm);
    requireThat(types.isUint8Array(view) && !types.isSharedArrayBuffer(view.buffer), "snapshot");
    requireThat(view.byteLength > 0 && view.byteLength <= maxBytes, "size");
    const copy = Buffer.from(view); // also copy Buffer and Wasm-backed subarrays
    requireThat(call(tick, vm) === time, "unstable");
    const token = freeze({...meta, generation: gen, revision: rev, tick: time,
      bytes: copy.length, sha256: createHash("sha256").update(copy).digest("hex")});
    if (validate) requireThat(call(validate, vm, token) === true, "state");
    guard();
    return {copy, token};
  }
  function token() {
    enter();
    try { return read(active, generation, revision).token; }
    finally { busy = false; }
  }
  function run(fn) {
    enter();
    const slot = active;
    try {
      // Even a failed dispatch may have mutated state. Invalidate old approvals.
      requireThat(natural(revision + 1), "overflow");
      revision++;
      slot.output.send = emit;
      return call(fn, slot.vm);
    } finally {
      slot.output.send = null;
      busy = false;
    }
  }
  function release(slot) {
    if (!slot) return "none";
    if (!dispose) return "gc";
    try { call(dispose, slot.vm); return "disposed"; }
    catch { return "failed"; }
  }
  function swap(spec, expected) {
    if (busy) {
      reentered = true;
      return freeze({ok: false, code: "busy", phase: "entry", before: null, after: null,
        attempt: null, to: null, blocked: 0, release: "none"});
    }
    enter();
    const old = active, pending = gate(), base = old.output.blocked;
    const serial = ++attempt;
    let before = null, after = null, to = null, next = null;
    let phase = "snapshot", code = "exception", ok = false;
    try {
      const source = read(old, generation, revision);
      before = source.token;
      phase = "precondition";
      requireThat(matches(before, expected), "stale");
      to = identity(spec);
      requireThat(to.id === before.id, "identity");
      requireThat(to.schema === before.schema, "schema");
      requireThat(to.version > before.version, "version");
      requireThat(natural(generation + 1), "overflow");
      guard();

      phase = "create";
      next = open(spec, to, pending, unwrap, old);
      guard();
      if (identify) requireThat(matches(to, call(identify, next.vm)), "identity");
      guard();
      phase = "restore";
      // Never share the bytes used for comparison with the importing adapter.
      requireThat(call(restore, next.vm, new Uint8Array(source.copy)) === true, "restore");
      guard();
      function checkCandidate() {
        const observed = read(next, generation + 1, 0);
        requireThat(observed.token.tick === before.tick, "clock");
        requireThat(observed.copy.equals(source.copy), "readback");
        return observed.token;
      }
      phase = "readback";
      let ready = checkCandidate();
      if (decide) {
        phase = "policy";
        const info = freeze({from: old.meta, to, tick: before.tick, bytes: before.bytes,
          sha256: before.sha256, generation, revision});
        requireThat(call(decide, info) === true, "policy");
        guard();
        phase = "recheck";
        ready = checkCandidate();
      }
      phase = "source";
      const latest = read(old, generation, revision);
      requireThat(matches(latest.token, before) && latest.copy.equals(source.copy), "stale");
      guard();

      // No user callbacks between the final checks and the reference change.
      active = next;
      generation++;
      revision = 0;
      after = ready;
      ok = true;
      phase = "commit";
      code = "committed";
    } catch (error) {
      // Never inspect an adapter's thrown object (even a revoked Proxy).
      code = reentered ? "busy" : (refusals.get(error) || "exception");
    }
    try {
      // Disposal is an irreversible, post-decision action. Never roll a good
      // commit back onto a possibly partially disposed old instance.
      const released = release(ok ? old : next);
      if (!ok && before) {
        reentered = false;
        try { after = read(old, generation, revision).token; }
        catch { after = null; }
      }
      return freeze({attempt: serial, ok, code, phase, before, after, to,
        blocked: old.output.blocked - base + pending.blocked, release: released});
    } finally { busy = false; }
  }
  return freeze({run, token, swap});
}

module.exports = {createHandoff};
