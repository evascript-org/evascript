"use strict";
// node tests/aot/goal-models.cjs <compiler>
// Independently enumerate the cartesian products. Infix source and the
// executable JS conditions are paired by hand. No Eva parse tree, solver
// trace or fitted expression is used to construct a reference answer.
const {area,assert,compiler,fs,path,run}=require("./workspace.cjs");
const target=process.platform==="win32"?"windows":"linux";
const seed=0x541f037e;
let state=seed;
function draw(lo,hi) {
  state=(Math.imul(state,1664525)+1013904223)>>>0;
  return lo+Math.floor((hi-lo+1)*state/4294967296);
}
function points(bounds) {
  return bounds.reduce((prefixes,[lo,hi])=>prefixes.flatMap(xs=>
    Array.from({length:hi-lo+1},(_,i)=>[...xs,lo+i])),[[]]);
}
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const overflow=Symbol("overflow");
const bounded=x=>x< -536870912||x>536870911?overflow:x;
const models=[],seen=new Set();
function add(family,ins,outs,{pre=[],rules=[],aims=[],limit=1000000,budget=500000}) {
  const fields=(tag,names,ranges)=>ranges.map(([lo,hi],i)=>tag+" "+names[i]+" "+lo+".."+hi);
  const clauses=(tag,terms)=>terms.map(([name,expr])=>tag+" "+name+": "+expr);
  const text=[...fields("input","ab",ins),...fields("output","xy",outs),
    ...clauses("assume",pre),...clauses("require",rules),
    ...aims.map(([sign,expr])=>(sign>0?"maximize ":"minimize ")+expr),
    "budget "+budget,"limit "+limit].join("\n");
  if (seen.has(text)) return;
  seen.add(text);
  const name=family+models.length;
  models.push({name,ins,outs,pre,rules,aims,limit,budget,text:"goal "+name+"\n"+text+"\n"});
}
for(let j=0;j<10;j++) {
  const lo=draw(-4,-2),hi=draw(2,4),k=draw(-2,2),split=draw(lo+1,hi-1);
  const flip=draw(1,2)===1?1:-1,span=draw(1,3),box=[[lo,hi]],square=[[lo,hi],[-1,1]];
  // Boolean precedence, negation, a signed if in an assumption, clipping.
  add("Window",square,[[-span,span]],{
    pre:[["open","not (a = "+split+" and b != 0) && if(a < 0, 0-a, a) <= "+hi,
          ([a,b])=>!(a===split&&b!==0)&&Math.abs(a)<=hi]],
    aims:[[-1,"(x - a - "+k+") * (x - a - "+k+")",([a],[x])=>(x-a-k)**2]]});
  // Deliberate score ties. The second or third objective decides, in
  // opposite directions. Select two outputs under a coupled equality.
  add("Round",[[-2,2]],[[-2,2],[-2,2]],{
    rules:[["sum","x + y = a",([a],[x,y])=>x+y===a]],
    aims:[[1,"a * "+(j+1),([a])=>a*(j+1)],
          [-1,"(x-y-"+k+") * (x-y-"+k+")",(_, [x,y])=>(x-y-k)**2],
          [flip,"x",(_, [x])=>x]]});
  // A singleton feasible choice, with no optimization clauses.
  add("Piece",square,[[-5,5]],{
    pre:[["include","a != "+lo+" || b < 1 && b >= 0",([a,b])=>a!==lo||b===0]],
    rules:[["answer","x = if(a <= "+split+", b + "+k+", "+flip+" - b)",
            ([a,b],[x])=>x===(a<=split?b+k:flip-b)]]});
  // Many equal non-winning scores come before a strictly better one.
  add("Distance",square,[[-1,1]],{
    pre:[["allowed","a != "+split,([a])=>a!==split]],
    aims:[[flip,"x * (a-b)",([a,b],[x])=>x*(a-b)],
          [-1,"max(x, 0-x)",(_, [x])=>Math.abs(x)]]});
  add("Tie",box,[[-span,span]],{
    rules:[["bound","x <= max(0, a)",([a],[x])=>x<=Math.max(0,a)]],
    aims:[[flip,"if(a < "+split+", x, "+k+")",([a],[x])=>a<split?x:k]]});
  // The first refusal wins per output. A later infeasible input must
  // outrank an earlier tied input in the global result.
  add("Blocked",box,[[-3,3],[0,1]],{
    rules:[["floor","x >= "+k,(_, [x])=>x>=k],
           ["edge","x < if(a = "+split+", "+k+", 4)",([a],[x])=>a!==split||x<k],
           ["pin","y = 1",(_, [,y])=>y===1]],
    aims:j%2?[[1,"x",(_, [x])=>x]]:[]});
  add("Signed",box,[[-4,4]],{
    rules:[["low","x >= min(a, "+k+")",([a],[x])=>x>=Math.min(a,k)],
           ["high","x <= max(a, "+k+")",([a],[x])=>x<=Math.max(a,k)]],
    aims:[[flip,"x",(_, [x])=>x]]});
  const size=hi-lo+1;
  add("Limited",box,box,{
    rules:[["identity","x = a",([a],[x])=>a===x]],
    limit:[size*size-1,size-1,size*size][j%3],budget:j%3===2?0:500000});
}
add("Empty",[[-2,2]],[[0,1]],{pre:[["none","a < -2",()=>false]],aims:[[1,"x",(_,[x])=>x]]});
for(const sign of [1,-1]) {
  const edge=sign>0?536870911:-536870912,offset=n=>bounded(edge+sign*n);
  const plus=String(edge)+(sign>0?" + ":" - ");
  add("PreFault",[[-2,2]],[[-1,1]],{
    pre:[["guard","if(a <= 0, 0, "+plus+"a) = 0",([a])=>a<=0?true:overflow]],
    aims:[[1,"x",(_,[x])=>x]]});
  add("RuleFault",[[-2,2]],[[-1,1]],{
    rules:[["bad","if(a < 1, x, "+plus+"x) = 0",([a],[x])=>
      a<1?x===0:offset(x)===overflow?overflow:false]]});
  add("ScoreFault",[[-2,2]],[[-1,1]],{
    aims:[[-1,"x",(_,[x])=>x],[1,"if(a > 0, "+plus+"x, x)",([a],[x])=>a>0?offset(x):x]]});
}

