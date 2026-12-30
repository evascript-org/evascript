"use strict";
const assert = require("node:assert/strict");
const {execute, hash, verify} = require("./build.cjs");

// Reuse the public test's exact transcript. Between the boundary and stale
// checks it records a token rather than a row. That one accepted put is
// uniquely identifiable in the full queues. Check its original hash too.
function actions(trace) {
  const known = new Set([...trace.start,...trace.continued].filter(r => r.op[0] === "put").map(r => r.op[2]));
  const gap = trace.before.queues.flatMap((q, lane) =>
    q.logical.filter(id => !known.has(id)).map(id => ["put",lane,id]));
  assert.equal(gap.length, 1);
  const bridge = {op:gap[0],reply:1,events:[],tick:trace.stale.before.tick,sha256:trace.stale.before.sha256};
  return [...trace.start,bridge,...trace.continued,...trace.live];
}
function native(target, hex, ops) {
  const input = [hex || "-", ...ops.map(op => op.join(" "))].join("\n")+"\n";
  const rows = execute(target.binary, [], target.folder, input).split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(rows.length, 1+ops.length);
  return rows;
}
function wasm(target, hex, ops) {
  let pending = null;
  function deliver(sequence, lane, ticket) {
    assert(pending && pending.length === 0, "delivery outside a dispatch");
    pending.push({sequence,lane,ticket});
    return 1;
  }
  const api = new WebAssembly.Instance(target.module, {host:{deliver}}).exports;
  assert.equal(api.main(), 0);
  let accepted = 1;
  if (hex !== null) {
    const input = Buffer.from(hex, "hex");
    new Uint8Array(api.memory.buffer, api.wire(), input.length).set(input);
    accepted = api.restore(input.length);
  }
  function read(reply, events) {
    const address = api.save(), bytes = api["frame-size"]();
    assert.equal(bytes, 56);
    return {accepted, layout:api.layout(), tick:api.tick(), heads:[api.head(0),api.head(1)],
      reply, events, hex:Buffer.from(api.memory.buffer, address, bytes).toString("hex")};
  }
  const rows = [read(null, [])];
  for (const [method, ...args] of ops) {
    assert.equal(accepted, 1);
    assert(["put","take"].includes(method));
    pending = [];
    const reply = api[method](...args);
    const events = pending;
    pending = null;
    rows.push(read(reply, events));
  }
  return rows;
}
const logical = ({tick,reply,events,hex}) => ({tick,reply,events,hex});
const digest = row => hash(Buffer.from(row.hex,"hex"));
const events = rows => rows.flatMap(row => row.events);
const sequence = rows => events(rows).map(e => e.sequence);
function replay(targets, trace, steps, ops) {
  const runs = {};
  for (const [layout, target] of Object.entries(targets)) {
    const w = wasm(target,null,ops), c = native(target,null,ops);
    assert.deepEqual(c,w);
    for (const [i,row] of c.entries()) {
      assert.equal(row.accepted,1);
      assert.equal(row.layout,layout === "linear" ? 1 : 2);
      assert.match(row.hex,/^[a-f0-9]{112}$/);
      if (i) {
        const {tick,events,reply,sha256} = steps[i-1];
        assert.deepEqual([row.tick,row.events,row.reply,digest(row)], [tick,events,reply,sha256]);
      } else assert.deepEqual(row.events,[]);
    }
    assert.deepEqual(events(c),trace.history.map(({sequence,lane,ticket}) => ({sequence,lane,ticket})));
    runs[layout] = {wasm:w,native:c};
  }
  assert.deepEqual(runs.linear.native.map(logical),runs.ring.native.map(logical));
  assert.equal(digest(runs.linear.wasm[10]),trace.cutover.before.sha256);
  assert.equal(digest(runs.ring.native[10]),trace.cutover.after.sha256);
  assert.equal(digest(runs.ring.native[12]),trace.wrapped.sha256);
  // The uninterrupted ring already served lane zero before the cut.
  // A restore normalizes both heads, so only lane one advances after it.
  assert.deepEqual(runs.ring.native[10].heads,[1,0]);
  assert.deepEqual(runs.ring.native[12].heads,[1,1]);
  assert.deepEqual(trace.wrapped.queues.map(q => q.head),[0,1]);
  return runs;
}
function transfer(targets, runs, ops) {
  const checks = [], samples = [];
  for (const [from,to,resume] of [["wasm","native",native],["native","wasm",wasm]]) {
    for (const [src,dst] of [["linear","ring"],["ring","linear"]]) {
      const reference = runs[src][from];
      // The final "take" is deliberately empty. Index 22 precedes it.
      for (const cut of [10,12,20,22]) {
        const original = reference[cut];
        assert.equal(original.tick,cut);
        const rows = resume(targets[dst],original.hex,ops.slice(cut));
        assert.equal(rows[0].reply,null);
        assert.deepEqual(rows[0].events,[]);
        assert.equal(rows[0].hex,original.hex);
        assert.equal(rows[0].tick,cut);
        assert.notEqual(original.layout,runs[dst][to][0].layout);
        assert.deepEqual(rows[0].heads,[0,0]);
        assert(rows.every(r => r.accepted === 1 && r.layout === runs[dst][to][0].layout));
        assert.deepEqual(rows.slice(1).map(logical),reference.slice(cut+1).map(logical));
        const previous = sequence(reference.slice(0,cut+1)), now = sequence(rows);
        assert.deepEqual([...previous,...now],sequence(reference));
        assert(!now.some(i => previous.includes(i)));
        if (cut === 10 && src === "linear") {
          samples.push({from,to,src,dst,cut,input:original.hex,ops:ops.slice(cut),rows});
        }
        checks.push({from,src,to,dst,cut,sha256:digest(original),restored:digest(rows[0]),
          sourceHeads:original.heads, targetHeads:rows[0].heads,
          previous, continued:now, steps:rows.length-1, lastTick:rows.at(-1).tick,
          traceSha256:hash(JSON.stringify(rows.slice(1).map(logical)))});
      }
    }
  }
  return {checks,samples};
}

