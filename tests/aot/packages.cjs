"use strict";
const {area,assert,root,run,compiler,viewer,read,hash,fs,path} = require("./workspace.cjs");
const {project,file,src,reset,write,view,clean} = area("packages");
const lock=src("eva.lock"), manifest="packages/booking/package.json", policy="packages/booking/policy.eva";
const pkg=(args,code=0) => JSON.parse(run(compiler,["package",...args,"--root",project],code));
const check=(code,...args)=>pkg(["check",lock,...args],code);
const build=(target,entry,out,code=0)=>pkg(["build",lock,"--entry",entry,"--target",target,"-o",out],code);
const edit=(f,patch)=>write(f,{...JSON.parse(read(src(f))),...patch});
let i=0;
function fresh(code=0) {
  const target=file("manifest"+(++i)+".lock");
  const value=pkg(["lock","-o",target],code);
  if(code)assert(!fs.existsSync(target));
  else {assert.equal(value.lock,hash(read(target)));fs.copyFileSync(target,lock)}
  return value;
}
function wasm(p) {
  let out="";
  const m=new WebAssembly.Module(fs.readFileSync(p));
  const host=new WebAssembly.Instance(m,{eva:{
    write(p,n){out+=Buffer.from(host.exports.memory.buffer,p,n).toString();return n},
    stop(n){throw Error("wasm "+n+" "+out)}
  }});
  assert.equal(host.exports.main(),0);
  return out.trim();
}
try {
  reset();
  const pinned=read(lock);
  const initial=check(0);
  assert.equal(initial.status,"verified");
  assert.equal(initial.lock,hash(pinned));
  assert.equal(fresh().lock,initial.lock);
  const output=file("packages.json");
  pkg(["report",lock,"-o",output]);
  assert.equal(read(output),read(src("packages.json")));
  const selected=view("packages","--case",1);
  assert.equal(selected.state,1);
  assert.equal(selected.selected.key,"booking");
  assert(selected.selected.facts[0][1].includes("preview.eva"));
  assert(selected.selected.facts[0][1].includes("main.eva"));
  assert.equal(selected.verified,false);
  assert.match(run(viewer,["--folder",project,"--graph","packages","--window-test"]),/workbench window passed/);
  const native=file("quote.exe"), portable=file("quote.wasm");
  const windows=build("windows","quote.eva",native);
  assert.equal(windows.sha256,hash(fs.readFileSync(native)));
  assert.equal(windows.size,fs.statSync(native).size);
  assert.equal(build("windows","quote.eva",native,4).error,"new_file_required");
  assert.equal(build("wasm","quote.eva",portable).sha256,hash(fs.readFileSync(portable)));
  const observed=run(native,[]).trim();
  assert.equal(observed,wasm(portable));
  assert.deepEqual(JSON.parse(observed),[0,661,719,720,721,1439,1440].map(n=>[n,n>=1440,n>=720]));
  for(const [target,entry,ext] of [["windows","preview.eva","exe"],["web","preview.eva","html"],
                                  ["wasm","preview.eva","wasm"],["linux","main.eva","elf"]]){
    const doc=build(target,entry,file("out."+ext));
    assert.equal(doc.status,"built");
  }
  const lib=file("library.wasm");
  run(compiler,["build","--wasm","tests/aot/library.eva","-o",lib]);
  assert.equal(wasm(lib),run(compiler,["run","tests/aot/library.eva"]).trim());
  const blocked=file("bad.wasm");
  assert.deepEqual(build("wasm","main.eva",blocked,4).path,["main.eva","std/http","network.listen","wasm"]);
  assert(!fs.existsSync(blocked));
  assert.equal(build("windows","quote.eva",blocked,4).error,"output_extension");
  assert.equal(build("linux","preview.eva",file("ui.elf"),4).error,"unsupported_capability");
  assert.equal(check(4,"--entry","nonmember.eva","--target","windows").error,"entry_not_locked");
  write(policy,read(src(policy))+"; modified\n");
  assert.equal(check(4).error,"content_changed");
  assert.equal(view("packages").state,3);
  reset();
  edit(manifest,{targets:["linux"]});fresh();
  assert.deepEqual(check(4,"--entry","quote.eva","--target","windows").path,
    ["quote.eva",policy,"booking","windows"]);
  reset();
  edit(manifest,{version:"2.0.1"});
  assert.deepEqual(fresh(4).path,["appointments","booking","^1.0.0","2.0.1"]);
  reset();
  fs.unlinkSync(src(manifest)); assert.equal(fresh(4).error,"missing_manifest");
  reset();
  fs.unlinkSync(src(policy)); assert.equal(fresh(4).error,"module_missing");
  reset();
  edit(manifest,{exports:[["policy.eva",["extra"]]]}); assert.equal(fresh(4).error,"interface_mismatch");
  reset();
  edit(manifest,{requires:[["appointments","^1.0.0"]]}); assert.equal(fresh(4).error,"dependency_cycle");
  reset();
  edit("eva.json",{capabilities:[]}); assert.equal(fresh(4).error,"undeclared_capability");
  reset();
  write("quote.eva",'(import "./packages/booking/window.eva" :as w)\n(print (w/notice true))');
  assert.equal(fresh(4).error,"private_module");
  reset();
  write("shadow.eva","(fn secret [] 42) (export secret)");
  write("quote.eva",'(import "./shadow.eva" :as hidden)\n(print (hidden/secret))');
  assert.equal(fresh(4).error,"unlocked_module");
  reset();
  const prior=file("prior.lock");fs.writeFileSync(prior,pinned);
  edit(manifest,{version:"1.1.0",capabilities:["network.client"],exports:[["policy.eva",["free?","cap"]]]});
  write(policy,read(src(policy))+"\n(fn cap [] 42) (export cap)\n");
  const update=fresh();
  const model=JSON.parse(read(lock)), site=model.access[0];
  write("events.json",{schema:"evascript.observed/v1",lock:update.lock,events:[site]});
  const rpt=file("diff.json");
  pkg(["report",lock,"--previous",prior,"--observed",src("events.json"),"-o",rpt]);
  fs.copyFileSync(rpt,src("packages.json"));
  const info=view("packages","--case",1);
  assert.equal(info.state,1);
  assert.deepEqual(info.selected.facts.find(f=>f[0]==="newAccess")[1],["network.client"]);
  assert(info.selected.facts.find(f=>f[0]==="added")[1].length>0);
  assert.deepEqual(view("packages","--case",0).selected.facts.find(f=>f[0]==="observed")[1],[site[3]]);
  write("events.json",{schema:"evascript.observed/v1",lock:update.lock,events:[["lie",1,"x","ui"]]});
  assert.equal(pkg(["report",lock,"--observed",src("events.json"),"-o",rpt],4).error,"invalid_observation");
  reset();
  for (const [version,constraint,pass] of [["0.1.2","^0.1.0",true],["0.2.0","^0.1.0",false],
           ["0.0.3","^0.0.2",false],["1.2.4","~1.2.2",true],["1.3.0","~1.2.1",false],
           ["1.0.0","=1.0.0",true],["1.0.1","1.0.0",false]]){
    edit(manifest,{version});edit("eva.json",{requires:[["booking",constraint]]});fresh(pass?0:4)
  }
  reset();
  write("quote.eva",'(fn f [read-text] (read-text 42)) (print (f (lambda [x] x)))');
  assert.equal(fresh().status,"locked");
  write("quote.eva",'(print (read-text "data.txt"))');
  assert.equal(fresh(4).error,"undeclared_capability");
  console.log("packages: offline graph, interfaces, version ranges, target checks, tampering, viewer and WASM library passed");
} finally { clean() }
