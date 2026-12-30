"use strict";
// node tests/aot/discovery-models.cjs <compiler>
// Produce observations through the public language only. The checker uses
// no runtime tables, field masks from the solver or private primitives.
const {area,assert,compiler,fs,path,run} = require("./workspace.cjs");
const native=process.platform==="win32"?"windows":"linux";
const indices=n=>Array.from({length:n},(_,i)=>i);
const json=JSON.stringify;
const same=(a,b)=>json(a)===json(b); // This includes notification key order.
const coords=(n,j)=>indices(n).map(k=>+(k===j));
const node=(fields,visible=0)=>({fields,visible});
const edge=(dest,reply=null,effects=[])=>[dest,reply,effects];
const scanLimit=1_000_000;
const models=[];
function add(name,nodes,table,options={}) {
  const keys=indices(nodes[0].fields.length).map(j=>"f"+String(j).padStart(2,"0"));
  const inputs=indices(table[0].length);
  const m={name,nodes,table,keys,inputs,starts:indices(table.length),depth:1,limit:128,...options};
  models.push(m);
  return m;
}
function permute(m) {
  // Keep the same state machine. Change the initial scenario, traversal,
  // declaration order and names, so a tie cannot be broken by field order.
  models.push({...m,name:m.name+"-permuted",base:m.name,reverse:true,
    keys:m.keys.map((_,j)=>"z_"+(99-j)),starts:m.starts.slice().reverse(),inputs:m.inputs.slice().reverse()});
}
function distinctions(name,vectors) {
  return add(name,vectors.map(v=>node(v)),vectors.map((_,j)=>[edge(j,j!==0)]));
}
const empty=add("irrelevant",[[1,5],[2,7],[3,4]].map(v=>node(v)),[[edge(2)],[edge(1)],[edge(0)]]);
permute(empty);
// The first fifteen steps agree. Only a sixteenth transition reveals
// the clock. A shorter probe allowance is evidence about its prefix.
for(const limit of [15,128]) {
  add("depth-16-"+limit,indices(17).map(i=>node([i,536870911])),
      indices(16).map(i=>[edge(i+1,i===15)]),{starts:[0],depth:16,limit});
}
// {f02} and {f00,f01} are inclusion-minimal. Only the first is smallest.
permute(distinctions("minimum",[[0,0,0],[1,0,1],[0,1,1]]));
const cycle=add("delayed",[
  node([0,0,0,5]),node([1,0,0,5]),node([0,0,0,8],1),node([0,1,0,8],1),
  node([0,0,0,9],2),node([0,0,1,9],2)
],[[edge(0,false)],[edge(1,true)],[edge(0)],[edge(1)],[edge(2)],[edge(3)]]);
permute(cycle);
// The first two probes leave two equally good explanations. A fresh
// pair on the second face separates them through the next public face.
permute(add("separate",[
  node([0,0]),node([1,1]),node([0,0],1),node([1,0],1),node([1,0],2)
],[[edge(0,0)],[edge(1,1)],[edge(2)],[edge(4)]]));
add("two-successors",[
  node([0,0,0]),node([1,0,0]),node([0,0,0],1),node([0,1,0],1),
  node([0,0,0],2),node([0,0,1],2),node([0,0,0],3),node([1,1,0],3)
],[[edge(0,0)],[edge(1,1)],[edge(2,0)],[edge(3,1)],[edge(6)],[edge(7)]]);
add("no-fields",[node([]),node([],1)],[[edge(1,0)],[edge(0,1)]]);
add("blocked-successor",[node([0]),node([1]),node([0],1),node([0],1)],
    [[edge(0,1)],[edge(1,2)],[edge(0)],[edge(1)]]);
add("missing-coordinate",[node([0,0]),node([1,0]),node([null,1])],
    [[edge(2,0)],[edge(2,1)]]);
add("ordered-keys",[node([0]),node([1])],
    [[edge(0,null,[{id:"k",value:false}])],[edge(1,null,[{value:false,id:"k"}])]]);
add("ordered-notifications",[node([0]),node([1])],
    [[edge(0,null,[{id:"a",value:0},{id:"b",value:1}])],
     [edge(1,null,[{id:"b",value:1},{id:"a",value:0}])]]);
