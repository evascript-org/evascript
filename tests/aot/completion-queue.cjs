"use strict";
// Mix queued replies with genuinely stalled peers on the same IOCP worker.
// Reuse the surviving sockets and refill the expired slots on every cycle.
const {assert,area,run,compiler}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs");
const {once}=require("node:events"),{setTimeout:delay}=require("node:timers/promises");
const http=require("node:http"),net=require("node:net");
const {dir,file,clean}=area("completion-queue");
const exe=file("plain.exe"),host="127.0.0.1";
const live=24,stalled=8,cycles=process.argv.includes("--extended")?20:2;
const total=live*(cycles+1)+1;
function get(agent,port,path,reuse){
  return new Promise((resolve,reject)=>{
    const call=http.get({host,port,path,agent},res=>{
      let body="";
      res.setEncoding("utf8").on("error",reject).on("data",d=>body+=d).on("end",()=>{
        try{
          assert.equal(call.reusedSocket,reuse);
          assert.equal(res.statusCode,200);
          assert.equal(JSON.parse(body),"ok");
          resolve();
        }catch(e){reject(e)}
      });
    });
    call.on("error",reject);
  });
}
async function cycle(agents,port,round){
  const sockets=Array.from({length:stalled},()=>net.createConnection({host,port}));
  try{
    const closes=sockets.map(socket=>new Promise((resolve,reject)=>{
      socket.on("error",e=>{if(e.code!=="ECONNRESET")reject(e)});
      socket.once("close",resolve);
      socket.setTimeout(5000,()=>socket.destroy(new Error("stalled socket leaked")));
    }));
    await Promise.all(sockets.map(s=>once(s,"connect")));
    sockets.forEach((s,i)=>{if(i%2)s.write("GET /warm HTTP/1.1\r\nHost: 127.0.0.1")});
    await delay(85);
    const reads=agents.map((agent,i)=>i===round%live?get(agent,port,"/pause",true):
      delay(45+i).then(()=>get(agent,port,"/other",true)));
    await Promise.all([...reads,...closes]);
  }finally{sockets.forEach(s=>s.destroy())}
}
async function check(){
  run(compiler,["build","tests/aot/completion-queue.eva","-o",exe]);
  const {log}=await serve(exe,dir,total,async(_,port)=>{
    const agents=Array.from({length:live},()=>new http.Agent({maxSockets:1,keepAlive:true}));
    try{
      await Promise.all(agents.map(agent=>get(agent,port,"/warm",false)));
      for(let i=0;i<cycles;i++)await cycle(agents,port,i);
      await get(agents[0],port,"/after",true);
    }finally{agents.forEach(a=>a.destroy())}
  },1,80000);
  const stats=Object.fromEntries([...log.matchAll(/(\w+)=(\d+)/g)].map(m=>[m[1],Number(m[2])]));
  assert.equal(stats.connections,live+cycles*stalled);
  assert.equal(stats.peakClients,live+stalled);
  assert.equal(stats.expired,cycles*stalled);
  assert.equal(stats.workers,1);
  console.log("Completed",total,"requests on",live,"persistent sockets. Expired",stats.expired,"stalled peers.");
}
check().catch(error=>{console.error(error);process.exitCode=1}).finally(clean);
