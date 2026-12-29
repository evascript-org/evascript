"use strict";
// Compare the exported WASM event boundary with the actual native executable.
// Node is an independent test host. It is never used to build an artifact.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const root = path.resolve(process.argv[2] || "bin/v3.6.0-preview.1");
const wasm = fs.readFileSync(path.join(root, "FluxDrop.wasm"));
const mod = new WebAssembly.Module(wasm);
const imports = WebAssembly.Module.imports(mod);
assert.deepEqual(imports.map(i=>i.name).sort(), ["frame","open","paint","stop","write"]);
assert(imports.every(i=>i.module==="eva"));
const webPage = path.join(root,"FluxDrop.html");
if(fs.existsSync(webPage) && !process.env.EVA_WASM_ONLY){
  const html=fs.readFileSync(webPage,"utf8");
  assert.deepEqual(Buffer.from(html.match(/atob\("([A-Za-z0-9+/=]+)"\)/)[1],"base64"),wasm);
  assert(!html.includes("wasm_exec.js"));
}
const nodes=new Map(),frames=[];
let bytes,log="",lastHeap=0,flips=0,maxHeap=0;
const text=p=>Buffer.from(bytes.buffer,p,bytes.indexOf(0,p)-p).toString("utf8");
const instance=new WebAssembly.Instance(mod,{eva:{
  open(title,w,h){assert.match(text(title),/Flux Drop/);assert.equal(w,685);assert.equal(h,741);return 0},
  paint(p){
    const a=new Int32Array(bytes.buffer,p,15),name=text(a[6]);
    if(name)nodes.set(name,{id:a[0],text:text(a[7]),color:text(a[9]),flags:a[12]});
    return 0
  },
  frame(events,changed,delay,keep,copy){
    assert.equal(nodes.get("score").text,text(copy));
    frames.push("events="+events+" changed="+changed+" delay="+delay+" keep="+keep+" copy="+text(copy));
    return 0
  },
  write(p,n){log+=Buffer.from(bytes.buffer,p,n).toString();return n},
  stop(code){throw Error(log||"exit "+code)}
}});
const api=instance.exports;
bytes=new Uint8Array(api.memory.buffer);
function event(key){
  if(key==="@tick")api["eva-tick"]();
  else{
    const b=Buffer.from(key);
    bytes.set(b,api["eva-input"]());
    assert.equal(api["eva-key"](b.length,0),1,key);
  }
  const heap=api["eva-heap"]();
  if(heap<lastHeap)flips++;
  lastHeap=heap;maxHeap=Math.max(heap,maxHeap);
}
api.main();
const opening=nodes.get("phase").text;
const sequence=["Space","c","Left","Up","@tick","Down","Right","p","Enter","Blur","Enter",
  "Space","z","Space","x","c","Space","Left","Space","r"];
const keys=[];
for(let i=0;i<24;i++)keys.push(...sequence);
for(const key of keys)event(key);
assert.equal(nodes.get("phase").text,opening);
assert.equal(frames[1],"events=1 changed=35 delay=730 keep=0 copy=128");
function desktop(args){
  const proc=spawnSync(path.join(root,"FluxDrop.exe"),args,
    {windowsHide:true,encoding:"utf8",timeout:30000,maxBuffer:8*1024*1024});
  if(proc.error)throw proc.error;
  assert.equal(proc.status,0,proc.stderr+proc.stdout.slice(-300));
  return proc.stdout.trim().split(/\r?\n/);
}
const replay=desktop(["--inspect",...keys]);
assert.equal(replay.length,frames.length);
frames.forEach((s,i)=>assert.equal(replay[i],s,"frame "+i));
console.log("Native and WASM matched at all "+frames.length+" checkpoints");
const real=desktop(["--window-test","32","37"]);
assert.equal(real[1],frames[1]);
assert.match(real[2],/changed=4 delay=730 keep=1 copy=128/);
assert.match(real[3],/delay=730 keep=0 copy=128/);
console.log("Win32 window, keyboard and system timer passed");
const loops=Number(process.env.EVA_STRESS || 300);
for(let i=0;i<loops;i++){
  for(const key of sequence)event(key);
  assert.equal(nodes.get("phase").text,opening);
  assert.equal(nodes.get("score").text,"0");
}
assert.equal(api["eva-click"](nodes.get("drop").id),1);
assert.equal(nodes.get("lines").text,"1");
assert.equal(nodes.get("charge").text,"1 / 3");
assert.equal(nodes.get("score").text,"128");
assert.equal(log,"");assert(flips>1);assert(maxHeap<=8388608);
console.log("WASM",frames.length-1,"events,",flips,"heap flips, peak sampled live arena",maxHeap,"bytes");
