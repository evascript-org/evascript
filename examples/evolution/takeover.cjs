'use strict';
// A small host protocol for policy/tests/takeover.json. The evaluator chooses
// a recovery strategy. The host owns the ABI and enforces its safety floor.
const assert = require('node:assert/strict');
const {isDeepStrictEqual,types} = require('node:util');
const {createHandoff} = require('./runtime/handoff.cjs');

function checkPlan(result) {
  const p = structuredClone(result);
  assert.equal(p.schema,'evascript.policy-result/v1');
  assert.equal(p.status, 'ok', 'only a resolved policy can authorize a takeover');
  assert.equal(p.initial,'live');
  assert.deepEqual(p.used,['notify'], 'already delivered effects must stay spent');
  assert.deepEqual(p.mustReach.slice().sort(),['new','old']);
  assert.equal(p.coverage?.certified,true,'missing policy certificate');
  assert.equal(p.witness,null);
  const ends=p.terminals.map(row=>{
    assert.equal(row.rank,0,'invalid terminal proof rank');
    return JSON.stringify([row.state,row.used.slice().sort()]);
  });
  assert.deepEqual(ends.sort(),[
    ['new',['notify','route']], ['old',['notify']], ['old',['notify','route']]
  ].map(x=>JSON.stringify(x)).sort(),'invalid terminal or consumed-token set');
  const remaining = new Set(p.decisions);
  let state=p.initial, rank=Infinity;
  const schedule=[];
  for (const [allowed,target] of [
    [['freeze'],'paused'], [['capture'],'captured'],
    [['restore','restore-fast'],'restored'], [['check'],'verified'], [['switch'],'new']
  ]) {
    const rows=p.decisions.filter(r=>r.state===state && isDeepStrictEqual(r.used,p.used));
    assert.equal(rows.length,1,'missing or duplicated decision at ' + state);
    const row=rows[0];
    assert(allowed.includes(row.action),'unimplemented or premature action ' + row.action);
    assert.deepEqual(row.on,{ok:target,fail:'old'},'unknown or unsafe outcome at ' + state);
    assert.equal(row.once,row.action==='switch'?'route':null);
    assert(Number.isSafeInteger(row.rank) && row.rank>0 && row.rank<rank,'invalid proof rank');
    remaining.delete(row);
    schedule.push(Object.freeze({action:row.action,state,ok:target,once:row.once}));
    rank=row.rank;
    state=target;
  }
  assert.equal(remaining.size,0,'unreachable decisions');
  return Object.freeze(schedule);
}

function createTakeover(plan, options) {
  const steps = checkPlan(plan);
  const recovery = steps[2].action === 'restore' ? options.restore : options.restoreFast;
  const {ready,assess,reserve}=options;
  for (const f of [ready,assess,reserve,recovery]) {
    assert.equal(typeof f,'function','missing selected adapter');
    assert(!types.isAsyncFunction(f),'adapter must be synchronous');
  }
  let cursor=null, spent=false;
  function advance(action, ok) {
    const row=steps[cursor.log.length];
    assert(row && row.action===action,'out of order action ' + action);
    cursor.log.push({state:row.state, action, outcome:ok?'ok':'fail', next:ok?row.ok:'old'});
    return ok;
  }
  function test(fn,...args) {
    if (cursor.cancelled) return false;
    const value=fn(...args);
    if (types.isPromise(value)) Promise.prototype.then.call(value,undefined,()=>{});
    return !cursor.cancelled && value===true;
  }
  const runtime = createHandoff({
    ...options,
    restore(vm,data) {
      cursor.vm=vm;
      return advance(steps[2].action,test(recovery,vm,data));
    },
    decide(info) {
      if(!advance('check',test(assess,cursor.vm,info)) || spent) return false;
      // Consume before invoking the host. A failed reservation or a crash
      // after this point requires reconciliation, never an implicit retry.
      spent=true;
      return test(reserve,steps[4].once,info);
    }
  });
  function interrupt() {
    if (!cursor) return;
    cursor.cancelled=true;
    // During swap the underlying runtime is also busy. Its own reentry
    // guard must observe the attempt even if a callback catches our error.
    if (cursor.inside) runtime.token();
    throw Error('nested dispatch during takeover');
  }
  function swap(spec, expected) {
    interrupt();
    const log=[];
    let before=null;
    cursor={log,vm:null,cancelled:false,inside:false};
    function refusal(code) {
      let after=null;
      try { after=runtime.token(); } catch { /* no trustworthy readback */ }
      return {ok:false,code:cursor.cancelled?'busy':code,before,after,log};
    }
    try {
      try {
        before=runtime.token();
        if (!advance('freeze',test(ready,before))) return refusal('boundary');
        const same=isDeepStrictEqual(before,expected);
        if (!advance('capture',same && !cursor.cancelled)) return refusal('stale');
      } catch {
        if (log.at(-1)?.outcome!=='fail') advance(steps[log.length].action,false);
        return refusal('exception');
      }
      cursor.inside=true;
      const receipt=runtime.swap(spec,before);
      cursor.inside=false;
      if(receipt.ok) advance('switch',true);
      else if(log.at(-1).outcome!=='fail') advance(steps[log.length].action,false);
      return {...receipt,log};
    } finally { cursor=null; }
  }
  function run(fn) { interrupt(); return runtime.run(fn); }
  function token() { interrupt(); return runtime.token(); }
  return Object.freeze({run,swap,token});
}
module.exports={checkPlan,createTakeover};
