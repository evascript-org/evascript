"use strict";
const assert = require("node:assert/strict");
const {isDeepStrictEqual} = require("node:util");
const {createHash} = require("node:crypto");
const {createTakeover} = require("../takeover.cjs");

const meta = version => ({id:"two-lane-queue", schema:"EEQ1", version});
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const put = (lane, ticket) => ["put",lane,ticket];
const take = ["take"];
const prefix = [put(0,101), put(1,201), put(0,102), put(1,202), put(0,103), put(1,203), take];
const suffix = [take, put(1,205), take, put(0,106), ...Array(9).fill(take)];
// More than the public trace: empty queue, invalid requests, full lanes,
// wraparound and fallback to the nonempty lane. Only shadows see this tail.
const probes = [...suffix, put(-1,1), put(0,0), put(2,1), put(1,10000)];
for (let n = 0; n < 8; n++) {
  for (let i = 0; i < 5; i++) probes.push(put(n%2, 300+10*n+i));
  probes.push(take, put(n%2, 400+n), take, take, take, take, take);
}

function load(build, emit) {
  const vm = {build, listening:null};
  function deliver(sequence, lane, ticket) {
    const event = {sequence,lane,ticket};
    const forwarded = emit(vm.api.layout(), event);
    if (vm.listening) vm.listening.push({event,forwarded});
    return +forwarded;
  }
  vm.instance = new WebAssembly.Instance(build.module, {host:{deliver}});
  vm.api = vm.instance.exports;
  assert.equal(vm.api.main(), 0);
  return vm;
}
function save({api}) {
  const offset = api.save();
  assert.equal(api["frame-size"](), 56);
  return new Uint8Array(api.memory.buffer, offset, 56);
}
function restore({api}, bytes) {
  if (bytes.length !== 56) return false;
  new Uint8Array(api.memory.buffer, api.wire(), 56).set(bytes);
  return api.restore(bytes.length) === 1;
}
function inspect(vm) {
  const api = vm.api, bytes = Buffer.from(save(vm));
  const physical = new DataView(api.memory.buffer);
  return {
    implementation:vm.build.name, layout:api.layout(), tick:api.tick(), sha256:hash(bytes),
    queues:[0,1].map(lane => ({
      head:api.head(lane), firstAddress:api.slot(lane, 0),
      cells:[0,1,2,3].map(i => physical.getInt32(api.slot(lane, i), true)),
      logical:Array.from({length:api.size(lane)}, (_,i) => api.item(lane, i))
    }))
  };
}
function step(vm, op, live) {
  const events = [];
  vm.listening = events;
  try {
    const reply = vm.api[op[0]](...op.slice(1));
    for (const {forwarded} of events) assert.equal(forwarded, live);
    const observation = {op, reply, tick:vm.api.tick(), sha256:hash(save(vm)), events:events.map(e => e.event)};
    return observation;
  } finally { vm.listening = null; }
}
function compare(vm, reference, info) {
  const start = Buffer.from(save(vm));
  assert.equal(hash(start), info.sha256);
  const original = load(reference, () => false);
  assert(restore(original, start));
  assert.deepEqual(Buffer.from(save(original)), start);
  const expected = [], actual = [];
  let mismatch = null;
  try {
    for (const op of probes) {
      const a = step(original, op, false), b = step(vm, op, false);
      expected.push(a);
      actual.push(b);
      if (!isDeepStrictEqual(a, b)) {
        mismatch = {index:actual.length, expected:a, actual:b};
        break;
      }
    }
  } finally {
    // Exercise the candidate itself while output is muted. Restore its input
    // and confirm the clock and complete payload before asking for a route.
    assert(restore(vm, start));
    assert.equal(vm.api.tick(), info.tick);
    assert.deepEqual(Buffer.from(save(vm)), start);
  }
  return {
    build:vm.build.name, tick:info.tick, sha256:info.sha256, restored:true,
    steps:expected.length, passed:mismatch === null, mismatch,
    referenceTrace:hash(JSON.stringify(expected)), candidateTrace:hash(JSON.stringify(actual)),
    muted:actual.reduce((n,row) => n+row.events.length, 0)
  };
}

