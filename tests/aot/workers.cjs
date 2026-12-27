"use strict";
// A separate loopback client, with no browser, no dependencies and no PATH.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const net = require("node:net"), http = require("node:http"), cp = require("node:child_process");
const {once} = require("node:events"), assert = require("node:assert/strict");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
env.Path = "";
const parent = fs.realpathSync(os.tmpdir()), cwd = fs.mkdtempSync(path.join(parent,"eva-workers-"));
const exe = path.join(cwd,"test.exe");
const opts = {env, cwd, windowsHide:true, encoding:"utf8"};
const host = "127.0.0.1", capacity = 37;
function execute(program,args,code=0) {
  const r = cp.spawnSync(program,args,{...opts,timeout:15000});
  if(r.error) throw r.error;
  assert.equal(r.status,code,r.stdout+r.stderr);
  return r.stdout+r.stderr;
}
function fetch(port,agent,target="/who") {
  return new Promise((resolve,reject)=>{
    const req=http.get({host,port,agent,path:target,timeout:5000},res=>{
      const chunks=[];
      res.on("error",reject);
      res.on("data",buf=>chunks.push(buf));
      res.on("end",()=>{
        const bytes=Buffer.concat(chunks);
        if(+res.headers["content-length"]!==bytes.length) return reject(Error("Truncated body"));
        resolve({status:res.statusCode,body:bytes.toString(),close:res.headers.connection==="close"});
      });
    });
    req.on("error",reject).on("timeout",()=>req.destroy(Error("Timed out")));
  });
}
function who(response,args) {
  assert.equal(response.status,200);
  const id=JSON.parse(response.body);
  assert.deepEqual(id.args,args);
  assert.equal(id.width,+args[3]);
  assert.ok(id.worker>=0&&id.worker<id.width&&id.thread>0);
  return id;
}
async function inspect(limit,idle,width,job) {
  const args=["0",limit,idle,width].map(String);
  const child=cp.spawn(exe,args,opts), done=once(child,"close");
  const deadline=setTimeout(()=>child.kill(),16000);
  let output="";
  const pool=Array.from({length:capacity},()=>new http.Agent({keepAlive:true,maxSockets:1}));
  try {
    const port=await new Promise((resolve,reject)=>{
      child.stdout.on("data",s=>{
        output+=s;
        const m=output.match(/^LISTEN 127\.0\.0\.1:(\d+)\r?\n/);
        if(m)resolve(Number(m[1]));
      });
      child.stderr.on("data",s=>output+=s);
      child.once("error",reject);
      child.once("close",()=>reject(Error("No listener "+output)));
    });
    await job(port,pool,args);
    for(const a of pool)a.destroy();
    assert.equal((await done)[0],0,output);
    const stop=output.split(/\r?\n/).find(line=>line.startsWith("STOP "));
    assert.ok(stop,output);
    const stats=Object.fromEntries([...stop.matchAll(/(\w+)=(\d+)/g)].map(m=>[m[1],+m[2]]));
    assert.ok(output.includes("Joined "+stats.requests),output);
    assert.equal(stats.workers,width);
    if(limit)assert.equal(stats.requests,limit);
    assert.equal(stats.arenaGrowth,0);
    assert.ok(stats.peakClients<=capacity);
    console.log(stop);
    return stats;
  } finally {
    clearTimeout(deadline);
    for(const a of pool)a.destroy();
    if(child.exitCode===null&&child.signalCode===null)child.kill();
    await done;
  }
}

