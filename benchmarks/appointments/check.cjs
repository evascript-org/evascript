"use strict";
// Independent reduction of one local run. No database, network or benchmark
// process is opened here. Use a complete, private trial directory.
const fs=require("node:fs"),path=require("node:path");
const assert=require("node:assert/strict"),{createHash}=require("node:crypto");
assert(process.argv[2],"Supply the trial directory");
const dir=path.resolve(process.argv[2],"out");
const raw=name=>fs.readFileSync(path.join(dir,name));
const read=name=>JSON.parse(raw(name));
const lines=name=>raw(name).toString("utf8").trim().split(/\r?\n/).map(s=>JSON.parse(s));
const report=read("comparison.json"),summary=read("summary.json"), inventory=read("inventory.json");
const attempts=lines("http.jsonl"),plan=read("plan.json"),starts=lines("starts.jsonl");
const passing=r=>r.status==="passed";
const sum=(xs,f)=>xs.reduce((n,r)=>n+f(r),0);
const sort=xs=>[...xs].sort((a,b)=>a-b);
const median=xs=>{
  const ordered=sort(xs),mid=Math.floor(xs.length/2);
  assert(ordered.length);
  return xs.length%2?ordered[mid]:(ordered[mid-1]+ordered[mid])/2;
};
const near=(a,b)=>assert(Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=0.0000501,a+" vs "+b);
const hash=x=>createHash("sha256").update(x).digest("hex");
for(const f of ["starts.jsonl","http.jsonl","plan.json","inventory.json","retirement.json","compatibility.json"])
  assert.equal(summary.digests[f],hash(raw(f)),f);
