"use strict";
// node tests/aot/discovery-chain.cjs <compiler>
// Two delay cells and a meter. Moving the limiter between cells leaves
// the public totals unchanged here, but changes the state at the cut
// after a large reading. Neither the training data nor the bank specifies
// a route. The test independently enumerates all 36 possible wirings.
const {area,assert,compiler,fs,path,run} = require("./workspace.cjs");
const native=process.platform==="win32"?"windows":"linux";
const json=JSON.stringify;
function literal(x) {
  if (x===null) return "nil";
  if (Array.isArray(x)) return "["+x.map(literal).join(" ")+"]";
  if (typeof x==="object") return "{"+Object.entries(x).map(([k,v])=>":"+k+" "+literal(v)).join(" ")+"}";
  return json(x);
}
const batch=(s,i)=>[{value:i,id:"unit-"+(s+i)},{id:"audit-"+(s+i),value:s}];
const examples=[[1,2],[2,7],[5,3],[8,6],[11,5],[3,8],[12,2],[4,1]];
const bank=["meter","limiter","delay"];
const worlds=[
  {bank}, {bank,late:true}, {bank,swapped:true}, {bank:["delay","meter","limiter"]}
];
const held=[8,9,4,6,12,2];
const duplicate=[-5,1,1,1]; // Attempt to issue the pre-cut receipt twice.
function unit(name,s,i) {
  switch(name) {
    case "limiter": return [i,Math.min(5,s),[]];
    case "delay": return [i,s,[]];
    case "meter": return [s+i,i,batch(s,i)];
    default: throw Error("Unknown component "+name);
  }
}
function train(name) {
  const vector=name==="delay";
  const rows=examples.map(([s,i])=>{
    const [next,reply,events]=unit(name,s,i);
    return [vector?[s]:s,i,vector?[next]:next,reply,events];
  });
  const method=vector?"sy/assemble":"sy/fit",args=vector?"10000 0 []":"10000";
  return "(def "+name+" (get ("+method+" :numeric "+literal(rows)+" "+args+") :program))";
}
const setup='(import "std/synthesis" :as sy)\n'+bank.map(train).join("\n")+`
; The old system has no reference to the learned programs. Its mirror
; is perfectly correlated on natural histories but has no causal role.
(fn plant [late swapped]
  (lambda [s i]
    (let [source (if swapped :rear :front) target (if swapped :front :rear)
          x (get s source) y (get s target)
          latch (if (and (not late) (> x 5)) 5 x)
          charge (if (and late (> y 5)) 5 y)
          total (get s :sum) updated (+ total charge)]
      {:state (assoc s source i target latch :sum updated
                    :mirror latch :noise (+ 1 (get s :noise)))
       :reply charge
       :effects [{:value charge :id (str "unit-" updated)}
                 {:id (str "audit-" updated) :value total}]})))
(fn face [s] (get s :sum))
(fn other [swapped]
  (if swapped {:sum 100 :front 4 :rear 2 :mirror 4 :noise 32}
              {:sum 100 :front 2 :rear 4 :mirror 4 :noise 32}))
`;
function plan(name,opts) {
  const {late=false,swapped=false,active=true,limit=32,search=200000,verify=1000}=opts;
  return `
(fn ${name} []
  (let [plan (evolution
               (initial {:sum 97 :front 3 :rear 3 :mirror 3 :noise 31})
               (current :v1 (plant ${late} ${swapped}) face)
               (rebuild :v2 :numeric [] ${search}) (discover ${limit})
               (compose [${(opts.bank||bank).join(" ")}]) ${active?"(intervene [s] true)":""}
               (scenarios [(other ${swapped})])
               (inputs [1 8]) (depth 3) (budget ${verify})
               (preserve :face [x y] (= x y))
               (handoff :chain [s] true))]
    (evolve-step (evolve-start plan) 2)))
`;
}
const exercise=`
(fn history [s xs]
  (if (empty? xs) []
    (let [r (evolve-step s (first xs)) next (get r :session)]
      (cons [(get r :status) (get (get r :witness {}) :kind)
             (get r :reply) (get r :effects) (= s next)]
            (history next (slice xs 1))))))
(fn raw [advance view w xs]
  (if (empty? xs) []
    (let [r (advance w (first xs)) next (get r :state)]
      (cons [(get next 1) (view next) (get r :reply) (get r :effects)]
            (raw advance view next (slice xs 1))))))
(def future ${literal(held)})
(def collision ${literal(duplicate)})
`;
function trainer() {
  return setup+exercise+`
(fn identity-of [pair]
  (let [u (get pair 1)]
    [(first pair) (cond (= u meter) :meter (= u limiter) :limiter (= u delay) :delay
                        :else (fail "Untrained stage"))]))
(fn review [start]
  (let [warm (start) old (get warm :session) r (evolve-rebuild old)
        d (get r :decision) p (get r :program) live (get r :session)]
    (if (not (= (get r :status) :committed)) (fail (json (get d :witness))) nil)
    (let [frame (evolve-save live) w (get d :migrated) api (sy/bind p)]
      (print (json
        {:cut [(get warm :reply) (get warm :effects) (get r :effects) (get d :status)
               (get frame :status) (get frame :version) (get frame :revision) (get frame :effects)]
         :metadata [(slice p 0 5) (get w 1) (sy/accepts? p w) (sy/view w)
                    (= (get d :modules) (sy/describe p))]
         :stages (map identity-of (get p 5)) :order (get d :order) :modules (get d :modules)
         :probes (get d :probes) :experiments (get d :experiments) :hidden (get d :hidden)
         :evidence (get d :evidence) :refinements (get d :refinements)
         :planning (get d :planning) :searched (get d :searched) :examined (get d :examined)
         :claims [(get (evolve-commit (get (start) :session) d) :status)
                  (get (evolve-commit old (assoc d :order [])) :status)]
         :raw (raw (get api :advance) (get api :view) w future)
         :live (history live future) :retry (history live collision)
         :frame (base64 (get frame :bytes)) :source (sy/source p)})))))
(print (json [(sy/step limiter 17 9) (sy/step delay [17] 9) (sy/step meter 17 9)]))
`+worlds.map((opts,i)=>plan("cut-"+i,opts)+"(review cut-"+i+")\n").join("");
}

