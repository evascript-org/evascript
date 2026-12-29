"use strict";
// Exercise a public caller against real C output and independently hosted Wasm.
const {area,assert,root,path,run,compiler,read,fs}=require("./workspace.cjs");
const {localBuild}=require("./native-host.cjs");
const {pathToFileURL}=require("node:url");
const w=area("extension");
const max=1048576, entry="examples/library/service.eva";
const build=(args,src,dst,rc=0)=>run(compiler,["build","--library",...args,src,"-o",dst],rc);
async function test(){
  const {openLibrary}=await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
  const c=w.file("native"),copy=w.file("本机 复建"),wasm=w.file("port.wasm");
  for(const flags of [[],["--wasm"]]){
    const status=run(compiler,["check","--library","--json",...flags,entry]);
    assert.deepEqual(JSON.parse(status),{schema:"evascript.check/v1",target:flags.length?"library-wasm":"library",ok:true,diagnostics:[]});
  }
  build([],entry,c);
  build(["--android"],entry,copy);
  assert.deepEqual(fs.readdirSync(c).sort(),["eva_library.c","eva_library.h"]);
  const files=["eva_library.c","eva_library.h"];
  for(const name of files)assert.equal(read(path.join(c,name)),read(path.join(copy,name)));
  assert.equal(read(path.join(c,"eva_library.h")),read("runtime/eva_library.h"));
  assert.match(build([],entry,c,1),/new library output directory/);
  build(["--wasm"],entry,wasm);
  const image=fs.readFileSync(wasm);
  const mod=new WebAssembly.Module(image);
  const exports=WebAssembly.Module.exports(mod).map(x=>x.name).sort();
  assert.deepEqual(exports,["eva-call","eva-input","eva-output","main","memory"]);
  const plain=openLibrary(image);
  const text="\ufeff夏\0🌏";
  assert.equal(plain.call("label",text),text);
  assert.equal(plain.call("总计",text),text);
  assert.equal(plain.call("total","ABC"),"198");
  assert.equal(plain.call("total",text),String(Buffer.from(text).reduce((a,b)=>a+b,0)));
  assert.deepEqual(plain.call("zeros",new Uint8Array([0,255,4])),new Uint8Array(3));
  assert.deepEqual(plain.call("size",new Uint8Array(259)),new Uint8Array([3,0]));
  for(const method of ["","\0","a\0b","\ud800","云".repeat(86)])assert.throws(()=>plain.call(method,""));
  assert.equal(plain.call("云".repeat(85),""),"");
  for(const payload of [1,{},null,"\udc00","云".repeat(349526),new Uint8Array(max+1)])
    assert.throws(()=>plain.call("echo",payload));
  assert.throws(()=>plain.call("size","wrong"),/result/);
  assert.equal(plain.call("echo","ok"),"ok");
  let calls=0;
  const a=openLibrary(mod,{invoke(method,val){
    ++calls;
    assert.equal(method,"label");
    assert.throws(()=>a.call("x",""),/busy/);
    return "+"+val;
  }});
  const b=openLibrary(mod,{invoke(_,v){return "-"+v;}});
  for(let i=0;i<2048;++i){
    assert.equal(a.call("label",text+i),"+"+text+i);
    assert.equal(b.call("label",text+i),"-"+text+i);
  }
  assert.equal(calls,2048);
  const bytes=new Uint8Array(max).fill(216);
  const independent=plain.call("echo",bytes);
  for(let i=0;i<140;i++){
    bytes[i]=i;
    assert.deepEqual(plain.call("echo",bytes),bytes);
  }
  assert.equal(independent[0],216);
  const bin=openLibrary(mod,{invoke(_,v){v[1]=42;return v;}});
  const input=Uint8Array.of(0,255);
  assert.deepEqual(bin.call("label",input),Uint8Array.of(0,42));
  assert.equal(input[1],255);
  const broken=openLibrary(mod,{invoke(){return new Uint8Array(8);}});
  assert.throws(()=>broken.call("label",""),/kind/);
  assert.throws(()=>broken.call("echo",""),/failed/);
  assert.equal(a.call("label","other"),"+other");
  // Bypass the JS convenience layer and verify the actual ABI checks.
  const raw=new WebAssembly.Instance(mod,{eva:{invoke:()=>-1,write:()=>0,stop:()=>{throw new Error("stop");}}}).exports;
  const invoke=raw["eva-call"];
  assert.equal(invoke(0,1,1),-1);
  assert.equal(raw.main(),1);
  assert.equal(raw.main(),-1);
  const base=raw["eva-input"](), data=new Uint8Array(raw.memory.buffer);
  data[base]=65;
  data[base+256]=0xff;
  for(const args of [[1,0,1],[1,256,1],[0,1,1],[0,1,-1],[2,1,1],[1,1,max+1]])
    assert.equal(invoke(...args),-1);
  assert.equal(invoke(1,1,1),1);
  assert.equal(data[raw["eva-output"]()],0xff);
  assert.equal(invoke(1,1,-1),-1);
  assert.equal(raw["eva-output"](),0);
  for(const content of ["nil","(fn f [k] k)\nf","(fn f [k v] v)","[1 2 3]","(fn f [x y] (__extension-call x y))\nf"]){
    w.write("bad.eva",content);
    run(compiler,["check","--library",w.src("bad.eva")],1);
  }
  for (const flag of ["--kernel","--windows","--linux","--ui","--tools","--web","--storage"])
    run(compiler,["check",flag,"--library",entry],1);
  w.write("plain.eva","(fn f [name value] value)\nf");
  build(["--wasm"],w.src("plain.eva"),w.file("plain.wasm"));
  assert(!WebAssembly.Module.imports(new WebAssembly.Module(fs.readFileSync(w.file("plain.wasm")))).some(x=>x.name==="invoke"));
  assert.equal(openLibrary(fs.readFileSync(w.file("plain.wasm"))).call("any","hello"),"hello");
  if(!process.argv.includes("--portable")){
    const status=run(localBuild(c,"eva_library","library-host.c"),[]);
    assert.match(status,/4096 interleaved calls, 140 MiB recycled, 2 isolated traps/);
    assert.equal(run(localBuild(copy,"eva_library","../../examples/library/host.c"),[]).trim(),"#Eva");
    console.log("C ABI 1",status.trim());
  }
  const arg=process.argv.indexOf("--ndk");
  if(arg!==-1){
    const windows=process.platform==="win32";
    const clang=path.resolve(process.argv[arg+1],"toolchains/llvm/prebuilt",windows?"windows-x86_64":"linux-x86_64","bin",windows?"clang.exe":"clang");
    for(const arch of ["x86_64","aarch64"]){
      const dst=w.file(arch+".so");
      run(clang,["--target="+arch+"-linux-android26","-std=c99","-O2","-ffp-contract=off","-Wall","-Wextra","-Werror",
        "-shared","-fPIC","-Wl,-z,max-page-size=16384","-Wl,--no-undefined","-o",dst,path.join(c,"eva_library.c")]);
      const so=fs.readFileSync(dst);
      assert.equal(so.readUInt16LE(18),arch==="aarch64"?183:62);
      for(const fn of ["abi","create","call","destroy","error"])assert(so.includes("eva_library_"+fn+"\0"));
    }
    console.log("NDK compiled arm64-v8a and x86_64 for API 26");
  }
  console.log("Wasm ABI 1, 4096 interleaved calls, 140 MiB recycled, direct validation, isolated failures");
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(w.clean);
