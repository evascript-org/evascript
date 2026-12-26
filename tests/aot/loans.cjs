"use strict";
// Integration from project files only. The two executables are fixed before
// opening the fixture. The project must neither patch them nor register itself.
const {area,assert,run,compiler,viewer,hash,read,fs}=require("./workspace.cjs");
const {file,project,reset,src,write,clean,view}=area("loans");
const pin="085e1da3731b85c291cd36e1286abc7abfdaac769649f2b7584374cadfb496d2";
const digest=p=>hash(fs.readFileSync(p));
const tools=()=>[digest(compiler),digest(viewer)];
const frozen=tools();
const jump=(id,step)=>view("journey","--case",id,"--step",step);
const approval=src("checks/criteria.lock");
const judge=(mode,args=[],code=0)=>JSON.parse(run(compiler,["audit",mode,approval,"--pin",pin,"--root",project,...args],code));
try {
  reset("loans");
  const index=JSON.parse(run(compiler,["inspect",project,"--json"]));
  assert(index.complete);assert.equal(index.truncated,false);
  assert.equal(run(compiler,["run",src("checks/behavior.eva")]).trim(),"Loan transaction checks passed");
  assert.equal(digest(approval),pin);
  const entry=src("main.eva"), result=JSON.parse(run(compiler,["run",entry]));
  assert.deepEqual(result.map(x=>[x.status,x.revision,x.before.length,x.after.length]),
    [["lent",1,2,3],["overdue",0,2,2],["returned",2,3,2]]);
  assert.deepEqual(result[2].after,result[0].before);
  const test=file("loan.wasm");
  for(const [target,exe] of [["linux",file("loan.elf")],["windows",file("loan.exe")],["wasm",test]]){
    const receipt=JSON.parse(run(compiler,["package","build",src("eva.lock"),"--root",project,
        "--entry","main.eva","--target",target,"-o",exe]));
    assert.equal(digest(exe),receipt.sha256);
    if(target==="windows")assert.deepEqual(JSON.parse(run(exe,[])),result);
  }
  const chunks=[];
  const instance=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(test)),{eva:{
    write(p,n){chunks.push(Buffer.from(new Uint8Array(instance.exports.memory.buffer,p,n)));return n},
    stop(code){throw Error("loan: WASM exit "+code)}
  }});
  assert.equal(instance.exports.main(),0);
  assert.deepEqual(JSON.parse(Buffer.concat(chunks)),result);
  const audit=judge("verify",["--report",src("audit.json")]);
  assert.equal(audit.accepted,true);
  const saved=JSON.parse(read(src("audit.json")));
  assert.equal(saved.checked,24);assert.equal(saved.counts.intended,1);assert.equal(saved.counts.unchanged,23);
  const projection=file("local.json");
  run(compiler,["trace","--root",project,entry,"-o",projection]);
  assert.equal(digest(projection),digest(src("trace.json")));
  run(compiler,["run","--tools",src("review/generate.eva"),"--",project,file(".")]);
  for(const name of ["data.json","journey.json"])assert.equal(digest(src(name)),digest(file(name)));
  for(const id of [0,1]){
    const item=view("journey","--case",id);
    assert.equal(item.state,1);assert.equal(item.authority,false);assert.equal(item.selected.links.components,undefined);
    const event=jump(id,"debug"), row=jump(id,"data"), claim=jump(id,"changes"), graph=jump(id,"calls");
    assert.deepEqual(event.event.slice(0,3),["return","eligible?",String(!id)]);
    assert(event.variables.some(([,k,v])=>k==="overdue"&&v===String(!!id)));
    assert.deepEqual(row.selected.transaction,result[id]);
    assert.deepEqual(claim.selected.slice(0,6),[9+2*id,id?"unchanged":"intended",[2,true,!!id],false,!id,!id]);
    assert.equal(graph.symbol,"eligible?");assert.deepEqual(graph.source,["limits.eva",1]);
    assert.match(run(viewer,["--folder",project,"--graph","journey","--case",id,"--window-test"]),/linked review window passed/);
  }
  run(viewer,["--folder",project,"--graph","journey","--case",0,"--step","components","--dump"],2);
  const policy=read(src("limits.eva"));
  write("limits.eva",policy.replace("(not overdue)","true"));
  assert.equal(view("journey").state,3);
  const failure=judge("check",[],1);
  assert.equal(failure.accepted,false);assert.equal(failure.violations,4);
  assert.equal(judge("replay",["--case",11],1).violations,1);
  write("limits.eva",policy);
  assert.deepEqual(tools(),frozen);
  console.log("Equipment loans passed: 24 inputs, 2 joined decisions, 3 ledger events, 4 deliberate overdue defects");
} finally { clean() }
