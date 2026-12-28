"use strict";
// Independent test hosts use the compiler and the lock exactly as distributed.
// The Linux job consumes only synthetic requests, results, hashes and an ELF.
const {area,assert,root,run,compiler,viewer,read,hash,fs,path}=require("./workspace.cjs");
const {native,replay}=require("./scene-host.cjs");
const {serve}=require("./loopback.cjs");
const {dir,project,file,src,write,view,clean}=area("targets");
const dest=path.resolve(process.argv[4]||path.dirname(compiler));
const template=path.join(root,"examples/appointments");
const load=p=>JSON.parse(read(p)),bytes=p=>fs.readFileSync(p);
const alt=file("longer second root"), plan=src("targets.plan.json"), lock=src("eva.lock");
const save=(name,data)=>fs.writeFileSync(path.join(dest,name),data);
const exec=(args,code=0,cwd=dir)=>run(compiler,args,code,{cwd});
function prepare(folder) {
  const inputs=["eva.json","eva.lock","packages/booking/package.json","targets.plan.json",
    ...load(path.join(template,"eva.lock")).sources.map(([p])=>p)];
  for(const name of inputs) {
    fs.mkdirSync(path.dirname(path.join(folder,name)),{recursive:true});
    fs.copyFileSync(path.join(template,name),path.join(folder,name));
  }
}
function compare(out,second=alt,code=0,log) {
  const against=second?["--against",second]:[];
  if(log)against.push("--observed",log);
  return JSON.parse(exec(["package","targets",lock,"--plan",plan,"--root",project,...against,"-o",out],code));
}
function wasm(p) {
  let out="";
  const host=new WebAssembly.Instance(new WebAssembly.Module(bytes(p)),{eva:{
    write(p,n){out+=Buffer.from(host.exports.memory.buffer,p,n).toString();return n},
    stop(n){throw Error("unexpected status "+n)}
  }});
  assert.equal(host.exports.main(),0);
  return out.trim();
}
async function main(){
  fs.mkdirSync(dest,{recursive:true});
  prepare(project);prepare(alt);
  const p=load(plan).pairs, n=p.filter(r=>r[2]==="build").length;
  const matrix=src("targets.json"), receipt=compare(matrix);
  assert.equal(receipt.status,"compared");
  assert.equal(receipt.identical,n);
  assert.equal(receipt.blocked,p.length-n);
  assert.equal(receipt.digest,hash(bytes(matrix)));
  assert.equal(receipt.compiler,hash(bytes(compiler)));
  const out=load(matrix);
  assert.equal(out.authority,false);
  assert.equal(out.body.plan,hash(bytes(plan)));
  assert.equal(out.body.lock,hash(bytes(lock)));
  if(process.argv[5]!=="--collect"){
    const log=path.join(template,"targets.tests.json"), report=file("observed.json");
    compare(report,alt,0,log);
    assert.equal(read(report),read(path.join(template,"targets.json")));
    const tests=load(log), wrong=file("wrong.json"), drift=file("mixed.json");
    tests.runs[0][3][1]=["unexpected"];
    fs.writeFileSync(wrong,JSON.stringify(tests));
    assert.equal(compare(drift,alt,4,wrong).error,"target_mismatch");
    assert.equal(load(drift).body.records[0].tone,"bad");
    assert.deepEqual(load(drift).body.records[0].facts[2][1],[1]);
    tests.runs[0][2]="a".repeat(64);
    fs.writeFileSync(wrong,JSON.stringify(tests));
    assert.equal(compare(file("rejected.json"),alt,4,wrong).error,"invalid_observation");
    assert.equal(JSON.parse(run(viewer,["--folder",template,"--graph","targets","--dump"])).state,1);
  }
  assert.equal(out.body.records.length,p.length);
  const pre=file("preflight.json");
  assert.equal(compare(pre,null).identical,0);
  assert(load(pre).body.records.every(r=>["eligible","blocked"].includes(r.badge)));
  assert.equal(compare(matrix,alt,4).error,"new_file_required");
  assert.equal(compare(file("alias.json"),src("."),4).error,"distinct_roots_required");
  const blocked=view("targets","--case",5);
  assert.equal(blocked.state,1);assert.equal(blocked.verified,false);
  assert.deepEqual(blocked.selected.diagnostic.path,["main.eva","std/http","network.listen","wasm"]);
  assert.match(run(viewer,["--folder",project,"--graph","targets","--window-test"]),/workbench window passed/);
  const changed=load(matrix);
  changed.body.records[0].evidence[2]="f".repeat(64);
  changed.digest=hash(JSON.stringify(changed.body));
  write("targets.json",changed);assert.equal(view("targets").state,2);
  write("targets.json",out);
  const original=read(plan);
  write("targets.plan.json",original+" ");
  assert.equal(view("targets").state,3);
  write("targets.plan.json",{schema:"evascript.targets/v1",pairs:[p[0],p[0]]});
  assert.equal(compare(file("duplicate.json"),alt,4).error,"invalid_plan");
  write("targets.plan.json",{schema:"evascript.targets/v1",pairs:[["main.eva","wasm","build"]]});
  const bad=file("surprise.json");
  assert.equal(compare(bad,alt,4).error,"target_mismatch");
  assert.equal(load(bad).body.records[0].tone,"bad");
  write("targets.plan.json",original);
  const other=path.join(alt,"quote.eva");
  fs.appendFileSync(other,"\n; drift\n");
  assert.equal(compare(file("drift.json"),alt,4).error,"different_inputs");
  assert(!fs.existsSync(file("drift.json")));
  fs.copyFileSync(src("quote.eva"),other);
  const outputs=new Map(), list=[];
  const built=(name,target)=>outputs.get(name+"/"+target);
  const extension={linux:"elf",wasm:"wasm",web:"html"};
  for(const [i,[entry,target,rule]] of p.entries()) {
    const key=entry.slice(0,-4)+"-"+target+"."+(extension[target]||"exe"), output=file(key);
    const proof=out.body.records[i];
    assert.equal(proof.entry,entry);assert.equal(proof.target,target);
    if(rule!=="build"){
      assert.equal(proof.diagnostic.error,rule);
      const skip=JSON.parse(exec(["package","build",lock,"--root",project,"--target",target,
        "--entry",entry,"-o",output],4));
      assert.equal(skip.error,rule);assert(!fs.existsSync(output));continue;
    }
    // Independent direct builds in each root expose absolute-path contamination.
    const second=file("second-"+key);
    for(const [cwd,dst] of [[project,output],[alt,second]])
      exec(["build","--"+target,entry,"-o",dst],0,cwd);
    const data=bytes(output), d=hash(data);
    assert(bytes(second).equals(data),key);
    assert.deepEqual(proof.evidence,["identical",data.length,d,data.length,d]);
    list.push([target,entry,key,d].join(" "));
    outputs.set(entry+"/"+target,output);
  }
  const logic=run(built("quote.eva","windows"),[]).trim();
  assert.equal(logic,wasm(built("quote.eva","wasm")));
  assert.deepEqual(JSON.parse(logic),[0,661,719,720,721,1439,1440].map(x=>[x,x>=1440,x>=720]));
  const keys=["1","r","2","Left","3","Right","3"];
  const ui=native(run(built("preview.eva","windows"),["--inspect",...keys]));
  const webUI=replay(bytes(built("preview.eva","wasm")),keys);
  assert.deepEqual(ui,webUI);
  const cases=[0,660,661,718,719,720,721,1439,1440,1441,1000000].flatMap(minutes=>
    [false,true].map(member=>({member,minutes})));
  cases.push({member:true,minutes:-1},{member:false,minutes:1000001},{member:false,minutes:719.5},
    {minutes:719},{member:1,minutes:719},null,"{");
  const {result}=await serve(built("main.eva","windows"),dir,cases.length,async req=>{
    const replies=[];
    for(const body of cases){
      const [status,value]=await req("/cancellation",body);
      if(replies.length<22)assert.deepEqual([status,value],[200,{free:body.minutes>=(body.member?720:1440)}]);
      else assert.deepEqual([status,value],[400,{error:"invalid_notice"}]);
      replies.push([typeof body==="string"?body:JSON.stringify(body),status,JSON.stringify(value)].join("|"));
    }
    return replies;
  });
  // Export the same SDK into fresh roots and rebuild in both directions.
  for(const [target,ex] of [["linux","elf"],["windows","exe"]]){
    const rebuilt=[];
    for(const side of ["first","second package"]){
      const sdk=file(target+" "+side),bin=sdk+"."+ex;
      exec(["sdk","-o",sdk]);
      exec(["self","--sdk",sdk,"--"+target,"-o",bin]);
      rebuilt.push(bytes(bin));
    }
    assert(rebuilt[0].equals(rebuilt[1]));
    if(target==="windows")assert(rebuilt[0].equals(bytes(compiler)));
    else save("eva-linux.elf",rebuilt[0]);
    if(process.argv[5]!=="--collect"){
      const guide=read(path.join(root,"docs/targets.md"));
      assert(guide.includes(hash(rebuilt[0])), "Update the "+target+" compiler digest in docs/targets.md");
    }
    save("host-"+target+".sha256",hash(rebuilt[0])+"\n");
  }
  // Keep source-target checks separate from the locked executable matrix.
  // Transfer fixed digests only. The Linux job recompiles all three entries.
  const android=[];
  for(const [name,entry,flags,prefix] of [
    ["eva_native","examples/ui/counter.eva",[],""],
    ["eva_kernel","tests/aot/native-kernel.eva",["--kernel"],""],
    ["eva_native","examples/pocket/page.eva",[],"pocket/"]
  ]){
    const target=file("native "+prefix.replace("/"," ")+name);
    exec(["build","--android",...flags,path.join(root,entry),"-o",target]);
    for(const suffix of [".c",".h"]){
      const label=name+suffix;
      android.push(hash(bytes(path.join(target,label)))+"  "+prefix+label);
    }
  }
  save("host-android.sha256",android.join("\n")+"\n");
  save("target-builds.txt",list.join("\n")+"\n");
  save("target-quote.txt",logic+"\n");
  save("target-http.txt",result.join("\n")+"\n");
  if(process.argv[5]==="--collect"){
    save("Appointments.exe",bytes(built("preview.eva","windows")));
    save("Appointments.html",bytes(built("preview.eva","web")));
    save("target-samples.json",JSON.stringify({logic:JSON.parse(logic),
      wasm:JSON.parse(wasm(built("quote.eva","wasm"))),ui,webUI,lock:receipt.lock}));
  }
  console.log("Paired builds",receipt.identical,"preflight rejections",receipt.blocked,
              "Windows HTTP",result.length,"UI states",ui.length,"native self-hosts",2);
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(clean);