// Enumerate first, then sort all feasible vectors by their complete score
// tuples. Stable output order fixes the two witnesses for equal optima.
function enumerate(m,input) {
  const row={input,blocked:new Map(),options:[]};
  for(const [rule,,predicate] of m.pre) {
    const v=predicate(input);
    if(v===overflow) return {...row,fault:{kind:"arithmetic",phase:"assume",rule,input}};
    if(!v) return {...row,excluded:rule};
  }
  outputs: for(const [i,output] of m.domain.entries()) {
    const fault={kind:"arithmetic",input,output,attempted:i+1};
    for(const [rule,,predicate] of m.rules) {
      const v=predicate(input,output);
      if(v===overflow) return {...row,fault:{...fault,phase:"constraint",rule}};
      if(!v) { row.blocked.set(output,rule); continue outputs; }
    }
    // The exact integer score zero has one JSON spelling, including
    // when JavaScript produces a negative zero by multiplication.
    const scores=m.aims.map(([,,f])=>{const n=f(input,output);return n===0?0:n;});
    if(scores.includes(overflow)) return {...row,fault:{...fault,phase:"objective",priority:scores.indexOf(overflow)+1}};
    row.options.push({output,scores});
  }
  row.options.sort((a,b)=>{
    const i=a.scores.findIndex((x,j)=>x!==b.scores[j]);
    return i<0?0:(b.scores[i]-a.scores[i])*m.aims[i][0];
  });
  const [x,y]=row.options;
  if(!x) {
    const rejected=[...row.blocked.values()];
    const blockedBy=m.rules.map(([rule])=>({rule,outputs:rejected.filter(k=>k===rule).length})).filter(b=>b.outputs);
    assert.equal(blockedBy.reduce((n,b)=>n+b.outputs,0),m.domain.length);
    row.problem={kind:"infeasible",input,blockedBy};
  } else if(y&&same(x.scores,y.scores))
    row.problem={kind:"tie",input,first:x.output,second:y.output,scores:x.scores};
  else row.best=x.output;
  return row;
}
const outcome=(status,examined,evaluated,witness=null)=>({status,examined,evaluated,witness});
function judge(m,rows,cached=false) {
  const count=m.domain.length,n=rows.length,work=n*count;
  const early=(status,witness)=>outcome(status,cached?1:0,cached?count:0,witness);
  const pre=rows.find(r=>r.fault?.phase==="assume");
  if(pre) return early("invalid",pre.fault);
  if(!n) return early("invalid",{kind:"empty-domain"});
  if(work>m.limit) return early("unknown",{kind:"limit",required:work,available:m.limit});
  const errors=rows.filter(r=>r.fault);
  if(errors.length) {
    const complete=n-errors.length;
    return outcome("invalid",complete,complete*count+errors.reduce((sum,r)=>sum+r.fault.attempted,0),errors[0].fault);
  }
  const impossible=rows.find(r=>r.problem?.kind==="infeasible");
  if(impossible) return outcome("conflict",n,work,impossible.problem);
  const tie=rows.find(r=>r.problem);
  return tie?outcome("ambiguous",n,work,tie.problem):outcome("ready",n,work);
}
function explain(row,actual) {
  const base={input:row.input,expected:row.best,actual};
  if(actual===null) return {...base,kind:"output"};
  if(row.blocked.has(actual)) return {...base,kind:"constraint",rule:row.blocked.get(actual)};
  const expectedScores=row.options[0].scores,actualScores=row.options.find(c=>c.output===actual).scores;
  const priority=1+expectedScores.findIndex((n,i)=>n!==actualScores[i]);
  assert(priority>0);
  return {...base,kind:"objective",priority,expectedScores,actualScores};
}
function search(m,expected) {
  if(expected.status==="ready"&&!m.budget) return {...expected,status:"unknown",witness:{kind:"budget"}};
  return expected;
}
function observation(m,row,actual) {
  if(row.excluded) return outcome("invalid",0,0,{kind:"input",rule:row.excluded});
  const local=judge(m,[row]);
  if(local.status!=="ready") return local;
  if(same(actual,row.best)) return {...local,status:"observed",decision:actual,action:"kept"};
  const result=search(m,judge(m,m.active,true));
  const fixed=result.status==="ready"?{changed:true,action:"repaired",decision:row.best}:{};
  return {...result,...fixed,detected:explain(row,actual)};
}
function prepare(m) {
  m.domain=points(m.outs);
  m.rows=points(m.ins).map(input=>enumerate(m,input));
  m.active=m.rows.filter(r=>!r.excluded);
  const truth=judge(m,m.active),unique=m.active.filter(r=>r.best);
  // A legal, closed but intentionally wrong constant program. It has no
  // assumptions. No oracle solution is passed into solve or repair.
  m.old=m.domain.find(output=>unique.some(r=>!same(output,r.best)))||m.domain[0];
  const solved=search(m,truth),fixed=solved.status==="ready"?{...solved,changed:true}:solved;
  let checked=truth;
  if(truth.status==="ready") {
    const mismatch=unique.find(r=>!same(r.best,m.old));
    assert(mismatch);
    checked={...truth,status:"conflict",witness:explain(mismatch,m.old)};
  }
  m.ops=[["solve",solved],["check-old",checked],["repair",fixed]];
  if(solved.status==="ready") m.ops.push(["check",truth],["keep",truth]);
  m.queries=[];
  function observe(row,value) {
    if(!row) return;
    m.queries.push([row.input,value]);
    m.ops.push(["observe-"+m.queries.length,observation(m,row,value)]);
  }
  if(unique.length) {
    const row=unique[Math.floor(unique.length/2)];
    observe(row,row.best);
    // Find the lowest-priority objective that is decisive on any input.
    let best=0,suboptimal;
    for(const r of unique) for(const item of r.options.slice(1)) {
      const priority=explain(r,item.output).priority;
      if(priority>best) {best=priority;suboptimal=[r,item.output];}
    }
    if(suboptimal) observe(...suboptimal);
    const blocked=unique.find(r=>r.blocked.size);
    if(blocked) observe(blocked,blocked.blocked.keys().next().value);
    observe(row,null);
  }
  observe(m.rows.find(r=>r.excluded),null);
  observe(m.rows.find(r=>r.fault),null);
  for(const k of ["tie","infeasible"]) observe(m.rows.find(r=>r.problem?.kind===k),null);
  return m;
}

