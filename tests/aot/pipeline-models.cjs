"use strict";
// node tests/aot/pipeline-models.cjs <compiler>
// One independent JS interpreter, then exhaustive permutations of component
// instances and old-state columns. No calls to private planner functions.
const {area,assert,compiler,fs,path,run} = require("./workspace.cjs");
const native=process.platform==="win32"?"windows":"linux";
const indices=n=>Array.from({length:n},(_,j)=>j);
const small=n=>Number.isInteger(n) && n>=-536870912 && n<=536870911;
const json=JSON.stringify;
const text=':state x1 (get s 0) "quoted" \\ 🙂';
function literal(x) {
  if (x===null) return "nil";
  if (Array.isArray(x)) return "["+x.map(literal).join(" ")+"]";
  if (typeof x==="object") return "{"+Object.entries(x).map(([k,v])=>":"+k+" "+literal(v)).join(" ")+"}";
  return json(x);
}
function permutations(xs) {
  if (!xs.length) return [[]];
  return xs.flatMap((x,i)=>permutations(xs.filter((_,j)=>j!==i)).map(t=>[x,...t]));
}

// [projection width (zero is scalar), state update, reply, event count,
// optional composition]. Some stages cannot forward a numeric reply.
const units=[
  [0,"add","prior",0], [1,"sub","input",0], [0,"mul","offset",0,true],
  [2,"add","prior",1], [2,"sub","false",1], [1,"mul","nil",2,true],
  [0,"add","pair",2,true], [0,"add","text",1], [0,"add","prior",1,true],
  [1,"sub","input",1], [0,"mul","offset",1], [0,"add","prior",1],
  [1,"sub","prior",1,true], [1,"add","prior",3], [0,"sub","prior",4]
].map(([projection,op,reply,count,composite],id)=>({
  id,projection,width:projection||1,op,reply,count,composite
}));
const banks=[
  [0,1],[0,2],[2,1],[1,3],[0,5],[9,7],[9,8],[3,4],[12,6],[10,7],
  [1,1],[0,1,2],[2,3,9],[9,3,6],[1,0,4],[0,1,2,6],[0,2,2],[1,1,2],
  [3,3],[8,8],[5,6],[1,2,3,4],[8,9,10,11,12,13],[8,9,10,11,12,14]
];
function encode({id,projection,width,op,reply,count,composite}) {
  const input=j=>"[:var "+j+"]";
  const term=j=>"[:"+op+" "+input((j+1)%width)+" "+input(width)+"]";
  const answer=k=>({
    prior:input(0),input:input(k),false:"[:fixed false]",nil:"[:fixed nil]",
    pair:"[:tuple ["+input(0)+" "+input(k)+"]]",text:"[:fixed "+literal(text)+"]",
    offset:"[:add "+input(k)+" [:lit 3]]"
  })[reply];
  const fields=k=>indices(count).flatMap(j=>['[:fixed "u-'+id+'-'+j+'"]',input(k)]).join(" ");
  const order=literal(indices(count).map(j=>Boolean((id+j)%2)));
  if (composite) {
    assert.equal(width,1);
    const ports={prior:[0],input:[1],pair:[0,1],offset:[1]}[reply]||[];
    return "[:composition-v1 :numeric "+projection+" [] 0 [nil] ["+
      "[0 [0 1] ["+term(0)+"]] [:reply "+literal(ports)+" ["+answer(reply==="pair"?1:0)+"]] "+
      "[:effects "+(count?"[1]":"[]")+" [[["+fields(0)+"] "+order+"]]]]]";
  }
  const state=projection?"[:tuple ["+indices(width).map(term).join(" ")+"]]":term(0);
  return "[:synthesis-v1 :numeric "+projection+" 0 [[nil ["+state+" "+answer(width)+" "+
    fields(width)+"] "+order+"]]]";
}
function route(ids,columns) {
  let start=0;
  return ids.map(id=>{
    const end=start+units[id].width,slots=columns.slice(start,end);
    start=end;
    return [id,slots];
  });
}
function step(path,state,input) {
  const next=[],effects=[],used=new Set();
  if (!Array.isArray(state) || !state.every(small) || state.length!==path.reduce((n,[,cols])=>n+cols.length,0)) return null;
  let reply=input;
  for (const [id,slots] of path) {
    const {op,reply:kind,count}=units[id],s=slots.map(j=>state[j]),i=reply;
    if (!small(i)) return null;
    for (const [j,k] of slots.entries()) {
      const x=s[(j+1)%slots.length];
      next[k]=op==="add"?x+i:op==="sub"?x-i:x*i;
      if (!small(next[k])) return null;
    }
    reply={prior:s[0],input:i,false:false,nil:null,pair:[s[0],i],text,offset:i+3}[kind];
    if (typeof reply==="number" && !small(reply)) return null;
    for(let j=0;j<count;j++) {
      const key="u-"+id+"-"+j;
      if (used.has(key) || effects.length===8) return null;
      used.add(key);
      effects.push((id+j)%2?{value:i,id:key}:{id:key,value:i});
    }
  }
  return {state:next,reply,effects};
}
function fixtures(ids,index) {
  const n=ids.reduce((sum,id)=>sum+units[id].width,0);
  const path=route(ids,indices(n).reverse());
  const probes=[
    [indices(n).map(k=>k*3+1),2],[indices(n).map(k=>5-k*2),-2],
    [indices(n).map(k=>k+8),3],[indices(n).map(k=>k+2),1],
    [Array(n).fill(536870911),2],[Array(n).fill(0),1.5],[indices(n-1),2],[indices(n),true]
  ];
  const expected=probes.map(([s,i])=>step(path,s,i)),trials=[];
  // Keep exhaustive enumeration small. Six-stage routes still test the
  // interpreter and generated module at and above the combined event cap.
  if (n<=5) {
    const paths=new Map();
    for(const order of permutations(ids)) for(const columns of permutations(indices(n))) {
      const r=route(order,columns);
      paths.set(json(r),r); // Identical instances are interchangeable.
    }
    for(const kind of ["regular","equal","changed"]) {
      const samples=kind==="equal"?[[Array(n).fill(0),0]]:probes.slice(0,3);
      const rows=samples.map(([s,i])=>{
        const out=step(path,s,i);
        return [s,i,out?.state||Array(n).fill(0),out?.reply??null,out?.effects||[]];
      });
      if (kind==="changed") rows[0][2][0]=-127;
      const matches=[...paths.values()].filter(r=>rows.every(([s,i,state,reply,effects])=>
        json(step(r,s,i))===json({state,reply,effects})));
      trials.push({ids,n,rows,matches});
    }
  }
  return {name:"p"+index,n,path,probes,expected,trials};
}