function cut(opts,scenario=0) {
  return opts.swapped?[100,3+scenario,2]:[100,2,3+scenario];
}
function blackBox(opts,prior,input) {
  const from=opts.swapped?2:1,to=3-from;
  const charge=opts.late?Math.min(prior[to],5):prior[to];
  const next=prior.slice();
  next[0]+=charge;
  next[to]=opts.late?prior[from]:Math.min(prior[from],5);
  next[from]=input;
  return {next,reply:charge,effects:batch(prior[0],charge)};
}
function replay(opts,probe) {
  let prior=cut(opts,probe.scenario),row;
  if (probe.intervention) {
    const [k,delta]=probe.intervention;
    assert(["front","rear","mirror","noise"].includes(k)&&Math.abs(delta)===1);
    if (k==="front"||k==="rear") prior[k==="front"?1:2]+=delta;
  }
  for(const i of probe.history) {
    const r=blackBox(opts,prior,i);
    row={prior,i,result:r};
    prior=r.next;
  }
  return row;
}
function expected(opts,inputs) {
  const sent=new Set(batch(97,3).map(e=>e.id)),live=[],raw=[];
  let state=cut(opts);
  for(const x of inputs) {
    const {next,reply,effects}=blackBox(opts,state,x);
    raw.push([next,next[0],reply,effects]);
    if (effects.some(e=>sent.has(e.id))) live.push(["invalid","duplicate-effect",null,[],true]);
    else {
      effects.forEach(e=>sent.add(e.id));
      live.push([null,null,reply,effects,false]);
      state=next;
    }
  }
  return {live,raw};
}
function permutations(xs) {
  if (!xs.length) return [[]];
  return xs.flatMap(x=>permutations(xs.filter(y=>y!==x)).map(t=>[x,...t]));
}
const routes=permutations(bank).flatMap(order=>
  permutations([0,1,2]).map(cols=>order.map((name,i)=>[[cols[i]],name])));
