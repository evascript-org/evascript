"use strict";
// Exercise the standalone Windows reader from an unrelated working directory.
// Opening a record must not start the compiler or a project entry.
const {assert,area,compiler,viewer,run,fs,read,hash,path,root,copyFixture} = require("./workspace.cjs");
const {dir,file,src,project,reset,write,clean} = area("timeline-view");
const exec = (exe,args,code=0) => run(exe,args,code,{cwd:dir});
const record = file("run 记录.json");
const digest = p => hash(fs.readFileSync(p));
const dump = (...args) => JSON.parse(exec(viewer,[...args,"--dump"]));
const windowTest = (...args) => exec(viewer,[...args,"--window-test"]);
const error = (args,code) => assert.match(exec(viewer,[...args,"--dump"],1),new RegExp(code));
const build = (plan,out) => JSON.parse(exec(compiler,["timeline","run",plan,"-o",out]));
function readOnly(data,status) {
  assert.equal(data.schema,"evaview.timeline/v1");
  assert.equal(data.readOnly,true);
  assert.equal(data.driverCalls,0);
  assert.equal(data.branchTrace,false);
  assert.equal(data.source.status,status);
  if (status !== "verified") {
    assert.equal(data.source.definition,null);
    assert.deepEqual(data.source.available,[]);
    assert.deepEqual(data.source.calls,[]);
    assert.deepEqual(data.source.callers,[]);
  }
}
function booking() {
  reset("timeline/booking");
  const {sha256} = build(src("719.json"),record);
  assert.equal(sha256,digest(record));
  const raw = JSON.parse(read(record));
  const args = ["--timeline",record,"--pin",sha256.toUpperCase(),"--project",project];
  for (let i=0;i<=14;i++) {
    const d = dump(...args,"--step",i);
    readOnly(d,"verified");
    assert.deepEqual([d.pinned,d.step,d.last,d.points,d.mode,d.sha256],[true,i,14,15,"recorded",sha256]);
    assert.deepEqual(d.input,raw.A[i].request);
    assert.deepEqual(d.diff,raw.diff.rows[i]);
    assert.deepEqual([d.firstState,d.firstResponse],[4,4]);
    for(const s of ["A","B"]) {
      assert.deepEqual(d[s],{response:raw[s][i].response,hasBefore:i>0,
        before:i>0 ? raw[s][i-1].state : null, after:raw[s][i].state});
    }
    if (i===4 || i===6) assert.deepEqual(d.topFields.slice(0,2),["events","seats.A"]);
    if (i===6) assert.equal(d.previousKeyStep,4);
    if (i===4) assert.equal(d.nextKeyStep,6);
  }
  const last = dump(...args);
  assert.deepEqual([last.step,last.previousKeyStep,last.sameInput],[14,6,1]);
  assert.equal(last.topFields[0],"events");
  assert.equal(last.A.response.status,"replayed");
  assert.deepEqual([last.diff.responseChanged,last.diff.stateChanged],[false,true]);
  const long = dump(...args,"--field","receipts.k03[0]");
  assert.deepEqual(long.expanded.map(c=>c[1]),["receipts.k03[0]","∅","∅",
    JSON.stringify(raw.B[13].state.receipts.k03[0]),JSON.stringify(raw.B[14].state.receipts.k03[0])]);
  for (const page of ["before","after","response","summary","source"])
    assert.equal(dump(...args,"--step",4,"--page",page).page,page);
  const source = dump(...args,"--definition","notice").source;
  assert.equal(source.kind,"static-definition");
  assert.equal(source.definition.changed,true);
  assert.deepEqual(source.callers.map(c=>c.name),["free?","free?"]);
  const other = dump(...args,"--definition","free?").source;
  assert.equal(other.definition.changed,false);
  for (const side of ["A","B"]) {
    const d = source.definition[side], e = other.definition[side];
    assert.equal(d.path,side+"/packages/booking/window.eva");
    assert.equal(d.line,1);
    assert.equal(d.body[0],read(src(d.path)).split(/\r?\n/)[0]);
    assert.match(d.body[0],side==="A" ? /720/ : /719/);
    assert.equal(e.path,side+"/packages/booking/policy.eva");
    assert.equal(e.line,2);
    assert.match(e.body.join(" "),/>= minutes threshold/);
  }
  assert.match(windowTest(...args),/previous-key-step=6\s+previous-key-step=4\s+static-link=\d+\s+EvaView timeline window passed/);
  const image = file("sample.png");
  exec(viewer,[...args,"--step",4,"--snapshot",image]);
  assert.equal(fs.readFileSync(image).subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  readOnly(dump(record),"unpinned");
  readOnly(dump("--timeline",record,"--project",project),"unpinned");
  readOnly(dump("--timeline",record,"--pin",sha256),"no-project");
  error(["--timeline",record,"--pin","0".repeat(64)],"PIN_MISMATCH");
  for(const [key,value,reason] of [["step",15,"STEP_MISMATCH"],["page","wrong","UNKNOWN_PAGE"],
    ["field","none","UNKNOWN_FIELD"],["definition","absent","UNKNOWN_DEFINITION"]])
    error([...args,"--"+key,value],reason);
  const fake = file("bad.json");
  raw.A[4].state.events++;
  fs.writeFileSync(fake,JSON.stringify(raw));
  error(["--timeline",fake,"--pin",digest(fake)],"RECORD_POINT_MISMATCH");
  write("B/adapter.eva","(no-such-function)\n");
  const stale = dump(...args,"--definition","notice");
  readOnly(stale,"stale");
  assert.deepEqual(stale.B,last.B);
  assert.equal(digest(record),sha256);
}
function generic() {
  reset("timeline/counter");
  const doc = file("count.json");
  const {sha256} = build(src("plan.json"),doc);
  const args = ["--timeline",doc,"--pin",sha256,"--project",project];
  const first = dump(...args,"--step",1);
  readOnly(first,"verified");
  assert.deepEqual([first.firstState,first.firstResponse,first.A.after,first.B.after],[1,2,11,10]);
  assert.deepEqual([first.diff.responseChanged,first.diff.stateChanged],[false,true]);
  const last = dump(...args);
  assert.deepEqual([last.diff.responseChanged,last.diff.stateChanged],[true,false]);
  assert.deepEqual([last.A.response,last.B.response,last.A.after,last.B.after],[11,10,0,0]);
  const plan = JSON.parse(read(src("plan.json")));
  write("empty.json",{...plan,count:0,inputs:[],initial:false});
  const empty = file("empty.json");
  build(src("empty.json"),empty);
  const d = dump("--timeline",empty);
  assert.deepEqual([d.step,d.points,d.firstState,d.firstResponse,d.A.hasBefore,d.A.after],[0,1,null,null,false,false]);
  assert.match(windowTest("--timeline",empty),/timeline window passed/);
  write("a.eva","(fn step [s r] [s r])\n(export step)\n");
  write("null.json",{...plan, B:plan.A, inputs:[{step:1,request:null},{step:2,request:null}]});
  const nil = file("null.json");
  build(src("null.json"),nil);
  assert.equal(dump("--timeline",nil).sameInput,1);
}
function observed() {
  const a = "a".repeat(64), b = "b".repeat(64);
  const side = (sha256, metrics) => ({response:null,state:{sha256,metrics}});
  const rows = Array.from({length:1441},(_,step)=>({step,gameStep:step,tick:step*2,phase:"after-step",input:null,
    A:side(a,{v:0}),B:side(step===0?a:b,{v:step>=7?1:0})}));
  const doc = {schema:"evascript.timeline-observations/v1",readOnly:true,title:"Observations",
    provenance:{kind:"synthetic"},rows};
  const raw = file("observations.json");
  const save = o => fs.writeFileSync(raw,JSON.stringify(o));
  save(doc);
  const args = ["--timeline",raw,"--pin",digest(raw),"--project",project];
  const d = dump(...args);
  readOnly(d,"observations");
  assert.deepEqual([d.mode,d.points,d.firstMetric,d.firstState,d.firstResponse,d.tick],
    ["observations",1441,7,1,null,2880]);
  assert.match(windowTest(...args),/timeline window passed/);
  const boundary = {...doc,rows:Array.from({length:8192},(_,step)=>({...rows[0],step}))};
  save(boundary);
  const end = dump("--timeline",raw);
  assert.deepEqual([end.points,end.step,end.sameInput],[8192,8191,null]);
  assert.match(windowTest("--timeline",raw),/timeline window passed/);
  boundary.rows.push({...rows[0],step:8192});
  save(boundary);
  error(["--timeline",raw],"OBSERVATION_COUNT_LIMIT");
  const short = {...doc,rows:rows.slice(0,43)};
  const long = "文本 🌱 ".repeat(100);
  Object.assign(short.rows[5],{tick:84,phase:"after-input",input:{n:4},A:{response:{"x.y":null,x:{y:false},long},
    state:{sha256:b,metrics:{}}},B:{response:{"x.y":false},state:{sha256:a,metrics:{}}}});
  Object.assign(short.rows[6],{tick:85,gameStep:5});
  save(short);
  const read5 = (...flags)=>dump("--timeline",raw,"--step",5,"--page","response",...flags);
  const detail = name=>read5("--field",name).expanded.map(pair=>pair[1]);
  const at = read5(), after = dump("--timeline",raw,"--step",6);
  assert.deepEqual([at.firstResponse,at.tick,at.phase,at.gameStep],[5,84,"after-input",5]);
  assert.deepEqual([after.tick,after.phase,after.gameStep,after.A.response],[85,"after-step",5,null]);
  assert.deepEqual(detail('["x.y"]'),['["x.y"]','null','false']);
  assert.deepEqual(detail("x.y"),["x.y","false","∅"]);
  assert.deepEqual(detail("long"),["long",JSON.stringify(long),"∅"]);
  for (const change of [o=>o.readOnly=false,o=>o.rows[7].step=8,o=>o.rows[0].A.state.sha256="xyz",
    o=>delete o.rows[1].B.response,o=>o.rows=[],o=>o.provenance=null]) {
    const o = structuredClone(short);
    change(o);save(o);
    error(["--timeline",raw],"INVALID_OBSERVATIONS");
  }
}
function portable() {
  // No compiler beside the launcher. Run from a separate directory and
  // change a copy, never any files under the supplied SDK.
  const kit = file("SDK 副本");
  const app = path.join(kit,"OpenReplay.exe");
  for (const name of ["EvaView.exe","OpenReplay.exe","examples/timeline"])
    copyFixture(path.join(root,name),path.join(kit,name));
  const sample = path.join(kit,"examples/timeline/719.record.json");
  const pin = read(path.join(kit,"examples/timeline/719.sha256")).trim();
  const doc = JSON.parse(read(sample));
  assert.equal(pin,digest(sample));
  assert.equal(doc.programs.A.compiler,digest(compiler));
  const opened = JSON.parse(exec(app,["--dump"]));
  readOnly(opened,"verified");
  assert.deepEqual([opened.step,opened.sha256,opened.sameInput],[14,pin,1]);
  assert.match(exec(app,["--window-test"]),/timeline window passed/);
  assert.match(exec(app,["--project",dir],1),/Usage/);
  const suffix = file("suffix.json");
  const result = JSON.parse(exec(compiler,["timeline","resume",path.join(kit,"examples/timeline/booking/719.json"),
    "--record",sample,"--pin",pin,"--side","A","--step",6,
    "--snapshot",path.join(kit,"examples/timeline/719.A6.json"),"-o",suffix]));
  assert.equal(result.driverCalls,8);
  assert.deepEqual(JSON.parse(read(suffix)).points,doc.A.slice(6));
  fs.appendFileSync(path.join(kit,"examples/timeline/booking/A/adapter.eva"),"\n");
  readOnly(JSON.parse(exec(app,["--dump"])),"stale");
  fs.appendFileSync(sample," ");
  fs.writeFileSync(path.join(kit,"examples/timeline/719.sha256"),digest(sample));
  assert.match(exec(app,["--dump"],1),/digest mismatch/);
  fs.copyFileSync(path.join(root,"examples/timeline/719.record.json"),sample);
  fs.appendFileSync(path.join(kit,"EvaView.exe")," ");
  assert.match(exec(app,["--dump"],1),/digest mismatch/);
}
try {
  if (process.argv.includes("--portable")) {
    portable();
    console.log("Portable timeline: offline launcher, resume, stale source and changed bytes checked");
  } else {
    booking();
    generic();
    observed();
    console.log("Native timelines: previous changes, definitions, stale source, long values and 1,441 observations checked");
  }
} finally {clean();}
