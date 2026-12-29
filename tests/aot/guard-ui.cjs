"use strict";
// Replay the actual events on both hosts and check every visible amount and
// tamper location against the evidence captured during the application build.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const dir=path.resolve(process.argv[2]||"bin/v3.6.0-preview.1");
const newest=fs.readdirSync(dir).filter(s=>/^guard-\d+$/.test(s))
  .sort((a,b)=>Number(b.slice(6))-Number(a.slice(6)))[0];
const snapshot=JSON.parse(fs.readFileSync(path.join(dir,newest,"evidence.json"),"utf8"));
const nodes=new Map(),frames=[];
let memory,log="";
const str=p=>Buffer.from(memory.buffer,p,memory.indexOf(0,p)-p).toString();
const {exports:app}=new WebAssembly.Instance(new WebAssembly.Module(
  fs.readFileSync(path.join(dir,"EvaGuard.wasm"))),{eva:{
  write(p,n){log+=Buffer.from(memory.buffer,p,n).toString();return n;},
  stop(code){throw Error(log||"unexpected stop "+code);},
  open(){return 0;},
  paint(p){
    const a=new Int32Array(memory.buffer,p,15);
    if(a[6])nodes.set(str(a[6]),{id:a[0],label:str(a[7])});
    return 0;
  },
  frame(events,changed,delay,keep,copy){
    frames.push("events="+events+" changed="+changed+" delay="+delay+" keep="+keep+" copy="+str(copy));
    return 0;
  }
}});
memory=new Uint8Array(app.memory.buffer);
const click=id=>app["eva-click"](nodes.get(id).id);
const label=id=>nodes.get(id).label;
assert.equal(app.main(),0);
const keys=["2","3","4","Right","Space","Left","1","5"];
for(const k of keys){
  const bytes=Buffer.from(k);
  memory.set(bytes,app["eva-input"]());
  app["eva-key"](bytes.length,0);
}
const native=spawnSync(path.join(dir,"EvaGuard.exe"),["--inspect",...keys],{
  windowsHide:true,timeout:15000,encoding:"utf8"});
assert.equal(native.status,0);
assert.equal(native.stdout.trim().replaceAll("\r",""),frames.join("\n"));
assert(label("pin").includes(snapshot.pin.slice(0,16)));
assert.deepEqual(snapshot.checks.map(r=>r.code),[4,4,4,1,0]);
assert.deepEqual(snapshot.checks.map(r=>r.localCount),[404,402,160,404,404]);
for(const r of snapshot.checks){
  click(r.key);
  assert(label("local").includes(r.localPassed+" / "+r.localCount));
  assert(label("locked-detail").includes(String(r.code)));
  if(r.error){
    assert.equal(r.started,false);
    assert(label("location").includes(r.error.path+":"+r.error.line));
    assert(label("location").includes(r.error.code));
  }else assert(label("locked").includes(String(r.violations || r.scope)));
}
assert.equal(snapshot.replays.length,4);
for(const r of snapshot.replays){
  click(r.status==="matched"?"after-fix":"before-fix");
  click(String(r.case));
  assert(label("request").includes("#"+r.case));
  assert(label("rule").includes(r.row.rule));
  for(const field of ["before","actual","expected"])
    assert.equal(Number(label(field).split(" ")[0]),r.row[field].body.shipping);
  for(const field of ["proposal","spec"])
    assert(label("proposal").includes(r.row.sources[field].join(":")));
}
console.log("Guard demo matched five reviews, four replays and native events");