function predict(route,{prior,i}) {
  const next=[],effects=[];
  let reply=i;
  for(const [[k],name] of route) {
    const [state,out,es]=unit(name,prior[k],reply);
    next[k]=state;
    reply=out;
    effects.push(...es);
  }
  return {next,reply,effects};
}
function review(opts,r) {
  assert.deepEqual(r.cut,[3,batch(97,3),[],"ready","saved","v2",2,[]]);
  assert.deepEqual(r.hidden,["front","rear"]);
  assert.deepEqual(r.metadata,[["pipeline-v1","numeric",0,r.hidden,0],cut(opts),true,100,true]);
  assert.deepEqual(r.claims,["stale","stale"]);
  assert.equal(r.experiments,r.probes.length);
  assert(r.experiments<=32 && r.planning>0 && r.searched>r.planning && r.searched<=200000);
  assert.equal(r.examined,2*(2+4+8)); // both starts, all histories of lengths 1..3
  assert.deepEqual(r.refinements,[]);
  assert(r.probes.some(t=>t.reason==="separate" && t.intervention));
  assert(r.probes.some(t=>t.reason==="wire"));
  const rows=r.probes.map(t=>replay(opts,t));
  const upstream=opts.swapped?"rear":"front",downstream=opts.swapped?"front":"rear";
  assert.equal(r.evidence.length,2);
  for(const e of r.evidence) {
    const a=rows[e.left],b=rows[e.right],k=e.field==="front"?1:2;
    assert.equal(a.i,b.i);
    assert.equal(a.prior[0],b.prior[0]);
    assert.equal(a.prior[3-k],b.prior[3-k]);
    assert.notEqual(a.prior[k],b.prior[k]);
    if(e.field===upstream) {
      assert.equal(e.kind,"successor");
      assert.deepEqual(e.predicts,[downstream]);
      assert.equal(a.result.next[0],b.result.next[0]);
      assert.notEqual(a.result.next[3-k],b.result.next[3-k]);
    } else {
      assert.equal(e.kind,"projection");
      assert.notEqual(a.result.next[0],b.result.next[0]);
    }
  }
  let choices=routes;
  for(const [j,row] of rows.entries()) {
    const t=r.probes[j];
    if(t.reason==="wire") {
      const render=path=>path.map(([idx,cols])=>[cols,opts.bank[idx]]);
      const left=render(t.wirings.first),right=render(t.wirings.second);
      for(const path of [left,right]) assert(choices.some(c=>json(c)===json(path)));
      assert.notDeepEqual(predict(left,row),predict(right,row));
    }
    choices=choices.filter(path=>json(predict(path,row))===json(row.result));
  }
  assert.deepEqual(choices,[r.stages]);
  assert.deepEqual(r.stages.map(x=>x[1]),r.order.map(j=>opts.bank[j]));
  assert.deepEqual(r.modules,r.stages.map(([state],stage)=>({stage,state,from:stage===0?"input":stage-1})));
  const wanted=expected(opts,held);
  assert.equal(json(r.live),json(wanted.live));
  assert.equal(json(r.raw),json(wanted.raw));
  assert.equal(json(r.retry),json(expected(opts,duplicate).live));
  const bytes=Buffer.from(r.frame,"base64");
  assert.equal(bytes.subarray(0,4).toString(),"EVS1");
  for(const word of ["mirror","noise","plant","std/synthesis","(import "]) {
    assert(!bytes.includes(word) && !r.source.includes(word),"old implementation leaked: "+word);
  }
}
function receiver(results) {
  const frame=r=>"(bytes "+[...Buffer.from(r.frame,"base64")].join(" ")+")";
  const files=results.map((_,j)=>'(import "./r'+j+'.eva" :as r'+j+')');
  return files.join("\n")+exercise+`
(def frames [${results.map(frame).join("\n")}])
(fn resume [advance view accepts wrap i yours foreign initial]
  (let [target (evolution (current :v2 advance view) (handoff :chain [s] (accepts s)))
        ok (evolve-resume target (get frames yours)) bad (evolve-resume target (get frames foreign))
        session (get ok :session)]
    (print (json [[(get ok :status) (get ok :revision) (get ok :effects)
                   (get bad :status) (get bad :reason) (get bad :session) (get bad :effects)]
                  (= (get (evolve-save session) :bytes) (get frames i))
                  (raw advance view (wrap initial) future) (history session future)
                  (history session collision)]))))
`+worlds.map((opts,i)=>{
    const api=["advance","view","accepts?","wrap"].map(method=>"r"+i+"/"+method);
    // The first and last programs are identical despite bank permutation.
    const own=[3,1,2,0][i],foreign=[1,0,0,2][i];
    return "(resume "+api.join(" ")+" "+i+" "+own+" "+foreign+" "+literal(cut(opts))+")";
  }).join("\n");
}

