"use strict";
// All calls run with an empty PATH. No application module is loaded as a candidate.
const {area,assert,compiler,fs,path,read,root,run}=require("./workspace.cjs");
const os=require("node:os");
const native=process.platform==="win32"?"windows":"linux";
const w=area("goals"), {project,src,write}=w;
const owner=fs.lstatSync(w.dir,{bigint:true});
const env={...process.env,TEMP:w.dir,TMP:w.dir,TMPDIR:w.dir};
for(const k of Object.keys(env))if(k.toUpperCase()==="PATH")env[k]="";
const opts={cwd:project,env};
const cli=(args,status=0)=>run(compiler,args,status,opts);
const fixture=f=>read(path.join(root,"examples","continuity",f));
const en=fixture("dispatch.goal").replaceAll("\r\n","\n");
const zh=fixture("dispatch.zh-CN.goal");
const numbers=n=>Array.from({length:n},(_,i)=>i);
let calls=0,images=0;
function command(args,status="ready") {
  const code=["ready","observed"].includes(status)?0:3;
  const s=cli(["goal",...args],code).trim();
  assert.equal(s.split("\n").length,1,s.slice(0,100));
  const r=JSON.parse(s);
  assert.equal(r.schema,"evascript.goal-result/v1");
  assert.equal(r.status,status,JSON.stringify(r).slice(0,250));
  assert(!s.includes(project)&&!s.includes(compiler));
  ++calls;
  return r;
}
function pair(script,name) {
  const win=native==="windows", exe=w.file(name+(win?".exe":".elf")), bin=w.file(name+".wasm");
  cli(["build","--"+native,script,"-o",exe]);
  if(!win)fs.chmodSync(exe,0o700);
  const a=run(exe,[],0,opts).replaceAll("\r\n","\n");
  cli(["build","--wasm",script,"-o",bin]);
  const out=[];
  const wasm=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(bin)),{eva:{
    write(p,n){out.push(Buffer.from(new Uint8Array(wasm.exports.memory.buffer,p,n)));return n},
    stop(n){throw Error("unexpected Wasm stop "+n)}
  }});
  assert.equal(wasm.exports.main(),0);
  assert.equal(Buffer.concat(out).toString().replaceAll("\r\n","\n"),a);
  images+=2;
  return a.trim();
}

function frontend() {
  const template="(goal adjust (inputs [a 0 1]) (outputs [b 0 1]) (require :ok (= a b)))";
  const make=n=>n?"(+ "+make(n-1)+" "+make(n-1)+")":"1";
  const failures=[
    ["[a 0 1]","[a 1 0]"],["[a 0 1]","[a -536870913 1]"],["b 0 1","b 0 536870912"],
    ["[a 0 1]","[a 0 4096]"],["[a 0 1]","[a 0 1000]"],["[b 0 1]","[a 0 1]"],
    ["[a 0 1]",""],["[a 0 1]","[a 0 1] [a 0 1]"],["(outputs [b 0 1])",""],
    ["[b 0 1]","[b 0 1 2]"],[":ok","bad"],["(require","(assume"],
    ["(require","(limit 1000001) (require"],["(require","(budget -1) (require"],
    ["(require","(budget 1) (budget 2) (require"],["(require","(what 1) (require"],
    ["(require","(require :ok (= a 0)) (require"],["(require","(maximize (= a b)) (require"],
    ["(= a b)",'("=" a b)'],["(= a b)",'("=\\u0000extra" a b)'],
    ["(= a b)","(print a)"],["(= a b)","(= a 1e0)"],["(= a b)","(= a 1.5)"],
    ["(= a b)","(= missing b)"],["(= a b)","(+ a b)"],["(= a b)","(and a b)"],
    ["(= a b)","(= (+ a b 1) 0)"],["(= a b)","(= a (if b 0 1))"],["(= a b)","()"],
    ["(= a b)","(= a "+make(6)+")"],["(= a b)","(= a "+"(+ 1 ".repeat(16)+"a"+")".repeat(16)+")"],
    ["[a 0 1]","["+"a".repeat(129)+" 0 1]"]
  ];
  for(let i=0;i<failures.length;i++){
    const [a,b]=failures[i];
    let text=template.replace(a,b);
    if(i===4)text=text.replace("[b 0 1]","[b 0 999]");
    write("bad.eva",text);
    const r=JSON.parse(cli(["check","--json","bad.eva"],1));
    assert.equal(r.diagnostics[0].code,"E_GOAL",text);
    assert(r.diagnostics[0].column>0);
  }
  write("plan.eva",template+"\n(export adjust)");
  write("verify.eva",'(import "./plan.eva" :as p)\n(import "std/goal" :as g)\n(print (json (g/decide (get (g/solve p/adjust) :program) [1])))');
  assert.equal(pair("verify.eva","export"),"[1]");
  if(native==="windows"){
    const ix=JSON.parse(cli(["inspect","verify.eva","--json"]));
    assert(ix.symbols.some(s=>s.kind==="goal"&&s.name==="adjust"&&s.exported));
    assert(ix.imports.some(s=>s.path==="std/goal"&&s.kind==="standard"));
    assert.equal(ix.diagnostics.length,0);
  }
  return failures.length;
}

