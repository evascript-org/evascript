"use strict";
// Recompute summaries from anonymized samples. The full-hour runs are
// separate from CI. A short regression cannot establish their duration.
const {assert,read,fs,hash,compiler,viewer,run,area}=require("./workspace.cjs");
const raw=name=>JSON.parse(read("docs/measurements/"+name+".json"));
const digest=file=>hash(fs.readFileSync(file));
const validHash=s=>assert.match(s,/^[a-f0-9]{64}$/);
function summary(sample,n){
  assert.equal(sample.n,n);
  assert.equal(sample.samples.length,n);
  assert(sample.samples.every(x=>Number.isFinite(x)&&x>0));
  const sorted=sample.samples.slice().sort((a,b)=>a-b);
  for(const q of [50,95])assert.equal(sample["p"+q],sorted[Math.ceil(n*q/100)-1]);
}
const startup=raw("startup-v3.0");
assert.equal(startup.schema,"evascript.startup/v1");
assert.equal(startup.target,"windows-x64");
assert(startup.rounds>=11);
assert.deepEqual(startup.compilers.map(r=>r.version),["2.7.0","3.0.0"]);
validHash(startup.viewer);
for(const record of startup.compilers){
  validHash(record.compiler);
  assert.deepEqual(Object.keys(record.cases),["examples/hello.eva","examples/tail_sum.eva","examples/appointments/quote.eva"]);
  for(const row of Object.values(record.cases)){
    assert(row.bytes>0);
    validHash(row.sha256);
    for(const m of ["buildMs","firstMs","repeatMs"])summary(row[m],startup.rounds);
  }
}
assert.deepEqual(Object.keys(startup.views),["calculator","fluxdrop","appointments","loans"]);
for(const sample of Object.values(startup.views)){
  for(const m of ["openMs","refreshMs","peakBytes"])summary(sample[m],startup.rounds);
}
const chart=JSON.parse(read("examples/appointments/tasks.json")).body.records;
for(const file of ["v2.7-windows","v3.0-before-replay","v3.0-windows"]){
  const data=raw(file);
  assert.equal(data.schema,"evascript.samples/v1");
  assert.equal(data.unit,"us");
  for(const report of data.reports){
    validHash(report.compiler);
    for(const metric of ["calculator","shipping","lookup","frame","plain","trace"])
      summary(report.results[metric],["shipping","lookup"].includes(metric)?240:21);
  }
  if(file==="v3.0-windows"){
    assert.deepEqual(data.reports.map(r=>r.compiler),startup.compilers.map(r=>r.compiler));
    const trace=chart.find(r=>r.key==="trace");
    assert.deepEqual([trace.facts[4][1],trace.facts[9][1]],
      data.reports.map(r=>Math.round((r.results.trace.p50-r.results.plain.p50)*100)/100));
    for(const key of ["calculator","shipping","lookup","frame","trace"]){
      const row=chart.find(r=>r.key===key);
      assert.deepEqual(row.sample,data.reports.map(r=>{
        const metric=r.results[key];
        return [r.version,metric.n,metric.p50,metric.p95];
      }));
    }
  }
}
for(const id of ["v2.7","v3.0"]){
  const doc=raw("endurance-"+id);
  assert.deepEqual([doc.schema,doc.target,doc.version],["evascript.endurance/v1","windows-x64",id]);
  for(const name of ["compiler","executable","entry","workload"])validHash(doc.hashes[name]);
  assert.equal(doc.hashes.entry,digest("tools/endurance.eva"));
  assert.equal(doc.hashes.workload,digest("tools/pressure.eva"));
  const rows=doc.samples,last=rows.at(-1);
  assert(rows.length>300&&last.verified>=24576000&&last.elapsedMs>=3600000);
  assert(last.memory.reclaimedKiB>=1048576&&last.memory.collections>0);
  assert.equal(rows[0].verified,0);
  for(const [i,{memory,status,elapsedMs,verified}] of rows.entries()){
    assert.equal(status,i===rows.length-1?"passed":"running");
    assert.equal(verified%2048,0);
    assert.equal(memory.deferred,0);
    assert(memory.lastLive<2048&&memory.peakAtCollection<3*1024**2);
    assert(memory.remainder>=0&&memory.remainder<1024);
    if(!i)continue;
    const prev=rows[i-1];
    assert(elapsedMs>prev.elapsedMs&&verified>prev.verified);
    assert(memory.collections>=prev.memory.collections);
    assert(memory.reclaimedKiB>=prev.memory.reclaimedKiB);
  }
}
// Keep the original per-minute JSON lines. A short run or an interrupted
// observation cannot substitute for a completed service check.
function serviceHistory(source){
  const rows=source.trim().split(/\r?\n/).map(line=>JSON.parse(line));
  const final=rows.pop();
  assert.equal(rows.length,60);
  for(const [i,row] of rows.entries()){
    const minute=i+1;
    assert(Number.isSafeInteger(row.elapsedMs)&&row.elapsedMs>=minute*60000);
    if(i)assert(row.elapsedMs>rows[i-1].elapsedMs);
    assert.deepEqual(row,{cycles:minute*240,checked:minute*1440,elapsedMs:row.elapsedMs});
  }
  const last=rows.at(-1);
  assert.equal(final.run,"hour");
  assert.equal(final.status,"passed");
  assert(Number.isSafeInteger(final.elapsedMs)&&final.elapsedMs>=last.elapsedMs);
  assert.equal(final.requests,last.checked+3);
  assert.deepEqual([final.restarts,final.events],[2,3]);
  validHash(final.server);
  assert.equal(final.compiler,startup.compilers.at(-1).compiler);
  const stop=final.metrics.match(/^STOP requests=(\d+) connections=(\d+) peakClients=(\d+) expired=0 arenaGrowth=0 peakScratch=(\d+) reclaimedKiB=(\d+) workers=4 busyWorkers=4 handlerErrors=0$/);
  assert(stop,final.metrics);
  const [served,connections,peak,scratch,reclaimed]=stop.slice(1).map(Number);
  assert.equal(served,final.requests);
  assert.equal(connections,served);
  assert(peak>=2&&peak<=6&&scratch>0&&reclaimed>0);
  return final;
}
const service=serviceHistory(read("docs/measurements/appointments-v3.0.jsonl"));
// This switch is for reproducing these exact images. Future compilers may
// change bytes without invalidating a historical measurement.
if(process.argv[4]==="--reproduce"){
  const {file,clean}=area("repro-measurements");
  try{
    const current=startup.compilers.at(-1);
    assert.equal(current.compiler,digest(compiler));
    assert.equal(startup.viewer,digest(viewer));
    assert.equal(startup.viewerBytes,fs.statSync(viewer).size);
    const out=file("service.exe");
    const built=JSON.parse(run(compiler,["package","build","examples/appointments/eva.lock",
      "--root","examples/appointments","--entry","service.eva","--target","storage","-o",out]));
    assert.equal(built.sha256,service.server);
    assert.equal(digest(out),service.server);
    const expected=Object.entries(current.cases).map(([path,row])=>[path,row.sha256,row.bytes]);
    expected.push(["tools/endurance.eva",raw("endurance-v3.0").hashes.executable]);
    for(const [src,sha,bytes] of expected){
      const out=file(sha+".exe");
      run(compiler,["build",src,"-o",out]);
      assert.equal(digest(out),sha,src);
      if(bytes)assert.equal(fs.statSync(out).size,bytes);
    }
  }finally{clean()}
}
console.log("Startup, latency, viewer samples and all three hour-long observation series checked.");
