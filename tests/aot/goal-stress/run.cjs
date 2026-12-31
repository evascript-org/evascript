"use strict";
// No network, external packages or installed SDK. Each build and each
// receiver runs in a new owned directory, including on a failed assertion.
const {area,assert,compiler,fs,hash,path,read,run}=require("../workspace.cjs");
const cp=require("node:child_process"), os=require("node:os");
const {createHash}=require("node:crypto");
const host=process.platform==="win32"?"windows":"linux";
function options(args) {
  const o={seed:0x5a170042,offset:0,batch:24,count:64,target:"both",soak:0,progress:false};
  const seen=new Set();
  for(let i=0;i<args.length;i++) {
    const key=args[i].slice(2);
    assert(args[i].startsWith("--")&&!seen.has(key),"Unexpected argument "+args[i]);
    seen.add(key);
    if(key==="progress") o.progress=true;
    else if(key==="full") o.count=4096;
    else if(["count","seed","soak","sample","batch","offset"].includes(key)) {
      const s=args[++i];
      assert(/^(?:\d+|0x[\da-f]+)$/i.test(s)&&Number.isSafeInteger(Number(s)),"Expected integer for "+key);
      o[key]=Number(s);
    } else if(["work","report","target"].includes(key)) {
      o[key]=args[++i]; assert(o[key],"Missing "+key);
    } else throw Error("Unknown option "+key);
  }
  assert(["native","wasm","both"].includes(o.target));
  assert(!seen.has("full")||!seen.has("count"));
  assert(o.seed<=0xffffffff&&o.batch>0&&o.batch<=64&&o.count>0&&o.offset+o.count<=1000000);
  if(seen.has("soak")) {
    assert(o.soak>0&&o.soak<=1000000);
    assert(!["count","offset","full","batch","seed"].some(k=>seen.has(k)));
    o.sample??=Math.ceil(o.soak/1000);
    assert(o.sample>0&&o.sample<=o.soak);
  } else assert(!seen.has("sample"));
  o.targets=o.target==="both"?[host,"wasm"]:[o.target==="native"?host:"wasm"];
  return o;
}
const trace=event=>console.error(JSON.stringify(event));
const elapsed=start=>Math.round(performance.now()-start);
function wasm(image,onLine) {
  let part="";
  const vm=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(image)),{eva:{
    write(p,n) {
      const lines=(part+Buffer.from(vm.exports.memory.buffer,p,n).toString("utf8")).split("\n");
      part=lines.pop();
      for(const line of lines) onLine(line.replace(/\r$/,""));
      return n;
    },
    stop(code){throw Error("Wasm exit "+code+" "+part.slice(-400));}
  }});
  assert.equal(vm.exports.main(),0);
  assert.equal(part,"","Truncated Wasm output");
}
// Keep the process alive while its PID and telemetry are visible to an
// independent OS sampler. Only this child is stopped on a parse failure.
async function stream(image,settings,onLine) {
  const child=cp.spawn(image,[],{...settings,windowsHide:true,stdio:["ignore","pipe","pipe"]});
  let error,tail="",part="";
  const done=new Promise(resolve=>{
    child.on("error",e=>{error=e;});
    child.on("close",(code,signal)=>resolve({code,signal}));
  });
  child.on("spawn",()=>trace({event:"soak-start",host,pid:child.pid}));
  child.stderr.setEncoding("utf8").on("data",s=>{tail=(tail+s).slice(-500);});
  child.stdout.setEncoding("utf8").on("data",s=>{
    if(error) return;
    const lines=(part+s).split("\n"); part=lines.pop();
    try {for(const line of lines) onLine(line.replace(/\r$/,""));}
    catch(e) {error=e; child.kill();}
  });
  const cancel=()=>{error=Error("Interrupted soak"); child.kill();};
  process.once("SIGINT",cancel); process.once("SIGTERM",cancel);
  try {
    const {code,signal}=await done;
    if(error) throw error;
    assert.equal(code,0,"Soak stopped "+signal+" "+tail+" "+part.slice(-500));
    assert.equal(part,""); assert.equal(tail,"");
  } finally {
    process.off("SIGINT",cancel); process.off("SIGTERM",cancel);
  }
}
function owned(o,task) {
  const w=area("goal-stress"), stamp=fs.lstatSync(w.dir,{bigint:true});
  const settings={cwd:w.dir,env:{...process.env,TMP:w.dir,TEMP:w.dir,TMPDIR:w.dir}};
  const write=(name,s)=>fs.writeFileSync(w.file(name),s,{flag:"wx"});
  const build=(name,source,target)=>{
    const entry=w.file(name+".eva"),image=w.file(name+({windows:".exe",linux:".elf",wasm:".wasm"})[target]);
    if(!fs.existsSync(entry)) write(name+".eva",source);
    else assert.equal(read(entry),source);
    run(compiler,["build","--"+target,entry,"-o",image],0,settings);
    if(target==="linux") fs.chmodSync(image,0o700);
    return image;
  };
  function pair(name,source) {
    let ref;
    for(const target of o.targets) {
      const image=build(name,source,target), lines=[];
      if(target==="wasm") wasm(image,s=>lines.push(s));
      else {
        const output=run(image,[],0,settings);
        assert(output.endsWith("\n"),"Truncated native output");
        lines.push(...output.replace(/\r/g,"").slice(0,-1).split("\n"));
      }
      if(ref) {
        assert.equal(lines.length,ref.length);
        for(const [i,line] of lines.entries())
          assert.equal(hash(line),hash(ref[i]),name+" native/Wasm mismatch at row "+i);
      } else ref=lines;
    }
    return ref;
  }
  return (async()=>{
    try {return await task({build,write,settings,pair});}
    finally {
      const actual=fs.lstatSync(w.dir,{bigint:true});
      assert.equal(fs.realpathSync.native(w.dir),w.dir);
      assert.equal(path.dirname(w.dir),fs.realpathSync.native(os.tmpdir()));
      assert.match(path.basename(w.dir),/^eva-goal-stress-[\w-]+$/);
      assert(actual.isDirectory()&&stamp.dev===actual.dev&&stamp.ino===actual.ino);
      w.clean(); assert(!fs.existsSync(w.dir));
    }
  })();
}
async function soak(o,report) {
  const source=read(path.join(__dirname,"soak.eva"))+"\n(exercise "+o.soak+" "+o.sample+")\n";
  report.rounds=o.soak;
  report.interval=o.sample;
  report.sourceSha256=hash(source);
  report.samples={};
  const runs=report.runs={};
  for(const target of o.targets) await owned(o,async({build,settings})=>{
    const image=build("soak",source,target), digest=createHash("sha256");
    const samples=report.samples[target]=[], start=performance.now();
    let next=0;
    function take(line) {
      const [round,search,stat]=JSON.parse(line);
      assert.equal(round,next,"Missing or out-of-order sample");
      assert(Number.isSafeInteger(search)&&(round?search>0:search===0));
      for(const key of ["used","collections","reclaimedKiB","peakAtCollection","lastLive","deferred"])
        assert(Number.isSafeInteger(stat[key])&&stat[key]>=0,key);
      const last=samples.at(-1);
      if(last) {
        assert(stat.collections>last.collections&&stat.peakAtCollection>=last.peakAtCollection);
        assert(stat.reclaimedKiB>=last.reclaimedKiB);
      }
      const sample={round,ms:elapsed(start),search,...stat};
      samples.push(sample);
      if(o.progress) trace({target,...sample});
      digest.update(JSON.stringify([round,search])+"\n");
      next=round===0?1:Math.min(o.soak,(Math.floor(round/o.sample)+1)*o.sample);
      if(round===o.soak) next=null;
    }
    if(target==="wasm") wasm(image,take);
    else await stream(image,settings,take);
    assert.equal(next,null,"Incomplete soak");
    const end=samples.at(-1);
    runs[target]={imageSha256:hash(fs.readFileSync(image)),sampleSearchSha256:digest.digest("hex"),
      elapsedMs:elapsed(start),observations:samples.length,firstUsed:samples[1].used,lastUsed:end.used,
      peakSampledUsed:samples.reduce((n,v)=>Math.max(n,v.used),0),peakAtCollection:end.peakAtCollection,
      collections:end.collections,deferred:end.deferred,reclaimedCounterSaturated:end.reclaimedKiB===536870911};
  });
  if(o.targets.length===2) assert.equal(runs[host].sampleSearchSha256,runs.wasm.sampleSearchSha256);
  // One extra solve seeds the stale implementation in round 1.
  report.evaluatedPerTarget=(4*o.soak+1)*1000000+6561*o.soak;
}
async function main() {
  if(!process.argv[2]||process.argv[2]==="--help") {
    console.log("node tests/aot/goal-stress/run.cjs <compiler> [--full | --count N | --soak N --sample K]"+
      " [--offset I] [--batch N] [--seed N] [--target native|wasm|both] [--work existing-dir] [--report new.json] [--progress]");
    return;
  }
  const o=options(process.argv.slice(3));
  if(o.work) process.env.TMP=process.env.TEMP=process.env.TMPDIR=fs.realpathSync.native(o.work);
  const start=performance.now(), report={ok:false,mode:o.soak?"soak":"differential",
    startedUTC:new Date().toISOString(),targets:o.targets,node:process.version};
  const fd=o.report?fs.openSync(o.report,"wx"):null;
  try {
    report.compilerSha256=hash(fs.readFileSync(compiler));
    report.version=run(compiler,["--version"]).trim();
    report.tools=Object.fromEntries(fs.readdirSync(__dirname).filter(f=>/\.(cjs|eva)$/.test(f)).sort()
      .map(f=>[f,hash(fs.readFileSync(path.join(__dirname,f)))]));
    if(o.soak) await soak(o,report);
    else await require("./cases.cjs")(o,report,task=>owned(o,task),trace);
    assert.equal(hash(fs.readFileSync(compiler)),report.compilerSha256,"Compiler changed during run");
    report.ok=true;
  } catch(e) {
    report.error=e.message.slice(0,1800);
    console.error(e.stack?.slice(0,2400));
    process.exitCode=1;
  } finally {
    report.elapsedMs=elapsed(start);
    if(fd!==null) {
      try {fs.writeFileSync(fd,JSON.stringify(report)+"\n");}
      finally {fs.closeSync(fd);}
    }
    const {samples,batches,tools,unresolved,cases,caseFormat,...summary}=report;
    console.log(JSON.stringify(summary));
  }
}
main().catch(e=>{console.error(e); process.exitCode=1;});
