"use strict";
// node tests/aot/goal-learn.cjs <compiler>
// The JS oracle only sees the constraints. The Eva learner only receives
// counterexamples. A fresh second build imports just the emitted functions.
const {area,assert,compiler,copyFixture,fs,path,root,run}=require("./workspace.cjs");
const target=process.platform==="win32"?"windows":"linux";
const list=n=>Array.from({length:n},(_,i)=>i);
const grid=(...sizes)=>sizes.reduce((a,n)=>a.flatMap(v=>list(n).map(k=>[...v,k])),[[]]);
const literal=x=>x===null?"nil":Array.isArray(x)?"["+x.map(literal).join(" ")+"]":JSON.stringify(x);
const small=n=>Number.isInteger(n)&&n>=-536870912&&n<=536870911;

function optimum([a,b,c],tie) {
  const weighted=c!==undefined;
  const choices=grid(a+1,b+1).filter(([x,y])=>weighted?2*x+y<=c:x+y<=4);
  const loss=([x,y])=>weighted?-5*x-3*y:(a-x)**2+(b-y)**2;
  choices.sort((p,q)=>loss(p)-loss(q)||tie*(p[0]-q[0]));
  return choices[0];
}
const fair=op=>"(inputs [a 0 4] [b 0 4]) (outputs [x 0 4] [y 0 4])\n"+
  "  (require :left (<= x a)) (require :right (<= y b)) (require :total (<= (+ x y) 4))\n"+
  "  (minimize (+ (* (- a x) (- a x)) (* (- b y) (- b y)))) ("+op+" x)";
const specs=[
  {id:"Low",goal:fair("minimize"),points:grid(5,5),probe:[2,3],outputs:25,answer:v=>optimum(v,1)},
  {id:"High",goal:fair("maximize"),points:grid(5,5),probe:[2,3],outputs:25,answer:v=>optimum(v,-1),old:"Low"},
  {id:"Weight",points:grid(3,3,5),probe:[2,1,2],outputs:9,answer:v=>optimum(v,0),
    goal:"(inputs [a 0 2] [b 0 2] [space 0 4]) (outputs [x 0 2] [y 0 2])\n"+
         "  (require :left (<= x a)) (require :right (<= y b))\n"+
         "  (require :area (<= (+ (* 2 x) y) space)) (maximize (+ (* 5 x) (* 3 y)))"},
  {id:"Zones",points:grid(9,9),probe:[7,4],outputs:6,answer:([a,b])=>[a<4?0:b<6?3:5],
    goal:"(inputs [a 0 8] [b 0 8]) (outputs [n 0 5])\n"+
         "  (require :region (= n (if (< a 4) 0 (if (< b 6) 3 5))))"},
  {id:"Slope",points:grid(9,9),probe:[0,8],outputs:15,answer:([a,b])=>[Math.floor((2*a-3*b+9)/3)],
    goal:"(inputs [a 0 8] [b 0 8]) (outputs [n -5 9])\n"+
         "  (require :upper (<= (* 3 n) (+ (- (* 2 a) (* 3 b)) 9))) (maximize n)"}
];
// The residual depends on the other output. Its position in the public
// tuple must not require the user to manually rearrange the goal.
const weight=specs.find(f=>f.id==="Weight");
specs.push({...weight,id:"Reversed",answer:v=>weight.answer(v).reverse(),
  goal:weight.goal.replace("[x 0 2] [y 0 2]","[y 0 2] [x 0 2]")});
const outside=[null,[],false,[null,1],[0,0,0,0],[0.25,1],[-1,0],[0,9],[1,2,5]];
const arithmetic=
// Overflow in an unselected arm is harmless. Overflow in a comparison
// or one output invalidates the complete vector.
  "[:goal-fn-v1 2 [[:floor-div [:var 0] 3] "+
  "[:if-le [:add [:var 0] [:var 1]] [:lit 0] [:lit 9] [:mul [:var 0] [:var 0]]]]]";
const edges=[[-536870912,0],[-536870912,-1],[536870911,1],[0,0],[-4,5],[-1,0],[1,-1],
  [23170,1],[23171,1],[536870911,0],[536870912,0],[0,0.5],[true,0],[1],null];