const literal=x=>x===null?"nil":Array.isArray(x)?"["+x.map(literal).join(" ")+"]":JSON.stringify(x);
function request(m) {
  const prior="[:goal-v1 "+literal(m.ins)+" "+literal(m.outs)+" [] [:goal-fn-v1 "+m.ins.length+
    " ["+m.old.map(v=>"[:lit "+v+"]").join(" ")+"]]]";
  return "["+[literal(m.text),prior,literal(m.rows.map(r=>r.input)),literal(m.queries)].join(" ")+"]";
}
function source(batch) {
  return [
    '(import "std/goal" :as g)',
    '(import "std/collections" :as seq)',
    '(fn snapshot [points r]',
    '  (let [p (get r :program)]',
    '    (if (and (not (= p nil)) (not (g/program? p))) (fail "Invalid returned program") nil)',
    '    [(get r :status) (get r :examined) (get r :evaluated) (get r :witness)',
    '     (get r :action) (get r :decision) (get r :changed) (get r :detected)',
    '     (get r :searched) (if p (map (lambda [xs] (g/decide p xs)) points) nil)]))',
    '(fn unchanged [p r]',
    '  (if (= p (get r :program)) r (fail "A verified model was replaced")))',
    '(fn exercise [spec]',
    '  (let [r (g/parse (first spec)) plan (get r :plan) old (get spec 1) points (get spec 2)]',
    '    (if (not (and (= (get r :status) :ready) (g/valid? plan) (g/program? old)))',
    '      (fail (str "Invalid model " (first spec) " " (json r))) nil)',
    '    (let [solved (g/solve plan) p (get solved :program)',
    '          shot (lambda [response] (snapshot points response))]',
    '      (seq/concat [[(shot solved) (shot (g/check plan old)) (shot (g/repair plan old))]',
    '                   (if p [(shot (unchanged p (g/check plan p)))',
    '                          (shot (unchanged p (g/repair plan p)))] [])',
    '                   (map (lambda [q] (shot (g/observe plan (first q) (get q 1)))) (get spec 3))]))))',
    '(fn test-all [cases i]',
    '  (if (< i (count cases))',
    '    (do (print (json (exercise (get cases i)))) (test-all cases (+ i 1))) nil))',
    '(test-all ['+batch.map(request).join("\n")+'] 0)'
  ].join("\n");
}
function verify(m,results,stats) {
  const histogram=stats.status;
  histogram[results[0][0]]=(histogram[results[0][0]]||0)+1;
  stats.inputs+=m.rows.length;
  stats.pairs+=m.active.length*m.domain.length;
  for(const [i,[op,ref]] of m.ops.entries()) {
    const where=m.name+"/"+op;
    assert(results[i],where);
    const [status,examined,evaluated,witness,action,decision,changed,detected,cost,answers]=results[i];
    assert.equal(status,ref.status,where+" "+JSON.stringify(witness));
    assert.deepEqual([examined,evaluated,witness],[ref.examined,ref.evaluated,ref.witness],where+" proof");
    assert.deepEqual([action,decision,changed,detected],
      [ref.action??null,ref.decision??null,ref.changed??false,ref.detected??null],where+" result");
    assert(Number.isInteger(cost)&&cost>=0&&cost<=m.budget,where+" search budget");
    if(op==="keep"||op.startsWith("check")||status==="observed") assert.equal(cost,0,where);
    if(status==="ready") {
      assert.deepEqual(answers,m.rows.map(r=>r.best??null),where+" decisions");
      stats.programs++;
      stats.decisions+=answers.length;
    } else assert.equal(answers,null,where+" unapproved program");
    if(op.startsWith("observe-")) stats.observations++;
    stats.calls++;
  }
  assert.equal(results.length,m.ops.length,m.name);
}
function guest(file) {
  const chunks=[];
  const vm=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)),{eva:{
    write(at,n){chunks.push(Buffer.from(new Uint8Array(vm.exports.memory.buffer,at,n)));return n;},
    stop(code){throw Error("Wasm exit "+code+": "+Buffer.concat(chunks).toString().slice(-400));}
  }});
  assert.equal(vm.exports.main(),0);
  return Buffer.concat(chunks).toString().trim();
}
function main(w) {
  const opts={cwd:w.dir,env:{...process.env,TEMP:w.dir,TMP:w.dir,TMPDIR:w.dir}};
  const stats={ok:true,seed,models:models.length,status:{},inputs:0,pairs:0,calls:0,
               observations:0,programs:0,decisions:0,targets:[target,"wasm"]};
  assert(models.length>=60);
  for(let i=0;i<models.length;i+=16) {
    const batch=models.slice(i,i+16).map(prepare);
    const entry=w.file(i+".eva"),wasm=w.file(i+".wasm"),image=w.file(i+(target==="linux"?".elf":".exe"));
    fs.writeFileSync(entry,source(batch),{flag:"wx"});
    run(compiler,["build","--"+target,entry,"-o",image],0,opts);
    run(compiler,["build","--wasm",entry,"-o",wasm],0,opts);
    if(target==="linux") fs.chmodSync(image,0o700);
    const a=run(image,[],0,opts).trim().split(/\r?\n/),b=guest(wasm).split(/\r?\n/);
    assert.equal(a.length,batch.length);
    assert.equal(b.length,batch.length);
    batch.forEach((m,j)=>{
      try {
        assert.equal(a[j],b[j],m.name+" native/Wasm");
        verify(m,JSON.parse(a[j]),stats);
      } catch(error) {error.message+="\n"+m.text;throw error;}
    });
  }
  for(const k of ["ready","conflict","ambiguous","invalid","unknown"]) assert(stats.status[k]>0,k);
  return stats;
}
const w=area("goal-models"),stamp=fs.lstatSync(w.dir,{bigint:true});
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