const ties=distinctions("sixteen-ties",[coords(16,-1),Array(16).fill(1)]);
permute(ties);
distinctions("all-sixteen",indices(17).map(j=>coords(16,j-1)));
distinctions("independent-pairs",[coords(16,-1),...indices(8).map(j=>indices(16).map(k=>+((k>>1)===j)))]);
for(const conflict of [false,true]) {
  // Exercise the last field, action and row. In the conflict fixture the
  // only discrepancy is the 128th probe, with no differing allowed field.
  add(conflict?"conflict-128":"observed-128",
    indices(8).map(j=>node(indices(16).map(k=>k===15 && !conflict?j:0))),
    indices(8).map(j=>indices(16).map(k=>edge(j,k===15 && j===7))));
}
add("empty-budget",cycle.nodes,cycle.table,{limit:0,issue:["unknown","probe-budget"]});
add("field-limit",[node(coords(17,0))],[[edge(0)]],{issue:["invalid","field-limit"]});
add("partial",cycle.nodes,cycle.table,{limit:2});
// Nine groups repeat along distinct histories. Each nonzero group has
// a private pair of interchangeable coordinates. The full answer has
// 2^8 minima, even if the runtime exhausts its internal comparison limit.
const group=j=>(j%16)%9;
add("comparison-limit",
  indices(16*9).map(j=>node(indices(16).map(k=>+(group(j)===1+(k>>1))))),
  indices(16*8).map(j=>[edge(j+16,group(j))]),{starts:indices(16),depth:8});

// One field. Each nontrivial round rejects the empty set, checks the
// remaining pairs and produces one witness. The charges are 0, 3 and 4.
add("small-proof",[0,1,2].map(i=>node([i])),indices(3).map(i=>[edge(i,+(i!==0))]),
    {check:true});

// Each group needs one of its interchangeable fields. A separate visible
// state has a single late transition which changes all but the first field
// in every group. Only one minimum can then predict its own successors.
function proofBoundary(widths,lengths,depth,cost,check=false) {
  const groups=widths.flatMap((width,i)=>Array(width).fill(i+1));
  const nodes=[],table=[],starts=[];
  for(const [g,n] of [...lengths,depth].entries()) {
    const last=g===lengths.length;
    starts.push(nodes.length);
    for(let i=0;i<n;i++) {
      const index=nodes.length;
      nodes.push(node(groups.map(k=>+(k===g)),+last));
      table.push([edge(last||i+1<n?index+1:index,g)]);
    }
  }
  nodes.push(node(groups.map((g,i)=>+(groups[i-1]===g)),1));
  add("proof-"+cost,nodes,table,{starts,depth,cost,check});
}
// 110 rows: search costs 999947, but the eight witnesses need another
// 1+2+4+7+11+16+22+29 scans. Never expose the partial proof.
proofBoundary(Array(8).fill(2),[4,6,9,12,12,12,13,13,13],16,1_000_039,true);
// Same seven groups. One more repetition adds exactly one scan to the
// final round. Finishing the last witness on the last credit is legal.
for(const depth of [13,14,15])
  proofBoundary([3,3,2,2,2,2,2],[7,10,12,12,12,12,12,12],depth,scanLimit+depth-14);

// Seeded layered graphs. Each transition moves one layer deeper. State
// identity is separate from the numeric fields eligible for discovery.
function generated(seed) {
  let x=seed;
  const rnd=n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return (x>>>8)%n;};
  const width=2+rnd(3),dim=3+rnd(4),actions=2+rnd(2),depth=4;
  const nodes=indices(width*(depth+1)).map(j=>{
    const l=Math.floor(j/width), fields=indices(dim).map(()=>rnd(2)),offset=j%width;
    if (seed%3!==0) {
      fields[0]=offset&1;
      fields[1]=offset>>1;
    }
    fields.push(-536870912);
    return node(fields,seed%2?[l, l+1]:l);
  });
  const table=indices(width*depth).map(j=>indices(actions).map(i=>{
    const level=Math.floor(j/width),dest=(level+1)*width+(i===0?j%width:rnd(width));
    const reply=[null,false,"ok",0,1,[2,3]][rnd(6)];
    return edge(dest,reply,rnd(3)===0?[{id:"level-"+level,value:rnd(2)}]:[]);
  }));
  const m=add("layer-"+seed,nodes,table,{starts:indices(width),depth});
  if (seed%4===0) permute(m);
}
for(let seed=1;seed<=16;seed++) generated(seed);

