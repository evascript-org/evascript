"use strict";
const {area,root,path,compiler,assert,run,hash,fs,read,copyFixture}=require("./workspace.cjs");
const w=area("vendor");
const pkg=(dir,args,rc=0)=>JSON.parse(run(compiler,["package",...args,"--root",dir],rc));
const source=path.join(root,"examples/appointments");
const expected=read(path.join(source,"eva.lock"));
const make=(base,name,text)=>{
  const dest=path.join(base,name);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,typeof text==="string"?text:JSON.stringify(text));
  return dest;
};
const data=p=>JSON.parse(read(p));
const output=w.file("shared.evapkg"), second=w.file("second.evapkg");
const load=(base,file,digest,status=0)=>pkg(base,["vendor",file,"--sha256",digest],status);
const appSchema="evascript.package/v1";
const clean=p=>assert(!fs.readdirSync(p).some(n=>n.startsWith(".eva-vendor-")));
async function test(){
  const old=path.join(source,"eva.lock");
  const bundle=p=>pkg(source,["bundle",old,"-o",p]);
  const x=bundle(output);
  assert.equal(x.status,"bundled");
  assert.equal(x.files,3);
  assert.deepEqual(x.dependencies,["booking"]);
  assert.equal(x.sha256,hash(fs.readFileSync(output)));
  assert.equal(bundle(second).sha256,x.sha256);
  assert.equal(read(output),read(second));
  assert.equal(pkg(source,["bundle",old,"-o",output],4).error,"new_file_required");
  const consumer=w.file("小店 B");
  const original=data(path.join(source,"eva.json"));
  for(const file of ["eva.json",...original.modules])copyFixture(path.join(source,file),path.join(consumer,file));
  const token=hash(read(output));
  assert.equal(load(consumer,output,"0".repeat(64),4).error,"bundle_digest_mismatch");
  const bad=w.file("bad.evapkg");
  let blocked=0;
  function reject(edit,error){
    const doc=data(output);
    edit(doc,doc.packages[0]);
    const raw=JSON.stringify(doc);
    fs.writeFileSync(bad,raw);
    const response=load(consumer,bad,hash(raw),4);
    if(error)assert.equal(response.error,error);
    assert.equal(response.status,"blocked");
    assert.equal(fs.existsSync(path.join(consumer,"packages")),false);
    clean(consumer);
    ++blocked;
  }
  reject(doc=>doc.schema="other","invalid_bundle");
  reject(doc=>doc.packages=[],"package_set_required");
  reject(doc=>doc.packages=[0],"invalid_bundle_entry");
  reject(doc=>doc.packages.push(doc.packages[0]),"package_set_mismatch");
  reject((_,row)=>row[3].pop(),"module_count");
  reject((_,row)=>row[0]="../outside","invalid_bundle_entry");
  const manifest=(row,props)=>row[1]=JSON.stringify({...JSON.parse(row[1]),...props});
  reject((_,row)=>manifest(row,{version:"2.1.1"}),"version_conflict");
  reject((_,row)=>manifest(row,{requires:[["booking","^1.0.0"]]}),"dependency_cycle");
  for(const invalid of ["../x.eva","C:/tmp.eva","..\\secret.eva","x.eva:$data","dir/./oops.eva","/x.eva","con.eva","aux/x.eva"]){
    reject((_,row)=>manifest(row,{modules:["policy.eva",invalid]}));
  }
  reject((_,row)=>manifest(row,{modules:["policy.eva","policy.eva/sub.eva"]}),"package_path_collision");
  reject((_,row)=>row[3][0]="(fn nothing [] 0)","interface_mismatch");
  reject((_,row)=>row[3][0]='(import "std/http" :as h)\n'+row[3][0],"undeclared_capability");
  reject((_,row)=>row[3][0]='(import "../../outside.eva" :as outside)\n'+row[3][0]);
  assert.equal(load(consumer,output,token).status,"vendored");
  assert.equal(load(consumer,output,token,4).error,"packages_already_present");
  clean(consumer);
  for(const name of ["package.json","policy.eva","window.eva"]){
    assert.equal(read(path.join(consumer,"packages/booking",name)),read(path.join(source,"packages/booking",name)));
  }
  const lock=w.file("restored.lock");
  assert.equal(pkg(consumer,["lock","-o",lock]).lock,hash(expected));
  assert.equal(read(lock),expected);
  assert.equal(pkg(consumer,["check",old]).status,"verified");
  const app=w.file("quote.exe");
  pkg(consumer,["build",old,"--target","windows","--entry","quote.eva","-o",app]);
  assert.deepEqual(JSON.parse(run(app,[])),[0,661,719,720,721,1439,1440].map(n=>[n,n>=1440,n>=720]));

  // Reuse the third-party modules in a different application. Only listed
  // modules, package manifests and an optional LICENSE may travel.
  const src=w.file("third-party"), restore=w.file("consumer");
  const base={schema:appSchema,version:"1.0.0",targets:["library","library-wasm","windows"],exports:[],capabilities:[]};
  const meta={...base,name:"sample",requires:[["colors","^1.0.0"]],modules:["main.eva"],packages:["colors","accent"]};
  const entry='(import "./packages/colors/lib/wrap.eva" :as c)\n(fn handler [method value] (c/wrap value))\nhandler\n';
  make(src,"eva.json",meta);
  make(src,"main.eva",entry);
  make(src,"packages/colors/package.json",{...base,name:"colors",requires:[["accent","1.0.0"]],modules:["lib/wrap.eva"],exports:[["lib/wrap.eva",["wrap"]]]});
  make(src,"packages/colors/lib/wrap.eva",'(import "../../accent/tone.eva" :as a)\r\n(fn wrap [s] (str "颜色：" (a/tone s)))\r\n(export wrap)\r\n');
  make(src,"packages/accent/package.json",{...base,name:"accent",requires:[],modules:["tone.eva"],capabilities:["extension"],exports:[["tone.eva",["tone"]]]});
  make(src,"packages/accent/tone.eva",'(import "std/extension" :as ext)\n(fn tone [s] (or (ext/call "tone" s) s))\n(export tone)\n');
  make(src,"packages/accent/notes.txt","never transport");
  make(src,"packages/accent/LICENSE","Test fixture only.\r\n");
  const lock2=w.file("nested.lock"), payload=w.file("nested.evapkg"), lock3=w.file("new.lock");
  pkg(src,["lock","-o",lock2]);
  const exported=pkg(src,["bundle",lock2,"-o",payload]);
  assert.equal(exported.files,5);
  assert(!read(payload).includes("never transport"));
  make(restore,"eva.json",{...meta,name:"local",packages:["accent","colors"]});
  make(restore,"main.eva",entry);
  load(restore,payload,exported.sha256);
  clean(restore);
  assert.equal(read(path.join(restore,"packages/accent/LICENSE")),"Test fixture only.\r\n");
  const lib="packages/colors/lib/wrap.eva";
  assert.equal(read(path.join(restore,lib)),read(path.join(src,lib)));
  pkg(restore,["lock","-o",lock3]);
  assert.equal(pkg(restore,["check",lock3,"--entry","main.eva","--target","windows"],4).error,"unsupported_capability");
  for(const [target,suffix] of [["library","c"],["library-wasm","wasm"]]){
    const vals=[];
    for(const [dir,stamp] of [[src,lock2],[restore,lock3]]){
      const dst=w.file(path.basename(dir)+"."+suffix);
      const action=pkg(dir,["build",stamp,"--entry","main.eva","--target",target,"-o",dst]);
      const bytes=fs.readFileSync(dst);
      assert.equal(hash(bytes),action.sha256);
      vals.push(bytes);
    }
    assert.deepEqual(vals[0],vals[1]);
    if(suffix==="wasm"){
      const {openLibrary}=await import("../../runtime/eva-library.mjs");
      assert.equal(openLibrary(vals[1],{invoke:(k,v)=>k==="tone"?v+"✨":null}).call("color","青"),"颜色：青✨");
    }else assert(read(w.file("consumer.c")).includes('#include "eva_library.h"'));
  }
  console.log("Verified dependency bundle, byte-identical old lock, 7 booking decisions,",blocked,
    "invalid bundles, transitive library exports on C and Wasm, fresh consumer and license");
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(w.clean);
