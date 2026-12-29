"use strict";
// Compare the app with the independently checked shipping repair trace.
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const dir=path.resolve(process.argv[2]||"bin/v3.6.0-preview.1");
const snapshot=JSON.parse(fs.readFileSync(path.resolve(process.argv[3]||
  path.join(__dirname,"../../examples/shipping-repair/record/trace.json")),"utf8"));
const rejected=JSON.parse(fs.readFileSync(path.resolve(process.argv[4]||
  path.join(__dirname,"../../examples/shipping-repair/record/rejected-trace.json")),"utf8"));
const retry=JSON.parse(fs.readFileSync(path.resolve(process.argv[5]||
  path.join(__dirname,"../../examples/shipping-repair/record/retry-trace.json")),"utf8"));
const nodes=new Map(),frames=[];
let memory,log="";
const str=p=>Buffer.from(memory.buffer,p,memory.indexOf(0,p)-p).toString();
const {exports:app}=new WebAssembly.Instance(new WebAssembly.Module(
  fs.readFileSync(path.join(dir,"EvaRepair.wasm"))),{eva:{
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
const keys=["2","3","4","Right","Space","Left","1","M","R","A","3","R","M","T","4","C","Space","B"];
for(const k of keys){
  const bytes=Buffer.from(k);
  memory.set(bytes,app["eva-input"]());
  app["eva-key"](bytes.length,0);
}
const native=spawnSync(path.join(dir,"EvaRepair.exe"),["--inspect",...keys],{
  windowsHide:true,timeout:15000,encoding:"utf8"});
assert.equal(native.status,0);
assert.equal(native.stdout.trim().replaceAll("\r",""),frames.join("\n"));

function check(trace){
const {result,changes,orders}=trace;
const before=result.initial,first=result.rounds[0],last=result.rounds.at(-1),after=last.full;
assert(label("model").includes(result.model));
assert(label("pin").includes(result.pin.slice(0,20)));assert(label("hash").includes(after.proposalHash.slice(0,16)));
for(const [event,value] of [
  ["initial",before.violations],["patch",first.examples.length],
  ["replay",last.replay.checked],["full",after.accepted?after.checked:after.violations]]){
  click(event);
  assert(label("status").includes(String(value)));
  if(event==="replay")assert(label("summary").includes("accepted = false"));
  if(event==="full")assert(label("stamp").includes("accepted = "+after.accepted));
}
for(const [i,item] of orders.entries()){
  click(["regular","member","other"][i]);
  assert(label("order").includes("#"+item.id));
  assert.equal(label("rule"),item.rule);
  for(const [n,field] of ["original","proposed","expected"].entries()){
    assert.equal(Number(label("amount-"+n).split(" ")[0]),item[field].body.shipping);
  }
}
const seen=new Set();
for(let i=0;i<changes.length;i++){
  const line=changes.find(row=>row.after===label("after")&&row.before===label("before"));
  assert(line);assert(label("line").includes(String(line.line)));
  seen.add(line.line);
  click("line-next");
}
assert.equal(seen.size,changes.length);
}
check(snapshot);
click("rejected");
assert(label("order").includes("#152"));
assert(label("stamp").includes("accepted = false"));
check(rejected);
click("passed");
assert(label("order").includes("#160"));
assert(label("stamp").includes("accepted = true"));
click("retry");
for(const i of [1,0]){
  const view=i?retry:retry.firstAttempt,step=retry.result.rounds[i];
  assert(label("hash").includes(step.proposalHash.slice(0,16)));
  assert(label("stamp").includes("accepted = "+step.full.accepted));
  assert.equal(label("after"),view.changes[0].after);
  assert.equal(label("before"),view.changes[0].before);
  for(const [j,id] of ["regular","member","other"].entries()){
    click(id);
    const row=view.orders[j];
    assert(label("order").includes("#"+row.id));assert(label("order").includes(row.input[0]));
    const previous=i?retry.firstAttempt.orders[j].proposed:row.original;
    assert.equal(parseInt(label("amount-0")),previous.body.shipping);
    assert.equal(parseInt(label("amount-1")),row.proposed.body.shipping);
    assert.equal(parseInt(label("amount-2")),row.expected.body.shipping);
  }
  click("replay");assert(label("status").startsWith("2 / 2"));
  click("full");assert(label("status").startsWith(i?"404":"20"));
  click("line-next");
}
console.log("Repair inspector matched model changes, witnesses, acceptance and native events");
