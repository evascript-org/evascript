"use strict";
// Offline checks for the public aggregate. Keep individual timings and
// machine-specific records in the private trial directory.
const {assert,fs,path,area,compiler,read,hash,run}=require("./workspace.cjs");
const digest=file=>hash(fs.readFileSync(file));
const directory="docs/measurements/";
const benchmark=directory+"appointments-v3.1.json";
const longRun=directory+"appointments-stability-v3.1.json";
const isHash=value=>assert.match(value,/^[0-9a-f]{64}$/);
function validateHour(h){
  assert.equal(h.schema,"evascript.appointment-stability/v1");
  assert.equal(h.status,"passed");
  assert(h.elapsedMs>=3600000);
  isHash(h.compiler);
  isHash(h.server);
  assert.deepEqual([h.samples,h.cycles,h.checked,h.requests,h.restarts,h.events],
    [60,14400,86400,86403,2,3]);
  assert.equal(h.connections,h.requests);
  assert.equal(h.opened+h.reused,h.requests);
  assert.equal(h.closed,h.opened);
  assert.equal(h.workers,4);
  assert(h.opened>0&&h.opened<=2*h.workers);
  assert(h.peakClients>=2&&h.peakClients<=6);
  for(const key of ["busy","expired","handlerErrors","arenaGrowth"])assert.equal(h[key],0,key);
  return h;
}
function summarizeHour(source){
  const rows=read(source).trim().split(/\r?\n/).map(s=>JSON.parse(s));
  const stop=rows.pop();
  assert.equal(stop.run,"hour");
  let elapsed=0;
  for(const [i,row] of rows.entries()){
    assert.equal(row.cycles,(i+1)*240);
    assert.equal(row.checked,6*row.cycles);
    assert(row.elapsedMs>elapsed&&row.elapsedMs>=row.cycles*250);
    elapsed=row.elapsedMs;
  }
  assert(stop.elapsedMs>=elapsed);
  const selected={schema:"evascript.appointment-stability/v1",samples:rows.length,
    cycles:rows.at(-1).cycles,checked:rows.at(-1).checked};
  for(const key of ["compiler","server","elapsedMs","requests","opened","reused","closed",
                    "busy","restarts","events","status"])selected[key]=stop[key];
  const metrics=Object.fromEntries([...stop.metrics.matchAll(/(\w+)=(\d+)/g)].map(m=>[m[1],+m[2]]));
  assert.equal(metrics.requests,selected.requests);
  for(const key of ["connections","peakClients","expired","handlerErrors","arenaGrowth","workers"])
    selected[key]=metrics[key];
  return validateHour(selected);
}

