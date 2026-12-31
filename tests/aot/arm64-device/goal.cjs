"use strict";
const {assert,fs,hash,path,root}=require("../workspace.cjs");
const judge=require("../goal-android/oracle.cjs");
const {pathToFileURL}=require("node:url");

// Independent of the Android report. Reject a mismatched machine or an
// aligned header with a non-congruent file offset and virtual address.
function elf(b,abi) {
  assert(["x86_64","arm64-v8a"].includes(abi));
  assert.equal(b.subarray(0,6).toString("hex"),"7f454c460201");
  assert.equal(b.readUInt16LE(16),3);
  assert.equal(b.readUInt16LE(18),abi==="arm64-v8a"?183:62);
  const loads=[];
  assert.equal(b.readUInt16LE(54),56);
  for(let n=b.readUInt16LE(56),p=Number(b.readBigUInt64LE(32));n>0;n--,p+=56){
    if(b.readUInt32LE(p)!==1) continue;
    const align=b.readBigUInt64LE(p+48);
    assert(align>=16384n && !(align&(align-1n)));
    assert((b.readUInt32LE(p+4)&3)!==3);
    assert.equal((b.readBigUInt64LE(p+8)-b.readBigUInt64LE(p+16))%16384n,0n);
    assert(b.readBigUInt64LE(p+8)+b.readBigUInt64LE(p+32)<=BigInt(b.length));
    loads.push(Number(align));
  }
  assert(loads.length);
  return {sha256:hash(b),loadAlign:loads};
}

function judgeResult([a,b,f]) {
  for(const [i,t] of [a,b].entries()){
    judge.validate(1-i,t.before); judge.validate(i,t.after);
    judge.feedback(i,t.repair);
    assert.equal(t.rejected.witness.kind,"objective");
    assert.deepEqual(t.rejected.witness,t.repair.refinements[0]);
    assert(t.originalUnchanged && t.blockedSource===null);
    assert.deepEqual([t.solve.action,t.repair.action,t.again.action],["created","repaired","kept"]);
    assert.equal(t.repair.evaluated,625);
    assert(t.source && !t.source.includes("std/goal"));
    assert.equal(t.invalid.length,judge.outside.length);
    for(const x of t.invalid) assert(x.status==="invalid" && !x.hasProgram && x.decision===null);
  }
  const seen=f.observation;
  assert.deepEqual([seen.kept.examined,seen.kept.evaluated,seen.kept.hasProgram],[1,25,false]);
  assert.deepEqual([seen.failed.status,seen.failed.hasProgram,seen.failed.decision],["unknown",false,null]);
  assert.deepEqual(seen.repaired.decision,[1,3]);
  assert.deepEqual(seen.repaired.refinements[0],seen.detected);
  assert.equal(seen.repaired.evaluated,625);
  judge.validate(0,seen.answers);
  assert(f.originalUnchanged && !f.refusal.hasProgram && f.refusal.decision===null);
  const trials=[a,b].map(t=>({...t,source:hash(t.source),sourceBytes:Buffer.byteLength(t.source)}));
  return {solver:hash(JSON.stringify({trials,failures:f})),decisions:hash(JSON.stringify([a.after,b.after])),
    observed:seen.kept.examined,repairedPairs:seen.repaired.evaluated,decision:seen.repaired.decision};
}

// All platforms generate the two solutions and repair them inside their
// respective process. The probe returns a digest of the unabridged UTF-8 reply.
async function prepare(dir,exe,ndk,run) {
  const get=name=>fs.readFileSync(path.join(dir,name));
  const put=(name,b)=>fs.writeFileSync(path.join(dir,name),b,{flag:"wx"});
  const points=JSON.stringify([...judge.inputs,...judge.outside]).replaceAll(","," ");
  const fixture=fs.readFileSync(path.join(__dirname,"../goal-android/workshop.eva"));
  put("workshop.eva",fixture);
  put("plan.eva",'(import "./workshop.eva" :as m)\n(def points '+points+')\n'+
    '(fn check [] (json [(m/request 0 "trial" points) (m/request 1 "trial" points) '+
    '(m/request 0 "boundaries" points)]))\n(export check)\n');
  put("main.eva",'(import "./plan.eva" :as p)\n(print (p/check))\n');
  put("lib.eva",'(import "./plan.eva" :as p)\n(fn answer [method data] '+
    '(if (and (= method "verify") (= data "")) (p/check) (fail "Unexpected call")))\nanswer\n');
  const compile=(...args)=>run(exe,["build",...args],0,{cwd:dir});
  compile("--windows","--tools","main.eva","-o","check.exe");
  compile("--wasm","--library","lib.eva","-o","check.wasm");
  compile("--android","--library","lib.eva","-o","aot");
  assert.deepEqual(get("aot/eva_library.h"),fs.readFileSync(path.join(root,"runtime/eva_library.h")));
  const result=run(path.join(dir,"check.exe"),[],0,{cwd:dir}).trim();
  const verdict=judgeResult(JSON.parse(result));
  const {openLibrary}=await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
  const fail=()=>assert.fail("Unexpected callback");
  const vm=openLibrary(new WebAssembly.Module(get("check.wasm")),{write:fail,invoke:fail});
  const wasm=vm.call("verify","");
  assert.equal(wasm,result);
  const native={};
  for(const abi of ["x86_64","arm64-v8a"]){
    const target=(abi==="x86_64"?"x86_64":"aarch64")+"-linux-android26";
    run(path.resolve(ndk,"toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe"),
      ["--target="+target,"-I"+path.join(dir,"aot"),"-std=c11","-fPIC","-shared","-fvisibility=hidden","-O2",
       "-ffp-contract=off","-Wall","-Wextra","-Werror","-Wl,--no-undefined,-z,max-page-size=16384,-z,relro,-z,now,-z,noexecstack,-soname,libevagoal.so",
       "aot/eva_library.c",path.join(__dirname,"goal.c"),"-lm","-o",abi+".so"],0,{cwd:dir});
    native[abi]=elf(get(abi+".so"),abi);
  }
  return {...verdict,windows:hash(result),wasm:hash(wasm),native,fixture:hash(fixture),plan:hash(get("plan.eva")),
    entry:hash(get("lib.eva")),generated:hash(get("aot/eva_library.c"))};
}
module.exports={prepare,elf};
