"use strict";
// Compile and run the standard library client and server without any PATH.
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),net=require("node:net");
const assert=require("node:assert/strict"),cp=require("node:child_process");
const {once}=require("node:events"),{createInterface}=require("node:readline");
const compiler=path.resolve(process.argv[2]||"eva.exe");
const parent=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(parent,"eva-http-"));
const file=name=>path.join(dir,name);
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
env.Path="";
const options={cwd:dir,env,windowsHide:true,encoding:"utf8"};
function run(program,...args) {
  const r=cp.spawnSync(program,args,{...options,timeout:15000});
  if(r.error)throw r.error;
  assert.equal(r.status,0,String(r.stdout)+String(r.stderr));
  return r.stdout;
}
function compileClient(port,all) {
  const source=fs.readFileSync(path.join(__dirname,"http-client.eva"),"utf8")
    .replace("127.0.0.1:8787","127.0.0.1:"+port);
  fs.writeFileSync(file("client.eva"),all?source:source.split("(def data ")[0]+'(print "Client passed")\n');
  run(compiler,"build","client.eva","-o","client.exe");
  assert.match(run(file("client.exe")),/Client passed/);
}
async function capacity(port) {
  const sockets=[];
  try {
    const jobs=Array.from({length:64},async(_,i)=>{
      const s=net.createConnection({host:"127.0.0.1",port});
      sockets.push(s);
      s.setTimeout(7000,()=>s.destroy(new Error("Capacity timeout")));
      await once(s,"connect");
      s.write("GET /hello/"+i+" HTTP/1.1\r\nHost: localhost\r\n");
      return s;
    });
    const open=await Promise.all(jobs);
    await Promise.all(open.map(async(s,i)=>{
      let msg="";
      s.setEncoding("utf8").on("data",chunk=>msg+=chunk);
      const done=once(s,"end");
      s.write("Connection: close\r\n\r\n");
      await done;
      assert.match(msg,/^HTTP\/1.1 201 Created/);
      assert.equal(msg.split("\r\n\r\n")[1],"Hello "+i);
    }));
  } finally {
    for(const s of sockets)s.destroy();
  }
}
(async()=>{
  let child,watchdog,done;
  try {
    run(compiler,"build",path.join(__dirname,"http.eva"),"-o","server.exe");
    child=cp.spawn(file("server.exe"),[],options);
    done=once(child,"close");
    watchdog=setTimeout(()=>child.kill(),30000);
    let n=0,stops=0,passed=false;
    const output=createInterface({input:child.stdout,crlfDelay:Infinity});
    for await(const line of output) {
      const ready=line.match(/^LISTEN 127\.0\.0\.1:(\d+)$/);
      if(ready) {
        const port=Number(ready[1]);
        if(++n<=2)compileClient(port,n===1);
        else await capacity(port);
      } else if(line.startsWith("STOP ")) {
        console.log(line);
        assert.match(line,/arenaGrowth=0 /);
        if(++stops===3)assert.match(line,/peakClients=64 /);
      } else if(line==="Three listeners passed")passed=true;
      else throw Error(line);
    }
    assert.equal((await done)[0],0);
    assert.equal(n,3);assert.equal(stops,3);assert(passed);
    console.log("Native HTTP client, response types, 64 connections and restart passed");
  } finally {
    clearTimeout(watchdog);
    if(child && child.exitCode===null && child.signalCode===null)child.kill();
    if(done)await done;
    if(fs.realpathSync(dir)===dir && path.dirname(dir)===parent){
      for(const name of ["client.eva","client.exe","server.exe"])if(fs.existsSync(file(name)))fs.unlinkSync(file(name));
      fs.rmdirSync(dir);
    }
  }
})().catch(e=>{console.error(e);process.exitCode=1});