function boundary(v) {
  if (!Array.isArray(v)||v.length!==2||!v.every(small)) return null;
  const [a,b]=v, n=a+b;
  if (!small(n)) return null;
  const value=n<=0?9:a*a;
  return small(value)?[Math.floor(a/3),value]:null;
}
// This independent driver varies both the initial counterexample and the
// batch order. Only the selected feedback reaches fit. A proposal must
// pass every unobserved point too, with one budget across all rounds.
const loop=`
(fn feed [all known prior cost rounds batch]
  (let [r (learn/fit known (- 500000 cost) prior) p (get r :program)
        spent (+ cost (get r :examined))]
    (if (or (not p) (> spent 500000) (> rounds 32)) (fail (json r))
      (let [bad (filter (lambda [row] (not (= (get row 1) (learn/evaluate p (first row))))) all)]
        (if (empty? bad)
          [spent rounds (count known)]
          (let [extra (if (= batch 1) [(first bad)]
                        (seq/concat [(slice bad 0 batch) (slice (seq/reverse bad) 0 batch)]))]
            (feed all (seq/unique (seq/concat [known extra])) p spent (+ rounds 1) batch)))))))
(fn orders [data]
  [(feed data [(first data)] nil 0 1 1)
   (let [back (seq/reverse data)] (feed back [(first back)] nil 0 1 3))])
(fn big [i]
  (let [base (reduce (lambda [e n] [:floor-div e 536870911]) [:var i] (seq/indices 6))]
    (reduce (lambda [e n] [:max e e]) base (seq/indices 3))))
(def largest [:goal-fn-v1 8 (map big (seq/indices 8))])
(def domains (map (lambda [i] [-1 0]) (seq/indices 8)))
(def wrapped [:goal-v1 domains domains [] largest])
`;
function trainer(lib) {
  const lines=['(import "std/goal" :as g)','(import "std/collections" :as seq)',
    '(import "'+lib+'" :as learn)'];
  for (const f of specs) {
    const old=f.old?"p"+f.old:"nil";
    lines.push("(goal "+f.id+" "+f.goal+" (budget 500000))",
      "(def r"+f.id+" (g/maintain "+f.id+" "+old+" "+literal(f.probe)+"))",
      "(def p"+f.id+" (get r"+f.id+" :program))");
  }
  const tests=specs.map(f=>"(report "+f.id+" r"+f.id+" "+literal(f.points.concat(outside))+")");
  const reorder=specs.slice(-1).concat(weight).map(f=>
    "(orders "+literal(f.points.map(v=>[v,f.answer(v)]))+")");
  lines.push(loop,
    "(fn report [plan r probes]",
    "  (let [p (get r :program) raw (get p 4)]",
    '    (if (not p) (fail (json r))',
    "      [(get r :action) (get r :decision) (get r :examples) (get r :searched) (get r :evaluated)",
    "       (map (lambda [q] (g/decide p q)) probes)",
    "       (learn/source raw) (g/checked-source plan p)])))",
    "(def kept (g/maintain Low pLow [2 3]))",
    "(def exhausted (g/maintain (seq/concat [(slice High 0 6) [0] (slice High 7)]) pLow [2 3]))",
    "(def refused (g/maintain High pHigh [5 0]))",
    "(def edge "+arithmetic+")",
    "(fn halt [r] [(get r :status) (get r :program) (get r :action) (get r :decision)])",
    "(print (json [["+tests.join("\n")+"]",
    "  [(get kept :action) (get kept :searched) (= (get kept :program) pLow)",
    "   (g/checked-source High pLow) (halt exhausted) (halt refused)]",
    "  (learn/source edge) (map (lambda [q] (learn/evaluate edge q)) "+literal(edges)+")",
    "  ["+reorder.join(" ")+"] (learn/source largest) (= wrapped (g/restore (g/source wrapped)))]))");
  return lines.join("\n");
}
function wasm(file) {
  const parts=[];
  const vm=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)),{eva:{
    write(at,n){parts.push(Buffer.from(new Uint8Array(vm.exports.memory.buffer,at,n)));return n;},
    stop(code){throw Error("Wasm "+code+" "+Buffer.concat(parts).toString().slice(-500));}
  }});
  assert.equal(vm.exports.main(),0);
  return Buffer.concat(parts).toString();
}
function main(w) {
  const opts={cwd:w.dir,env:{...process.env,TMP:w.dir,TEMP:w.dir,TMPDIR:w.dir}};
  function pair(tag,entry) {
    const image=w.file(tag+(target==="windows"?".exe":".elf")),guest=w.file(tag+".wasm");
    run(compiler,["build","--"+target,entry,"-o",image],0,opts);
    run(compiler,["build","--wasm",entry,"-o",guest],0,opts);
    if(target==="linux") fs.chmodSync(image,0o700);
    const a=run(image,[],0,opts).trim(),b=wasm(guest).trim();
    assert.equal(a,b,tag+" native/Wasm outputs");
    return a;
  }
  assert.equal(pair("bounds",path.join(__dirname,"goal-learn.eva")),"Goal learner checks passed");
  let lib=path.relative(w.dir,path.join(root,"stdlib/goal/learn.eva"));
  if(path.isAbsolute(lib)) {
    for(const name of ["goal","synthesis"]) copyFixture(path.join(root,"stdlib",name),w.file("lib",name));
    lib="./lib/goal/learn.eva";
  }
  const entry=w.file("train.eva");
  fs.writeFileSync(entry,trainer(lib.split(path.sep).join("/")),{flag:"wx"});
  const [rows,control,edge,predictions,batches,large,restored]=JSON.parse(pair("train",entry));
  assert.deepEqual(control,["kept",0,true,null,["unknown",null,null,null],["invalid",null,null,null]]);
  assert.deepEqual(predictions,edges.map(boundary));
  assert.equal(restored,true);
  assert.equal(batches.flat().length,4);
  for(const [cost,rounds,seen] of batches.flat())
    assert(cost>0&&cost<=500000&&rounds>1&&rounds<=32&&seen<weight.points.length);
  const imports=[],checks=[],expected=[];
  function deploy(name,src,api,inputs,answers) {
    assert.equal(typeof src,"string");
    assert.doesNotMatch(src,/\(import\b/);
    assert.match(src,/\(fn predict \[xs\]/);
    if(api==="predict") {
      for(const form of src.split("\n").filter(x=>x.startsWith("("))) {
        assert.match(form,/^\(fn (learn-[a-z?-]+|predict) \[/);
      }
      src+="\n(export predict)\n";
    }
    w.write(name+".eva",src);
    imports.push('(import "./'+name+'.eva" :as '+name+')');
    checks.push("(map "+name+"/"+api+" "+literal(inputs)+")");
    expected.push(answers);
  }
  let examples=0,points=0,pairs=0;
  assert.equal(rows.length,specs.length);
  for(const [i,f] of specs.entries()) {
    const [action,answer,seen,cost,work,actual,raw,src]=rows[i];
    const answers=f.points.map(f.answer),all=answers.concat(outside.map(()=>null));
    assert.equal(action,f.old?"repaired":"created");
    assert.deepEqual(answer,f.answer(f.probe));
    assert.equal(work,f.points.length*f.outputs);
    assert(seen>0&&seen<f.points.length&&cost>0&&cost<=500000);
    assert.deepEqual(actual,all,f.id+" integer oracle");
    assert(src.includes(raw));
    assert((raw.match(/\(if learn-test /g)||[]).length<=2*answer.length);
    deploy("raw"+i,raw,"predict",f.points,answers);
    deploy("unit"+i,src,"decide",f.points.concat(outside),all);
    points+=f.points.length;
    pairs+=work;
    examples+=seen;
  }
  deploy("arithmetic",edge,"predict",edges,edges.map(boundary));
  const wide=list(128).map(i=>list(8).map(j=>((i+j)%2?-1:1)*(1+i*100+j)));
  wide.push(Array(8).fill(-536870912),Array(8).fill(536870911));
  deploy("large",large,"predict",wide,wide.map(v=>v.map(x=>x<0?-1:0)));
  w.write("cold.eva",imports.join("\n")+"\n(print (json ["+checks.join("\n")+"]))\n");
  assert.deepEqual(JSON.parse(pair("cold",w.src("cold.eva"))),expected,"standalone replay");
  return {ok:true,goals:specs.length,points,pairs,examples,feedbackOrders:batches.flat().length,
          expandedBytes:Buffer.byteLength(large),receivers:checks.length,
          replayed:expected.reduce((n,x)=>n+x.length,0),targets:[target,"wasm"]};
}
const w=area("goal-learn"),stamp=fs.lstatSync(w.dir,{bigint:true});
let result;
try { result=main(w); }
finally {
  const actual=fs.lstatSync(w.dir,{bigint:true});
  assert.equal(fs.realpathSync.native(w.dir),w.dir);
  assert.equal(path.dirname(w.dir),fs.realpathSync.native(require("node:os").tmpdir()));
  assert(actual.isDirectory()&&stamp.dev===actual.dev&&stamp.ino===actual.ino);
  w.clean();
}
console.log(JSON.stringify(result));
