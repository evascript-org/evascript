"use strict";
// Only generated, synthetic state. The kernel owns the clock, serialization
// format, restore handler and changed behavior. No browser or external service.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const {createHandoff} = require("./handoff.cjs");
const compiler = path.resolve(process.argv[2] || path.join(__dirname, "../../..",
  process.platform === "win32" ? "eva.exe" : "eva"));
const parent = fs.realpathSync(path.resolve(process.argv[3] || require("node:os").tmpdir()));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const id = "meter";
const meta = version => ({id, schema: 1, version});
const source = version => [
  '(extern notify "host" "notify" 2)',
  '(fn main [] (s32 128 17001) (s32 132 0) (s32 136 10) (notify 1 0))',
  '(fn version [] '+version+')',
  '(fn tick [] (m32 132))',
  '(fn value [] (m32 136))',
  '(fn step [] (s32 132 (+ (tick) 1)) (s32 136 (+ (value) (version)))',
  '  (notify 3 (tick)) (value))',
  '(fn save [] (mem-copy 256 128 12) 256)',
  '(fn restore [n] (if (and (= n 12) (= (m32 512) 17001))',
  '  (do (mem-copy 128 512 12) (notify 2 (tick)) 1) 0))',
  '(fn retire [] (notify 4 (tick)))',
  '(fn trap [] (m32 -1))',
].join("\n");
function compile(dir, version) {
  const entry = "v"+version+".eva", out = "v"+version+".wasm";
  fs.writeFileSync(path.join(dir, entry), source(version), {flag:"wx"});
  const cmd = spawnSync(compiler, ["build","--kernel","--wasm",entry,"-o",out], {
    cwd:dir, encoding:"utf8", windowsHide:true, timeout:60000,
    env:{...process.env, TEMP:dir, TMP:dir, TMPDIR:dir}
  });
  if (cmd.error) throw cmd.error;
  assert.equal(cmd.status, 0, cmd.stderr+cmd.stdout);
  const bytes = fs.readFileSync(path.join(dir, out));
  return {module:new WebAssembly.Module(bytes), sha256:digest(bytes)};
}
function cleanup(dir, stamp) {
  // This process owns exactly these files. Never recurse into another tree.
  const current = fs.lstatSync(dir);
  assert(current.isDirectory() && !current.isSymbolicLink() && current.dev === stamp.dev && current.ino === stamp.ino);
  assert.equal(fs.realpathSync(dir), dir);
  assert.equal(path.dirname(dir), parent);
  assert(/^eva-handoff-[A-Za-z0-9]+$/.test(path.basename(dir)));
  for (const name of ["v1.eva","v1.wasm","v2.eva","v2.wasm"]) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) {
      assert(fs.lstatSync(file).isFile() && fs.realpathSync(file) === file);
      fs.unlinkSync(file);
    }
  }
  fs.rmdirSync(dir);
}
const save = vm => new Uint8Array(vm.exports.memory.buffer, vm.exports.save(), 12);
function restore(vm, bytes) {
  new Uint8Array(vm.exports.memory.buffer, 512, bytes.length).set(bytes);
  return vm.exports.restore(bytes.length) === 1;
}
const tick = vm => vm.exports.tick();
function scenario(v1, v2) {
  assert.notEqual(v1.sha256, v2.sha256);
  const effects = [], freed = [], votes = [];
  function moduleSpec(v, mod) {
    return {...meta(v), create({emit}) {
      const vm = new WebAssembly.Instance(mod, {host:{notify:emit}});
      vm.exports.main();
      return vm;
    }};
  }
  let old, candidate;
  const original = moduleSpec(1, v1.module);
  const next = moduleSpec(2, v2.module);
  const rt = createHandoff({
    initial:{...original, create:hooks => (old = original.create(hooks))},
    save, restore, tick, identify:vm => meta(vm.exports.version()),
    validate:(vm, state) => state.bytes === 12 && vm.exports.value() >= 10,
    emit:(...args) => effects.push(args),
    dispose(vm) { vm.exports.retire(); freed.push(vm.exports.version()); },
    decide(info) { votes.push(info); return true; }
  });
  const step = () => rt.run(vm => vm.exports.step());
  assert.equal(step(), 11);
  assert.equal(step(), 12);
  const expected = rt.token();
  assert.equal(expected.sha256, digest(save(old)));
  assert.equal(expected.tick, 2);
  const spec = {...next, create:hooks => (candidate = next.create(hooks))};
  const receipt = rt.swap(spec, JSON.parse(JSON.stringify(expected)));
  assert.equal(receipt.code, "committed");
  assert.equal(receipt.ok, true);
  assert.equal(receipt.blocked, 3); // create, restore and retire
  assert.equal(receipt.release, "disposed");
  assert.deepEqual(receipt.before, expected);
  assert.deepEqual(receipt.after, {...expected, version:2, generation:1, revision:0});
  assert.deepEqual(rt.token(), receipt.after);
  assert.equal(votes.length, 1);
  assert.deepEqual(votes[0], {from:meta(1), to:meta(2), tick:2, sha256:expected.sha256,
    bytes:12, generation:0, revision:2});
  assert(Object.isFrozen(receipt) && Object.isFrozen(votes[0].from) && Object.isFrozen(receipt.after));
  assert.deepEqual(freed, [1]);
  assert.notEqual(candidate, old);
  assert.notEqual(candidate.exports.memory, old.exports.memory);
  assert.deepEqual(effects, [[3,1],[3,2]]);
  assert.equal(rt.swap(spec, expected).code, "stale");
  assert.equal(step(), 14);
  assert.equal(tick(old), 2);
  assert.equal(tick(candidate), 3);
  assert.deepEqual(effects, [[3,1],[3,2],[3,3]]);
  assert.equal(old.exports.retire(), 0); // retained stale import stays muted
  assert.equal(effects.length, 3);
  return {modules:[v1.sha256, v2.sha256], receipt, effects, afterStep:rt.token()};
}