const prelude='(import "std/synthesis" :as sy)\n'+units.map(u=>"(def u"+u.id+" "+encode(u)+")").join("\n")+"\n";
const exercise=`
(fn exercise [step wrap view accepts advance probes]
  (map (lambda [q]
    (let [s (first q) i (get q 1) w (wrap s) r (step s i) next (advance w i)]
      (if (and (if w (and (accepts w) (= (view w) s)) (not (accepts w)))
               (if r (and next (= next (assoc r :state (wrap (get r :state))))
                          (accepts (get next :state))
                          (= (json (get r :effects)) (json (get next :effects))))
                     (= next nil)))
        r (fail "inconsistent step and advance")))) probes))
`;
function producer(models) {
  return prelude+exercise+`
(fn inspect [p probes]
  (let [api (sy/bind p)
        a (exercise (get api :step) (get api :wrap) (get api :view)
                    (get api :accepts?) (get api :advance) probes)
        b (exercise (lambda [s i] (sy/step p s i)) (lambda [s] (sy/wrap p s)) sy/view
                    (lambda [w] (sy/accepts? p w)) (lambda [w i] (sy/advance p w i)) probes)]
    (if (= (json a) (json b)) (print (json [(sy/source p) a])) (fail "binding mismatch"))))
`+models.map(({n,path,probes})=>{
    const stages=path.map(([id,slots])=>"["+literal(slots)+" u"+id+"]").join(" ");
    return "(inspect [:pipeline-v1 :numeric "+n+" [] 0 ["+stages+"]] "+literal(probes)+")";
  }).join("\n");
}
function consumer(models) {
  return models.map(({name})=>'(import "./'+name+'.eva" :as '+name+')').join("\n")+exercise+
    models.map(({name,probes})=>{
      const api=["step","wrap","view","accepts?","advance"].map(method=>name+"/"+method).join(" ");
      return "(print (json (exercise "+api+" "+literal(probes)+")))";
    }).join("\n");
}
function searches(trials) {
  return prelude+`
(fn search-bank [bank rows visible]
  (let [a (sy/link bank rows 100000 visible []) n (get a :examined)
        exact (sy/link bank rows n visible [])
        short (sy/link bank rows (- n 1) visible [])]
    (print (json [(get a :status) (get a :reason) n (= a exact) (get short :status)
                  (get short :reason) (get short :examined) (get a :order)
                  (get a :modules) (get a :witness) (sy/program? (get a :program))
                  (get short :program)]))))
; Charge repeated observations at each surviving prefix. A final replay
; checks the unique route independently of this search allowance.
(def keep [:synthesis-v1 :numeric 0 0 [[nil [[:var 0] [:fixed nil]] []]]])
(def one [[8 1] 6 [8 7] nil []])
(print (json (map (lambda [rows] (get (sy/link [u0 keep] rows 100 2 []) :examined))
                  [[one] [one one] [one one one]])))
`+trials.map(({ids,rows,n})=>"(search-bank ["+ids.map(id=>"u"+id).join(" ")+"] "+literal(rows)+" "+n+")").join("\n");
}
function judge(trial,result) {
  const {ids,matches}=trial;
  const [status,reason,n,exact,short,why,spent,order,modules,witness,valid,incomplete]=result;
  assert.equal(status,matches.length===0?"conflict":matches.length===1?"ready":"ambiguous");
  assert(n>0 && n<=100000 && exact);
  assert.deepEqual([short,why,spent,incomplete],["unknown","budget",n-1,null]);
  assert.equal(valid,status==="ready");
  const normalize=path=>{
    assert.deepEqual(path.map(pair=>pair[0]).sort(),indices(ids.length));
    return path.map(([j,cols])=>[ids[j],cols]);
  };
  if (status==="ready") {
    assert.deepEqual(normalize(order.map((j,k)=>[j,modules[k].state])),matches[0]);
    assert.deepEqual(modules,matches[0].map(([,state],stage)=>({stage,state,from:stage===0?"input":stage-1})));
  } else if (status==="ambiguous") {
    assert.equal(reason,"wiring");
    const choices=[witness.first,witness.second].map(normalize);
    assert.notDeepEqual(choices[0],choices[1]);
    for(const path of choices) assert(matches.some(r=>json(path)===json(r)));
  } else assert.equal(reason,"no-wiring");
  return status;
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
  function pair(tag,entry) {
    const image=w.file(tag+(native==="linux"?".elf":".exe")),wasm=w.file(tag+".wasm");
    run(compiler,["build","--"+native,entry,"-o",image],0,opts);
    run(compiler,["build","--wasm",entry,"-o",wasm],0,opts);
    if (native==="linux") fs.chmodSync(image,0o700);
    const a=run(image,[],0,opts).trim().split(/\r?\n/),b=guest(wasm).trim().split(/\r?\n/);
    assert.equal(a.length,b.length);
    return a.map((s,j)=>{
      assert.equal(s,b[j],tag+" row "+j+" host and Wasm differ");
      return JSON.parse(s);
    });
  }
  const models=banks.map(fixtures),trials=models.flatMap(m=>m.trials),counts={};
  const first=w.file("train.eva"),last=w.file("link.eva");
  fs.writeFileSync(first,producer(models),{flag:"wx"});
  const out=pair("train",first);
  assert.equal(out.length,models.length);
  out.forEach(([source,items],j)=>{
    assert.equal(json(items),json(models[j].expected),"interpreted "+j);
    assert(!source.includes("(import "));
    w.write(models[j].name+".eva",source);
  });
  w.write("cold.eva",consumer(models));
  const cold=pair("cold",w.src("cold.eva"));
  assert.equal(cold.length,models.length);
  cold.forEach((items,j)=>assert.equal(json(items),json(models[j].expected),"standalone "+j));
  fs.writeFileSync(last,searches(trials),{flag:"wx"});
  const [cost,...results]=pair("link",last);
  assert.deepEqual(cost,[5,7,9]);
  assert.equal(results.length,trials.length);
  results.forEach((result,j)=>{
    try {
      const status=judge(trials[j],result);
      counts[status]=(counts[status]||0)+1;
    } catch (e) {e.message="wiring "+j+" "+e.message;throw e;}
  });
  return {ok:true,models:models.length,probes:models.reduce((n,m)=>n+m.probes.length,0),
          trials:trials.length,counts,targets:[native,"wasm"]};
}
const w=area("pipeline-models"),stamp=fs.lstatSync(w.dir,{bigint:true});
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
