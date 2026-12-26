"use strict";
// The host times external processes, loopback requests and the WASM event
// boundary. Each result has an independently checked business outcome.
const {area,assert,run,compiler,fs,path,read,hash}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs");
const {performance}=require("node:perf_hooks");
const {file,dir,clean}=area("trends");
const output=process.argv[3], reference=process.argv[4];
const now=()=>performance.now()*1000;
const round=n=>Math.round(n*100)/100;
function summary(samples) {
  const ordered=samples.slice().sort((a,b)=>a-b);
  const pick=q=>round(ordered[Math.ceil(q*ordered.length)-1]);
  return {n:samples.length,p50:pick(.5),p95:pick(.95),samples:samples.map(round)};
}
function prepare(exe,tag) {
  const base=file(tag);
  fs.mkdirSync(base);
  const build=(src,ext,...flags)=>{
    const target=path.join(base,path.basename(src)+ext);
    run(exe,["build",...flags,src,"-o",target]);
    return target;
  };
  const version=run(exe,["--version"]).match(/EvaScript ([.\d]+)/)[1];
  return {exe,base,version,sha256:hash(fs.readFileSync(exe)),
    calc:build("tests/aot/trend-calc.eva",".exe"),
    shipping:build("examples/server/main.eva",".exe"),
    lookup:build("examples/appointments/service.eva",".exe","--storage"),
    ui:build("examples/fluxdrop/main.eva",".wasm","--wasm"),
    data:{calculator:[],shipping:[],lookup:[],frame:[],plain:[],trace:[]}};
}
function frameDriver(p) {
  const module=new WebAssembly.Module(fs.readFileSync(p));
  let painted=0, frames=0;
  const inst=new WebAssembly.Instance(module,{eva:{
    open(){return 0}, paint(){painted++;return 0},frame(){frames++;return 0},
    write(p,n){return n},stop(n){throw Error("WASM exited with "+n)}
  }});
  const api=inst.exports;
  api.main();
  const input=new Uint8Array(api.memory.buffer,api["eva-input"](),16);
  const press=key=>{
    input.set(key);
    assert.equal(api["eva-key"](key.length,0),1);
  };
  press(Buffer.from("Space"));
  const keys=[Buffer.from("Left"),Buffer.from("Right")];
  return ()=>{
    const prior=frames, draws=painted, start=now();
    for(let i=0;i<100;i++)press(keys[i%2]);
    const us=(now()-start)/100;
    assert.equal(frames-prior,100);
    assert(painted>draws);
    return us;
  };
}
async function requests(builds,kind,active=[]) {
  const lookup=kind==="lookup", rounds=12, width=20, warmup=10;
  const t=builds[active.length];
  if(t) {
    await serve(t[kind],t.base,rounds*width+warmup+(lookup?1:0),async req=>{
      if(lookup)assert.equal((await req("/appointments",{id:"R-01",key:"one",action:"book",slot:"A"}))[0],200);
      await requests(builds,kind,[...active,{t,req}]);
    },2);
    return;
  }
  // Keep both servers live and alternate the starting build on each round.
  for(let round=-1;round<rounds;round++) {
    for(const {t,req} of round%2?active.slice().reverse():active){
      for(let i=0;i<(round<0?warmup:width);i++){
        const start=now();
        const [code,result]=await req(lookup?"/appointments/R-01":"/shipping?amount=42&member=true");
        const us=now()-start;
        assert.equal(code,200);
        if(lookup)assert.deepEqual(result,{slot:"A",status:"confirmed"});
        else assert.equal(result.shipping,0);
        if(round>=0)t.data[kind].push(us);
      }
    }
  }
}
function command(t,kind,i) {
  const src="examples/appointments/quote.eva";
  const capture=path.join(t.base,"trace-"+i+".json");
  const args=kind==="plain"?["run",src]:["trace","--root","examples/appointments",src,"-o",capture];
  const start=now();
  const result=kind==="calculator"?run(t.calc,[]):run(t.exe,args);
  const us=now()-start;
  if(kind==="calculator")assert.equal(result.trim(),"2000");
  else {
    assert.deepEqual(JSON.parse(result),[0,661,719,720,721,1439,1440].map(n=>[n,n>=1440,n>=720]));
    if(kind==="trace")assert.equal(JSON.parse(read(capture)).truncated,false);
  }
  if(i>=0)t.data[kind].push(kind==="calculator"?us/2000:us);
}
async function main() {
  const builds=reference?[prepare(path.resolve(reference),"prior")]:[];
  builds.push(prepare(compiler,"current"));
  for(const t of builds){
    t.frame=frameDriver(t.ui);
    for(let i=0;i<10;i++)t.frame();
  }
  for(let i=-1;i<21;i++){
    for(const t of i%2?builds.slice().reverse():builds){
      for(const kind of i%2?["plain","trace","calculator"]:["calculator","trace","plain"])command(t,kind,i);
      const us=t.frame();
      if(i>=0)t.data.frame.push(us);
    }
  }
  for(const kind of ["shipping","lookup"])await requests(builds,kind);
  const reports=builds.map(t=>{
    const results=Object.fromEntries(Object.entries(t.data).map(([k,v])=>[k,summary(v)]));
    console.log(t.version,JSON.stringify(Object.fromEntries(Object.entries(results).map(
      ([k,v])=>[k,[v.p50,v.p95]]))));
    return {version:t.version,compiler:t.sha256,results};
  });
  if(output)fs.writeFileSync(output,JSON.stringify({schema:"evascript.samples/v1",unit:"us",reports})+"\n",{flag:"wx"});
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(clean);