const failures=["/fail","/divide","/file","/group","/overflow"];
async function persistent(width) {
  const stats=await inspect(capacity*5+failures.length,8,width,async(port,pool,args)=>{
    const wave=()=>Promise.all(pool.map(async agent=>who(await fetch(port,agent),args)));
    const first=await wave();
    const byWorker=new Map(first.map(id=>[id.worker,id.thread]));
    assert.equal(byWorker.size,width);
    assert.equal(new Set(byWorker.values()).size,width);
    for(const id of first)assert.equal(id.thread,byWorker.get(id.worker));
    assert.deepEqual(await wave(),first);
    assert.deepEqual(await wave(),first);
    const failed=await Promise.all(failures.map((url,i)=>fetch(port,pool[i],url)));
    for(const result of failed) {
      assert.equal(result.status,500);
      assert.ok(result.close);
      assert.ok(!result.body.includes("diagnostic"));
      assert.ok(JSON.parse(result.body).error);
    }
    for(const id of await wave())assert.equal(id.thread,byWorker.get(id.worker));
    const last=await Promise.all(pool.map(a=>fetch(port,a,"/large")));
    for(const result of last) {
      assert.equal(result.status,200);
      assert.equal(result.body,"x".repeat(65536));
    }
  });
  assert.equal(stats.expired,0);
  assert.equal(stats.peakClients,capacity);
  assert.equal(stats.busyWorkers,width);
  assert.equal(stats.handlerErrors,failures.length);
  assert.ok(stats.peakScratch>4*1024*1024 && stats.peakScratch<9*1024*1024);
}
async function contention(width) {
  // Only 13 of 37 simultaneous requests may acquire the remaining tickets.
  const stats=await inspect(capacity+13,8,width,async(port,pool,args)=>{
    await Promise.all(pool.map(async a=>who(await fetch(port,a),args)));
    const burst=await Promise.allSettled(pool.map(a=>fetch(port,a)));
    const good=burst.filter(r=>r.status==="fulfilled");
    assert.equal(good.length,13);
    for(const r of good)who(r.value,args);
    for(const r of burst.filter(r=>r.status==="rejected")) {
      assert.match(String(r.reason.code),/^(ECONNRESET|EPIPE|ECONNREFUSED)$/);
    }
  });
  assert.equal(stats.handlerErrors,0);
  assert.equal(stats.expired,0);
  assert.equal(stats.busyWorkers,width);
}
async function churn() {
  // Drop incomplete headers while good clients continue on reused sockets.
  const rounds=25,lanes=5;
  const stats=await inspect(rounds*lanes,8,5,async(port,pool,args)=>{
    for(let i=0;i<rounds;i++){
      const dropped=Array.from({length:16},async()=>{
        const peer=net.createConnection({host,port});
        try {
          await once(peer,"connect");
          const closed=once(peer,"close");
          peer.resume();
          peer.end("GET /partial HTTP/1.1\r\nHost: loca");
          await closed;
        } finally {peer.destroy()}
      });
      await Promise.all(dropped);
      const answers=await Promise.all(pool.slice(0,lanes).map(a=>fetch(port,a)));
      for(const answer of answers)who(answer,args);
    }
  });
  assert.equal(stats.connections,rounds*16+lanes);
  assert.equal(stats.expired,0);
  assert.equal(stats.handlerErrors,0);
}

async function backlog() {
  const stats=await inspect(capacity+1,8,5,async(port,pool,args)=>{
    await Promise.all(pool.map(async a=>who(await fetch(port,a),args)));
    const extra=new http.Agent({keepAlive:true,maxSockets:1});
    try {
      const next=fetch(port,extra);
      pool[0].destroy();
      who(await next,args);
    } finally {extra.destroy()}
  });
  assert.equal(stats.connections,capacity+1);
  assert.equal(stats.peakClients,capacity);
}
async function recovery() {
  const stats=await inspect(0,1,4,async(port,pool,args)=>{
    const slow=net.createConnection({host,port});
    try {
      await once(slow,"connect");
      const closed=once(slow,"close");
      slow.write("GET /who HTTP/1.1\r\nHost: localhost\r\n");
      for(let i=0;i<1031;i++){
        const r=await fetch(port,pool[0]);
        who(r,args);
        assert.equal(r.close,i===1023);
      }
      pool[0].destroy();
      await closed;
      who(await fetch(port,pool[1]),args);
    } finally {slow.destroy()}
  });
  assert.equal(stats.requests,1032);
  assert.equal(stats.connections,4);
  assert.equal(stats.handlerErrors,0);
  assert.equal(stats.expired,1);
}
// A sparse service image must not charge the full 128 MiB linear arena
// as initialized PE storage before the first user instruction.
function checkWorkerImage(image) {
  const pe=image.readUInt32LE(60), sections=image.readUInt16LE(pe+6);
  const table=pe+24+image.readUInt16LE(pe+20);
  for(let i=0;i<sections;i++) {
    const p=table+40*i;
    if(image.toString("ascii",p,p+5)!==".data")continue;
    const size=image.readUInt32LE(p+8), raw=image.readUInt32LE(p+16);
    assert(raw>0 && raw<2**21);
    assert.equal(size,Math.ceil(raw/4096)*4096);
    return;
  }
  assert.fail("Missing service data section");
}
async function main() {
  execute(compiler,["build","--tools",path.join(__dirname,"workers.eva"),"-o",exe]);
  checkWorkerImage(fs.readFileSync(exe));
  for(const width of ["33","-1","broken"]) {
    assert.match(execute(exe,["0","0","1",width],1),/Expected 0\.\.32 workers/);
  }
  for(const width of [1,4,8,32])await persistent(width);
  for(const width of [2,8,32])await contention(width);
  await backlog();
  await churn();
  await recovery();
  console.log("Worker ownership, handler isolation, concurrent admission and clean shutdown passed");
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  if(path.dirname(fs.realpathSync(cwd))===parent){
    if(fs.existsSync(exe))fs.unlinkSync(exe);
    fs.rmdirSync(cwd);
  }
});