// An old and a candidate instance exercise the real WebAssembly trap boundary.
function wasmFailures(v1, v2) {
  let mode, old, candidate, imports = 0;
  const effects = [], released = [];
  const make = mod => ({emit}) => {
    const vm = new WebAssembly.Instance(mod, {host:{notify:emit}});
    vm.exports.main();
    return vm;
  };
  const rt = createHandoff({
    initial:{...meta(1), create:h => (old = make(v1.module)(h))},
    tick, save, emit:(event, n) => effects.push([event, n]),
    identify:vm => meta(vm.exports.version()),
    restore(vm, bytes) {
      imports++;
      if (mode === "mutate-copy") bytes[8]++;
      const accepted = restore(vm, bytes);
      if (mode === "trap") vm.exports.trap();
      return accepted;
    },
    dispose(vm) {
      if (mode !== "retry") assert.notEqual(vm, old);
      released.push(vm.exports.version());
      vm.exports.retire();
    }
  });
  const faults = [];
  for (const [fault, code] of [["same-instance","not-independent"], ["fake","instance"],
        ["wrong-version","identity"], ["trap","exception"], ["mutate-copy","readback"]]) {
    mode = fault;
    const pre = rt.token();
    const r = rt.swap({...meta(2), create(hooks) {
      if (mode === "same-instance") return old;
      if (mode === "fake") return {exports:old.exports};
      candidate = make(mode === "wrong-version" ? v1.module : v2.module)(hooks);
      return candidate;
    }}, pre);
    assert.equal(r.ok, false);
    assert.equal(r.code, code);
    assert.deepEqual(r.after, pre);
    assert.equal(effects.length, faults.length);
    assert.equal(rt.run(vm => { assert.equal(vm, old); return vm.exports.step(); }), 11+faults.length);
    faults.push([fault, r.phase, r.code, r.release]);
    assert.equal(tick(old), faults.length);
    assert.deepEqual(effects.at(-1), [3, faults.length]);
  }
  assert.equal(imports, 2); // the build with the wrong actual version got no bytes
  assert.deepEqual(released, [1, 2, 2]);
  assert.equal(effects.length, faults.length);
  assert.equal(tick(candidate), 4);
  assert.equal(old.exports.value(), 15);
  mode = "retry";
  const retry = rt.swap({...meta(2), create:make(v2.module)}, rt.token());
  assert.equal(retry.ok, true);
  assert.equal(retry.attempt, 6);
  assert.equal(retry.after.tick, 5);
  assert.equal(retry.release, "disposed");
  assert.deepEqual(released, [1, 2, 2, 1]);
  assert.equal(rt.run(vm => vm.exports.step()), 17);
  assert.equal(rt.token().tick, 6);
  assert.deepEqual(effects, Array.from({length:6}, (_, i) => [3,i+1]));
  return {faults, retry};
}

