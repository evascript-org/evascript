"use strict";
const {assert,run,area,read,compiler,fs}=require("./workspace.cjs");
const {pair}=require("./portable.cjs");
const w=area("compute");
try {
  let seed=7861;
  const rand=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const bytes=b=>"(bytes "+[...b].join(" ")+")";
  const pre='(import "std/compute" :as c)\n';
  const add=(x,y)=>(x+y)&255, xor=(x,y)=>x^y;
  const rows=[];
  const lengths=[...Array.from({length:34},(_,i)=>i),47,48,49,63,64,65,127,128,129,255,257];
  const code=[pre,'(fn forward [x y] (+ x y))'];
  for(const n of lengths) {
    const a=Buffer.from(Array.from({length:n},()=>rand()>>>24));
    const b=Buffer.from(Array.from({length:n},()=>rand()>>>24));
    const needle=n?a[n>>1]:0;
    const expected=(f)=>a.map((v,i)=>f(v,b[i])).toString("base64");
    code.push(`(let [a ${bytes(a)} b ${bytes(b)}]
      (print (json [(c/sum-u8 a) (c/count-u8 a ${needle})
        (base64 (c/add-u8 a b)) (base64 (c/xor-u8 a b)) (base64 a) (base64 b)])))`);
    rows.push(JSON.stringify([a.reduce((x,y)=>x+y,0),a.filter(x=>x===needle).length,
            expected(add),expected(xor),a.toString("base64"),b.toString("base64")]));
    for(const mixed of [false,true]) {
      const ints=Array.from({length:n},()=> (rand()&1073741823)-536870912);
      if(mixed&&n)ints[rand()%n]=0.25;
      const total=ints.reduce((a,b)=>a+b,0);
      code.push(`(let [xs [${ints.join(" ")}]]
        (print (json [(sum xs) (reduce forward -37 xs)])))`);
      rows.push(JSON.stringify([total,total-37]));
    }
  }
  const stats=pair(w,"vectors",code.join("\n"),rows.join("\n"));
  assert.match(stats[0],/simd-folds=1\b/);
  assert.match(stats[0],/simd-columns=2\b/);
  assert.match(stats[1],/simd-folds=0\b/);
  assert.match(stats[1],/simd-columns=0\b/);
  const ref=w.file("scalar.exe");
  const scalar=run(compiler,["build","--stats","--scalar",w.src("vectors.eva"),"-o",ref]);
  assert.match(scalar,/simd-folds=0\b/);
  assert.match(scalar,/simd-columns=0\b/);
  assert.equal(run(ref,[]).trim().replaceAll("\r",""),rows.join("\n"));
  for(const pattern of ["660ff6c8","660ffcc1","660f62c1"]) {
    assert(fs.readFileSync(w.file("vectors.exe")).includes(Buffer.from(pattern,"hex")));
    assert(!fs.readFileSync(ref).includes(Buffer.from(pattern,"hex")));
  }
  pair(w,"wide",read("tests/aot/compute.eva"),"Compute checks passed");
  const errors=[
    ["(c/column-u8 (bytes 1) 2 0)",/complete records/],
    ["(c/column-u8 (bytes) 0 0)",/complete records/],
    ["(c/column-u8 (bytes 1 2) 2 -1)",/complete records/],
    ["(c/column-u8 (bytes 1 2) 2 2)",/complete records/],
    ["(c/count-u8 (bytes 3) 256)",/byte in 0/],
    ["(c/add-u8 (bytes 2) (bytes))",/equal column/],
    ["(c/sum-u8 [1 2])",/byte column/],
    ["(sum [1 2 3 4 5 false 7 8 9])",/Expected.*number/i]
  ];
  for(const [i,[expr,why]] of errors.entries())pair(w,"bad"+i,pre+expr,why,1);
  const imports='(import "std/collections" :as s)\n(import "std/parallel" :as p)\n';
  function schedule(name,program,auto=true) {
    w.write(name+".eva",imports+program);
    const output=w.file(name+".exe");
    const stats=run(compiler,["build","--stats",...(auto?["--auto-parallel"]:[]),w.src(name+".eva"),"-o",output]);
    return {text:run(output,[]).trim().replaceAll("\r",""),stats};
  }
  const src=`
    (fn bump [x] (+ x 1))
    (fn transform [n] (% (* 47 (bump n)) 100000))
    (def initial (s/indices 65539))
    (print (json (map transform initial)))
    (print (json [(p/cpu-count) (p/auto-stats)]))`;
  const base=schedule("serial",src,false), parallel=schedule("batches",src);
  const lines=parallel.text.split("\n");
  assert.equal(lines[0],base.text.split("\n")[0]);
  assert.deepEqual(JSON.parse(lines[0]),Array.from({length:65539},(_,i)=>((i+1)*47)%100000));
  const [cpus,group]=JSON.parse(lines[1]);
  assert.equal(group.groups,cpus>1?1:0);
  assert.equal(group.items,cpus>1?65539:0);
  assert.equal(group.workers,Math.min(cpus,8)*(cpus>1));
  assert.equal(group.fallbacks,0);
  assert.match(parallel.stats,/numeric-inlines=[1-9]/);
  assert.match(parallel.stats,/independent-maps=1\b/);
  const shadowed=schedule("names",`
    (fn verify [x] (+ x 1))
    (fn choose [diff] (diff 5))
    (def solve (let [ask verify observe ask] (choose observe)))
    (def words '(predict counterexample))
    (print (json [solve (map verify [4 6])]))`);
  assert.equal(shadowed.text,"[6,[5,7]]");
  assert.match(shadowed.stats,/independent-maps=1\b/);
  const query=schedule("intent",`
    (fn inc [x] (+ x 1))
    (def f (let [verify verify] verify))
    (print (json (map inc [4 6])))`);
  assert.equal(query.text,"[5,7]");
  assert.match(query.stats,/independent-maps=0\b/);
  const forbidden=schedule("effects",`
    (fn audit [i] (print i) (+ i 1))
    (def bias 5)
    (fn shift [x] (+ x bias))
    (fn shadow [+] (+ 1 2))
    (print (json [(map audit [3 2 1]) (map shift [1 2]) (map shadow [+ *])]))`);
  assert.match(forbidden.stats,/independent-maps=0\b/);
  assert.equal(forbidden.text,"3\n2\n1\n[[4,3,2],[6,7],[3,2]]");
  const boxed=schedule("boxed",`
    (fn twice [n] (+ n 536870911))
    (def out (map twice (s/indices 32768)))
    (print (json [(first out) (get out 32767) (p/auto-stats)]))`);
  const [first,last,s]=JSON.parse(boxed.text);
  assert.equal(first,536870911);assert.equal(last,536903678);
  assert.equal(s.fallbacks,cpus>1?1:0);assert.equal(s.groups,0);
  w.write("denied.eva","(print 1)");
  assert.match(run(compiler,["check","--auto-parallel",w.src("denied.eva")],1),/requires an explicit/);
  assert.equal(run(compiler,["run","--auto-parallel","tests/aot/independent.eva"]).trim(),"Independent batches passed");
  console.log("Compute:",lengths.length,"lengths in scalar, SIMD and Wasm,",rows.length,
              "rows, 65539 ordered map results,",group.workers,"workers, checked fallback");
} finally {w.clean();}