const standard=["eva31","eva30","rust","go","py"];
const tuned=["eva31","eva30-wide","rust-pool","go-win-pool","py-pool"];
const union=[...new Set([...standard,...tuned])];
const extended=[...tuned,"eva31-wide","eva31-old-sql","eva31-no-reuse","go-pool"];
const counts={
  single:[union,5,1,"workspace"],defaultReads:[union,5,32,"workspace"],
  defaultMix:[standard,3,32,"mix"],capacity:[["eva30","eva30-wide","eva31"],3,128,"burst"],
  reads:[extended,5,128,"workspace"],history:[tuned,3,128,"history"],http:[tuned,3,128,"health"],
  serial:[tuned,5,1,"commit"],moves:[tuned,5,128,"live"],races:[tuned,5,128,"race"],
  retries:[extended,5,128,"mix"],extended:[["eva31"],1,128,"mix"]
};
const keys=(obj,names)=>assert.deepEqual(Object.keys(obj).sort(),[...names].sort());
function check(data,history){
  assert.equal(data.schema,"evascript.appointment-benchmark/v1");
  assert.equal(data.baseline,"9bb311ff38840f2cae43980697c4c333ad8d3ea1");
  assert.equal(data.images.eva30.sha256,"7b1d7dae9fd2b9da58d7c0cb7ae117f33afe86d2693a7a228db7ac9c4bf154ce");
  for(const row of Object.values(data.images)){
    isHash(row.sha256);
    assert(Number.isSafeInteger(row.bytes)&&row.bytes>0);
  }
  assert.equal(history.compiler,data.images.compiler31.sha256);
  assert.equal(history.server,data.images.eva31.sha256);
  for(const key of ["eva30","rust","go-win"])assert.equal(data.sqlite[key],data.sqlite.eva31);
  keys(data.sources,standard);
  for(const x of Object.values(data.sources)){
    assert(x.lines>0&&x.physical>=x.lines&&x.nonspace>x.lines&&x.bytes>=x.nonspace);
  }
  assert.deepEqual(data.acceptance,{configurations:13,matchingResponses:56,minuteCases:2882,
    accepted:722,refused:2160,commits:5764});
  for(const [name,n] of [["eva31",30720],["eva31-no-reuse",1536]]){
    const row=data.retirement[name];
    assert.equal(row.requests,n);
    assert.equal(row.connections,128);
    assert.equal(row.peakClients,128);
    assert.equal(row.opened,row.closed);
    assert.equal(row.opened+row.reused,n);
    if(name==="eva31")assert(row.opened<=2*row.workers&&row.reused>0);
    else assert.equal(row.reused,0);
    for(const key of ["busy","expired","handlerErrors","arenaGrowth"])assert.equal(row[key],0);
    assert(row.unchanged&&row.normalExit);
  }
  let attempts=0,passed=0,starts=0,errors=0,total=0,commits=0,conflicts=0;
  function checkRow(name,group,r,n){
    assert.equal(r.planned,n);
    assert(Number.isInteger(r.passed)&&r.passed>=0&&r.passed<=n);
    assert.equal(r.complete,r.passed===n);
    const failed=data.failures.filter(x=>x.server===name&&x.group===group);
    assert.equal(failed.length,n-r.passed);
    assert.equal(new Set(failed.map(x=>x.round)).size,failed.length);
    for(const x of failed)assert(x.round>=1&&x.round<=n&&x.error.length>0);
    errors+=failed.length;
    if(r.passed)assert(r.p50>=0&&r.p95>=r.p50&&r.private>0&&r.rss>0);
    else assert(!("p50" in r)&&!("rps" in r));
  }
  keys(data.startup,["existing","fresh"]);
  for(const [group,values] of Object.entries(data.startup)){
    keys(values,union);
    for(const [name,r] of Object.entries(values)){
      checkRow(name,group,r,36);
      if(r.passed)assert(r.minMs<=r.p50&&r.p95<=r.maxMs&&r.listen<=r.p50);
      starts+=r.planned;
    }
  }
  keys(data.workloads,Object.keys(counts));
  for(const [group,[names,n,c,mode]] of Object.entries(counts)){
    const values=data.workloads[group];
    keys(values,names);
    for(const [name,r] of Object.entries(values)){
      checkRow(name,group,r,n);
      assert.deepEqual([r.clients,r.mode],[c,mode]);
      attempts+=n;
      passed+=r.passed;
      if(!r.passed)continue;
      assert(r.checked>0&&r.minRps>0&&r.minRps<=r.rps&&r.rps<=r.maxRps);
      assert(r.p95<=r.p99&&r.p99<=r.maxMs);
      assert(r.rss<=r.peakRss&&r.private<=r.peakPrivate);
      assert(r.sampled>=0&&r.sampled<=r.passed);
      if(["workspace","history","health","mix"].includes(mode))assert.equal(r.sampled,r.passed);
      const writes=({commit:96,live:64,race:48})[mode]||0;
      assert.equal(r.commits,writes*r.passed);
      if(writes)assert(r.durableRps>0&&r.durableRps<=r.rps);
      else assert.equal(r.durableRps,null);
      const fixed=({commit:96,live:64*128,race:24*129,burst:4*128})[mode];
      if(fixed)assert.equal(r.checked,fixed*r.passed);
      if(mode==="mix")assert(Math.abs(r.conflicts*3-r.checked)<=4*r.passed);
      else assert.equal(r.conflicts,mode==="race"?24*127*r.passed:0);
      total+=r.checked;
      commits+=r.commits;
      conflicts+=r.conflicts;
    }
  }
  assert.equal(starts,648);
  assert.equal(attempts,310);
  assert.equal(errors,data.failures.length);
  assert.deepEqual([starts,attempts,passed,total,commits,conflicts],
    [data.starts,data.attempts,data.passed,data.total,data.commits,data.conflicts]);
}
function reproduce(data){
  const {clean,file}=area("rebuild-benchmark");
  try {
    assert.equal(digest(compiler),data.images.compiler31.sha256);
    const output=file("service.exe");
    const build=JSON.parse(run(compiler,["package","build","examples/appointments/eva.lock",
      "--root","examples/appointments","--entry","service.eva","--target","storage","-o",output]));
    assert.equal(build.sha256,data.images.eva31.sha256);
    assert.equal(digest(output),build.sha256);
    assert.equal(fs.statSync(output).size,data.images.eva31.bytes);
  } finally {clean()}
}
if(process.argv[2]==="--save-hour"){
  const h=summarizeHour(process.argv[3]);
  fs.writeFileSync(process.argv[4],JSON.stringify(h,null,2)+"\n",{flag:"wx"});
  console.log("Verified 60 samples, 86,403 requests, cleanup and two restarts.");
}else{
  const comparison=JSON.parse(read(benchmark));
  const stability=validateHour(JSON.parse(read(longRun)));
  check(comparison,stability);
  if(process.argv.includes("--reproduce"))reproduce(comparison);
  const source=process.argv.indexOf("--hour");
  if(source>=0)assert.deepEqual(summarizeHour(path.resolve(process.argv[source+1])),stability);
  console.log("Verified v3.1 aggregate, 648 start attempts, 310 HTTP rounds, failures and service identity.");
}