// Small objects allow isolated failure injections at every callback. Avoid
// allocating a separate large Wasm linear memory for each adapter fault.
function meter(custom = {}) {
  const t = {disposed:[], effects:[], votes:0, restored:0, built:0};
  function unit(emit) { return {emit, bytes:Buffer.from([7, 19]), time:7}; }
  t.rt = createHandoff({
    initial:{...meta(1), create:({emit}) => (t.old = unit(emit))},
    tick:vm => vm.time,
    save:vm => vm.bytes,
    restore(vm, bytes) { t.restored++; vm.bytes = bytes; vm.time = bytes[0]; return true; },
    emit:value => t.effects.push(value),
    decide() { t.votes++; return true; },
    dispose(vm) { assert.equal(vm.emit("retire"), false); t.disposed.push(vm); },
    ...custom
  });
  t.spec = {...meta(2), create:({emit}) => {
    t.built++;
    assert.equal(emit("start"), false);
    return (t.pending = unit(emit));
  }};
  return t;
}
function injections() {
  const cases = [];
  function reject(name, code, configure, check = () => {}) {
    const t = configure();
    const expected = "expected" in t ? t.expected : t.rt.token();
    const result = t.rt.swap(t.spec, expected);
    assert.equal(result.ok, false, name);
    assert.equal(result.code, code, name);
    assert(!t.disposed.includes(t.old), name);
    assert.deepEqual(t.effects, [], name);
    if (t.pending) assert.equal(t.pending.emit("aborted"), false);
    check(t, result);
    t.rt.run(vm => {
      assert.equal(vm, t.old, name);
      assert.equal(vm.emit("continued"), true);
    });
    assert.deepEqual(t.effects, ["continued"], name);
    cases.push(name);
  }
  for (const [field, value, code] of [
    ["id", "other", "identity"], ["schema", 2, "schema"], ["version", 0, "version"],
    ["version", 1, "version"], ["version", 1.1, "metadata"], ["version", 2**53, "metadata"],
    ["schema", "", "metadata"], ["id"," ", "metadata"]]) {
    reject("bad-"+field+"-"+value, code, () => {
      const t = meter(); t.spec[field] = value; return t;
    }, t => assert.equal(t.built+t.votes, 0));
  }
  for (const field of ["id","schema","version","tick","bytes","sha256","revision","generation"]) {
    reject("stale-"+field, "stale", () => {
      const t = meter(); t.expected = {...t.rt.token(), [field]:null}; return t;
    }, t => assert.equal(t.built, 0));
  }
  reject("missing-token", "stale", () => Object.assign(meter(), {expected:undefined}));
  reject("dispatch-ABA", "stale", () => {
    const t = meter(); t.expected = t.rt.token();
    assert.throws(() => t.rt.run(() => { throw Error("interrupted"); }), /interrupted/);
    return t;
  });
  reject("factory-bypass", "factory", () => {
    const t = meter(); t.spec.instance = t.old; return t;
  });
  reject("factory-throws", "exception", () => {
    const t = meter(); t.spec.create = () => { throw Error("not recorded"); }; return t;
  });
  reject("opaque-exception", "exception", () => {
    const t = meter();
    t.spec.create = () => { const x = Proxy.revocable({}, {}); x.revoke(); throw x.proxy; };
    return t;
  });
  reject("async-create", "async", () => {
    const t = meter(); t.spec.create = async () => { throw Error("must not run"); }; return t;
  });
  reject("promise-restore", "async", () => meter({restore:() => Promise.reject(Error("sync only"))}));
  reject("restore-false", "restore", () => meter({restore:() => false}));
  reject("restore-truthy", "restore", () => meter({restore:() => 1}));
  reject("restore-throws", "exception", () => meter({restore() { throw Error("restore"); }}),
    t => assert.deepEqual(t.disposed, [t.pending]));
  reject("import-wrong-tick", "clock", () => meter({restore(vm) { vm.time++; return true; }}));
  reject("import-alias", "readback", () => meter({restore(vm, b) {
    assert(!(b instanceof Buffer)); b[1] = 22; vm.bytes = b; return true;
  }}), (t, r) => {
    assert.equal(t.old.bytes[1], 19);
    assert.deepEqual(r.before, r.after);
    assert.equal(t.votes, 0);
  });
  let target;
  reject("state-fails", "state", () => (target = meter({validate:vm => vm === target.old})));
  reject("candidate-tick-drift", "unstable", () => (target = meter({save(vm) {
    if (vm !== target.old) vm.time++;
    return vm.bytes;
  }})));
  reject("candidate-save-throws", "exception", () => (target = meter({save(vm) {
    if (vm !== target.old) throw Error("snapshot");
    return vm.bytes;
  }})));
  for (const [name, code, custom] of [
    ["oversize","size",{maxBytes:1}], ["empty","size",{save:() => Buffer.alloc(0)}],
    ["not-bytes","snapshot",{save:() => [0]}], ["shared-buffer","snapshot",{save:() => new Uint8Array(new SharedArrayBuffer(8))}],
    ["negative-time","tick",{tick:() => -1}], ["nan-time","tick",{tick:() => NaN}],
    ["save-throws","exception",{save() { throw Error("fault"); }}]
  ]) reject(name, code, () => Object.assign(meter(custom), {expected:null}),
    (t, r) => { assert.equal(r.before, null); assert.equal(t.built, 0); });
  reject("deny", "policy", () => meter({decide:() => false}));
  reject("deny-object", "policy", () => meter({decide:() => ({ok:true})}));
  reject("decision-throws", "exception", () => meter({decide() { throw Error("no"); }}));
  reject("async-decision", "async", () => meter({decide:() => Promise.resolve(true)}));
  reject("frozen-policy", "exception", () => meter({decide(info) { info.to.id = "changed"; return true; }}));
  reject("candidate-changed-after-policy", "readback", () => (target = meter({decide() {
    target.pending.bytes[1]++; return true;
  }})));
  reject("source-changed-same-clock", "stale", () => (target = meter({decide() {
    target.old.bytes[1]++; return true;
  }})), (t, r) => {
    assert.equal(r.before.tick, r.after.tick);
    assert.notEqual(r.before.sha256, r.after.sha256);
    assert.equal(t.old.bytes[1], 20);
  });
  for (const action of ["swap","run","token"]) {
    for (const phase of ["create","restore","readback","policy"]) {
      reject("reenter-"+phase+"-"+action, "busy", () => {
        const during = () => {
          if (action === "swap") {
            const nested = target.rt.swap(target.spec, target.expected);
            assert.deepEqual([nested.ok, nested.code, nested.attempt], [false,"busy",null]);
          } else {
            // Even if the adapter catches the inner failure, the outer swap fails.
            assert.throws(() => target.rt[action](() => assert.fail("reentry ran")), {code:"busy"});
          }
        };
        target = meter({
          restore(vm, bytes) {
            if (phase === "restore") during();
            vm.bytes = bytes;
            return true;
          },
          save(vm) {
            if (phase === "readback" && vm === target.pending) during();
            return vm.bytes;
          },
          decide() { if (phase === "policy") during(); return true; }
        });
        if (phase === "create") {
          const make = target.spec.create;
          target.spec.create = h => { const vm = make(h); during(); return vm; };
        }
        target.expected = target.rt.token();
        return target;
      }, (t,r) => {
        assert.equal(r.phase, phase);
        assert.deepEqual(t.disposed, [t.pending]);
        assert.deepEqual(r.before, r.after);
      });
    }
  }
  return cases;
}