function lifecycle(){
  write("dispatch.goal",en);
  write("库存.goal",zh);
  write("old.goal",en.replace("maximize sent","minimize sent"));
  // A local file with an SDK-like path must not be used by the embedded command.
  write("stdlib/goal-cli.eva",'(fail "loaded local command")');
  write("stdlib/goal.eva",'(fail "loaded local library")');
  command(["old.goal","-o","old.eva"]);
  const old=read(src("old.eva"));
  const r=command(["库存.goal","--check","old.eva"],"conflict");
  assert.deepEqual(r.witness,{kind:"objective",input:[1,1],actual:[0,1],expected:[1,0],
    priority:1,actualScores:[0],expectedScores:[1]});
  assert.equal(r.searched,0);
  const repaired=command(["库存.goal","--repair","old.eva","-o","new.eva","--explain"]);
  assert.equal(repaired.changed,true);
  assert.deepEqual(repaired.refinements[0],r.witness);
  assert.equal(read(src("old.eva")),old);
  const generated=command(["dispatch.goal","-o","fresh.eva","--explain"]);
  assert(generated.examples<81&&generated.rounds>1&&generated.searched<=500000);
  assert.equal(generated.examples,generated.refinements.length);
  assert.equal(generated.refinements[0].kind,"seed");
  assert.equal(generated.program[0],"goal-v1");
  const code=read(src("fresh.eva"));
  assert.equal(Buffer.byteLength(code),generated.bytes);
  assert(!/\(\s*(?:goal|import)\b|std\/goal|dispatch|约束/.test(code));
  assert.equal(command(["库存.goal","--check","fresh.eva"]).searched,0);
  assert.equal(command(["dispatch.goal","--check","new.eva"]).evaluated,6561);
  const idem=command(["dispatch.goal","--repair","new.eva","-o","kept.eva"]);
  assert.equal(idem.changed,false);
  assert.equal(idem.searched,0);
  assert.equal(read(src("kept.eva")),read(src("new.eva")));
  assert.equal(command(["库存.goal","-o","zh.eva"]).examined,81);
  assert.equal(read(src("zh.eva")),code);
  const kept=command(["dispatch.goal","--observe","[3,2]","[2,1]","-o","none.eva"],"observed");
  assert.deepEqual([kept.action,kept.examined,kept.evaluated,kept.searched],["kept",1,81,0]);
  assert(!fs.existsSync(src("none.eva")));
  const adopted=command(["库存.goal","--observe","[3,2]","[4,0]","-o","recovered.eva","--explain"]);
  assert.deepEqual(adopted.decision,[2,1]);
  assert.equal(adopted.detected.rule,"不超库存");
  assert.deepEqual(adopted.refinements[0],adopted.detected);
  assert.deepEqual([adopted.examined,adopted.evaluated],[81,6561]);
  assert.equal(command(["dispatch.goal","--observe","[0,0]","null"]).detected.kind,"output");
  assert.deepEqual(command(["库存.goal","--run","[5,3]"]).decision,[3,2]);
  command(["dispatch.goal","--observe","[5,3]","[1.1,2]"],"invalid");
  for(const candidate of ["[9,1]","[1,1.00000000000000000001]","[1,2,3]","[1,2e0]","null","[false,0]"]){
    const ans=command(["dispatch.goal","--run",candidate],"invalid");
    assert.equal(ans.searched,0);
  }
  // Receiving side imports generated functions only. No table or solver.
  const all=numbers(9).flatMap(a=>numbers(9).map(b=>[a,b]));
  const wanted=all.map(([a,b])=>[Math.min(a,b),Math.max(0,a-b)]);
  const modules=["fresh","new","recovered"];
  write("use.eva",modules.map(m=>'(import "./'+m+'.eva" :as '+m+')').join("\n")+
    "\n(def inputs "+JSON.stringify(all)+")\n(print (json ["+
    modules.map(m=>"(map "+m+"/decide inputs)").join(" ")+"]))");
  const received=JSON.parse(pair("use.eva","cold"));
  assert.deepEqual(received,modules.map(()=>wanted));
  for(const bad of [old+"(print 777)\n",old.replace("predict xs","fail 99"),
                    "; EvaScript goal/v1 [false]\n","(print 7)",old.slice(0,-1)]){
    assert.notEqual(bad,old);
    write("bad.eva",bad);
    assert.equal(command(["dispatch.goal","--check","bad.eva"],"invalid").reason,"candidate");
    command(["dispatch.goal","--repair","bad.eva","-o","none.eva"],"invalid");
    assert(!fs.existsSync(src("none.eva")));
  }
  assert.equal(command(["dispatch.goal","-o","old.eva"],"invalid").reason,"new_file_required");
  assert.equal(read(src("old.eva")),old);
  command(["dispatch.goal","-o","no-such-dir/file.eva"],"incomplete");
  command(["dispatch.goal","-o","not-a-module.txt"],"invalid");
  command([],"invalid");
  return all.length*modules.length;
}

function notation() {
  const header="input x -2..2\noutput y -2..2\n";
  function issue(text,status,kind){
    write("case.goal",text);
    const r=command(["case.goal","-o","forbidden.eva"],status);
    assert.equal(r.witness.kind,kind,text.slice(0,120));
    assert(!fs.existsSync(src("forbidden.eva")));
    return r;
  }
  for(const [source,line] of [
    ["input x 0..2\ninput x 0..2\noutput y 1..2\nmaximize y",2],
    ["input x 0..2\noutput x 0..2\nmaximize x",2],
    ["input x -536870913..-536870912\noutput a 0..1\nmaximize a",1],
    ["input x 1.0..2\noutput a 0..1\nmaximize a",1],
    ["input x 0..1000\noutput z 0..1000\nminimize z",0],
    ["input x 0..4096\noutput z 0..0\nminimize z",1],
    [header+"budget 0\nbudget 9\nmaximize x",4],
    [header+"require one: y = 0\nassume one: x > 0",4],
    [header+"require same: x = y\nlimit 1000001",4],
    [header,0],["",0],
    ...["bad 1","require a: x = q","require a: y = x z","require a: y = x < y",
       "require a: x","assume a: y < x","maximize (x > 1)","maximize 2 ** 3",
       "minimize x / 2","maximize 1.0000000000000000000001","maximize 1e0","maximize 536870912",
       "maximize __import(x)","maximize min(x)","maximize max(x,y,1)","maximize x +","maximize ()",
       "maximize "+ "(".repeat(60)+"x"+")".repeat(60),"budget -1","limit 1.0","input #"].map(t=>[header+t,3])
  ]) {
    const err=issue(source,"invalid","syntax");
    assert.equal(err.witness.line,line,source);
  }
  issue(header+"assume never: x > 4\nmaximize y","invalid","empty-domain");
  const blocked=issue(header+"require left: y <= x\nrequire right: y > x","conflict","infeasible");
  assert.equal(blocked.witness.blockedBy.reduce((k,r)=>k+r.outputs,0),5);
  const tie=issue(header+"maximize x","ambiguous","tie");
  assert.notDeepEqual(tie.witness.first,tie.witness.second);
  const limited=issue(header+"maximize y\nlimit 24","unknown","limit");
  assert.equal(limited.witness.required,25);
  issue(header+"maximize y\nbudget 0","unknown","budget");
  const failure=issue(header+"require low: y < 50000*50000","invalid","arithmetic");
  assert.equal(failure.witness.rule,"low");
  const pre=issue(header+"assume high: x > 536870911 + 1\nmaximize y","invalid","arithmetic");
  assert.equal(pre.witness.phase,"assume");
  issue(header+"maximize y + 536870911","invalid","arithmetic");
  // A bad observation cannot authorize a partial repair if the rest is
  // ambiguous or too large. Single-input checks still work within budget.
  write("bounded.goal",header+"maximize y\nlimit 5");
  command(["bounded.goal","--observe","[0]","[2]"],"observed");
  const no=command(["bounded.goal","--observe","[0]","[1]","-o","none.eva"],"unknown");
  assert.equal(no.detected.kind,"objective");
  assert.deepEqual([no.examined,no.evaluated,no.changed],[1,5,false]);
  assert(!fs.existsSync(src("none.eva")));
  // A comment before a non-Unix line separator must never swallow the rule.
  for(const separator of ["\n","\r\n","\r","\u2028","\u2029","\u0085","\v","\f"]){
    write("lines.goal","\ufeff"+header+"maximize y # note"+separator+"require cap: y <= 0\n");
    assert.deepEqual(command(["lines.goal","--run","[1]"]).decision,[0]);
  }
  write("signed.goal",header+
    "assume safe: x >= -2 and (not x = -1 or x < -1)\n"+
    "assume lazy: x <= 2 or 50000 * 50000 = x\n"+
    "assume choose: if(x >= -2,x,50000 * 50000) <= 2\n"+
    "require bound: y = max(-2,min(2, x + 1 - 2 * 0 - 1))\n");
  const ok=command(["signed.goal","-o","signed.eva"]);
  assert.deepEqual([ok.examined,ok.evaluated],[4,20]);
  command(["signed.goal","--check","signed.eva"]);
  write("signed-run.eva",'(import "./signed.eva" :as s)\n(print (json (map s/decide [[-3] [-2] [-1] [0] [1] [2] [3] nil [false] [1.5] [0 0]])))');
  assert.deepEqual(JSON.parse(pair("signed-run.eva","signed")), [null,[-2],null,[0],[1],[2],null,null,null,null,null]);
  // Full legal search surface, with only one example for a constant optimum.
  write("large.goal","input x 1..1000\noutput y 1..1000\nmaximize y\nlimit 1000000\n");
  assert.equal(command(["large.goal"]).evaluated,1000000);
}
// All four passes share one process. A callback-only outer loop can
// leave 80 MB of temporary scores live after the first million pairs.
function repeatedProof() {
  write("repeat.eva",`(import "std/goal" :as g)
(import "std/memory" :as memory)
(goal T (inputs [x 0 999]) (outputs [y 0 999]) ${"(maximize y) ".repeat(8)})
(def made (g/solve T))
(def p (get made :program))
(fn stamp [r] [(get r :status) (get r :examined) (get r :evaluated)])
(print (json [(stamp made) (stamp (g/check T p)) (stamp (g/repair T p))
              (stamp (g/observe T [2] [0])) (< (memory/used) 33554432)]))`);
  const calls=JSON.parse(pair("repeat.eva","repeat"));
  assert.deepEqual(calls,[...numbers(4).map(()=>["ready",1000,1000000]),true]);
}
try{
  write("main.eva",read(path.join(root,"tests","aot","goals.eva")));
  assert.equal(pair("main.eva","public"),"Goal checks passed");
  const invalidDeclarations=frontend(),checked=lifecycle();
  notation();
  repeatedProof();
  console.log(JSON.stringify({ok:true,calls,images,invalidDeclarations,checked,targets:[native,"wasm"]}));
} finally {
  const after=fs.lstatSync(w.dir,{bigint:true});
  assert(after.isDirectory()&&after.dev===owner.dev&&after.ino===owner.ino);
  assert.equal(fs.realpathSync.native(w.dir),w.dir);
  assert.equal(path.dirname(w.dir),fs.realpathSync.native(os.tmpdir()));
  w.clean();
}