// Adapter-only negative controls for the outer policy wrapper. No fake plan.
function regressions(plan) {
  const results = [];
  for (const phase of ["ready","restore","assess"]) {
    for (const op of ["run","swap","token"]) {
      let rt, reserves = 0, caught = false;
      const check = entering => {
        if (entering === phase) {
          try { rt[op](() => {}); } catch { caught = true; }
        }
        return true;
      };
      const old = {};
      rt = createTakeover(plan, {
        initial:{...meta(1),instance:old}, save:() => Uint8Array.of(1), tick:() => 2,
        ready:() => check("ready"), restore:() => check("restore"), assess:() => check("assess"),
        reserve:() => { reserves++; return true; }
      });
      const r = rt.swap({...meta(2),create:() => ({})}, rt.token());
      assert(caught && !r.ok);
      assert.equal(reserves, 0);
      assert.equal(r.code, "busy");
      assert.equal(r.log.at(-1).next, "old");
      assert.equal(rt.run(vm => vm === old), true);
      results.push({phase,op,code:r.code,reserves});
    }
  }
  const fault = createTakeover(plan, {
    initial:{...meta(1),instance:{}}, save:() => Uint8Array.of(1), tick:() => 2,
    ready() { throw Error("boundary fault"); }, restore:() => true, assess:() => true, reserve:assert.fail
  });
  const r = fault.swap({...meta(2),create:() => ({})}, fault.token());
  assert(!r.ok && r.code === "exception" && r.log.at(-1).next === "old");
  assert.deepEqual(r.after, r.before);
  results.push({phase:"ready",op:"throw",code:r.code,reserves:0});
  return results;
}