function literal(x) {
  if (x===null) return "nil";
  if (Array.isArray(x)) return "["+x.map(literal).join(" ")+"]";
  if (typeof x==="object") return "{"+Object.entries(x).map(([k,v])=>":"+k+" "+literal(v)).join(" ")+"}";
  return JSON.stringify(x);
}
function program() {
  const functions=new Map(),calls=[];
  for(const m of models) {
    const id="survey-"+m.depth+"-"+m.limit;
    const states=m.nodes.map(({fields,visible},j)=>{
      // Neither wrapper is a numeric field. The old module uses :node
      // as a private table index and exposes the inner face unchanged.
      const pairs=m.keys.map((key,k)=>[key,fields[k]]);
      return {node:[j],face:[visible],...Object.fromEntries(m.reverse?pairs.reverse():pairs)};
    });
    functions.set(id,`
(fn ${id} [states transitions origins alphabet check]
  (let [act (lambda [s i]
              (let [r (get (get transitions (first (get s :node))) i)]
                {:state (get states (first r)) :reply (get r 1) :effects (get r 2)}))
        starts (map (lambda [i] (get states i)) origins)
        plan (evolution
               (initial (first starts)) (scenarios (slice starts 1))
               (current :old act (lambda [s] (first (get s :face))))
               (rebuild :new :actions [] 10000) (discover ${m.limit})
               (inputs alphabet) (depth ${m.depth}) (budget 1000)
               (preserve :same [a b] (= a b)))
        live (evolve-start plan) probe (evolve-probe live)]
    (if check
      (let [d (evolve-check live)]
        (assoc probe :decision [(get d :constraints) (get d :peak-constraints)
                                (get d :status) (get d :witness) (get d :hidden)
                                (get d :evidence) (= nil (get d :program))]))
      probe)))`);
    calls.push("(print (json ("+id+" "+[states,m.table,m.starts,m.inputs,!!m.check].map(literal).join(" ")+")))");
  }
  return [...functions.values(),...calls,""].join("\n");
}

