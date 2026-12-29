"use strict";
const {area,assert,run,compiler,read}=require("./workspace.cjs");
const {pair}=require("./portable.cjs");
const w=area("ownership");
try {
  const pre='(import "std/buffer" :as b)\n';
  const cases=[
    ["(b/with x 4 x)",/cannot be copied/],
    ["(b/with x 4 [1 x])",/cannot be copied/],
    ["(b/with x 4 (let [leaked x] leaked))",/cannot be copied/],
    ["(b/with x 4 (let [x (bytes 1)] (b/write! x 0 2)))",/cannot be copied/],
    ["(b/with x 4 (b/borrow y x y))",/cannot be copied/],
    ["(b/with x 4 (b/borrow y x (b/write! y 0 1)))",/read-only/],
    ["(b/with x 4 (b/borrow y x (b/borrow z y (b/write! x 0 1))))",/borrowed owner/],
    ["(b/with x 4 (b/borrow y x (b/freeze x)))",/borrowed owner/],
    ["(b/with x 4 (b/borrow y x (b/freeze y)))",/read-only/],
    ["(b/with x 4 (b/freeze x) (b/write! x 0 1))",/final result/],
    ["(b/with x 4 (let [y (b/freeze x)] y))",/final result/],
    ["(b/with x 4 (if true (b/freeze x) nil) (b/read x 0))",/final result/],
    ["(b/with x 4 (lambda [] (b/read x 1)))",/cannot capture/],
    ["(b/with x 4 (b/with x 8 (b/size x)))",/shadow/],
    ["(b/with x 4 (b/borrow x x (b/size x)))",/shadow/],
    ["(b/read (bytes 1) 0)",/live buffer/],
    ["(b/with x 4 (b/read y 0))",/live buffer/],
    ["(b/with x 4 (b/write! (if true x x) 0 4))",/live buffer/],
    ["(b/with [x] 4 1)",/buffer name/]
  ];
  function reject(src,why,target="windows",code="E_OWNERSHIP") {
    w.write("invalid.eva",pre+src);
    const r=JSON.parse(run(compiler,["check","--json","--"+target,w.src("invalid.eva")],1));
    assert.equal(r.ok,false);
    const d=r.diagnostics[0];
    assert.equal(d.code,code,src+": "+d.message);
    assert.match(d.message,why);
    assert(d.line>=2,src);
  }
  for(const [source,why] of cases)for(const t of ["windows","wasm","linux"])reject(source,why,t);
  reject("(__buffer-new 4)",/Unknown name/,"windows","E_NAME");
  const task='(import "std/task" :as t)\n';
  reject(task+'(b/with a 4 (t/spawn (b/write! a 0 1)))',/cannot capture/);
  reject(task+'(b/with a 4 (b/borrow view a (t/spawn (b/read view 1))))',/cannot capture/);
  w.write("fork.eva",pre+task+`
    (def data (b/with p 4 (b/write! p 0 21) (b/freeze p)))
    (def result (t/await-all 2
      [(t/spawn (get data 0)) (t/spawn (b/with own 4 (b/write! own 1 42) (b/read own 1)))] {}))
    (print (json (t/checked result)))`);
  assert.equal(run(compiler,["run",w.src("fork.eva")]).trim(),"[21,42]");
  const bounds=[
    ["(b/with a -1 (b/size a))",/buffer size/],
    ["(b/with a 4194305 (b/size a))",/buffer size/],
    ["(b/with a 0 (b/read a 0))",/index out of range/],
    ["(b/with a 4 (b/read a -1))",/index out of range/],
    ["(b/with a 4 (b/write! a 4 0))",/index out of range/],
    ["(b/with a 4 (b/write! a 0 256))",/byte in 0/],
    ["(b/with a 4 (b/write! a 0 -1))",/byte in 0/]
  ];
  for(const [i,[source,why]] of bounds.entries())pair(w,"bounds"+i,pre+source,why,1);
  const good=pair(w,"buffer",read("tests/aot/buffer.eva"),"Ownership checks passed");
  for (const stats of good) for(const key of ["unique-buffers","read-borrows","frozen-buffers"])
    assert.match(stats,new RegExp(key+"=[1-9]"));
  const fast=pair(w,"lifetime",read("tests/aot/lifetime.eva"),"[100000,0,0]");
  for(const stats of fast) for(const key of ["local-objects","local-fields","local-reads"])
    assert.match(stats,new RegExp(key+"=[1-9]"));
  const fallback=pair(w,"escape",`
    (fn log [x] (print x) x)
    (fn return-pair [x] (let [a [x 3]] a))
    (fn capture [x] (let [a {:n x}] (lambda [] (get a :n))))
    (fn dynamic [x i] (let [a [x 3]] (get a i)))
    (fn shadow [x] (let [a [x 3] get (lambda [xs y] 7)] (get a 0)))
    (fn shadow-again [x] (let [a [x 3]] (let [a [x 4]] (get a 1))))
    (fn noescape [x]
      (let [pair [(log x) (log 2) (log 3)] record {:x (first pair) "x" (get pair 2)}]
        [(get record :x) (get record "x") (get pair 0) (count record)]))
    (print (json [(return-pair 6) ((capture 8)) (dynamic 2 1) (shadow 1) (shadow-again 4)
                  (noescape 9)]))
  `,'9\n2\n3\n[[6,3],8,3,7,4,[9,3,9,2]]');
  for(const stats of fallback)assert.match(stats,/escaping-objects=[1-9]/);
  pair(w,"unused",'(let [q [(fail "unused field") 2]] (get q 1))',/unused field/,1);
  console.log("Ownership: "+(3*cases.length+3)+" static and "+bounds.length+" paired runtime rejections, frozen task transfer, escape and scratch checks passed");
} finally {w.clean();}
