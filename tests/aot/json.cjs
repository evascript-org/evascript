"use strict";
// Cross-check the bytes of each parsed double and the value of each encoded
// number with an independent JSON engine on both code generation targets.
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const assert=require("node:assert/strict"),cp=require("node:child_process");
const compiler=path.resolve(process.argv[2]||"eva.exe");
const parent=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(parent,"eva-json-"));
const file=name=>path.join(dir,name);
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>k.toUpperCase()!=="PATH"));
env.Path="";
function run(program,args) {
  const r=cp.spawnSync(program,args,{cwd:dir,env,windowsHide:true,encoding:"utf8",timeout:30000,maxBuffer:8<<20});
  if(r.error)throw r.error;
  assert.equal(r.status,0,r.stdout.slice(0,600)+r.stderr);
  return r.stdout;
}
let serial=0;
function both(source){
  // Windows can still hold an image open briefly after process exit.
  // Every case owns its input and outputs, including unsuccessful builds.
  const base="case-"+(++serial), entry=base+".eva";
  fs.writeFileSync(file(entry),source,{flag:"wx"});
  run(compiler,["build",entry,"-o",base+".exe"]);
  run(compiler,["build","--wasm",entry,"-o",base+".wasm"]);
  const native=run(file(base+".exe"),[]);
  let text="";
  const m=new WebAssembly.Module(fs.readFileSync(file(base+".wasm")));
  const i=new WebAssembly.Instance(m,{eva:{
    write(p,n){text+=Buffer.from(i.exports.memory.buffer,p,n).toString();return n},
    stop(code){throw Error(code+" "+text.slice(-300))}
  }});
  assert.equal(i.exports.main(),0);
  assert.equal(native,text);
  return text.trimEnd().split("\n");
}
let seed=271828;
function random(){ seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed; }
const bytes=Buffer.alloc(8);
function bits(n){bytes.writeDoubleLE(n);return bytes.toString("base64");}
try {
  const tokens=["0","1","-536870912","536870911","536870912","-536870913","123.5",
    "9007199254740991","9007199254740993","5e-324","2.2250738585072014e-308",
    "1.7976931348623157e308","-1e-400","10e-1","-1.00000000000000011102230246251565404236316680908203125",
    "1.00000000000000011102230246251565404236316680908203126",
    "1"+"0".repeat(600)+"e-600","1e+016", "0.000000000000000001234567890123456789"];
  while(tokens.length<1024){
    bytes.writeUInt32LE(random(),0);bytes.writeUInt32LE(random(),4);
    const n=bytes.readDoubleLE();
    if(Number.isFinite(n)) tokens.push(JSON.stringify(n));
  }
  const values=tokens.map(s=>JSON.parse(s)||0);
  const [encoded,raw]=both('(import "std/json" :as j)\n(def nums (j/decode '+
    JSON.stringify("["+tokens.join(",")+"]")+'))\n(print (j/encode nums))\n'+
    '(print (j/encode (map (lambda [n] (base64 (f64le n))) nums)))');
  const round=JSON.parse(encoded),binary=JSON.parse(raw);
  for(let k=0;k<tokens.length;k++) {
    assert.equal(binary[k],bits(values[k]),"binary64: "+tokens[k]+" -> "+round[k]);
    assert.equal(round[k],values[k],"encoding: "+tokens[k]);
  }
  const small=[null,true,false,0,1,-2.5,"","x\n\t\u0000","naïve Ω 🌎","中","\"\\/\r\b\f"];
  const rows=Array.from({length:400},(_,i)=>({["k"+i]:small[random()%small.length],
    list:[i,small[random()%small.length],{a:small[random()%small.length]}],empty:{}}));
  const input=JSON.stringify(rows);
  const [actual]=both('(import "std/json" :as j)\n(print (j/encode (j/decode '+JSON.stringify(input)+')))');
  assert.deepEqual(JSON.parse(actual),rows);
  const large="{"+Array.from({length:4096},(_,i)=>JSON.stringify("key"+i)+":"+i).join(",")+"}";
  const [size]=both('(import "std/json" :as j)\n(def v (j/decode '+JSON.stringify(large)+'))\n'+
    '(print (count v) (get v "key0") (get v "key4095"))');
  assert.equal(size,"4096 0 4095");
  const damaged=[large.slice(0,-1)+',"another":0}',large.slice(0,large.lastIndexOf(","))+',"\\u006bey0":1}',"","true)","nullz","False","{","[","{\"a\" 1}","[1,]","[,]","[1e+]",
    "\"\\ud800\"","\"\\udfff\"","\"\\u23xx\"","\"\\x20\"","\"\\ud800\\u1234\"","\"\\\"",
    "{\"a\":1,\"\\u0061\":2}","-","-00","00.23","1e999","1.7976931348623159e308",
    "1"+"0".repeat(1024),"[".repeat(65)+"0"+"]".repeat(65)];
  const [bad]=both('(import "std/json" :as j)\n(print (j/encode (map (lambda [s] (get (j/parse s) :ok)) ['+
    damaged.map(x=>JSON.stringify(x)).join(" ")+'])))');
  assert.deepEqual(JSON.parse(bad),damaged.map(()=>false));
  console.log("Windows and WASM matched: "+tokens.length+" numbers, "+rows.length+" nested objects, "+damaged.length+" invalid inputs");
} finally {
  if (fs.realpathSync(dir)===dir && path.dirname(dir)===parent && path.basename(dir).startsWith("eva-json-"))
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