function limits(r) {
  const limit=r.experiments;
  return [
    // With one or two probes both hidden cells are missing. At five
    // probes only one is known. None is an invalid component layout.
    ...[0,1,2,5].map(limit=>({opts:{limit},status:"unknown",kind:"probe-budget"})),
    {opts:{active:false},status:"ambiguous",kind:"indistinguishable-fields"},
    {opts:{limit:limit-1},status:"ambiguous",kind:"wiring"},
    {opts:{limit,search:r.searched-1},status:"unknown",kind:"search-budget"},
    {opts:{limit,verify:r.examined-1},status:"unknown",kind:"budget"},
    {opts:{bank:["meter","delay","delay"]},status:"conflict",kind:"no-wiring"},
    {opts:{limit,search:r.searched,verify:r.examined},status:"committed",kind:null}
  ];
}
function challenges(cases) {
  return setup+exercise+`
(fn challenge [start]
  (let [s (get (start) :session) r (evolve-rebuild s) d (get r :decision)
        w (get d :witness) next (get r :session)]
    (print (json [(get r :status) (if w (get w :kind) nil) (get r :effects)
                  (= s next) (= nil (get r :program)) (get d :experiments)
                  (get d :searched) (get d :examined) (get d :refinements)
                  (history next future)]))))
`+cases.map(({opts},j)=>plan("trial-"+j,opts)+"(challenge trial-"+j+")\n").join("");
}
function guest(file) {
  const chunks=[];
  const vm=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)),{eva:{
    write(at,n) {chunks.push(Buffer.from(new Uint8Array(vm.exports.memory.buffer,at,n)));return n;},
    stop(code) {throw Error("Wasm exit "+code+": "+Buffer.concat(chunks).toString().slice(-240));}
  }});
  assert.equal(vm.exports.main(),0);
  return Buffer.concat(chunks).toString();
}
function main(w) {
  const opts={cwd:w.dir,env:{...process.env,TMP:w.dir,TEMP:w.dir,TMPDIR:w.dir}};
  function pair(tag,text,cold=false) {
    const src=cold?w.src(tag+".eva"):w.file(tag+".eva");
    fs.writeFileSync(src,text,{flag:"wx"});
    const image=w.file(tag+(native==="linux"?".elf":".exe")),wasm=w.file(tag+".wasm");
    run(compiler,["build","--"+native,src,"-o",image],0,opts);
    run(compiler,["build","--wasm",src,"-o",wasm],0,opts);
    if (native==="linux") fs.chmodSync(image,0o700);
    const a=run(image,[],0,opts).trim().split(/\r?\n/),b=guest(wasm).trim().split(/\r?\n/);
    assert.equal(a.length,b.length);
    return a.map((s,j)=>{
      assert.equal(s,b[j],tag+" row "+j+" host and Wasm differ");
      return JSON.parse(s);
    });
  }
  const [learned,...results]=pair("train",trainer());
  assert.deepEqual(learned,[{state:9,reply:5,effects:[]},{state:[9],reply:17,effects:[]},
                            {state:26,reply:9,effects:batch(17,9)}]);
  assert.equal(results.length,worlds.length);
  for(const [j,r] of results.entries()) {
    review(worlds[j],r);
    w.write("r"+j+".eva",r.source);
  }
  const [early,late,swapped,reordered]=results;
  assert.deepEqual(early.live,late.live);
  assert.deepEqual(early.metadata,late.metadata);
  assert.notDeepEqual(early.raw,late.raw);
  assert.notDeepEqual(early.order,late.order);
  assert.notDeepEqual(early.modules,swapped.modules);
  assert.equal(early.source,reordered.source);
  assert.equal(early.frame,reordered.frame);
  const cold=pair("cold",receiver(results),true);
  assert.equal(cold.length,worlds.length);
  cold.forEach((actual,j)=>{
    const {raw,live,retry}=results[j];
    assert.equal(json(actual),json([["resumed",2,[],"invalid","state",null,[]],true,raw,live,retry]));
  });
  const cases=limits(early),outcomes=pair("boundaries",challenges(cases));
  assert.equal(outcomes.length,cases.length);
  for(const [j,{opts,status,kind}] of cases.entries()) {
    const [actual,reason,effects,same,noProgram,probes,search,checked,refs,trace]=outcomes[j];
    const blocked=status!=="committed";
    assert.deepEqual([actual,reason,effects,same,noProgram],[status,kind,[],blocked,blocked],json(opts));
    assert.equal(json(trace),json(early.live));
    assert(probes<=(opts.limit??32) && search<=(opts.search??200000) && checked<=(opts.verify??1000));
    if (kind==="probe-budget") assert.equal(probes,opts.limit);
    if (kind==="search-budget") assert.equal(search,opts.search);
    if (kind==="budget") assert.equal(checked,opts.verify);
    if (kind==="no-wiring") {
      assert.equal(refs[0].kind,"successor");
      assert.deepEqual(refs[0].history,[8,1]);
    }
  }
  return {ok:true,worlds:worlds.length,units:bank.length,wirings:routes.length,
          probes:results.map(x=>x.experiments),searched:results.map(x=>x.searched),
          checked:results.map(x=>x.examined),boundaries:outcomes.length,targets:[native,"wasm"]};
}
const w=area("discovery-chain"),stamp=fs.lstatSync(w.dir,{bigint:true});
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
