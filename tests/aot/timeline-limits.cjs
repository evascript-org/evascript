"use strict";
const {area, assert, compiler, viewer, fs, hash, read, run} = require("./workspace.cjs");
const {src, file, write, clean} = area("timeline-limits");
const invoke = (args, code=0) => JSON.parse(run(compiler, ["timeline", ...args], code));
const driver = {id:"swap",entry:"step.eva",files:["step.eva"]};
const pin = path => hash(fs.readFileSync(path));
let seq = 0;
function exercise(count, value, error) {
  const path = file("batch-" + (++seq) + ".json"), step = count >> 1;
  const inputs = Array.from({length:count}, (_,i) => ({step:i+1,request:value(i)}));
  write("plan.json", {schema:"evascript.timeline-plan/v1", count, initial:null, inputs, A:driver, B:driver});
  const result = invoke(["run",src("plan.json"),"-o",path], error ? 3 : 0);
  if (error) {
    assert.equal(result.error, error);
    assert(!fs.existsSync(path));
    return;
  }
  assert.equal(result.driverCalls, 2 * count);
  const args = ["--pin", pin(path)], doc = JSON.parse(read(path));
  assert.equal(invoke(["verify",path,...args]).driverCalls, 0);
  const paired = invoke(["compare",path,...args,"--against",path,"--against-pin",args[1]]);
  assert.deepEqual([paired.equal,paired.count,paired.driverCalls],[true,count,0]);
  for (const side of ["A","B"]) {
    const rows = doc[side];
    for (let i=1; i<=count; i++) {
      assert.deepEqual(rows[i].response, rows[i-1].state);
      assert.deepEqual(rows[i].state, inputs[i-1].request);
    }
  }
  const anchor = file("point.json"), suffix = path+".suffix";
  fs.writeFileSync(anchor, JSON.stringify(doc.B[step]));
  invoke(["resume",src("plan.json"),"--record",path,...args,"--side","B","--step",step,
    "--snapshot",anchor,"-o",suffix]);
  assert.deepEqual(JSON.parse(read(suffix)).points, doc.B.slice(step));
  const options = ["--timeline",path,...args,"--step",step,"--project",src("")];
  const dump = JSON.parse(run(viewer,[...options,"--dump"]));
  assert.equal(dump.step, step);
  assert.deepEqual(dump.A.after, doc.A[step].state);
  assert.equal(dump.source.status, "verified");
  assert.match(run(viewer,[...options,"--window-test"]), /timeline window passed/);
  console.log("Timeline round trip", count, "steps,", fs.statSync(path).size, "bytes");
}
function expectedLimits() {
  const ref = file("baseline"), candidate = file("snapshot.json"), output = file("must-not-exist.json");
  const plan = {schema:"evascript.timeline-plan/v1", initial:0, count:1,
    inputs:[{step:1, request:false}], A:driver, B:driver};
  write("tiny.json",plan);
  invoke(["run",src("tiny.json"),"-o",ref]);
  // File selection can auto-detect .json. An explicit record path need
  // not have that suffix, just like the CLI's -o and --record arguments.
  const bare = JSON.parse(run(viewer,["--timeline",ref,"--dump"]));
  assert.equal(bare.A.after,false);
  const restore = ["resume",src("tiny.json"),"--record",ref,"--pin",pin(ref),"--side","A","--step",1,
    "--snapshot",candidate,"-o",output];
  for(const [input,code,limit] of [
    [Array(262144).fill(1),"TIMELINE_NODE_LIMIT",262144],
    [Array(65).fill(null).reduce(v=>[v],0),"TIMELINE_DEPTH_LIMIT",64],
    [Object.fromEntries(Array.from({length:4097},(_,i)=>[i,0])),"TIMELINE_KEY_LIMIT",4096]
  ]) {
    fs.writeFileSync(candidate,JSON.stringify(input));
    for(const [name,args] of [["plan",["run",candidate,"-o",output]],["record",["verify",candidate,"--pin",pin(candidate)]],
      ["snapshot",restore]]) {
      const r = invoke(args,3);
      assert.deepEqual([r.error,r.field,r.driverCalls],[code,name,0]);
      assert.ok(r.offset>0 && r.reason.includes(String(limit)));
      assert(!fs.existsSync(output));
    }
    assert.match(run(viewer,["--timeline",candidate,"--dump"],1),new RegExp(code+".*"+limit));
  }
  write("impossible.json",{...plan, initial:"x".repeat(4090000)});
  const rejected = invoke(["run",src("impossible.json"),"-o",output],3);
  assert.deepEqual([rejected.error,rejected.driverCalls],["OUTPUT_TOO_LARGE",0]);
  assert(!fs.existsSync(output));
  write("excess.json",{...plan,count:513});
  const tooMany = invoke(["run",src("excess.json"),"-o",output],3);
  assert.deepEqual([tooMany.field,tooMany.maxSteps,tooMany.driverCalls],["count",512,0]);
  assert(!fs.existsSync(output));
}
try {
  write("step.eva", "(fn step [s r] [r s])\n(export step)\n");
  expectedLimits();
  exercise(400, () => "x".repeat(250));
  exercise(400, i => Array.from({length:26}, (_,j) => i+j));
  exercise(512, i => Array.from({length:24}, (_,j) => i+j));
  exercise(512, () => "v".repeat(850));
  exercise(512, () => "v".repeat(1400), "OUTPUT_TOO_LARGE");
  exercise(400, () => Array(104).fill(1), "OUTPUT_JSON_LIMIT");
  // A small input can still make the first driver produce an oversized
  // result. It ran exactly once, so this is distinct from preflight.
  write("step.eva","(fn step [s r] (let [x (str r r r r r r r r r r)] [x x]))\n(export step)\n");
  write("expanded.json",{schema:"evascript.timeline-plan/v1",initial:0,count:1,
    inputs:[{step:1,request:"x".repeat(220000)}], A:driver,B:driver});
  const expanded = file("expanded.json");
  const result = invoke(["run",src("expanded.json"),"-o",expanded],3);
  assert.deepEqual([result.error,result.driverCalls],["OUTPUT_TOO_LARGE",1]);
  assert(!fs.existsSync(expanded));
  const huge = file("over.json");
  fs.writeFileSync(huge, " ".repeat((4<<20)+1));
  const verify = invoke(["verify",huge,"--pin",pin(huge)], 3);
  assert.equal(verify.error, "TIMELINE_TOO_LARGE");
  assert.equal(verify.driverCalls, 0);
  assert.match(run(viewer,["--timeline",huge,"--dump"], 1),/TIMELINE_TOO_LARGE/);
  console.log("Timeline byte and value limits passed");
} finally { clean(); }