function lifetime() {
  // Two genuine instances importing the same memory must fail before restore.
  // (module (import "m" "m" (memory 1)) (export "memory" (memory 0)))
  const mod = new WebAssembly.Module(Buffer.from("0061736d01000000020801016d016d020001070a01066d656d6f72790200","hex"));
  for (const wrap of [false,true]) {
    const memory = new WebAssembly.Memory({initial:1});
    const create = () => {
      const vm = new WebAssembly.Instance(mod, {m:{m:memory}});
      return wrap ? {vm} : vm;
    };
    const instance = create();
    let writes = 0;
    const rt = createHandoff({
      initial:{...meta(1), instance}, unwrap:wrap ? obj => obj.vm : undefined,
      tick:() => 0, save:() => new Uint8Array(memory.buffer, 0, 8),
      restore() { writes++; return true; }, dispose() { writes++; }
    });
    const r = rt.swap({...meta(2), create}, rt.token());
    assert.equal(r.code, "not-independent");
    assert.equal(writes, 0);
    assert.equal(rt.run(vm => vm === instance), true);
  }

  let allow = false;
  const t = meter({dispose() { throw Error("release failed"); }, decide:() => allow});
  const approved = t.rt.token();
  const rejected = t.rt.swap(t.spec, approved);
  assert.deepEqual([rejected.ok, rejected.code, rejected.release], [false, "policy", "failed"]);
  assert.deepEqual(t.rt.token(), approved);
  assert.equal(t.pending.emit("retired"), false);
  allow = true;
  const r = t.rt.swap(t.spec, approved);
  assert.deepEqual([r.ok, r.release], [true,"failed"]);
  assert.equal(t.rt.run(vm => vm === t.pending), true);
  assert.equal(t.old.emit("late"), false);
  assert.deepEqual(t.effects, []);
  const retired = t.old;
  assert.equal(t.rt.swap({...meta(3), create:() => retired}, t.rt.token()).code, "not-independent");

  const s = meter();
  const held = s.rt.token();
  s.rt.run(() => {
    assert.equal(s.rt.swap(s.spec, held).code, "busy");
    assert.throws(() => s.rt.token(), {code:"busy"});
  });
  assert.equal(s.built, 0);
  assert.throws(() => s.rt.run(async () => {}), {code:"async"});
  const cycles = 64;
  for (let i = 0; i < cycles; i++) {
    const prev = s.rt.token();
    const res = s.rt.swap({...s.spec, version:i+2}, prev);
    assert.equal(res.ok, true);
    assert.equal(res.after.generation, i+1);
    assert.equal(res.release, "disposed");
    assert.equal(res.blocked, 2);
    assert.deepEqual(s.rt.token(), res.after);
    s.rt.run(vm => {
      assert.equal(vm, s.pending);
      assert.equal(vm.bytes[1], i+19);
      vm.bytes[1]++;
      vm.emit(i);
    });
  }
  assert.equal(s.disposed.length, cycles);
  assert.deepEqual(s.effects, Array.from({length:cycles}, (_,i) => i));
  return {cycles, distinctReleases:new Set(s.disposed).size, published:s.effects.length,
    sharedMemoryRejected:["instance","wrapper"], postCommitCleanupError:r.release};
}

const dir = fs.mkdtempSync(path.join(parent, "eva-handoff-"));
const stamp = fs.lstatSync(dir);
try {
  const v1 = compile(dir, 1), v2 = compile(dir, 2);
  const proof = scenario(v1, v2);
  const faults = injections(), {faults:failures, retry} = wasmFailures(v1, v2);
  console.log(JSON.stringify({ok:true, ...proof, wasmFailures:failures, retry, injections:faults,
    counts:{wasm:failures.length, adapter:faults.length}, lifetime:lifetime()}));
} finally {
  cleanup(dir, stamp);
}