function roundTrip(targets, runs, ops, target) {
  const first = target === "wasm" ? wasm : native;
  const second = target === "wasm" ? native : wasm;
  const original = runs.linear[target];
  const part = second(targets.ring, original[10].hex, ops.slice(10,12));
  const back = first(targets.linear, part.at(-1).hex, ops.slice(12));
  assert.equal(part[0].hex,original[10].hex);
  assert.equal(back[0].hex,part.at(-1).hex);
  assert.deepEqual(part.at(-1).heads,[0,1]);
  assert.deepEqual(back[0].heads,[0,0]); // raw head offsets do not travel
  assert.deepEqual(part[0].events,[]);
  assert.deepEqual(back[0].events,[]);
  assert.deepEqual([original[10].layout,part[0].layout,back[0].layout],[1,2,1]);
  const rows = [...original.slice(0,11),...part.slice(1),...back.slice(1)];
  assert(rows.every(r => r.accepted === 1));
  assert.deepEqual(rows.map(logical),original.map(logical));
  const tickets = events(rows).map(e => e.ticket);
  return {start:target,middle:target === "wasm" ? "native" : "wasm",end:target,
    input:digest(part[0]),returning:digest(back[0]),steps:[10,2,11],
    middleHeads:part.at(-1).heads,restoredHeads:back[0].heads,
    layouts:[rows[10].layout,rows[11].layout,rows[13].layout],
    notifications:sequence(rows),tickets,final:digest(rows.at(-1))};
}
function invalidFrames(targets, runs) {
  const source = runs.linear.wasm, at10 = source[10].hex;
  function patch(hex, word, value) {
    const bytes = Buffer.from(hex,"hex");
    bytes.writeInt32LE(value,4*word);
    return bytes.toString("hex");
  }
  const invalid = {
    short:at10.slice(0,-2), long:at10+"00", magic:patch(at10,0,0),
    clock:patch(at10,1,11), negative:patch(at10,2,-1), lane:patch(at10,3,2),
    count:patch(at10,4,5), ticket:patch(at10,6,0), padding:patch(source[22].hex,13,1)
  };
  let checks = 0;
  for (const [label,hex] of Object.entries(invalid)) {
    for (const [layout,target] of Object.entries(targets)) {
      for (const [name,run] of [["native",native],["wasm",wasm]]) {
        const rows = run(target,hex,[]);
        assert.deepEqual(rows,[{...runs[layout][name][0],accepted:0}],label+" "+layout+" "+name);
        checks++;
      }
    }
  }
  return {variants:Object.keys(invalid),checks};
}
function check(targets, trace) {
  const steps = actions(trace), ops = steps.map(row => row.op);
  assert.equal(ops.length, 23);
  const runs = replay(targets,trace,steps,ops);
  const {checks:transfers,samples} = transfer(targets,runs,ops);
  const roundTrips = ["wasm","native"].map(name => roundTrip(targets,runs,ops,name));
  const refused = invalidFrames(targets,runs);
  const source = runs.linear.wasm;
  const frames = [10,12,20,22].map(tick => ({
    tick, hex:source[tick].hex, sha256:digest(source[tick]), delivered:sequence(source.slice(0,tick+1)),
    uninterruptedRingHeads:runs.ring.native[tick].heads
  }));
  const summary = {callsPerBaseline:ops.length, baselines:4, transfers:transfers.length,
    suffixCalls:transfers.reduce((n,t) => n+t.steps,0), roundTrips:roundTrips.length,
    rejected:refused.checks, tick10:frames[0].sha256, finalTick:source.at(-1).tick,
    tickets:roundTrips[0].tickets};
  return {summary,frames,transfers,samples,roundTrips,refused};
}
if (require.main === module) console.log(JSON.stringify(verify(check)));
module.exports = {check, actions, native, wasm, logical, sequence};
