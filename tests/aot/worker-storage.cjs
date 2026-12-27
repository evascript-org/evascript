"use strict";
// These checks use actual IOCP workers and the public std/sqlite API.
const {assert,area,run,compiler,fs,read}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs");
const http=require("node:http");
const net=require("node:net");
const {once}=require("node:events");
const {setTimeout:delay}=require("node:timers/promises");
const {dir,file,clean}=area("worker-storage");
function counters(log) {
  const row=log.match(/SQLITE opened=(\d+) reused=(\d+) closed=(\d+) busy=(\d+)/);
  assert(row,log);
  const [,opened,reused,closed,busy]=row.map(Number);
  assert.equal(opened,closed,log);
  assert.equal(busy,0,log);
  return {opened,reused};
}
async function check(){
  const entry=file("probe.eva"),exe=file("probe.exe");
  const source=read("tests/aot/storage-worker.eva");
  const compile=text=>{
    fs.writeFileSync(entry,text);
    run(compiler,["build","--storage",entry,"-o",exe]);
  };
  compile(source);
  const tests=[
    ["/count",0],["/readonly","read-only"],["/stale","closed"],["/nested","nested-session"],
    ["/fault","callback"],["/count",0],["/new",1],["/count",1],["/other",0],["/memory","sql"],
    ["/throw","callback"],["/temp",0],["/hidden","sql"],
    ["/commit-error","constraint"],["/children",0],["/count",1],["/aborted","transaction-aborted"],
    ["/count",1],["/new",1],["/count",2]
  ];
  const result=await serve(exe,dir,tests.length,async req=>{
    for(const [route,answer] of tests)assert.deepEqual(await req(route),[200,answer],route);
  },1);
  const first=counters(result.log);
  assert(first.opened>=5&&first.reused>=4, result.log);
  assert.equal(first.opened+first.reused,tests.length-1);
  // A successful statement followed by a failed COMMIT, or an engine
  // rollback, must retire the writer. Each subsequent attempt opens afresh.
  const retired=await serve(exe,dir,5,async req=>{
    assert.deepEqual(await req("/commit-error"),[200,"constraint"]);
    assert.deepEqual(await req("/commit-error"),[200,"constraint"]);
    assert.deepEqual(await req("/aborted"),[200,"transaction-aborted"]);
    assert.deepEqual(await req("/children"),[200,0]);
    assert.deepEqual(await req("/count"),[200,2]);
  },1);
  assert.deepEqual(counters(retired.log),{opened:4,reused:1});
  const wave=await serve(exe,dir,130,async req=>{
    const done=await Promise.all(Array.from({length:128},()=>req("/new")));
    done.forEach(row=>assert.deepEqual(row,[200,1]));
    assert.deepEqual(await req("/count"),[200,130]);
    assert.deepEqual(await req("/other"),[200,0]);
  },8);
  const used=counters(wave.log);
  assert.equal(used.opened+used.reused,129);
  assert(used.opened<=9&&used.reused>=120);
  // Disable reuse without changing the transaction gate or worker count.
  compile(source.replace("(http/options 0)","(assoc (http/options 0) :sqlite-reuse false)"));
  const uncached=await serve(exe,dir,4,async req=>{
    for(let i=0;i<4;i++)assert.deepEqual(await req("/count"),[200,130]);
  },1);
  assert.deepEqual(counters(uncached.log),{opened:4,reused:0});
  compile(source.replace(":sqlite-file file",":sqlite-reuse false"));
  assert.match(run(exe,["0","1","1","1"],1,{cwd:dir}),/sqlite-reuse requires sqlite-file/);
  compile(source.replace("(http/options 0)","(assoc (http/options 0) :sqlite-reuse 1)"));
  assert.match(run(exe,["0","1","1","1"],1,{cwd:dir}),/boolean sqlite-reuse/);
  for(const invalid of [":memory:","file:one.db","absent.db","./"]){
    compile(source.replace(":sqlite-file file",":sqlite-file "+JSON.stringify(invalid)));
    assert.match(run(exe,["0","1","1","1"],1,{cwd:dir}),/existing local SQLite file/);
  }

  // A server that has no SQLite linkage must reject the option.
  fs.writeFileSync(entry,'(import "std/http" :as http)\n'+
    '(http/serve {:port 0 :idle-seconds 1 :sqlite-file "one-Ω.db"} (lambda [r] {:status 200 :body 1}))\n');
  run(compiler,["build",entry,"-o",exe]);
  assert.match(run(exe,[],1,{cwd:dir}),/requires std\/sqlite and --storage/);

  // One slow callback can leave many completed reads queued on the port.
  // A two-client test alone missed the sweep after the first queued read.
  compile(source.replace("(http/options 0)","(assoc (http/options 0) :request-timeout-ms 600)"));
  const width=16;
  const waited=await serve(exe,dir,2*width+1,async(_,port)=>{
    const agents=Array.from({length:width},()=>new http.Agent({keepAlive:true,maxSockets:1}));
    const get=(lane,path,reuse)=>new Promise((resolve,reject)=>{
      const call=http.get({host:"127.0.0.1",port,path,agent:agents[lane]},res=>{
        let body="";
        res.setEncoding("utf8").on("data",s=>body+=s).on("error",reject).on("end",()=>{
          try{
            assert.equal(res.statusCode,200);
            assert.equal(call.reusedSocket,reuse);
            resolve(JSON.parse(body));
          }catch(e){reject(e)}
        });
      });
      call.on("error",reject);
    });
    try{
      const all=await Promise.all(agents.map((_,i)=>get(i,"/count",false)));
      assert.deepEqual(all,Array(width).fill(130));
      await delay(100);
      const slow=get(0,"/pause",true);
      const queue=agents.slice(1).map((_,i)=>delay(100).then(()=>get(i+1,"/count",true)));
      assert.deepEqual(await Promise.all([slow,...queue]),["done",...all.slice(1)]);
      assert.equal(await get(0,"/count",true),130);
    }finally{ agents.forEach(agent=>agent.destroy()) }
  },1);
  assert.match(waited.log,/\bexpired=0\b/);
  assert.match(waited.log,/\bconnections=16\b/);
  assert.deepEqual(counters(waited.log),{opened:1,reused:2*width-1});

  // Two genuinely stalled reads must still expire, including an incomplete
  // header. Both slots must be usable again after cancellation completes.
  compile(source.replace("(http/options 0)",
    "(assoc (assoc (http/options 0) :request-timeout-ms 600) :max-clients 2)"));
  const idle=await serve(exe,dir,2,async(req,port)=>{
    const sockets=Array.from({length:2},()=>net.createConnection({host:"127.0.0.1",port}));
    try{
      const closed=sockets.map(socket=>new Promise((resolve,reject)=>{
        socket.on("error",e=>{if(e.code!=="ECONNRESET")reject(e)});
        socket.once("close",()=>resolve(performance.now()));
        socket.setTimeout(4500,()=>socket.destroy(new Error("idle socket leaked")));
      }));
      await Promise.all(sockets.map(s=>once(s,"connect")));
      const start=performance.now();
      sockets[1].write("GET /count HTTP/1.1\r\nHost: 127.0.0.1");
      for(const end of await Promise.all(closed))assert(end-start>=450,"premature timeout");
      const fresh=await Promise.all([req("/count"),req("/count")]);
      assert.deepEqual(fresh,[[200,130],[200,130]]);
    }finally{sockets.forEach(s=>s.destroy())}
  },1);
  assert.match(idle.log,/\bexpired=2\b/);
  assert.match(idle.log,/\bconnections=4\b/);
  assert.deepEqual(counters(idle.log),{opened:1,reused:1});
  // On a normal stop a pending receive is cancelled, not counted as an expiry.
  const drained=await serve(exe,dir,1,async(req,port)=>{
    const socket=net.createConnection({host:"127.0.0.1",port});
    try{
      await once(socket,"connect");
      const closed=new Promise((resolve,reject)=>{
        socket.on("error",e=>{if(e.code!=="ECONNRESET")reject(e)});
        socket.once("close",resolve);
        socket.setTimeout(4500,()=>socket.destroy(new Error("stop did not drain")));
      });
      assert.deepEqual(await req("/count"),[200,130]);
      await closed;
    }finally{socket.destroy()}
  },1);
  assert.match(drained.log,/\bexpired=0\b/);
  assert.match(drained.log,/\bconnections=2\b/);
  assert.deepEqual(counters(drained.log),{opened:1,reused:0});
  // Exercise page growth on the same slot for small and 64 KiB bodies.
  compile(source);
  const sizes=[1,11000,11104,11105,32768,65536,4];
  await serve(exe,dir,sizes.length,async(_,port)=>{
    const agent=new http.Agent({keepAlive:true,maxSockets:1});
    try {
      for(const n of sizes)await new Promise((resolve,reject)=>{
        const data=Buffer.alloc(n, n%251);
        const call=http.request({host:"127.0.0.1",port,path:"/echo",method:"POST",agent,
          headers:{"Content-Length":n}},res=>{
          const chunks=[];
          res.on("data",x=>chunks.push(x)).on("error",reject).on("end",()=>{
            try {assert.equal(res.statusCode,200);assert.deepEqual(Buffer.concat(chunks),data);resolve()}
            catch(e){reject(e)}
          });
        });
        call.on("error",reject).end(data);
      });
    } finally {agent.destroy()}
  },1);
  console.log("SQLite leases, writer contention, rollback, shutdown and sparse IOCP payloads passed");
}
check().catch(error=>{console.error(error);process.exitCode=1}).finally(clean);
