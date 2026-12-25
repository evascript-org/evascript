"use strict";
// Black-box differential tests. Node supplies an independent WASM host
// and binary64 reference values. Both compilers run without PATH.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const assert = require("node:assert/strict"), cp = require("node:child_process");
const baseline = path.resolve(process.argv[2] || "bin/v1.2/eva.exe");
const candidate = path.resolve(process.argv[3] || "eva.exe");
const home = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(home,"eva-diff-"));
const dest = name => path.join(dir,name);
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
env.Path = "";
function test(exe,args=[]){
  const result = cp.spawnSync(exe,args,{env,windowsHide:true,encoding:"utf8",timeout:25000,maxBuffer:16<<20});
  if(result.error)throw result.error;
  assert([0,1].includes(result.status),exe+" status "+result.status+" "+result.stderr);
  return {code:result.status,text:(result.stdout+result.stderr).replaceAll("\r","")};
}
function wasm(file){
  let text="", code=0;
  const signal={};
  const mod=new WebAssembly.Module(fs.readFileSync(file));
  const instance=new WebAssembly.Instance(mod,{eva:{
    write(p,n){text+=Buffer.from(instance.exports.memory.buffer,p,n).toString();return n},
    stop(c){code=c;throw signal}
  }});
  try {code=instance.exports.main()}catch(error){if(error!==signal)throw error}
  return {code,text};
}
function compare(a,b,where){
  assert.equal(a.code,b.code,where+" status "+b.text.slice(-180));
  if(a.text!==b.text){
    const left=a.text.split("\n"),right=b.text.split("\n");
    const i=left.findIndex((v,k)=>v!==right[k]);
    throw Error(where+" at "+i+" expected "+left[i]+" got "+right[i]);
  }
}
function exercise(name,source,expected=undefined,error=false){
  const src=dest(name+".eva");
  fs.writeFileSync(src,source);
  let ref;
  for(const compiler of [baseline,candidate]){
    for(const target of ["windows","wasm"]){
      const out=dest(name+(target==="wasm"?".wasm":".exe"));
      const r=test(compiler,["build","--"+target,src,"-o",out]);
      assert.equal(r.code,0,name+" "+r.text);
      const got=target==="wasm"?wasm(out):test(out);
      if(!ref)ref=got;
      assert.equal(got.code,error?1:0,name+" unexpected result "+got.text.slice(-140));
      compare(ref,got,name+" "+compiler+" "+target);
      if(typeof expected==="string")compare({code:0,text:expected},got,name+" oracle");
      if(expected instanceof RegExp)assert.match(got.text,expected);
      if(compiler===candidate){
        const before=fs.readFileSync(out);
        const stats=test(compiler,["build","--stats","--"+target,src,"-o",out]);
        assert.equal(stats.code,0,stats.text);
        assert.match(stats.text,/direct-calls=/);
        assert(before.equals(fs.readFileSync(out)),"--stats changed the artifact");
        if(name==="loops")assert.match(stats.text,/unboxed-functions=[1-9]/);
        if(name==="projections")assert.match(stats.text,/scalar-projections=[1-9]/);
        if(name==="dynamic"){
          for(const counter of ["dynamic-loops","indirect-sites","omitted-captures"])
            assert.match(stats.text,new RegExp(counter+"=[1-9]"));
        }
        if(name==="updates")assert.match(stats.text,/record-updates=[1-9]/);
        if(name==="named")assert.match(stats.text,/inline-named=[1-9]/);
        if(name==="intent-budget")assert.match(stats.text,/inline-named=0\b/);
        if(name==="text")assert.match(stats.text,/text-tests=[1-9]/);
      }
    }
  }
  console.log(name,"passed across the four builds");
}
let seed=0xc0de120;
function next(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed}
function wide(v){const b=Buffer.alloc(8);b.writeDoubleLE(v===0?0:v);return b.toString("base64")}
function pairs(){
  const edge=[-1073741824,-536870913,-536870912,-536870911,-23171,-23170,-2,-1,-0.25,
    0,0.25,1,2,23169,23170,536870910,536870911,536870912,1073741824,4294967295];
  const points=[];
  for(const x of edge)for(const y of edge)if(y!==0)points.push([x,y]);
  for(let i=0;i<640;i++){
    const x=(next()%1073741824)-536870912;
    const y=(next()%(i%2?1073741824:65536))-(i%2?536870912:32768);
    points.push([x,y||1]);
  }
  const source=`
    (fn bits [n] (base64 (f64le n)))
    (fn pair [v]
      (let [x (first v) y (get v 1)]
        (print (bits (+ x y)) (bits (- x y)) (bits (* x y))
          (bits (/ x y)) (bits (% x y)) (= x y) (< x y) (<= x y) (> x y) (>= x y))))
    (map pair [${points.map(([x,y])=>"["+x+" "+y+"]").join(" ")}])`;
  const expected=points.map(([x,y])=>[wide(x+y),wide(x-y),wide(x*y),wide(x/y),wide(x%y),
    x===y,x<y,x<=y,x>y,x>=y].join(" ")+"\n").join("");
  exercise("pairs",source,expected);
  console.log(points.length,"operand pairs verified at binary64 precision");
}
function constants(){
  const inputs=[-536870913,-536870912,-536870911,-12345,-1.25,-1,0,1,12.125,12345,536870910,
    536870911,536870912,16777216.75,-16777216.125,2**40+.25,2**52-.5,2**52,2**53];
  const factors=[-536870912,-33,-1,1,2,4,8,17,65536,268435456,536870911];
  const ops=factors.map(k=>"(bits (+ x "+k+")) (bits (- x "+k+")) (bits (* "+k+" x)) (bits (% x "+k+"))");
  const code="(fn bits [x] (base64 (f64le x))) (fn check [x] (print "+ops.join(" ")+
    // Isolate arithmetic from decimal conversion in the older reader.
    ")) (map check ["+inputs.map(x=>x===2**52-.5?"(- 4503599627370496 0.5)":x).join(" ")+"])";
  const expected=inputs.map(x=>factors.flatMap(y=>[x+y,x-y,x*y,x%y]).map(wide).join(" ")+"\n").join("");
  exercise("constants",code,expected);
}
function arities(){
  let src="", text="";
  for(const n of [0,1,2,3,8,16,31,32,33,47]){
    const args=Array.from({length:n},(_,i)=>i+1).join(" ");
    const names=Array.from({length:n},(_,i)=>"p"+i).join(" ");
    src+=`(fn f${n} [${names}] [${names}])
      (print (f${n} ${args}) (apply f${n} [${args}]))
      (let [tag ${n} f (lambda [${names}] [tag ${names}])] (print (f ${args})))\n`;
    text+=`[${args}] [${args}]\n[${n}${n?" "+args:""}]\n`;
  }
  exercise("arity",src,text);
}
try {
  assert.match(test(baseline,["--version"]).text,/1\.2\.0/);
  assert.match(test(candidate,["--version"]).text,/1\.(?:3\.[012]|[45]\.0)\b/);
  exercise("optimizer",fs.readFileSync("tests/aot/optimizer.eva","utf8"),"Optimizer checks passed\n");
  pairs();
  constants();
  arities();

  exercise("loops",`
    (fn a [i x y] (if (= i 0) x (a (- i 1) (+ x y) (* y -2))))
    (fn b [i x y] (if (< i 18) (b (+ 1 i) (* y x) (+ 1 y)) x))
    (fn c [i x] (if (>= i 0) (c (- i 1) (- 1 x)) x))
    (fn d [i x y z] (if (<= i -4) z (d (- i 1) z x (- y z))))
    (fn e [n x] (if (> 1 n) x (e (- n 1) (* x 4))))
    (fn f [n x] (if (= n 0) x (f (- n 1) (* x x))))
    (fn g [n x] (if (= n 0) x (g (- n 1) (+ x x))))
    (print (a 72 5 4) (b -1 12000000 321) (c 8 4) (d 20 1 2 3))
    (print (a 7 1.25 1.75) (c -1 "tail") (d -10 0 0 false))
    (print (e 27 1) (e 35 -1) (f 3 107) (g 55 -1) (g 65 1))`);
  exercise("projections",`
    (fn trace [x] (print x) x)
    (fn wrap [k v] (let [x (trace k)] {:x x :y (trace v) :z (trace "end")}))
    (let [w (wrap (trace "key") (trace 9))] (print (get w :y)))
    (print (get (wrap 1 2) :absent) (get (wrap 3 4) :x (trace 11)))
    (let [m (wrap 5 6)] (print m (get m :x) (get m :y)))
    (let [get (lambda [m k] (first [m k]))] (print (get (wrap 7 8) :x)))
    (print (get {"a\\u0000b" (trace 12) "a" (trace 13)} "a\\u0000b"))
    (let [m {:x 19}] (print ((lambda [] (get m :x)))))`);
  exercise("callbacks",`
    (fn noisy [a b] (print a b) (+ a b))
    (fn save [xs] (reduce (lambda [all x] (cons (lambda [] x) all)) () xs))
    (fn select [x] (print x) (odd? x))
    (fn square [x] (print x) (* x x))
    (fn call [f xs] (map f xs))
    (print (-> [1 2 3 4] (filter select) (map square) (sum)))
    (print (reduce noisy 0 [1 2 3 4]) (call list [1 2 3]) (call vector [1 2 3]))
    (print (map (lambda [f] (f)) (save [1 2 3])))
    (print (let [a 7] (map (lambda [x] (map (lambda [y] (+ (* a x) y)) [2 3])) [4 5])))
    (print (let [+ (lambda [x y] (- x y))] (reduce + 10 [2 3])))
    (print (map (lambda [x] (reduce + 0 x)) [[1 2] [3 4]]))
    (print (map 0 []) (reduce false 1 []))`);
  exercise("named",`
    (def factor 3)
    (fn scaled [n] (let [local (+ n 1)] (* local factor)))
    (fn tag [x] (print x) (scaled x))
    (fn keep [x] (> x factor))
    (fn subtract-scaled [x y] (- x (* y factor)))
    (let [factor 7 + - local 99]
      (print (map scaled [1 2]) (map tag [4 5]))
      (print (filter keep [1 4 6]) (reduce subtract-scaled 10 [1 2]))
      (print (map (lambda [x] (* x factor)) [1 2]) local))`,
      "4\n5\n[6 9] [15 18]\n[4 6] 1\n[7 14] 99\n");
  exercise("intent-budget",`
    (def solver solve)
    (fn inc-by-two [n] (+ n 2))
    (fn step [a b] (+ a b))
    (fn fold [proc xs] (reduce proc 0 xs))
    (print (map inc-by-two [1 2]) (fold step [1 2]))`,"[3 4] 3\n");
  exercise("dynamic",`
    (fn apply-two [f a b] (f a b))
    (fn plus [a b] (+ a b))
    (fn minus [a b] (- a b))
    (fn fold [f init xs] (reduce f init xs))
    (fn walk [f xs] (map f xs))
    (fn select [f xs] (filter f xs))
    (fn make [x unused] (lambda [y] (lambda [z] (+ x y z))))
    (fn wrap [x] (lambda [x] (+ x 2)))
    (fn probe [n] (print n) n)
    (fn noisy [a b] (print b) (+ a b))
    (print (fold plus 536870910 [1 1 -3 1.5 -2]) (fold plus 1.5 [2.25 3]))
    (print (fold minus 7 [2 1]) (fold + 1 [2 3]) (fold * 2 [2 3]) (fold - 10 [2 3]))
    (print (fold noisy 0 [4 5]) (walk + [3 4]) (walk list [2 3]) (walk vector [4 5]))
    (print (walk nil []) (select 1 []) (fold false "value" []))
    (print (select odd? [1 2 3 4]) (apply-two + (probe 1) (probe 2)))
    (let [x 7 f (make x 999) g (f 11) step (lambda [a b] (+ a b x))]
      (print (g 5) (walk g [1 2]) (walk (wrap 99) [3 4]) (fold step 0 [1 2]))
      (print (apply-two (if x minus plus) 10 3) (apply-two step 1 2))
      (print (walk (lambda [a] (fold step a [7 8])) [3 4])))
    (print (= (wrap 1) (wrap 2)) (fold (let [+ minus] (lambda [a b] (+ a b))) 10 [1 2]))`);
  exercise("updates",`
    (fn update [m] (assoc m :k 1 :k 2 :foo 3 "name" 4 :bar 5))
    (fn probe [x] (print x) x)
    (let [original {:foo 9 "name" 8} changed (update original)]
      (print original changed (update changed) (update {}) (update {:k 6 :name 10}))
      (print (update (assoc {} (str "na" "me") 10)) (get changed "name"))
      (print (assoc changed :k (probe 1) :bar (probe 2) :k (probe 3)) original))
    (print (assoc {"a\\u0000b" 6} "a" 1 "a\\u0000b" 2 "a\\u0000c" 3))
    (print (apply assoc [{} "one" 2 "two" 4 "one" 7]))`);
  exercise("text",`
    (fn classify [x] (match x "a" 1 "a\\u0000b" 2 :a 3 _ 4))
    (fn build [s] (str "" s -536870912 ":" 0 "/" 536870911))
    (print (map classify ["a" "a\\u0000b" :a "a\\u0000c" (str "a" "\\u0000b") nil false -1]))
    (print (= (str "a" "\\u0000b") "a\\u0000b") (= (str "a" "\\u0000c") "a\\u0000b"))
    (print (str "×" :name (quote sym) -123 4) (build "é") (str "ok" nil true [1 2] 0.75))
    (print (count (str "LONG" 1)) (count (str "LONG" 12)) (count (str "LONG" 1234)))`.replaceAll("LONG","x".repeat(191)));
  exercise("logic",`
    (fn print-one [x] (print x) x)
    (fn pred [x] (if (and (or x (print-one 7)) (not (and false (fail "dead")))) :yes :no))
    (print (map pred [0 "a" false nil [] 0.5]))
    (print (or false 0 3) (and true nil 4) (if (or) 1 2) (if (and) 1 2))
    (print (let [not (lambda [x] x)] (if (not false) 1 2)))
    (print (if (odd? -3) "yes" "no") (if (even? 6) "yes" "no"))`);
  exercise("runes",`
    (def table {"1" :one "0" :zero "a" :a "a\\u0000b" :zero-byte "é" :accent})
    (fn lookup [x] (get table x :absent))
    (fn classify [x] (if (= x "0") 1 (if (= "a" x) 2 (if (= x :a) 3 4))))
    (fn pick [n] (get "0é1a🙂" n "none"))
    (print (map pick [-1 0 1 2 3 4 5 100]))
    (print (map lookup (map pick [-1 0 1 2 3 4 5 100])))
    (print (map classify [(str "0" "") (str "a" "") :a (type "abc")
                            600000 536870911 -536870912 1.25 nil false [1] {:x 1}]))
    (print (lookup (str "a" "\\u0000b")) (= (get "a" 0) "a") (= (get "🙂" 0) "🙂"))`);
  exercise("extremes",`
    (fn bits [x] (base64 (f64le x)))
    (fn check [x] (print (bits x) (bits (% x 1)) (bits (% x -1)) (< x 1e99) (>= x -1e-99)))
    (map check [1e-99 -1e-99 1e99 -1e99 1e308 1e-320 -2e-340 0.25 -0.5])
    (print (if false 1e309 "lazy") (if true "ok" -9e350))`);
  exercise("mapkeys",`
    (fn key [s] (str "xy" s "z"))
    (fn update [m s] (assoc m (key s) (count s)))
    (def items ["" "a" "b" "aa" "bb" "axy" "bxy" "abcd" "abce" "12xyz" "12xyx" "abcdef"])
    (def entries (reduce update {} items))
    (print (map (lambda [s] (get entries (key s))) items))
    (print (get entries "xyaxyz") (get entries "xybxyz") (get entries "xy1234z" :none))`);
  exercise("scalar",`
    (fn once [x] (print x) x)
    (fn square [n] (* n n)) (fn sub [x y] (- x y))
    (fn apply-step [f x] (f x))
    (print (square (once 3)) (sub (once 4) (once 1)) (-> (once 2) (sub (once 7))))
    (print (+ 6) (* 1.5) (- 4) (/ 2) (- 22 1 2 3 4 5) (/ 120 2 3 4 5))
    (print (+ (once 1) (once 2) (once 3) (once 4) (once 5) (once 6)))
    (print (* 1 2 3 4 5 6 7 8) (+ 1 2 3 4 5 6 7 8 9))
    (print (get [7 8] -1 "fallback") (get {:k 9} :k (once 5)))
    (print (get [7 8] (count [10])) (get (list 7 8) 1))
    (print (get "abc" 1 "no") (get "abc" 3 "no") (get {} :x "no"))
    (print (map (lambda [n] (let [k (if n "p" "q")] (get {"p" 1 "q" 2} k))) [true false]))`);
  exercise("fields",`
    (fn read-x [record] (get record :x "no"))
    (fn read-name [record] (get record "name" "unknown"))
    (fn named [s] (assoc {} (str "na" s) 7))
    (print (map read-x [{:x 1} {:y 2 :x 3} {:y 4 :x 5} {} {:x false} {:z 6} {:x 0}]))
    (print (map read-name [{"name" 1} {"k" 2 "name" 3} (named "me") {"k" 4} {:name 5}]))
    (print (read-x (assoc {:y 1} :x 2)) (read-x (assoc {:x 3} :x 4)))`);
  for(const count of [30,31,32,128,129]){
    const values=Array.from({length:count},(_,k)=>"(+ n "+k+")").join(" ");
    const expected=Array.from({length:count},(_,k)=>k+3).join(" ");
    exercise("literal"+count,"(fn make [n] ["+values+"]) (print (make 3))","["+expected+"]\n");
  }
  exercise("shadow",`
    (fn + [x y] (- x y)) (fn step [x y] (+ x y))
    (fn add [n x] (if (= 0 n) x (add (- n 1) (+ x 1))))
    (print (+ 9 4) (step 9 4) (reduce step 10 [1 2]) (add 4 10))
    (print (let [+ *] (+ 9 4)))`,"5 5 7 6\n36\n");
  for(const [key,source,pattern] of [
    ["zero","(print (/ 1 0))",/Division by zero/],
    ["mod","(print (% 1 0))",/Modulo by zero/],
    ["badnum",'(print (+ 1 "x"))',/Expected number/],
    ["valueorder",'(fn once [x] (print x) x) (print (+ "x" 1 (once 3) (once 4)))',/3\n4\n.*Expected number/],
    ["badunary",'(print (+ "x"))',/Expected number/],
    ["badkey",'(print (get {:k 1} 0 -5))',/Invalid map key/],
    ["badindex",'(print (get "abc" :k "no"))',/Expected a small integer/],
    ["badodd","(print (filter odd? [1 2 4.5]))",/Expected a small integer/],
    ["badsum","(print (sum [1 2 nil 3]))",/Expected number/],
    ["badfold","(fn f [x y] (+ x y)) (print (reduce f false [2]))",/Expected number/],
    ["wrongsize","(fn f [a b] a) (print (map f [1]))",/Wrong argument count/],
    ["wrongcallback","(fn f [x] x) (fn g [op] (reduce op 1 [2])) (g f)",/Wrong argument count/],
    ["ordercallback","(fn f [x] (print x) x) (fn g [op] (op (f 1) (f 2))) (g 7)",/1\n2\n.*Expected a function/],
    ["badupdate","(print (assoc [1 2] :a 2))",/Expected assoc map/],
    ["badfirst","(print (first nil))",/Expected vector or list/],
    ["badcount","(print (count nil))",/Expected a collection/],
    ["badread","(print (get nil :a))",/Expected a small integer/],
    ["badmap","(fn f [op] (map op [1 2])) (f 0)",/Expected a function/],
    ["badplus","(fn f [op] (reduce op 0 [1 2 nil])) (f +)",/Expected number/],
    ["infinite","(print (sum [1e308 1e308]))",/Non-finite number/],
    ["overflow","(fn multiply [x] (* x 10)) (print (multiply 1e308))",/Non-finite number/],
    ["literaloverflow","(print 1e309)",/Non-finite number/],
    ["badcomparison",'(print (< "a" 1e99))',/Expected number/],
    ["badremainder",'(print (% "a" 1))',/Expected number/],
    ["effect",'(print (get {:a 1 :b (fail "must run")} :a))',/must run/]
  ])exercise(key,source,pattern,true);
} finally {
  const actual=fs.realpathSync(dir);
  if(path.dirname(actual)===home && path.basename(actual).startsWith("eva-diff-"))
    fs.rmSync(actual,{recursive:true});
}