function row(m,source,input) {
  const [to,reply,effects]=m.table[source][input],before=m.nodes[source],after=m.nodes[to];
  return {source,input,before,after,reply,effects,observed:json([after.visible,reply,effects])};
}
function replay(m,probe) {
  const {scenario,history}=probe;
  assert(Number.isInteger(scenario)&&scenario>=0&&scenario<m.starts.length);
  assert(Array.isArray(history)&&history.length>0&&history.length<=m.depth);
  let cur=m.starts[scenario],r;
  for(const i of history) {
    assert(m.inputs.includes(i));
    r=row(m,cur,i);
    cur=m.table[cur][i][0];
  }
  return r;
}
function sameInput(a,b) {
  return a.input===b.input && same(a.before.visible,b.before.visible);
}
function differ(a,b,keys) {
  for(const k of keys) if(a.fields[k]!==b.fields[k]) return true;
  return false;
}
function eligible(m,rows) {
  return indices(m.keys.length).filter(k=>rows.every(r=>
    Number.isInteger(r.before.fields[k])&&Number.isInteger(r.after.fields[k])));
}
let subsets=0;
function minima(m,rows) {
  // Exhaust every subset independently, including larger non-solutions.
  // A subset must determine its own next values as well as the public result.
  // Repetition costs real scans in Eva. Identical facts have the same
  // logical force, so the independent subset oracle only needs them once.
  if (m.cost) rows=[...new Map(rows.map(r=>[json([r.before,r.input,r.after,r.observed]),r])).values()];
  const keys=eligible(m,rows),pairs=[];
  for(let j=0;j<rows.length;j++) for(let i=0;i<j;i++) {
    const a=rows[i],b=rows[j];
    if (sameInput(a,b)) pairs.push([a,b]);
  }
  const works=chosen=>{
    for(const [a,b] of pairs) {
      if (differ(a.before,b.before,chosen)) continue;
      if (a.observed!==b.observed || differ(a.after,b.after,chosen)) return false;
    }
    return true;
  };
  let best=[],size=Infinity;
  for(let index=0;index<2**keys.length;index++) {
    const chosen=keys.filter((_,j)=>index&(1<<j));
    subsets++;
    if (!works(chosen)) continue;
    if (chosen.length<size) { size=chosen.length; best=[]; }
    if (chosen.length===size) best.push(chosen);
  }
  return best;
}
function names(m,chosen) { return chosen.map(i=>m.keys[i]).sort(); }
function allowed(m,sets,values) {
  assert(sets.some(set=>same(names(m,set),values)),m.name+" unexpected minimum "+json(values));
}
function gap(a,b) {
  if (!same(a.after.visible,b.after.visible)) return "projection";
  if (!same(a.reply,b.reply)) return "reply";
  return same(a.effects,b.effects)?"successor":"effects";
}
function witnessPair(rows,i,j) {
  assert(Number.isInteger(i)&&Number.isInteger(j)&&i>=0&&i<j&&j<rows.length);
  const a=rows[i],b=rows[j];
  assert(sameInput(a,b));
  return [a,b];
}
function explain(m,r,rows,choices) {
  if (!choices.length) {
    assert.equal(r.status,"conflict");
    assert.equal(r.witness.kind,"missing-state");
    const [a,b]=witnessPair(rows,...r.witness.pair),keys=eligible(m,rows);
    assert(!differ(a.before,b.before,keys));
    assert(a.observed!==b.observed || differ(a.after,b.after,keys));
    return;
  }
  assert.equal(r.alternatives,choices.length);
  if (choices.length>1) {
    assert.equal(r.status,"ambiguous");
    const {kind,first,second}=r.witness;
    assert.equal(kind,"indistinguishable-fields");
    assert.notDeepEqual(first,second);
    allowed(m,choices,first);
    allowed(m,choices,second);
    return;
  }
  assert.equal(r.status,"observed");
  assert.deepEqual(r.hidden,names(m,choices[0]));
  assert.equal(r.evidence.length,r.hidden.length);
  r.evidence.forEach((e,index)=>{
    const [a,b]=witnessPair(rows,e.left,e.right);
    const key=r.hidden[index],k=m.keys.indexOf(key),rest=choices[0].filter(x=>x!==k);
    assert.notEqual(a.before.fields[k],b.before.fields[k]);
    assert(!differ(a.before,b.before,rest));
    assert.equal(e.kind,gap(a,b));
    if ("field" in e) assert.equal(e.field,key);
    if (e.kind==="successor") {
      assert(differ(a.after,b.after,rest),"this field has no effect on other retained fields");
      if ("predicts" in e) {
        const changed=rest.filter(x=>a.after.fields[x]!==b.after.fields[x]);
        assert.deepEqual(e.predicts,names(m,changed));
      }
    }
  });
}
function verify(m,r) {
  assert.equal(r.experiments,r.probes.length);
  assert(r.experiments<=m.limit);
  const peak=r["peak-constraints"],total=r.constraints;
  assert(Number.isSafeInteger(peak) && peak>=0 && peak<=scanLimit);
  assert(Number.isSafeInteger(total) && total>=peak && total<=peak*Math.max(0,r.experiments-1));
  if (m.check) assert.deepEqual(r.decision.slice(0,2),[total,peak]);
  if (m.name==="small-proof") assert.deepEqual([total,peak],[7,4]);
  if (m.cost) {
    assert.equal(peak,Math.min(m.cost,scanLimit));
    assert.equal(r.experiments,m.table.length);
    assert.equal(r.probes.at(-1).scenario,m.starts.length-1);
    assert.equal(r.probes.at(-1).history.length,m.depth);
  }
  if (m.issue) {
    assert.deepEqual([r.status,r.witness.kind],m.issue);
    assert.equal(r.experiments,0);
    return;
  }
  const rows=[],seen=new Set(),traces=new Set();
  for(const probe of r.probes) {
    const current=replay(m,probe),key=json([current.source,current.input]);
    const {history,scenario,reason}=probe;
    if ("alternatives" in probe) {
      assert(Number.isInteger(probe.alternatives) && probe.alternatives>=0,
             "invalid alternative count at probe "+rows.length);
    }
    if ("incomplete" in probe) {
      assert.equal(probe,r.probes.at(-1));
      assert.equal(probe.incomplete,"hypothesis-limit");
      assert(!("hypothesis" in probe) && !("alternatives" in probe));
    }
    if (history.length>1) assert(traces.has(json([scenario,history.slice(0,-1)])),"missing prefix");
    traces.add(json([scenario,history]));
    assert(!seen.has(key),"an edge was probed twice");
    seen.add(key);
    if (probe.against) assert(sameInput(current,replay(m,probe.against)));
    if (reason==="prepare" || reason==="separate") {
      const peer=replay(m,probe.against),competitors=probe.competing;
      const prior=m.keys.length<=7 ? minima(m,rows) : null;
      assert.equal(traces.has(json([probe.against.scenario,probe.against.history])),reason==="separate");
      if (prior) assert.equal(new Set(prior.map(set=>differ(current.before,peer.before,set))).size,2);
      if (competitors) {
        assert.equal(competitors.length,2);
        assert.notDeepEqual(competitors[0],competitors[1]);
        const splits=competitors.map(fields=>differ(current.before,peer.before,fields.map(k=>m.keys.indexOf(k))));
        assert.notEqual(splits[0],splits[1]);
        if (prior) for(const fields of competitors) allowed(m,prior,fields);
      }
    } else assert(!probe.competing);
    rows.push(current);
    if ("hypothesis" in probe && m.keys.length<=7) {
      const now=minima(m,rows);
      assert.equal(probe.alternatives,now.length);
      if (now.length) allowed(m,now,probe.hypothesis);
    }
  }
  const all=m.table.length*m.inputs.length;
  if (m.name==="comparison-limit" || m.cost>scanLimit) {
    assert.equal(r.status,"unknown");
    assert.equal(r.witness.kind,"hypothesis-limit");
    assert.equal(peak,scanLimit);
    const last=r.probes.at(-1);
    assert.equal(last.reason,"explore");
    assert.equal(last.incomplete,"hypothesis-limit");
    assert(!("hidden" in r) && !("evidence" in r) && !("alternatives" in r) && !r.exhausted);
    if (m.check)
      assert.deepEqual(r.decision.slice(2),["unknown",r.witness,[],[],true]);
    const choices=minima(m,rows);
    assert.equal(choices.length,m.cost?1:256);
    return choices;
  }
  if (r.status!=="conflict") assert.equal(rows.length,Math.min(m.limit,all));
  else if (rows.length<all) {
    const full=m.table.flatMap((_,j)=>m.inputs.map(i=>row(m,j,i)));
    assert.deepEqual(minima(m,full),[],"early conflict must hold on the full graph");
  }
  if (m.name==="separate") assert.deepEqual(r.probes.slice(2).map(t=>t.reason),["prepare","separate"]);
  if (m.limit<all) assert(!r.exhausted);
  if (m.name==="observed-128" || m.name==="conflict-128") assert.equal(rows.length,128);
  if (m.name==="conflict-128") assert.equal(r.witness.pair[1],127);
  const choices=minima(m,rows);
  explain(m,r,rows,choices);
  if (m.cost) {
    assert.equal(choices.length,1);
    assert(!("incomplete" in r.probes.at(-1)));
    assert.equal(r.evidence.length,7);
  }
  if (m.check) assert.deepEqual(r.decision.slice(2),["ready",null,r.hidden,r.evidence,false]);
  // Compare field indices in the original model, independent of spelling.
  return choices;
}
function guest(file) {
  const chunks=[];
  const instance=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)),{eva:{
    write(at,n) {chunks.push(Buffer.from(new Uint8Array(instance.exports.memory.buffer,at,n)));return n;},
    stop(code) {throw Error("Wasm exit "+code+": "+Buffer.concat(chunks).toString().slice(-240));}
  }});
  assert.equal(instance.exports.main(),0);
  return Buffer.concat(chunks).toString().trim();
}
function main(w) {
  const opts={cwd:w.dir,env:{...process.env,TEMP:w.dir,TMP:w.dir,TMPDIR:w.dir}};
  const source=w.file("matrix.eva"), image=w.file(native==="linux"?"matrix.elf":"matrix.exe");
  const wasm=w.file("matrix.wasm");
  fs.writeFileSync(source,program(),{flag:"wx"});
  run(compiler,["build","--"+native,source,"-o",image],0,opts);
  run(compiler,["build","--wasm",source,"-o",wasm],0,opts);
  if (native==="linux") fs.chmodSync(image,0o700);
  const a=run(image,[],0,opts).trim().split(/\r?\n/),b=guest(wasm).split(/\r?\n/);
  assert.equal(a.length,models.length);
  assert.equal(b.length,models.length);
  const solved=new Map(),counts={};
  let probes=0,constraints=0,peakConstraints=0;
  for(const [j,m] of models.entries()) {
    try {
      assert.equal(a[j],b[j],"host and Wasm differ");
      const r=JSON.parse(a[j]),choices=verify(m,r);
      if (m.base) assert.deepEqual(choices,solved.get(m.base));
      solved.set(m.name,choices);
      counts[r.status]=(counts[r.status]||0)+1;
      probes+=r.experiments;
      constraints+=r.constraints;
      peakConstraints=Math.max(peakConstraints,r["peak-constraints"]);
    } catch (e) {e.message=m.name+" "+e.message;throw e;}
  }
  return {ok:true,models:models.length,counts,probes,subsets,constraints,peakConstraints,targets:[native,"wasm"]};
}
const w=area("discovery-models"),stamp=fs.lstatSync(w.dir,{bigint:true});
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
