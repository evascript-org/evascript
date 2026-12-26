"use strict";
// Only the child created here can supply the ephemeral listener port.
const {spawn}=require("node:child_process"),http=require("node:http"),{once}=require("node:events");
const assert=require("node:assert/strict");
function request(port,path,body,method,headers={}) {
  return new Promise((resolve,reject)=>{
    const data=body===undefined?null:Buffer.from(typeof body==="string"?body:JSON.stringify(body));
    const call=http.request({host:"127.0.0.1",port,path,method:method||(data?"POST":"GET"),
      agent:false,headers:{...(data?{"Content-Type":"application/json","Content-Length":data.length}:{}),...headers}},res=>{
        const parts=[];
        res.on("data",p=>parts.push(p)).on("error",reject).on("end",()=>{
          const text=Buffer.concat(parts).toString();
          try {resolve([res.statusCode,JSON.parse(text)])}
          catch {reject(new Error("Invalid response "+res.statusCode+" "+text.slice(0,80)))}
        });
    });
    call.setTimeout(15000,()=>call.destroy(new Error("request timeout")));
    call.on("error",reject).end(data);
  });
}
async function serve(exe,cwd,count,fn,workers=4,timeoutMs=45000) {
  const args=["0",String(count),"12",String(workers)];
  const proc=spawn(exe,args,{cwd,windowsHide:true,env:{...process.env,Path:"",PATH:""}});
  let log="",error="";
  proc.stderr.setEncoding("utf8").on("data",x=>error+=x);
  const done=once(proc,"close");
  const timeout=setTimeout(()=>proc.kill(),timeoutMs);
  try {
    const port=await new Promise((resolve,reject)=>{
      proc.on("error",reject);
      proc.stdout.setEncoding("utf8").on("data",x=>{
        log+=x;
        const m=log.match(/^LISTEN 127\.0\.0\.1:(\d+)\r?\n/);
        if(m)resolve(Number(m[1]));
      });
      proc.once("close",()=>reject(new Error("No listener "+log+error)));
    });
    assert(port>0&&port<=65535);
    const result=await fn((...a)=>request(port,...a),port,proc);
    const [status]=await done;
    assert.equal(status,0,log+error);
    if(process.platform==="win32"){
      assert.match(log,/handlerErrors=0\b/);
      assert.match(log,/arenaGrowth=0\b/);
      assert.equal(+log.match(/STOP requests=(\d+)/)[1],count,log);
    }
    return {log,result};
  } finally {
    clearTimeout(timeout);
    if(proc.exitCode===null&&proc.signalCode===null)proc.kill();
    await done.catch(()=>{});
  }
}
module.exports={serve,request};
