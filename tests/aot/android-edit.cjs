"use strict";
// Run with node tests/aot/android.cjs <eva> --edit-only [--ndk <path>].
const {assert,fs,path,root,run,copyFixture}=require("./workspace.cjs");

function wasmChecks(file) {
  const module=new WebAssembly.Module(fs.readFileSync(file));
  let events=-1,mem;
  const fields=new Map();
  const z=p=>mem.toString("utf8",p,mem.indexOf(0,p));
  const api=new WebAssembly.Instance(module,{eva:{
    open(){}, write(){}, stop(){throw Error("Unexpected stop");},
    paint(p){
      const word=i=>mem.readInt32LE(p+4*i);
      if(word(1)===4)fields.set(z(word(6)),[word(0),z(word(7)),z(word(13)),word(12)]);
    },
    frame(n,changes,delay,keep,copy){
      assert.equal(n,++events);
      assert.equal(z(copy),"copy only");
    }
  }}).exports;
  mem=Buffer.from(api.memory.buffer);
  const p=api["eva-input"]();
  const put=s=>{const b=Buffer.from(s); b.copy(mem,p);return b.length;};
  const edit=(s,i=1)=>api["eva-edit"](i,put(s));
  const restore=s=>api["eva-restore"](put(s));
  const mode=k=>assert.equal(api["eva-key"](put(k),0),1);
  function saved(s){
    const n=api["eva-checkpoint"]();
    assert.equal(n,Buffer.byteLength(s));
    assert.equal(z(p),s);
  }
  assert.equal(api["eva-checkpoint"](),-2);
  assert.equal(edit("x"),-1);
  assert.equal(restore("x"),-1);
  assert.equal(api.main(),0);
  assert.deepEqual(fields.get("entry"),[1,"","Name 🐬",0]);
  assert.deepEqual(fields.get("note"),[2,"","Note",0]);
  saved("");
  assert.equal(edit("normalize"),1);
  assert.equal(fields.get("entry")[1],"NORMALIZED");
  saved("normalize");
  assert.equal(edit("💧",2),1);
  assert.equal(fields.get("note")[1],"💧");
  saved("normalize");
  const before=api["eva-heap"]();
  for(const bad of ["a\0b",[0x80],[0xed,0xa0,0x80],[0xf4,0x90,0x80,0x80],[0xe2,0x82],[0xc0,0x80]]){
    assert.equal(edit(bad),-1);assert.equal(restore(bad),-1);
  }
  for(const n of [-1,1024,0x7fffffff]){
    assert.equal(api["eva-edit"](1,n),-1);assert.equal(api["eva-restore"](n),-1);
  }
  assert.equal(edit("one\ntwo"),-1);assert.equal(edit("\r"),-1);
  assert.equal(edit("button",3),0);assert.equal(edit("index",-1),0);
  assert.equal(api["eva-heap"](),before);assert.equal(events,2);
  for(const k of ["h","d"]){mode(k);assert.equal(edit("hidden"),0);}
  for(const k of ["m","n"]){mode(k);assert.equal(api["eva-checkpoint"](),-1);assert.equal(restore("ignored"),0);}
  mode("o");saved("normalize");
  const full="雪".repeat(341);
  assert.equal(edit(full),1);saved(full);
  for(const k of ["l","b","z"]){
    mode(k);put("guard\0");assert.equal(api["eva-checkpoint"](),-2);assert.equal(z(p),"guard");
    assert.equal(restore("invalid"),-1);
  }
  mode("o");saved(full);
  assert.equal(restore("a\r\nb"),1);saved("a\r\nb");
  assert.equal(edit(""),1);saved("");
  console.log("Portable edit, checkpoint and restore passed");
}

// Import paths in inspect output are already relative to the inspected root.
// Resolving them a second time against the importer would select a different file.
function inspectChecks(eva,write,src) {
  write("paths/app/main.eva",'(import "./parts/nested/input.eva" :as controls)\n(controls/native)\n');
  write("paths/app/parts/nested/input.eva",'(import "../../../shared/./name.eva" :as msg)\n(fn native [] (msg/hello))\n(export native)\n');
  write("paths/shared/name.eva",'(fn hello [] "ok")\n(export hello)\n(fail "inspect must not run the entry")\n');
  const inspect=p=>JSON.parse(eva(["inspect",src(p),"--json"]));
  const file=inspect("paths/app/main.eva"),folder=inspect("paths");
  assert.deepEqual(file.files.map(f=>f.path),["main.eva","parts/nested/input.eva"]);
  const link=data=>data.imports.filter(e=>e.as==="msg").map(e=>[e.from,e.kind,e.path,e.to]);
  assert.deepEqual(link(file),[["parts/nested/input.eva","external","../shared/name.eva",null]]);
  assert.deepEqual(link(folder),[["app/parts/nested/input.eva","local","shared/name.eva","shared/name.eva"]]);
  console.log("Nested entry and folder import paths passed");
}

module.exports=function({eva,file,project,src,write,localBuild,crossBuild,portable}){
  const name="android-edit.eva";
  copyFixture(path.join(__dirname,name),src(name));
  const out=file("edit"),replica=file("独立 目录 🚀","edit");
  eva(["build","--android",name,"-o",out],0,project);
  eva(["build","--android",src(name),"-o",replica]);
  const bytes=p=>fs.readFileSync(p);
  for(const f of ["eva_native.c","eva_native.h"])
    assert(bytes(path.join(out,f)).equals(bytes(path.join(replica,f))));
  for(const dir of ["runtime","android/native"])
    assert(bytes(path.join(root,dir,"eva_native.h")).equals(bytes(path.join(out,"eva_native.h"))));
  const wasm=file("edit.wasm");
  eva(["build","--wasm",src(name),"-o",wasm]);
  wasmChecks(wasm);
  if(process.platform==="win32"){
    inspectChecks(eva,write,src);
    const preview=file("preview.exe");
    eva(["build","--tools","tests/aot/android-edit-preview.eva","-o",preview]);
    const result=run(preview,[],0,{cwd:project});
    assert.match(result,/Edit preview passed/);console.log(result.trim());
  }
  if(portable)return;
  crossBuild(replica,"eva_native");
  const exe=localBuild(replica,"eva_native","android-edit.c");
  const result=run(exe,[],0,{cwd:replica});
  assert.match(result,/Native edit passed/);console.log(result.trim());
};
