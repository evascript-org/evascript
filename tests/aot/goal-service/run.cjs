"use strict";
// Exercise a single server over a mix of short and persistent connections.
// Samples are spaced by a monotonic clock. Every response has a local oracle.
const {area,assert,compiler,fs,path,run,hash}=require("../workspace.cjs");
const {spawn}=require("node:child_process");
const http=require("node:http"), {once}=require("node:events");
const {setTimeout:delay}=require("node:timers/promises");
const seconds=Number(process.argv[3]??0), waves=Number(process.argv[4]??8);
assert(Number.isInteger(seconds)&&seconds>=0&&seconds<=86400);
assert(Number.isInteger(waves)&&waves>=2&&waves<=40000);
assert(seconds/(waves-1)<15,"Keep less than 15 seconds between waves");
const host="127.0.0.1", width=4, perWave=24;
const points=Array.from({length:16},(_,i)=>[i>>2,i%4]);
function reference(priority){
  return points.map(([a,b])=>{
    const options=points.filter(([x,y])=>x<=a&&y<=b&&x+y<=3);
    options.sort((u,v)=>v[0]+v[1]-u[0]-u[1]||v[priority]-u[priority]);
    return options[0];
  }).concat([null,null]);
}
const old=reference(0), revised=reference(1);
const routes={
  decide:old, copy:old,
  keep:["observed","kept",false,1,16,[3,0],null,[3,0]],
  repair:["ready","repaired",true,16,256,[0,3],revised,[3,0]],
  correct:["ready","repaired",true,16,256,[3,0],old,[3,0]],
  reject:["ambiguous",null,false,16,256,null,null,[3,0]]
};
const kinds=Object.keys(routes);
function request(port,agent,kind){
  return new Promise((resolve,reject)=>{
    const req=http.get({host,port,path:"/"+kind,agent,timeout:20000},res=>{
      let raw="";
      res.setEncoding("utf8").on("data",chunk=>raw+=chunk).on("error",reject);
      res.on("end",()=>{
        try{
          assert(res.complete);
          assert.equal(res.statusCode,200,raw);
          assert.equal(Number(res.headers["content-length"]),Buffer.byteLength(raw));
          assert.deepEqual(JSON.parse(raw),routes[kind],kind+" mismatch");
          resolve();
        }catch(e){reject(e)}
      });
    });
    req.on("timeout",()=>req.destroy(Error("Request timed out"))).on("error",reject);
  });
}
function say(row){console.log(JSON.stringify(row));}
async function exercise(w){
  const win=process.platform==="win32";
  const exe=w.file(win?"worker.exe":"worker.elf");
  run(compiler,["build",win?"--windows":"--linux",path.join(__dirname,"server.eva"),"-o",exe]);
  if(!win)fs.chmodSync(exe,0o700);
  const compilerHash=hash(fs.readFileSync(compiler)), image=hash(fs.readFileSync(exe));
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
    !["path","evascript_compiler"].includes(key.toLowerCase())));
  env.PATH="";
  const total=waves*perWave;
  const pool=new http.Agent({keepAlive:true,maxSockets:width,maxFreeSockets:width});
  const child=spawn(exe,["0",String(total),"45",String(width)],{cwd:w.dir,env,windowsHide:true});
  const closed=once(child,"close");
  let stdout="",stderr="";
  child.stderr.on("data",b=>stderr+=b);
  const deadline=setTimeout(()=>child.kill(),seconds*1000+180000);
  try{
    const port=await new Promise((resolve,reject)=>{
      child.on("error",reject);
      child.stdout.on("data",b=>{
        stdout+=b;
        const m=stdout.match(/^LISTEN 127\.0\.0\.1:(\d+)\r?\n/);
        if(m)resolve(Number(m[1]));
      });
      child.once("close",()=>reject(Error("No listener "+stdout+stderr)));
    });
    assert(port>0&&port<65536);
    say({event:"start",pid:child.pid,compiler:compilerHash,image,seconds,waves});
    const start=performance.now(), interval=Math.max(1,Math.floor(waves/240));
    const counts=Object.fromEntries(kinds.map(k=>[k,0]));
    const times=[];
    for(let i=0;i<waves;i++){
      const due=start+i*seconds*1000/(waves-1);
      while(due>performance.now())await delay(Math.max(1,Math.ceil(due-performance.now())));
      const waveStart=performance.now();
      await Promise.all(Array.from({length:width},async (_,lane)=>{
        for(let j=lane;j<perWave;j+=width){
          const kind=kinds[(j+i)%kinds.length];
          await request(port,(i+j)%17===0?false:pool,kind);
          counts[kind]++;
        }
      }));
      times.push(performance.now()-waveStart);
      if((i===0||(i+1)%interval===0)&&i+1<waves)
        say({event:"sample",waves:i+1,requests:(i+1)*perWave,ms:Math.round(performance.now()-start)});
    }
    pool.destroy();
    const [code]=await closed;
    const elapsed=Math.round(performance.now()-start);
    assert.equal(code,0,stdout+stderr);
    assert(elapsed>=seconds*1000);
    const line=stdout.trim().split(/\r?\n/).at(-1);
    assert.match(line,/^STOP /);
    const m=Object.fromEntries([...line.matchAll(/(\w+)=(-?\d+)/g)].map(r=>[r[1],Number(r[2])]));
    assert.deepEqual([m.requests,m.expired,m.handlerErrors],[total,0,0]);
    assert(m.busyWorkers>=1&&m.connections>=width);
    // Only the Windows runtime emits arena counters in its STOP line.
    if(win){
      assert.equal(m.arenaGrowth,0);
      assert(m.reclaimedKiB>0&&m.peakScratch>0);
    }
    for(const value of Object.values(counts))assert.equal(value,total/kinds.length);
    times.sort((a,b)=>a-b);
    say({event:"pass",schema:"evascript.goal-service/v1",compiler:compilerHash,image,seconds,waves,
      ms:elapsed,counts,decisions:18*(counts.decide+counts.copy+counts.repair+counts.correct),
      repaired:counts.repair+counts.correct,p95WaveMs:+times[Math.floor(waves*0.95)].toFixed(2),metrics:m});
  }finally{
    clearTimeout(deadline);
    pool.destroy();
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    await closed;
  }
}
const w=area("goal-service");
exercise(w).catch(e=>{console.error(e);process.exitCode=1}).finally(()=>w.clean());
