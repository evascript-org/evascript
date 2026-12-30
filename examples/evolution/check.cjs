'use strict';
// Run the public experiment in its own directory, with no application files.
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {checkPlan}=require('./takeover.cjs');

const compiler=path.resolve(process.argv[2] || path.join(__dirname,'../../eva.exe'));
const parent=fs.realpathSync(process.argv[3] || require('node:os').tmpdir());
const dir=fs.mkdtempSync(path.join(parent,'eva-evolution-'));
const stamp=fs.lstatSync(dir);
function execute(cmd,args) {
  const r=spawnSync(cmd,args,{cwd:dir,encoding:'utf8',windowsHide:true,timeout:120000,
    maxBuffer:8<<20,env:{...process.env,TEMP:dir,TMP:dir,TMPDIR:dir}});
  if(r.error) throw r.error;
  assert.equal(r.status,0,r.stderr+r.stdout);
  return JSON.parse(r.stdout);
}
function run() {
  const tests=path.join(__dirname,'policy/tests');
  const eva=(name,flags=[])=>execute(compiler,['run',...flags,path.join(tests,name+'.eva'),'--',tests]);
  const node=file=>execute(process.execPath,['--unhandled-rejections=strict',path.join(__dirname,file),compiler,dir]);
  const policy=eva('check',['--tools']), evidence=eva('evidence',['--tools']), models=eva('oracle');
  for(const r of [policy,evidence]) {
    assert.equal(r.checks.passed,true);
    assert.equal(r.checks.failed,0);
    assert(r.checks.count>0);
  }
  assert(models.passed && models.games===1296);
  const separate=node('separate/check.cjs');
  assert.equal(separate.ok,true);
  assert.equal(separate.maxRange.status,-1);
  assert(separate.checks>0 && separate.firstHits>0);
  const runtime=node('runtime/handoff.test.cjs');
  const demo=node('demo/run.cjs');
  assert(runtime.ok && demo.ok && demo.policy.proof.verified);
  assert.equal(demo.policy.proof.checks.runtime,false);
  const plan=demo.policy.result;
  const alterations=[
    p=>{p.status='unknown'}, p=>{p.witness={code:'BUDGET'}},
    p=>{p.coverage.certified=false}, p=>p.decisions.pop(),
    p=>p.terminals.pop(), p=>p.terminals[0].used.push('route'),
    p=>{p.decisions[2].action='switch'}, p=>{p.decisions[1].on.fail='new'},
    p=>{p.decisions[4].once=null}, p=>{p.decisions[1].rank=p.decisions[0].rank}
  ];
  for(const change of alterations) {
    const copy=structuredClone(plan);
    change(copy);
    assert.throws(()=>checkPlan(copy));
  }
  return {schema:'evascript.evolution-check/v1', passed:true,compiler:demo.compiler,
    policy:policy.checks.count,evidence:evidence.checks.count,models:models.counts,
    search:{checks:separate.checks,firstHits:separate.firstHits,example:separate.example,
      exhausted:separate.maxRange.status,sha256:separate.wasmSha256},
    runtime:runtime.counts,switches:runtime.lifetime.cycles,hostRefusals:alterations.length,
    plan:plan.decisions.map(row=>row.action),queue:demo.summary};
}
try { console.log(JSON.stringify(run())); }
finally {
  const current=fs.lstatSync(dir);
  assert(current.isDirectory() && !current.isSymbolicLink() && current.ino===stamp.ino && current.dev===stamp.dev);
  assert.equal(fs.realpathSync(dir),dir);
  assert.equal(path.dirname(dir),parent);
  assert(/^eva-evolution-[A-Za-z0-9_-]+$/.test(path.basename(dir)));
  fs.rmSync(dir,{recursive:true,maxRetries:4,retryDelay:75});
}
