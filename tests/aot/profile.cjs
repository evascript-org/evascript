"use strict";
const {area,assert,run,read,fs,compiler,viewer}=require("./workspace.cjs");
const w=area("profile");
const file=w.file("采集 01.json");
const record=(dst,source,flags=[])=>run(compiler,["run","--profile",dst,...flags,source]);
const view=(path,args,status=0)=>run(viewer,["--profile",path,...args],status);
const readReport=f=>JSON.parse(read(f));
function invariants(doc) {
  assert.equal(doc.schema,"evascript.profile/v1");
  assert.equal(doc.cpuUnit,process.platform==="win32"?"cycles":"ns");
  assert(doc.cpu>0 && doc.elapsedNs>0 && doc.memory.peakAtBoundary>=doc.memory.usedBytes);
  let last=-1, cpu=0, wall=0;
  for(const f of doc.functions){
    assert(f.id>last && f.id<512);
    last=f.id;
    assert(!/[\\/:]/.test(f.file) && f.line>=1);
    assert(f.elapsedNs>=f.selfNs && f.selfNs>=0 && f.maxNs<=f.elapsedNs);
    assert(f.cpu>=f.selfCpu && f.selfCpu>=0 && f.calls>0);
    cpu+=f.selfCpu;
    wall+=f.selfNs;
  }
  assert(cpu<=doc.cpu && wall<=doc.elapsedNs);
  assert.equal(doc.tasks.length,Math.min(doc.jobs,2048));
}
try {
  const sample="examples/profile.eva";
  const original=run(compiler,["run",sample]);
  assert.deepEqual(JSON.parse(original),[179997,2000001000000,[320400,720600,2881200,180300]]);
  assert.equal(record(file,sample),original);
  const doc=readReport(file), json=read(file);
  invariants(doc);
  assert.equal(doc.entry,"profile.eva");
  assert.equal(doc.groups,1);
  assert.equal(doc.jobs,4);
  assert(doc.tasks.every((t,i)=>t[0]===1 && t[1]===i && t[2]<2 && t[3]===0 && !t[10]));
  assert(doc.memory.collections>0 && doc.memory.reclaimedBytes>0);
  const f=Object.fromEntries(doc.functions.map(r=>[r.name,r]));
  assert.equal(f.survey.line,8);
  assert.equal(f.weight.calls,1);
  assert.equal(f.survey.collections,doc.memory.collections);
  for(const a of ["cpu","elapsedNs"]){
    const own=a==="cpu"?"selfCpu":"selfNs";
    assert.equal(f.census[a],f.census[own]+f.survey[a]+f.weight[a]);
  }
  assert(!f.region,"worker execution must not be charged to the coordinator");
  assert(!json.includes("examples/") && !json.includes(w.dir));
  assert.match(run(compiler,["run","--profile",file,sample],1),/new profile output file/);
  assert.equal(read(file),json);
  for(const flags of [["run","--kernel"],["check"],["run","--tools"],["run","--ui"],["run","--storage"]])
    run(compiler,[...flags,"--profile",w.file("reject.json"),sample],1);
  assert(!fs.existsSync(w.file("reject.json")));
  const nested=w.src("调度器.eva"), record2=w.file("mixed.json");
  w.write("调度器.eva",`(import "std/task" :as task)
(import "std/collections" :as seq)
(fn mixed [i] (if (= i 2) (fail "secret failure") i))
(fn increment [i] (+ i 1))
(fn test []
  (let [a (task/run 2 mixed [0 1 2 3] {})
        b (task/run 2 mixed [4 5] {:cancelled true})
        c (task/run 2 mixed [] {})
        d (map increment (seq/indices 65539))]
    [(count (get a :errors)) (get b :cancelled) (task/checked c) (get d 65538)]))
(print (json (test)))`);
  assert.deepEqual(JSON.parse(record(record2,nested,["--auto-parallel"])),[1,2,[],65539]);
  const mixed=readReport(record2);
  invariants(mixed);
  assert.equal(mixed.entry,"调度器.eva");
  assert(!read(record2).includes("secret failure"));
  assert.equal(mixed.groups,3);
  assert.deepEqual(mixed.tasks.map(r=>[r[0],r[1],r[3],r[10]]),
    [[1,0,0,0],[1,1,0,0],[1,2,1,0],[1,3,0,0],[2,0,2,2],[2,1,2,2]]);
  assert([0,1].includes(mixed.autoGroups));
  assert.equal(mixed.autoItems,65539*mixed.autoGroups);
  w.write("many.eva",`(import "std/task" :as t)
(import "std/collections" :as s)
(fn id [x] x)
(print (count (t/map-ordered 2 id (s/indices 2050))))`);
  const many=w.file("many.json");
  assert.equal(record(many,w.src("many.eva")).trim(),"2050");
  const big=readReport(many);
  invariants(big);
  assert.equal(big.jobs,2050);
  w.write("empty.eva",'(print "ok")');
  const empty=w.file("empty.json");
  assert.equal(record(empty,w.src("empty.eva")).trim(),"ok");
  assert.equal(readReport(empty).functions.length,0);
  if(!process.argv.includes("--portable")){
    const dump=(name,...args)=>view(name,[...args,"--dump"]);
    assert.match(dump(file),/运行概览[\s\S]+CPU 热点[\s\S]+内存与回收[\s\S]+并发任务/);
    assert.match(dump(file,"--page","memory"),new RegExp("已回收 "+doc.memory.reclaimedBytes+" B"));
    const sorted=dump(file,"--page","cpu").split("\n").filter(t=>t.includes("第 ")&&t.includes(" 行"));
    assert.equal(sorted.length,doc.functions.length);
    [...doc.functions].sort((a,b)=>b.selfCpu-a.selfCpu).forEach((r,i)=>assert(sorted[i].includes(r.name)));
    assert.match(dump(file,"--page","elapsed"),/含下级.*单次最长/);
    assert.match(dump(record2,"--page","tasks"),/出错[\s\S]*取消（未启动）/);
    assert.match(dump(many,"--page","tasks"),/后 2 笔未显示/);
    assert.match(dump(empty),/没有进入独立/);
    assert.match(view(file,["--window-test"]),/profile window passed, 5 pages/);
    assert.match(view(file,["--inspect","--find","census"]),/^files=1\r?$/m);
    for(const flags of [["--page","fake"],["--step",1],["--folder","examples"],["--expansion",file]])
      view(file,[...flags,"--dump"],2);
    for(const change of [
      r=>r.schema="bad", r=>r.functions[0].name="x\n(open)", r=>r.entry="../secret",
      r=>r.functions[0].selfCpu=r.cpu+1, r=>r.functions[1].id=0,
      r=>r.memory.usedBytes=-1, r=>r.tasks[0][1]=2, r=>r.tasks.pop(), r=>r.tasks[0][3]=4,
      r=>r.tasks[1][7]=1024, r=>r.tasks[0][10]=2, r=>r.cpuUnit="hz",r=>r.extra="text"
    ]){
      const m=JSON.parse(json);change(m);
      const path=w.file("invalid.json");
      fs.writeFileSync(path,JSON.stringify(m));
      assert.match(view(path,["--dump"],1),/性能记录无效/);
    }
  }
  assert.equal(read(file),json);
  console.log("Profile verified: unchanged output, exact nested costs, GC, 2050 jobs, errors, cancellation, CPU and time",
    process.argv.includes("--portable")?"":"and five native pages");
}finally{w.clean();}