for(const [name,image] of Object.entries(inventory.binaries)){
  const blob=fs.readFileSync(path.join(dir,"..","bin",name+".exe"));
  assert.equal(image.sha256,hash(blob),name);
  assert.equal(image.bytes,blob.length);
  if(report.images[name])assert.equal(report.images[name].sha256,image.sha256,name);
}
for(const [name,row] of Object.entries(inventory.sources)){
  for(const k of ["physical","nonspace","lines","bytes"])
    assert.equal(report.sources[name][k],sum(row.files,r=>r[k]));
}
assert.equal(plan.length,310);
assert.equal(attempts.length,plan.length);
assert.equal(starts.length,648);
const mistakes=[],covered=new Set();
function validate(rows,group,name,r){
  assert(rows.length>0);
  for(const receipt of rows){
    assert(!covered.has(receipt),"a receipt occurred in multiple groups");
    covered.add(receipt);
  }
  assert.equal(r.planned,rows.length);
  const good=rows.filter(passing);
  assert.equal(r.passed,good.length);
  assert.equal(r.complete,rows.length===good.length);
  assert.deepEqual(sort(rows.map(x=>x.round)),rows.map((_,i)=>i+1));
  for(const x of rows.filter(x=>!passing(x))){
    assert.equal(x.status,"failed");
    mistakes.push({group,server:name,round:x.round,error:x.error});
  }
  return good;
}
for(const [group,services] of Object.entries(report.startup)){
  for(const [name,r] of Object.entries(services)){
    const rows=starts.filter(x=>x.server===name&&x.database===group);
    const good=validate(rows,group,name,r);
    assert.equal(rows.length,36);
    assert.deepEqual(sort(rows.map(x=>x.position)),rows.map((_,i)=>1+Math.floor(i/4)));
    if(!good.length)continue;
    const times=good.map(x=>x.readyMs);
    near(r.p50,median(times));
    near(r.p95,sort(times)[Math.ceil(good.length*0.95)-1]);
    near(r.listen,median(good.map(x=>x.listeningMs)));
    near(r.minMs,Math.min(...times));
    near(r.maxMs,Math.max(...times));
    for(const k of ["rss","private"])near(r[k],median(good.map(x=>x[k]))/2**20);
  }
}
for(const [i,r] of attempts.entries()){
  for(const [key,value] of Object.entries(plan[i]))assert.equal(r[key],value);
  assert.equal(r.ordinal,i+1);
  assert(Date.parse(r.endUtc)>=Date.parse(r.startUtc));
  if(!passing(r))continue;
  assert.equal(r.diskVerified,true);
  const n=r.All.N,c=r.Clients,w=r.waves;
  for(const v of [r.elapsedTicks,r.ticksPerSecond])assert(Number.isSafeInteger(v)&&v>0);
  near(r.ElapsedMs,1000*r.elapsedTicks/r.ticksPerSecond);
  near(r.RPS,n*r.ticksPerSecond/r.elapsedTicks);
  assert.equal(r.Warm,r.Scenario==="burst"?c:6*c);
  assert.equal(r.Batches.N,["race","live","burst"].includes(r.Scenario)?w:0);
  assert(r.memory.timedSamples>=0);
  if(r.ElapsedMs>=250)assert(r.memory.timedSamples>=2);
  assert.equal(n,r.OK+r.Expected409);
  assert.equal(n,r.Reads.N+r.Writes.N);
  assert.equal(r.eventsAfter,({history:5766,seed:2,empty:0})[r.database]+r.Commits);
  if(r.duration)assert(r.ElapsedMs>=r.duration);
  if(r.Scenario==="race")assert.deepEqual([n,r.Commits,r.Expected409],[w*(c+1),2*w,(c-1)*w]);
  if(r.Scenario==="live")assert.deepEqual([n,r.Commits,r.Writes.N],[w*c,w,w]);
  if(r.Scenario==="burst")assert.deepEqual([n,r.Sockets],[w*c,(w+1)*c]);
  if(r.Scenario==="commit")assert.deepEqual([n,r.Commits],[3*w,3*w]);
  if(r.Scenario==="mix"){
    const v=r.Counts;
    assert.equal(v.length,6);
    assert.equal(sum(v,x=>x),n);
    assert.equal(v[2]+v[3],r.Expected409);
    assert.equal(v[4]+v[5],r.Reads.N);
    assert.equal(r.Commits,0);
    assert(Math.max(...v)-Math.min(...v)<=1);
  }
}
for(const [group,services] of Object.entries(report.workloads)){
  for(const [name,r] of Object.entries(services)){
    const good=validate(attempts.filter(x=>x.group===group&&x.server===name),group,name,r);
    if(!good.length)continue;
    const rates=good.map(x=>x.RPS);
    near(r.rps,median(rates));
    near(r.minRps,Math.min(...rates));
    near(r.maxRps,Math.max(...rates));
    for(const [k,q] of [["p50","P50ms"],["p95","P95ms"],["p99","P99ms"]])
      near(r[k],median(good.map(x=>x.All[q])));
    near(r.maxMs,Math.max(...good.map(x=>x.All.MaxMs)));
    for(const k of ["rss","private"])near(r[k],median(good.map(x=>x.memory[k]))/2**20);
    for(const k of ["peakRss","peakPrivate"])near(r[k],Math.max(...good.map(x=>x.memory[k]))/2**20);
    for(const [k,field] of [["post95","Writes"],["batch95","Batches"]]){
      if(good[0][field].N)near(r[k],median(good.map(x=>x[field].P95ms)));
      else assert.equal(r[k],null);
    }
    assert.equal(r.sampled,good.filter(x=>x.memory.timedSamples>0).length);
    assert.equal(r.checked,sum(good,x=>x.All.N));
    assert.equal(r.commits,sum(good,x=>x.Commits));
    assert.equal(r.conflicts,sum(good,x=>x.Expected409));
    if(r.commits)near(r.durableRps,median(good.map(x=>1000*x.Commits/x.ElapsedMs)));
  }
}
assert.equal(covered.size,starts.length+attempts.length);
const successful=attempts.filter(passing);
assert.equal(report.attempts,attempts.length);
assert.equal(report.passed,successful.length);
assert.equal(report.starts,starts.length);
assert.equal(report.total,sum(successful,x=>x.All.N));
assert.equal(report.commits,sum(successful,x=>x.Commits));
assert.equal(report.conflicts,sum(successful,x=>x.Expected409));
const order=xs=>xs.map(r=>[r.group,r.server,r.round,r.error].join("/")).sort();
assert.deepEqual(order(report.failures),order(mistakes));
console.log("Recalculated "+starts.length+" startup attempts and "+attempts.length+" HTTP rounds. "+
  report.total+" verified responses, "+report.commits+" durable changes, "+mistakes.length+" failed rounds.");
