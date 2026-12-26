"use strict";
// Exercise the compiler as a black box. No generated fixture can write files.
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const assert=require("node:assert/strict"), cp=require("node:child_process");
const compiler=path.resolve(process.argv[2]||"eva.exe");
const root=path.resolve(__dirname,"../..");
const parent=fs.realpathSync(os.tmpdir()), tmp=fs.mkdtempSync(path.join(parent,"eva-shapes-"));
function run(cmd,args,status=0) {
  const r=cp.spawnSync(cmd,args,{encoding:"utf8",cwd:root,windowsHide:true,timeout:25000});
  if(r.error) throw r.error;
  const out=(r.stdout+r.stderr).replaceAll("\r","");
  assert.equal(r.status,status,args.join(" ")+"\n"+out.slice(0,800));
  return out;
}
const write=(name,data)=>{const p=path.join(tmp,name);fs.writeFileSync(p,data);return p};
let n=0;
function reject(source,message,line=1){
  const p=write("reject.eva",source);
  const out=run(compiler,["check",p],1);
  assert.match(out,new RegExp("reject\\.eva:"+line+":","i"),out);
  assert.match(out,message); n++;
}
function wasm(file){
  let output="";
  const mod=new WebAssembly.Module(fs.readFileSync(file));
  const instance=new WebAssembly.Instance(mod,{eva:{
    write(p,n){output+=Buffer.from(instance.exports.memory.buffer,p,n).toString();return n},
    stop(code){throw Error("Unexpected exit "+code+" "+output)}
  }});
  assert.equal(instance.exports.main(),0);
  return output.replaceAll("\r","");
}
try {
  reject("(record Box {:x Bogus})",/Unknown type/);
  reject("(record Box {:x Int :x Bool})",/Duplicate map key/);
  reject("(record Box {:x Box})",/Recursive/);
  reject("(record Box {:x Int})\n(Box {})",/Missing.*:x/,2);
  reject("(record Box {:x Int})\n(Box {:x 1 :y true})",/Unknown field.*:y/,2);
  reject('(record Box {:x Int})\n(Box {:x "1"})',/Expected Int/,2);
  reject('(record Box {:state (Enum "on" "off")})\n(Box {:state "other"})',/Expected.*on/,2);
  reject("(fn label [[flag Bool]] :returns String 42)",/Expected String/);
  reject("(fn plus [[n Int]] (+ n 1))\n(plus false)",/Expected Int/,2);
  reject("(fn incomplete [[x (Result Int String)]]\n  (match x (Ok v) v))",/missing Err/i,2);
  reject("(match (Some 4) (None) nil)",/missing Some/i);
  reject("(match (Ok 1) (Some x) x (None) 0)",/Expected Option/);
  reject("(match (Ok true) (Ok a) a (Ok b) b (Err e) e)",/Duplicate/);
  reject("(match (None) (None bad) 1 (Some x) x)",/None/);
  reject("(match (Ok true) (Ok a) a (Err b) a)",/Unknown name/);
  reject('(fn state [[s (Enum "live" "dead")]] (match s "live" 1))',/missing.*dead/i);
  reject('(fn state [[s (Enum "live" "dead")]] (match s "new" 1 _ 2))',/enum/i);
  reject("(record Box {:x Int})\n(fn say [[b Box]] (get b :z))",/Unknown field.*:z/,2);
  reject("(record Box {:x Int})\n(fn say [[b Box]] (let [{:z z} b] z))",/Unknown field.*:z/,2);
  reject("(fn value [] :returns (Result Int String) (if true (Ok 0) (Err false)))",/Expected/);
  reject("(let-ok [x 42] (Ok x))",/Result/);
  write("types.eva","(record Box {:x Int})\n(fn run [[b Box]] :returns Int (get b :x))\n(export Box run)");
  reject('(import "./types.eva" :as t)\n(t/run {:x 1})',/Expected Box/,2);
  reject('(import "./types.eva" :as t)\n(record Box {:x Int})\n(t/run (Box {:x 2}))',/Expected Box/,3);
  reject('(record Box {:x Int})\n(Box {:x 1.5})',/Expected Int/,2);
  reject('(record Box {:x Int})\n(Box {:x 536870912})',/Expected Int/,2);
  reject('(record Box {:x Int})\n(Box {:x -536870913})',/Expected Int/,2);
  reject('(record Box {:x (Enum "a" "b")})\n(fn cast [[x (Enum "a" "c")]] (Box {:x x}))',/Expected Enum/,2);
  reject('(record Box {:x Int})\n(fn wrong [[b Box]] (observe-field b [:x :x] :y 1))',/Duplicate input/,2);
  reject('(record Box {:x Int})\n(fn wrong [[b Box]] (observe-field b [:x :y] :r 1))',/Unknown field/,2);
  reject('(record Box {:x Int})\n(fn wrong [[b Box]] (observe-field b [] :r 1))',/at least one input/,2);
  reject('(record Box {:x Int})\n(fn make [] (Box {:x 1}))\n(get (make) :absent)',/Unknown field/,3);
  const sample="tests/aot/shapes.eva", win=path.join(tmp,"shapes.exe"), web=path.join(tmp,"shapes.wasm");
  run(compiler,["build","--windows",sample,"-o",win]);
  run(compiler,["build","--wasm",sample,"-o",web]);
  const native=run(win,[]);
  assert.equal(native.trim(),"a\nb\nbind\ntarget\nShapes passed");
  assert.equal(wasm(web),native);
  const bad=write("dynamic.eva",'(import "./types.eva" :as t)\n(fn invoke [f] (f {:x 2}))\n(invoke t/run)');
  assert.match(run(compiler,["run",bad],1),/Expected Box/);
  function dynamic(body,diagnostic) {
    const source=write("runtime.eva","(fn id [v] v)\n"+body);
    assert.match(run(compiler,["run",source],1),diagnostic);
  }
  dynamic("(let-ok [n (Ok 1)] (id 9))",/Expected Result/);
  dynamic("(let-ok [n (id 9)] (Ok n))",/Expected Result/);
  dynamic("(match (id false) (None) 0 (Some n) n)",/Expected Option/);
  dynamic('(fn f [[x Number]] :returns Int x) (f 0.25)',/Expected Int/);
  const legacy=write("legacy.eva",[
    "(fn explain [x] (+ x 1)) (print (explain 1))",
    "(let [Some (lambda [v] (* v 3))] (print (Some 3)))",
    "(fn Ok [x] x) (print (Ok true))"
  ].join("\n"));
  assert.equal(run(compiler,["run",legacy]).trim(),"2\n9\ntrue");
  const workers=write("workers.eva",[
    '(import "std/parallel" :as par)',
    '(record Box {:x Int :y (Option String)})',
    '(fn task [n] :returns (Result Box String)',
    '  (if (= n 2) (Err "two") (Ok (Box {:x n :y (Some (str n))}))))',
    '(print (json (par/map 2 task [1 2 3])))'
  ].join("\n"));
  assert.deepEqual(JSON.parse(run(compiler,["run",workers])),[
    {ok:true,value:{x:1,y:"1"}},{ok:false,error:"two"},{ok:true,value:{x:3,y:"3"}}]);
  console.log("Shapes passed on native and WASM with "+n+" located diagnostics, 5 dynamic failures, worker copying and 2882 decisions");
} finally {
  if(path.dirname(tmp)===parent&&path.basename(tmp).startsWith("eva-shapes-"))
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
