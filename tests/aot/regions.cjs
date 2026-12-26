"use strict";
const {area,assert,run,compiler,viewer,fs,read,hash}=require("./workspace.cjs");
const {file,clean,reset,view,project,write,src}=area("regions");
try {
  for(const [name,expected] of [["regions","Region checks passed"],["churn","item-1200000"]]) {
    const entry="tests/aot/"+name+".eva", dest=file(name+".wasm");
    run(compiler,["build","--wasm",entry,"-o",dest]);
    const module=new WebAssembly.Module(fs.readFileSync(dest));
    let out="";
    const wasm=new WebAssembly.Instance(module,{eva:{
      write(p,n){out+=Buffer.from(wasm.exports.memory.buffer,p,n).toString();return n},
      stop(code){throw Error("wasm "+code+" "+out)}
    }});
    assert.equal(wasm.exports.main(),0);
    assert.equal(out.trim(),expected);
    assert.equal(run(compiler,["run",entry]).trim(),expected);
  }
  const result=run(compiler,["run","tests/aot/pressure.eva"]).trim().split(/\r?\n/).map(JSON.parse).at(-1);
  assert.equal(result.status,"passed");
  assert(result.verified>=4194304);
  assert(result.memory.reclaimedKiB>=1048576);
  assert.equal(result.memory.deferred,0);
  assert(result.memory.peakAtCollection<3*1024**2);
  assert(result.memory.lastLive<2048);
  reset();
  const card=view("tasks","--case",3);
  assert.equal(card.state,1);
  assert.equal(card.selected.task.status,"ok");
  assert(card.selected.task.reclaimedBytes>8388608);
  assert(card.selected.caller && card.selected.source);
  assert.deepEqual(view("tasks","--case",7).selected.task.started,false);
  assert.equal(view("tasks","--page","failures").filtered,5);
  assert.match(run(viewer,["--folder",project,"--graph","tasks","--window-test"]),/workbench window passed/);
  const evidence=JSON.parse(read("docs/measurements/v2.7-windows.json"));
  for(const test of evidence.reports)for(const row of Object.values(test.results)){
    const samples=row.samples.slice().sort((a,b)=>a-b);
    assert.equal(samples.length,row.n);
    assert.equal(row.p50,samples[Math.ceil(.5*row.n)-1]);
    assert.equal(row.p95,samples[Math.ceil(.95*row.n)-1]);
  }
  assert.deepEqual(view("tasks","--case",12).selected.sample,evidence.reports.map(b=>
    [b.version,b.results.trace.n,b.results.trace.p50,b.results.trace.p95]));
  const stored=JSON.parse(read(src("tasks.json")));
  stored.body.records[0].caller=["../outside.eva",1];
  stored.digest=hash(JSON.stringify(stored.body));
  write("tasks.json",stored);
  assert.notEqual(view("tasks").state,1);
  console.log("Native and WASM region checks passed",result);
} finally { clean() }
