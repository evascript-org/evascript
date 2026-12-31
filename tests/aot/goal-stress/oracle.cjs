"use strict";
// This oracle sees fields, predicates and scores only. It neither parses
// EvaScript nor consults the fitted expression, examples or solver output.
const assert=require("node:assert/strict");
const {fault}=require("./corpus.cjs");
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function points(fields) {
  let rows=[[]];
  for(const [,lo,hi] of fields)
    rows=rows.flatMap(v=>Array.from({length:hi-lo+1},(_,i)=>v.concat(lo+i)));
  return rows.map(v=>({
    vector:v,names:Object.fromEntries(fields.map(([id],i)=>[id,v[i]]))
  }));
}
function lookup(m,xs,domain) {
  const input=xs.vector,row={input,blocks:[],choices:[]};
  for(const [rule,,test] of m.pre) {
    const ok=test(xs.names);
    if(ok===fault) return {...row,error:{kind:"arithmetic",phase:"assume",rule,input}};
    if(!ok) return {...row,excluded:rule};
  }
  outer:for(const [j,ys] of domain.entries()) {
    const output=ys.vector,p={...xs.names,...ys.names};
    const bad={kind:"arithmetic",input,output,attempted:j+1};
    for(const [rule,,test] of m.rules) {
      const ok=test(p);
      if(ok===fault) return {...row,error:{...bad,phase:"constraint",rule}};
      if(!ok) {row.blocks.push({rule,output}); continue outer;}
    }
    const scores=m.scores.map(([,,fn])=>{const v=fn(p);return v===0?0:v;});
    if(scores.includes(fault))
      return {...row,error:{...bad,phase:"objective",priority:scores.indexOf(fault)+1}};
    row.choices.push({output,scores});
  }
  // Stable sort retains the two earliest witnesses at the optimum.
  row.choices.sort((a,b)=>{
    for(let i=0;i<m.scores.length;i++) {
      const d=b.scores[i]-a.scores[i];
      if(d) return d*m.scores[i][0];
    }
    return 0;
  });
  const [a,b]=row.choices;
  if(!a) {
    const blockedBy=m.rules.map(([rule])=>({rule,outputs:row.blocks.filter(p=>p.rule===rule).length}))
      .filter(p=>p.outputs);
    assert.equal(blockedBy.reduce((n,p)=>n+p.outputs,0),domain.length);
    row.issue={kind:"infeasible",input,blockedBy};
  } else if(b&&equal(a.scores,b.scores))
    row.issue={kind:"tie",input,first:a.output,second:b.output,scores:a.scores};
  else row.best=a.output;
  return row;
}
const verdict=(status,examined,evaluated,witness=null)=>({status,examined,evaluated,witness});
function truth(m,rows,cached=false) {
  const k=m.domain.length,active=rows.filter(r=>!r.excluded);
  const n=active.length, pairs=n*k;
  const fail=(status,witness)=>verdict(status,cached?1:0,cached?k:0,witness);
  const pre=active.find(r=>r.error?.phase==="assume");
  if(pre) return fail("invalid",pre.error);
  if(!n) return fail("invalid",{kind:"empty-domain"});
  if(pairs>m.limit) return fail("unknown",{kind:"limit",required:pairs,available:m.limit});
  const bad=active.filter(r=>r.error);
  if(bad.length) {
    const done=n-bad.length;
    return verdict("invalid",done,done*k+bad.reduce((s,r)=>s+r.error.attempted,0),bad[0].error);
  }
  const impossible=active.find(r=>r.issue?.kind==="infeasible");
  if(impossible) return verdict("conflict",n,pairs,impossible.issue);
  const tie=active.find(r=>r.issue);
  return tie?verdict("ambiguous",n,pairs,tie.issue):verdict("ready",n,pairs);
}
function discrepancy(row,actual) {
  const info={input:row.input,expected:row.best,actual};
  if(actual===null) return {...info,kind:"output"};
  const block=row.blocks.find(b=>equal(b.output,actual));
  if(block) return {...info,kind:"constraint",rule:block.rule};
  const expectedScores=row.choices[0].scores;
  const actualScores=row.choices.find(c=>equal(c.output,actual)).scores;
  const priority=1+expectedScores.findIndex((x,i)=>x!==actualScores[i]);
  assert(priority>0);
  return {...info,kind:"objective",priority,expectedScores,actualScores};
}
function learning(m,r) {
  if(r.status!=="ready") return r;
  if(m.family==="searchBudget") return {...r,status:"unknown",witness:{kind:"budget"}};
  return {...r,bounded:!!m.bounded};
}
function observation(m,row,answer) {
  if(row.excluded) return verdict("invalid",0,0,{kind:"input",rule:row.excluded});
  const local=truth(m,[row]);
  if(local.status!=="ready") return local;
  if(equal(answer,row.best))
    return {...local,status:"observed",action:"kept",decision:answer};
  const proof=learning(m,truth(m,m.rows,true));
  const repair=proof.status==="ready"?{changed:true,action:"repaired",decision:row.best}:{};
  return {...proof,...repair,detected:discrepancy(row,answer)};
}
function prepare(m) {
  const inputs=points(m.ins),domain=m.domain=points(m.outs);
  m.before.domain=domain;
  m.rows=inputs.map(input=>lookup(m,input,domain));
  const prev=m.before.rows=inputs.map(input=>lookup(m.before,input,domain));
  const old=truth(m.before,prev),now=m.truth=truth(m,m.rows);
  assert.equal(old.status,"ready");
  const missed=m.rows.findIndex((r,i)=>r.best&&!equal(r.best,prev[i].best));
  let checked=now;
  if(now.status==="ready") {
    if(missed>=0) checked={...now,status:"conflict",witness:discrepancy(m.rows[missed],prev[missed].best)};
    else if(m.pre.length) checked={...now,status:"conflict",witness:{kind:"domain"}};
  }
  const solved=learning(m,now);
  const repaired=checked.status==="ready"?now:
    solved.status==="ready"?{...solved,changed:true}:solved;
  m.ops=[["prior",old],["solve",solved],["check",checked],["repair",repaired]];
  m.requests=[];
  function observe(row,answer) {
    if(!row) return;
    m.requests.push([row.input,answer]);
    m.ops.push(["observe",observation(m,row,answer)]);
  }
  const candidate=m.rows.find(r=>r.best);
  if(candidate) {
    observe(candidate,candidate.best);
    if(missed>=0) observe(m.rows[missed],prev[missed].best);
    else observe(candidate,null);
  }
  observe(m.rows.find(r=>r.excluded),null);
  observe(m.rows.find(r=>r.error||r.issue),null);
  // No solution or candidate is part of these probes. Every accepted
  // program is evaluated on the entire grid, excluded points and bad shapes.
  m.probes=inputs.map(p=>p.vector).concat([null,[],[false],
    m.ins.map(([,lo],i)=>lo-(i===0?1:0)),m.ins.map(([,lo,hi],i)=>i===0?hi+1:lo)]);
  m.answers=rows=>rows.map(r=>r.best??null).concat([null,null,null,null,null]);
  return m;
}
module.exports={prepare};
