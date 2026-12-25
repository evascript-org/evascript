"use strict";
// Independent checks of the native UI against newly isolated guard runs.
// No browser, live model, network service, user project or clipboard needed.
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {spawnSync} = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const view = path.resolve(process.argv[3] || "EvaView.exe");
const parent = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(parent, "EvaView review Ω "));
const local = (...p) => path.join(dir, ...p);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
env.Path = "";
const hash = data => createHash("sha256").update(data).digest("hex");
const read = file => fs.readFileSync(file, "utf8").replace(/\r\n/g,"\n");
const json = file => JSON.parse(read(file));
const write = (file,data) => fs.writeFileSync(file, JSON.stringify(data));
let full = 0, replays = 0, calls = 0, refused = 0;
function run(app, args, code = 0, cwd = dir) {
  const result = spawnSync(app, args, {cwd, env, windowsHide:true, encoding:"utf8",
    timeout:60000, maxBuffer:4<<20});
  if (result.error) throw result.error;
  assert.equal(result.status, code, args.join(" ")+"\n"+result.stdout.slice(0,300)+result.stderr);
  calls++;
  return result.stdout.trim();
}
const inspect = (...args) => JSON.parse(run(view, ["--inspect",...args]));
const review = (...args) => inspect("--review", ...args);
const dump = (...args) => JSON.parse(run(view, ["--dump","--review",...args]));
const reject = (...args) => { run(view, ["--inspect", ...args], 1); refused++; };
const lock = "examples/shipping-guard/shipping.lock";
const pin = "88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29";
const fixture = "examples/shipping-repair/";
const snapshots = ["broken","fixed","late","flat","restored","reversed","reversed"];
const stages = ["broken","fixed","late","flat","restored","reverse","repeat"];
function compare(data,guard) {
  assert.equal(data.view, "review");
  assert.equal(data.sourceVisible, false);
  assert.equal(data.accepted, false);
  assert.equal(data.proposalHash, guard.proposalHash);
  assert.equal(data.pin, pin);
  for (const key of ["operation","checked","violations","unreviewed","counts"])
    assert.deepEqual(data[key],guard[key],key);
  const failed = guard.rows.filter(r=>!["intended","unchanged"].includes(r.kind));
  assert.deepEqual(data.failed,failed.map(r=>r.index));
  assert.equal(data.affectedOrders,new Set(failed.map(r=>Math.floor(r.index/2))).size);
  assert.deepEqual(data.cases,guard.rows.map(r=>r.index));
  for(const r of guard.rows) {
    assert.equal(data.fees[r.index],r.actual.body.shipping,"actual #"+r.index);
    assert.equal(data.kinds[r.index],r.kind,"classification #"+r.index);
  }
  assert.equal(data.fees.filter(v=>v!==null).length,guard.checked);
  assert.equal(data.kinds.filter(v=>v!==null).length,guard.checked);
}
function compareRound(stage,file,step,history,n) {
  const guard=json(file), data=review("--stage",stages[stage],"--replay","all");
  compare(data,guard);
  assert.equal(data.canConfirm,guard.accepted);
  assert.equal(data.round.violations,guard.violations);
  assert.equal(data.round.hash,guard.proposalHash);
  assert.equal(data.replay.violations,guard.violations);
  assert.equal(data.replay.checked,404);
  assert.equal(data.replay.accepted,false);
  const source=read(path.join(root,"examples/viewer/review/proposals",snapshots[stage]+".eva"));
  assert.equal(hash(source),guard.proposalHash);
  const standalone=inspect("--report",file);
  compare(standalone,guard);
  assert.equal(standalone.canConfirm,false);
  assert.equal(standalone.origin,"unverified-report");
  const timeline=inspect(history,"--round",String(n));
  compare(timeline,guard);
  assert.equal(timeline.page,"repair");
  assert.equal(timeline.externalRound,n);
  assert.equal(timeline.attemptFees.length,n+1);
  assert.equal(timeline.attemptFees.at(-1),timeline.actual);
  assert.equal(timeline.canConfirm,false);
  full+=guard.checked;
  if(!step) return;
  const replayPath=path.join(path.dirname(file),"replay.json"), partial=json(replayPath);
  assert.deepEqual(data.prior,step.cases);
  for(const key of ["modelMs","fullMs","replayMs","outcome","discarded"])
    assert.deepEqual(data.round[key],step[key]);
  assert.deepEqual(data.round.feedback,step.feedbackCases);
  const prior=review("--stage",stages[stage],"--replay","prior");
  assert.equal(prior.replay.checked,partial.checked);
  assert.equal(prior.replay.violations,partial.violations);
  assert.equal(prior.replay.accepted,false);
  const imported=inspect("--report",replayPath,"--replay","all");
  compare(imported,partial);
  assert.equal(imported.replay.source,"report");
  assert.equal(imported.replay.unreviewed,404-partial.checked);
  assert.equal(imported.canConfirm,false);
  for(const r of partial.rows) assert.equal(r.actual.body.shipping, data.fees[r.index]);
  replays+=partial.checked;
}
function experiment(mode,trace,order) {
  const folder=local(mode);
  run(compiler, ["run","--tools",fixture+"experiment.eva","--",folder,mode],0,root);
  const ref=json(path.join(root,fixture,"record",trace+".json")).result;
  const base=path.join(folder,mode==="retry"?"strict-regular":"regression","trial");
  const history=path.join(base,"result.json"), result=json(history);
  assert.equal(result.modelCalls,0);
  assert.equal(result.pin,ref.pin);
  assert.equal(result.final.proposalHash,ref.final.proposalHash);
  assert.equal(result.rounds.length,ref.rounds.length);
  assert.equal(inspect(history).retainedRound,result.accepted ? ref.rounds.length : 0);
  compareRound(order[0],path.join(base,"initial.json"),null,history,0);
  for(const [i,step] of ref.rounds.entries()){
    const file=path.join(base,"round-"+(i+1),"full.json");
    compareRound(order[i+1],file,step,history,i+1);
  }
  return base;
}
function mutate(file,change,entry=file) {
  const before=fs.readFileSync(file), data=JSON.parse(before);
  change(data);
  write(file,data);
  try { reject("--report",entry); } finally { fs.writeFileSync(file,before); }
}
function negativeTests(base){
  const name=path.join(base,"result.json"), initial=path.join(base,"initial.json");
  const replay=path.join(base,"round-1","replay.json");
  const end=path.join(base,"round-2","full.json");
  for(const change of [
    r=>r.rows.pop(), r=>r.rows[41]=r.rows[40], r=>r.rows.reverse(),
    r=>r.rows[162].input[2]=false, r=>r.rows[162].before.body.shipping=0,
    r=>r.rows[162].expected.body.shipping=8, r=>r.rows[0].kind="missed",
    r=>r.rows[0].actual.body.total++, r=>r.rows[1].actual.body.currency="USD",
    r=>r.rows[0].replay.case=3,r=>r.rows[10].actual.status=403,
    r=>r.rows[0].actual.body.shipping=null, r=>r.rows[0].actual.body.extra=true,
    r=>r.rows[0]={}, r=>r.rows[0]=null,r=>r.rows[0].index=1e6,
    r=>r.pin="0".repeat(64),r=>r.proposalHash="x".repeat(64),
    r=>r.scopeSize=400,r=>r.accepted=false,r=>r.checked=402,
    r=>r.name="Different API",r=>r.domain="smaller",
    r=>r.status="fail",r=>r.redacted=true,r=>r.counts.intended=18,
    r=>r.operation="replay",r=>r.selection="changes_and_issues",r=>r.error={stage:"test"}
  ]) mutate(end,change);
  mutate(initial,r=>r.accepted=true);
  mutate(replay,r=>r.cases.pop());
  mutate(replay,r=>r.unreviewed=0);
  mutate(replay,r=>r.accepted=true);
  mutate(replay,r=>r.status="pass");
  for(const change of [
    r=>r.rounds[0].discarded=false,r=>r.rounds[0].cases=[2,3],
    r=>r.bestProject="original",r=>r.bestProject="round-1/project",
    r=>r.rounds[1].proposalHash=r.rounds[0].proposalHash,
    r=>r.rounds[1].startHash=r.rounds[0].proposalHash,
    r=>r.rounds[1].feedbackCases=[-1],r=>r.final.violations=1,
    r=>r.rounds[1].outcome="new_regression",r=>r.modelCalls=4,r=>r.rounds.reverse()
  ]) mutate(name,change);
  mutate(end,r=>r.proposalHash="0".repeat(64),name);
  mutate(initial,r=>r.accepted=true,name);
  mutate(replay,r=>r.rows[0].actual.body.total++,name);
  const broken=local("broken.json");
  for (const bad of ["", "null", "{}",'{"a":0,"a":1}',"[]",read(end).slice(0,-4),
                     "\0{}",Buffer.from([255,254,127]),Buffer.alloc(524289,32)]){
    fs.writeFileSync(broken,bad); reject(broken);
  }
  const single=local("single.json");
  const one=json(replay);
  one.rows=one.rows.slice(0,1); delete one.cases; one.case=one.rows[0].index;
  Object.assign(one,{selection:"single",planned:1,checked:1,completed:1,unreviewed:403});
  one.counts.unchanged=1;
  write(single,one);
  const check=inspect(single,"--replay","selected");
  assert.equal(check.checked,1); assert.equal(check.unreviewed,403);
  assert.equal(check.replay.accepted,false);
  assert.equal(check.canConfirm,false);
  const original=read(single);
  fs.writeFileSync(single,"\ufeff"+original);
  assert.equal(inspect(single).checked,1);
  assert.equal(read(single),"\ufeff"+original);
  for(const args of [["--case","9"],["--review","--case","404"],["--review","--answer","5"],
                     ["--review","--stage","missing"],["--review","--page","dummy"],
                     ["--report",name,"--round","4"],["--report",single,"--round","0"],
                     ["--report",single,"--case","162"],["--review","--folder",dir],
                     ["--review","--self"],["--review","--stage","broken","--replay","prior"]])
    run(view,["--inspect",...args],2);
}
try {
  const before = hash(fs.readFileSync(path.join(root,lock)));
  assert.equal(before,pin);
  const initial=review();
  assert.equal(initial.case,162); assert.equal(initial.kind,"missed");
  assert.deepEqual([initial.before,initial.expected,initial.actual],[8,0,8]);
  assert.equal(review("--case","163","--replay","selected").replay.violations,1);
  assert.equal(review("--case","163").input[0],"POST");
  assert.equal(dump("--stage","restored","--case","162").actual,0);
  assert.deepEqual(dump("--stage","restored","--case","162").attemptFees,[0,8,0]);
  assert.deepEqual(dump("--stage","restored","--case","200").attemptFees,[8,0,0]);
  for(const fee of [0,8]){
    const decision=dump("--stage","restored","--case","162","--answer",String(fee));
    assert.equal(decision.draftExpected,fee);
    const draft=decision.draft;
    assert.deepEqual(draft.affected,[162,163]);
    assert.deepEqual(draft.candidate,[fee?41:40,50]);
    assert.deepEqual(draft.excluded,[fee?40:41,50]);
    assert.deepEqual(draft.failures,fee?[162,163]:[]);
    assert.equal(draft.verifiedOrders,202);
    assert.equal(draft.compared,404);
    assert.equal(decision.accepted,false); assert.equal(decision.canConfirm,false);
    assert.equal(decision.violations,0); assert.equal(decision.pending,true);
    assert.equal(draft.requiresApproval,true);
  }
  for (const page of ["summary","orders","repair","question","study"]){
    const png=local(page+".png");
    const data=JSON.parse(run(view,["--review","--page",page,"--inspect","--snapshot",png]));
    assert.equal(data.page,page);
    const b=fs.readFileSync(png);
    assert.equal(b.readUInt32BE(16),1280); assert.equal(b.readUInt32BE(20),832);
    assert(b.length>15000);
  }
  assert.match(run(view,["--review","--window-test"]),/review window passed/);
  experiment("recorded","trace",[0,1]);
  experiment("rejected","rejected-trace",[0,5,6]);
  const base=experiment("retry","retry-trace",[2,3,4]);
  assert.equal(full,3232); assert.equal(replays,70);
  assert.match(run(view,["--report",path.join(base,"result.json"),"--window-test"]),/review window passed/);
  negativeTests(base);
  assert.equal(hash(fs.readFileSync(path.join(root,lock))),before);
  console.log("EvaView: "+full+" guard rows, "+replays+" replay rows, "+refused+
              " invalid imports refused, "+calls+" invocations passed");
} finally {
  const resolved=fs.realpathSync(dir);
  if(resolved===dir && path.dirname(resolved)===parent && path.basename(resolved).startsWith("EvaView review Ω "))
    fs.rmSync(resolved,{recursive:true});
}
