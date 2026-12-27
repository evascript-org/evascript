"use strict";
// Exercise the actual retained tree. Read each cell back from the WASM
// paint interface, then compare the Windows and WASM keyboard replays.
const {assert,fs,path,read,run}=require("./workspace.cjs");
const {host,native,replay}=require("./scene-host.cjs");
const base=path.resolve(process.argv[2]||"bin/EvaBench");
const data=JSON.parse(read(process.argv[3]||"docs/measurements/appointments-v3.1.json"));
const wasm=fs.readFileSync(base+".wasm");
const app=host(wasm);
let frame=app.start(), examined=0;
const index=new Map(frame.tree.map(([id],i)=>[id,i]));
const node=id=>frame.tree[index.get(id)];
const label=id=>node(id)[7];
const click=id=>{
  assert(!(node(id)[12] & 24),"Hidden or disabled "+id);
  frame=app.click(index.get(id));
};
const standard=["eva31","eva30","rust","go","py"];
const tuned=["eva31","eva30-wide","rust-pool","go-win-pool","py-pool"];
const control=["eva31","eva31-no-reuse","eva31-old-sql","eva31-wide","eva30-wide"];
const go=["go-win-pool","go-pool","eva31","rust-pool","py-pool"];
const groups=[
  [["reads",tuned],["retries",tuned],["history",tuned],["http",tuned],["extended",["eva31"]]],
  [["single",standard],["defaultReads",standard],["defaultMix",standard],["capacity",["eva31","eva30-wide","eva30"]]],
  [["serial",tuned],["moves",tuned],["races",tuned]],
  [["reads",control],["retries",control],["reads",go],["retries",go],["defaultReads",tuned]],
  [["existing",standard],["fresh",standard],["source",standard],["existing",tuned],["fresh",tuned]]
];
assert(label("completion").includes(data.passed+" / "+data.attempts));
for(const [tab,pages] of groups.entries()){
  click("tab"+tab);
  for(const [page,[group,names]] of pages.entries()){
    click("page"+page);
    const code=group==="source", boot=tab===4&&!code;
    const rows=code?data.sources:(boot?data.startup:data.workloads)[group];
    if(data.pilot&&!rows)continue;
    assert(rows,group);
    const keys=code?["lines","physical","nonspace","bytes"]:boot?["p50","p95","private","rss"]:
      ["moves","races"].includes(group)?["rps","durableRps","post95","batch95"]:["rps","p95","private","rss"];
    for(const [i,name] of names.entries()){
      if(data.pilot&&!rows[name])continue;
      const r=rows[name];
      assert(r,name);
      click("pick"+i);
      assert(label("focus").includes(label("pick"+i)));
      if(!code)assert.equal(label("done"+i),r.passed+" / "+r.planned);
      if(!code&&!r.complete)assert(label("reason").includes("#"));
      for(const [j,k] of keys.entries()){
        const value=label("v"+i+"-"+j);
        if(!code&&!r.complete)assert.equal(value,"—");
        else{
          const n=Number(value.replaceAll(",",""));
          const tolerance=code?0:!boot&&j===0?0.501:0.00501;
          assert(Math.abs(n-r[k])<=tolerance,[group,name,k,n,r[k]].join(" "));
        }
        examined++;
      }
    }
    for(let i=names.length;i<5;i++)assert(node("pick"+i)[12]&16);
    for(const [j,key] of keys.entries()){
      click("head"+j);
      const visible=names.map(name=>rows[name]).filter(r=>r&&(code||r.complete));
      const max=Math.max(...visible.map(r=>r[key]));
      if(max>0) {
        const row=names.findIndex(n=>rows[n]&&(code||rows[n].complete)&&rows[n][key]===max);
        assert.notEqual(node("b"+row+"-31")[9],"#E1EBE7");
      }
    }
  }
}
const keys=["Right","Left","2","Right","3","Right","Right","4","Right","5","Right","Right","1"];
assert.deepEqual(native(run(base+".exe",["--inspect",...keys])),replay(wasm,keys));
console.log("EvaBench matched "+examined+" metric cells, chart filters and native keyboard frames.");