module.exports = function experiment(plan, builds, once) {
  const controls = regressions(plan);
  const writes = {}, attempts = [], retired = [], history = [], checks = [];
  const spec = (build, version, bytes) => ({
    ...meta(version),
    create({emit}) {
      const vm = load(build, emit);
      if (bytes) assert(restore(vm, bytes));
      return vm;
    }
  });
  function open(checkpoint) {
    let assessment = null;
    return createTakeover(plan, {
      initial:spec(builds.linear, 1, checkpoint),
      save, restore, unwrap:vm => vm.instance, tick:vm => vm.api.tick(), maxBytes:56,
      identify:vm => meta(vm.api.layout()),
      validate:vm => vm.api["valid-frame"](56) === 1,
      ready:t => t.tick > 0 && t.tick%2 === 0,
      assess(vm, info) {
        assessment = compare(vm, builds.linear, info);
        checks.push(assessment);
        return assessment.passed;
      },
      emit(layout, event) {
        assert(!checkpoint, "an isolated retry must publish nothing");
        assert.equal(event.sequence, history.length+1);
        if (event.sequence === 1) {
          assert(once("notify", event));
          writes.notify = event;
        }
        history.push({layout,...event});
      },
      reserve(key, info) {
        assert.equal(key, "route");
        assert(assessment?.passed && assessment.sha256 === info.sha256 && assessment.restored);
        assert(writes.notify);
        const record = {key, ...info, candidate:assessment.build, trace:assessment.candidateTrace,
          planSha256:hash(JSON.stringify(plan)), fromWasm:builds.linear.sha256, toWasm:builds[assessment.build].sha256};
        const granted = once(key, record);
        attempts.push({key, granted, tick:info.tick, sha256:info.sha256});
        if (granted) writes.route = record;
        return granted;
      },
      dispose(vm) {
        retired.push(vm.build.name);
        vm.instance = null;
        vm.api = null;
      }
    });
  }
  const rt = open();
  const run = op => rt.run(vm => step(vm, op, true));
  const ring = spec(builds.ring, 2);
  const start = prefix.map(run);
  assert.deepEqual(start.map(x => x.reply), [1,1,1,1,1,1,101]);
  assert.deepEqual(history, [{layout:1, sequence:1, lane:0, ticket:101}]);
  const mid = rt.token();
  const early = rt.swap(ring, mid);
  assert(!early.ok && early.code === "boundary" && early.before.tick === 7);
  assert.equal(run(put(0,104)).reply, 1);
  const stale = rt.swap(ring, mid);
  assert(!stale.ok && stale.code === "stale" && stale.before.tick === 8);

  const wrong = rt.swap(spec(builds.faulty, 2), rt.token());
  assert(!wrong.ok && wrong.code === "policy");
  assert.deepEqual(wrong.before, wrong.after);
  assert.equal(wrong.log.at(-1).action, "check");
  assert.equal(wrong.log.at(-1).next, "old");
  const diff = checks[0].mismatch;
  assert.equal(checks[0].sha256, wrong.before.sha256);
  assert.equal(diff.expected.reply, 201);
  assert.equal(diff.actual.reply, 203);
  assert.equal(diff.expected.sha256, diff.actual.sha256);
  assert.equal(wrong.blocked, 1);
  assert.equal(attempts.length, 0);
  assert.equal(writes.route, undefined);
  assert.equal(history.length, 1);
  assert.deepEqual(retired, ["faulty"]);

  // Continue service on the original instance, then take a fresh approval.
  const continued = [put(0,105), put(1,204)].map(run);
  assert.deepEqual(continued.map(x => x.reply), [1,1]);
  const before = rt.run(inspect);
  const bytes = rt.run(vm => Buffer.from(save(vm)));
  const cutover = rt.swap(ring, rt.token());
  assert(cutover.ok && cutover.log.at(-1).next === "new");
  assert.equal(cutover.release, "disposed");
  assert.equal(writes.route.fromWasm, builds.linear.sha256);
  assert.equal(writes.route.toWasm, builds.ring.sha256);
  assert.equal(cutover.before.sha256, cutover.after.sha256);
  assert.equal(cutover.before.tick, 10);
  assert.equal(cutover.blocked, checks[1].muted);
  assert.equal(history.length, 1);
  assert.deepEqual(retired, ["faulty","linear"]);
  const after = rt.run(inspect);
  assert.equal(before.layout, 1);
  assert.equal(after.layout, 2);
  assert.equal(after.sha256, before.sha256);
  assert.notEqual(after.queues[0].firstAddress, before.queues[0].firstAddress);
  assert.deepEqual(before.queues.map(q => q.logical), after.queues.map(q => q.logical));
  const baseline = load(builds.linear, () => false);
  assert(restore(baseline, bytes));
  let wrapped;
  const live = suffix.map((op,i) => {
    const reference = step(baseline, op, false);
    const actual = run(op);
    assert.deepEqual(actual, reference);
    if (i === 1) wrapped = rt.run(inspect);
    return actual;
  });
  assert.deepEqual(wrapped.queues[1].logical, [202,203,204,205]);
  assert.deepEqual(wrapped.queues[1].cells, [205,202,203,204]);
  assert.equal(wrapped.queues[1].head, 1);
  assert.deepEqual(history.map(e => e.ticket), [101,201,102,202,103,203,104,204,105,205,106]);
  assert(history.slice(1).every(row => row.layout === 2));
  assert.equal(rt.token().tick, 22);
  assert.equal(live.at(-1).reply, 0);
  assert.equal(live.at(-1).events.length, 0);

  // A different host retries the same logical route against the already
  // occupied file. The old state remains available and no effect is replayed.
  const retry = open(bytes);
  const duplicate = retry.swap(ring, retry.token());
  assert(!duplicate.ok && duplicate.log.at(-1).action === "switch" && duplicate.log.at(-1).next === "old");
  assert.deepEqual(duplicate.before, duplicate.after);
  assert.equal(retry.run(vm => vm.api.layout()), 1);
  assert.equal(history.length, 11);
  assert.deepEqual(attempts.map(r => r.granted), [true,false]);
  assert.equal(attempts[0].sha256, attempts[1].sha256);
  assert.deepEqual(retired, ["faulty","linear","ring"]);
  const summary = {
    from:before.implementation, to:after.implementation, at:before.tick, bytes:bytes.length,
    sameState:after.sha256 === before.sha256, snapshot:after.sha256,
    wrongModel:[diff.expected.reply,diff.actual.reply], mutedDuringProbe:cutover.blocked,
    probeSteps:checks[1].steps, comparedLiveSteps:live.length, lastTick:rt.token().tick,
    tickets:history.map(e => e.ticket), historicalNotifications:history.filter(e => e.sequence === 1).length,
    reservations:attempts.map(a => a.granted), controls:controls.length
  };
  return {summary, controls, start, early, stale, wrong, continued, before, cutover, after, wrapped,
    checks, live, final:rt.token(), history, writes, attempts, duplicate, retired};
};
