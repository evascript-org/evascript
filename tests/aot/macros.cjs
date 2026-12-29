"use strict";
// Exercise the released CLI, including generated code. No macro evaluator
// or substitution logic is duplicated in the test host.
const {area,assert,run,compiler,viewer,root,read,hash,fs,path,copyFixture}=require("./workspace.cjs");
const {dir,file,src,write,clean}=area("macros");
const out=s=>s.replace(/\r\n/g,"\n").trimEnd();
const invoke=(...args)=>run(compiler,args);
const expand=f=>JSON.parse(invoke("expand","--json",f));
const example="examples/macros/main.eva";
let cases=0, rejected=0, same=0;
function check(f) {
  assert.deepEqual(JSON.parse(invoke("check","--json",f)),
    {schema:"evascript.check/v1",target:"windows",ok:true,diagnostics:[]});
}
function build(f,kind,name){
  const dest=file(name);
  invoke("build","--"+kind,f,"-o",dest);
  return dest;
}
function wasm(f){
  const m=new WebAssembly.Module(fs.readFileSync(f));
  const chunks=[];
  const instance=new WebAssembly.Instance(m,{eva:{
    write(p,n){chunks.push(Buffer.from(new Uint8Array(instance.exports.memory.buffer,p,n)));return n},
    stop(code){throw Error("Unexpected guest exit "+code)}
  }});
  assert.equal(instance.exports.main(),0);
  return Buffer.concat(chunks).toString();
}
function outputs(f,wanted) {
  check(f);
  ++cases;
  assert.equal(out(run(build(f,"windows",cases+".exe"),[])),wanted);
  assert.equal(out(wasm(build(f,"wasm",cases+".wasm"))),wanted);
}
function pair(program,wanted){
  write("主程序.eva",program);
  outputs(src("主程序.eva"),wanted);
}
function identical(a,b){
  assert.equal(hash(fs.readFileSync(a)),hash(fs.readFileSync(b)),a+" versus "+b);
  ++same;
}
function reject(source,code="E_MACRO",loc=null,flags=[]){
  const f=src("bad Ω.eva");
  write("bad Ω.eva",source);
  const text=run(compiler,["check","--json",...flags,f],1);
  assert(!text.includes(path.basename(dir)),"leaked absolute path");
  const {ok,diagnostics}=JSON.parse(text);
  assert.equal(ok,false);
  assert.equal(diagnostics.length,1);
  const [d]=diagnostics;
  assert.equal(d.code,code,source.slice(0,64)+" "+JSON.stringify(d));
  if(loc)assert.deepEqual([d.path,d.line,d.column,d.byteLength],["bad Ω.eva",...loc]);
  ++rejected;
}
try {
  outputs(example,"读取库存\n剩余 7\n翻倍 14\n嵌套 12\n原样 (rule/twice 21)");
  const report=expand(example);
  assert.deepEqual(report,expand(example));
  assert.deepEqual(report,JSON.parse(read(path.join(root,"examples/macros/expanded.json"))));
  assert.equal(report.schema,"evascript.expand/v1");
  assert.equal(report.entry,"main.eva");
  assert.equal(report.expanded,out(invoke("expand",example)));
  assert(report.expanded.startsWith('(import "./rules.eva" :as rule)\n'));
  assert(report.expanded.includes("(quote (rule/twice 21))"));
  const steps=report.expansions;
  assert.deepEqual(steps.map(s=>[s.id,s.parent,s.name]),[
    [1,0,"rule/consume"],[2,0,"rule/当"],[3,2,"rule/twice"],[4,0,"rule/当"],
    [5,0,"rule/twice"],[6,5,"rule/twice"],[7,5,"rule/twice"]]);
  assert.equal(steps[0].call.path,"main.eva");
  assert.equal(steps[0].definition.path,"rules.eva");
  assert.equal(steps[0].call.line,7);
  assert.equal(steps[0].definition.line,11);
  assert.equal(steps[4].after,"(+ (rule/twice 3) (rule/twice 3))");
  assert.equal(steps[6].before,"(rule/twice 3)");
  const bytes=Buffer.from(report.expanded);
  let end=0;
  for(const {byteOffset:a,byteLength:n,name,scope} of report.origins){
    assert(a>=end && n>0 && scope>0);
    assert.equal(bytes.subarray(a,a+n).toString(),name);
    end=a+n;
  }
  assert.equal(report.origins.filter(x=>x.scope===1&&x.name==="stock").length,4);
  assert.equal(report.origins.filter(x=>x.name==="read-stock").length,0);
  assert(!JSON.stringify(report).includes(root));
  const index=JSON.parse(invoke("inspect",example,"--json"));
  const defs=index.symbols.filter(s=>s.kind==="defmacro");
  assert.deepEqual(defs.map(d=>d.name),["twice","当","consume"]);
  assert(defs.every(d=>d.exported && d.file==="rules.eva"));
  const calls=index.references.filter(c=>c.role==="macro");
  assert.equal(calls.length,6); // Source calls, before duplication by twice.
  assert(calls.every(c=>defs.some(d=>d.id===c.to && c.name==="rule/"+d.name)));
  assert(index.calls.every(c=>!defs.some(d=>d.id===c.to)));
  const rules="examples/macros/rules.eva";
  const visual=run(viewer,["--dump","--view","visual",rules]);
  assert.match(visual,/MACRO\s+当/);
  assert.match(visual,/TEMPLATE\s+`\(if ~条件 \(do ~动作 ~@其余\) nil\)/);
  assert.match(run(viewer,["--inspect",rules]),/^definitions=4\r?$/m);
  assert.equal(out(run(viewer,["--dump",rules])),out(read(path.join(root,rules))));
  assert.deepEqual(run(viewer,["--folder","examples/macros","--project-json"]),
    invoke("inspect","examples/macros","--json"));
  const saved=file("展开 1.json");
  const readView=(args,status=0)=>run(viewer,["--expansion",saved,...args],status);
  fs.writeFileSync(saved,"\uFEFF"+JSON.stringify(report));
  const full=readView(["--dump"]);
  assert.equal(out(full).split("; 完整展开\n").at(-1),report.expanded);
  assert.match(full,/7 次展开/);
  assert.match(readView(["--inspect"]),/^files=1\r?$/m);
  const selected=readView(["--step",3,"--dump"]);
  assert.match(selected,/#3 +rule\/twice +父调用 #2/);
  assert(!selected.includes("#1   rule/consume"));
  assert(selected.includes("rules.eva · 4 行 1 列"));
  assert.match(readView(["--step",8,"--dump"],1),/步骤超出范围/);
  readView(["--folder","examples/macros","--dump"],2);
  for(const corrupt of [
    {...report,schema:"unknown"}, {...report,expanded:"\0"},
    {...report,origins:[{...report.origins[0],byteOffset:0}]},
    {...report,expansions:[{...steps[0],parent:1}]},
    {...report,expansions:[{...steps[0],name:"fake\n(form)"}]}
  ]){
    fs.writeFileSync(saved,JSON.stringify(corrupt));
    assert.match(readView(["--dump"],1),/记录无效/);
  }
  pair([
    "(print (later 5) (skip (unknown 3)) (skip (fail \"not evaluated\")))",
    "(defmacro later [x] (list '+ x 1))",
    "(defmacro skip [form] nil)",
    "(defmacro data [form] (list 'quote form))",
    "(print (data (later 1)) '(later 2))",
    "(defmacro when-ok [x & body] `(if ~x (do ~@body) nil))",
    "(when-ok false (fail \"no\")) (when-ok true (print :a) (print :b))",
    "(defmacro pack [& args] `[~@args]) (print (pack) (pack 1 2))"
  ].join("\n"),"6 nil nil\n(later 1) (later 2)\n:a\n:b\n[] [1 2]");
  pair([
    "(defmacro twice [x] (list '+ x x))",
    "(defmacro once [x] (let [t (gensym)] `(let [~t ~x] (+ ~t ~t))))",
    "(fn read-one [] (print :read) 5)",
    "(print (twice (read-one))) (print (once (read-one)))",
    "(print (let [+ * g$1 3] [(once g$1) (twice 4)]))",
    "(print (let [twice (lambda [x] (- x 1))] (twice 12)))",
    "(fn shadow [twice] (twice 22)) (print (shadow (lambda [x] (+ x 1))))"
  ].join("\n"),":read\n:read\n10\n:read\n10\n[6 8]\n11\n23");
  assert(expand(src("主程序.eva")).origins.some(x=>x.scope>4096));
  pair([
    "(defmacro twice [v] `(+ ~v ~v))",
    "(defmacro subtract [n v] `(- ~n ~v))",
    "(defmacro skip [v] 11)",
    "(fn log [x] (print x) x)",
    "(print (let [g$1 4] (-> (log g$1) (twice) (+ 1) (subtract 20))))",
    "(print (-> (log 5) (skip)))",
    "(print (let [twice (lambda [x] (+ 1 x))] (-> 7 (twice))))"
  ].join("\n"),"4\n11\n5\n11\n8");
  pair([
    "(def x 20)",
    "(defmacro fixed [b] `(+ x ~b))",
    "(fn not-add [x y] (fixed y))",
    "(print (not-add 1 2) (reduce not-add 1 [2 6]))",
    "(defmacro wrap [y] `((lambda [x] (lambda [y] (+ x ~y))) 20))",
    "(print (let [x 7] ((wrap x) 9)))",
    "(defmacro call [x] `(let [a 100] ((lambda [] (+ a ~x)))))",
    "(print (let [a 4] (call a)))",
    "(defmacro captures [name init body] `(let [~name ~init] ~body))",
    "(print (captures quantity 7 (+ quantity 2)))",
    "(defmacro nested [n] `(let [t 5] (+ t ~n)))",
    "(print (let [t 2] (nested (nested t))))"
  ].join("\n"),"22 26\n27\n104\n9\n12");
  pair([
    "(defmacro parts [v] (let [xs (rest v)] (cons '+ (concat xs [10]))))",
    "(defmacro attrs [a b] (hash-map :x a :y b))",
    "(defmacro what [a] (vector (list? a) (vector? a) (symbol? a) (map? a) (string? a)))",
    "(defmacro count-it [& xs] (if (not (empty? xs)) (count xs) 42))",
    "(defmacro one [v] (first v))",
    "(defmacro eq [a b] (= a b))",
    "(print (parts [skip 5]) (attrs 4 6) (count-it) (count-it 3 4 5))",
    "(print (one [7 8]) (one ()) (what s) (what :a))",
    "(print (eq [a (b 1)] [a (b 1)]) (eq [2] (2)) (eq \"a\\u0000b\" \"a\\u0000c\"))"
  ].join("\n"),"15 {:x 4 :y 6} 42 3\n7 nil [false false true false false] [false false false false false]\ntrue false false");
  pair([
    "(record Box {:v Int}) (defmacro box [x] `(Box {:v ~x}))",
    "(defmacro inc [n] `(+ ~n 1)) (fn next [[i Int]] :returns Int (inc i))",
    "(defmacro unwrap [x] `(match (Some ~x) (Some v) (inc v) (None) 0))",
    "(print (get (box 3) :v) (next 6) (let [v 15] (unwrap v)))"
  ].join("\n"),"3 7 16");
  write("extra/私有.eva","(fn helper [x] (+ 5 x)) (export helper)");
  write("extra/rules.eva",[
    '(import "./私有.eva" :as util)',
    '(defmacro hidden [x] `(util/helper ~x))',
    '(defmacro public [x] `(hidden ~x))',
    '(export public)'
  ].join("\n"));
  pair('(import "./extra/rules.eva" :as extra)\n(fn hidden [x] 9)\n(print (extra/public 7))',"12");
  const imported=expand(src("主程序.eva"));
  assert.equal(imported.expansions[1].definition.path,"extra/rules.eva");
  assert.equal(imported.expansions[1].parent,1);
  assert.equal(imported.expansions[1].call.path,"主程序.eva");
  // Equality of independent compilations rules out a runtime transformer.
  write("manual.eva","(fn increase [v] (+ v 1)) (print (increase 4))");
  write("sugar.eva","(defmacro inc [x] `(+ ~x 1))\n(fn increase [v] (inc v)) (print (increase 4))");
  for(const [kind,ext] of [["windows","exe"],["linux","elf"],["wasm","wasm"]]){
    identical(build(src("manual.eva"),kind,"manual."+ext),build(src("sugar.eva"),kind,"sugar."+ext));
  }
  copyFixture(path.join(root,"evaui/ui.eva"),src("evaui/ui.eva"));
  copyFixture(path.join(root,"examples/ui/zh-CN.eva"),src("examples/ui/zh-CN.eva"));
  const counter=read(path.join(root,"examples/ui/counter.eva"));
  // Use the blank line before update. C comments carry source line numbers.
  const macroCounter=counter.replace(/\r?\n\r?\n\(fn update/,"\n(defmacro increment [n d] `(+ ~n ~d))\n(fn update")
    .replace("(+ n (if", "(increment n (if");
  assert(macroCounter.includes("(increment n "));
  write("examples/ui/counter.eva",macroCounter);
  const a=build("examples/ui/counter.eva","android","manual-c");
  const b=build(src("examples/ui/counter.eva"),"android","macro-c");
  for(const name of ["eva_native.h","eva_native.c"])identical(path.join(a,name),path.join(b,name));
  write("quiet.eva",'(defmacro m [x] x)\n(m (fail "runtime only"))');
  assert.equal(out(invoke("expand",src("quiet.eva"))),'(fail "runtime only")');
  fs.writeFileSync(saved,JSON.stringify(expand(src("quiet.eva"))));
  assert(readView(["--dump"]).includes('(fail "runtime only")'));
  const sentinel=file("previous.exe");
  fs.writeFileSync(sentinel,"previous output");
  write("bad.eva","(defmacro m [] (list 'm))\n(m)");
  run(compiler,["build",src("bad.eva"),"-o",sentinel],1);
  assert.equal(read(sentinel),"previous output");
  run(compiler,["expand",src("quiet.eva"),"-o",sentinel],1);
  assert.equal(read(sentinel),"previous output");
  const failure=JSON.parse(run(compiler,["expand","--json",src("bad.eva")],1));
  assert.equal(failure.diagnostics[0].code,"E_MACRO_LIMIT");
  assert.equal(failure.expanded,undefined);
  reject("(defmacro m [x] x)\n  (m)","E_MACRO",[2,3,3]);
  reject("(defmacro m [x] x) (m 1 2)");
  reject("(defmacro m [x] x) (m missing)","E_NAME",[1,23,7]);
  reject("(defmacro m [] 'missing)\n(m)","E_NAME",[2,1,3]);
  reject("(defmacro m [x] (if true x (read-text x)))","E_MACRO",null,["--tools"]);
  reject("(defmacro m [x] (write-text x x))","E_MACRO",null,["--tools"]);
  reject("(fn f [] 7) (defmacro m [] (f))");
  reject("(defmacro a [x] (print x))");
  reject("(defmacro m [x] unbound)");
  reject("(defmacro m [x] x x)");
  reject("(defmacro m [x x] x)");
  reject("(defmacro m [x & a b] x)");
  reject("(defmacro m [x &] x)");
  reject("(defmacro m (x) x)");
  reject("(defmacro m [x] x) (defmacro m [] 7)");
  reject("(defmacro m [] nil) (def m 2)");
  reject("(defmacro m [] nil) (fn m [] 2)");
  reject("(defmacro m [] nil) (print m)");
  reject("(defmacro if [x] x)","E_NAME");
  reject("(defmacro let-ok [x] x)");
  reject("(do (defmacro m [] 2))");
  reject("(defmacro m [x] ~x)");
  reject("(defmacro m [x] `~@x)");
  reject("(defmacro m [x] `(+ ~@x)) (m 8)");
  reject("(defmacro m [] (hash-map :a))");
  reject("(defmacro m [x] (let [a] x))");
  reject("(defmacro m [] (first 4)) (m)");
  reject("(defmacro m [] '(def stolen 1)) (m)");
  reject("(defmacro m [] 'def) ((m) stolen 1)");
  reject("(defmacro m [] '(import \"./bad.eva\" :as z)) (m)");
  reject("(defmacro m [x] nil) (m 1abc)","E_PARSE");
  reject("(import \"./extra/rules.eva\" :as x) (x/hidden 3)","E_IMPORT");
  reject("(defmacro m [x] `(Box {:v ~x})) (record Box {:v Int}) (m false)","E_TYPE");
  reject("(defmacro m [] '(m)) (m)","E_MACRO_LIMIT");
  reject("(defmacro a [] '(b)) (defmacro b [] '(a)) (a)","E_MACRO_LIMIT");
  reject("(defmacro a [x] `(a (do ~x ~x))) (a 0)","E_MACRO_LIMIT");
  reject("(defmacro a [] 1) "+"(a) ".repeat(4097),"E_MACRO_LIMIT");
  reject("(defmacro m ["+Array.from({length:65},(_,i)=>"a"+i).join(" ")+"] 1)","E_MACRO_LIMIT");
  reject("(defmacro m [] '"+"x".repeat(1025)+") (m)","E_MACRO_LIMIT");
  reject('(defmacro m [] "'+"大".repeat(6000)+'") '+"(m) ".repeat(940),"E_MACRO_LIMIT");
  console.log("Macros passed. Windows/Wasm pairs "+cases+", byte-identical outputs "+same+
    ", rejected inputs "+rejected+", expansion steps "+steps.length+", indexed source calls "+calls.length+".");
} finally { clean(); }
