"use strict";
// Independent black-box checks for the same Windows PE and Linux ELF.
const assert = require("node:assert/strict");
const path = require("node:path");
const {spawn} = require("node:child_process");
const http = require("node:http");
const {once} = require("node:events");
const target = path.resolve(process.argv[2] || "bin/check/returns.exe");
const agent = new http.Agent({keepAlive:true, maxSockets:2});
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  ["SYSTEMROOT","WINDIR","TEMP","TMP","LANG"].includes(key.toUpperCase())));
const child = spawn(target, ["0","0","20","2"], {windowsHide:true, env, stdio:["ignore","pipe","pipe"]});
const exited = once(child, "exit");
let port, connected=0;
function listen(){
  return new Promise((resolve,reject)=>{
    let text="";
    const timer=setTimeout(()=>reject(Error("returns service did not become ready")),8000);
    child.once("error",reject);
    child.once("exit",()=>{clearTimeout(timer);reject(Error("service exited during startup"));});
    child.stdout.on("data",chunk=>{
      text+=chunk;
      const match=/^LISTEN 127\.0\.0\.1:(\d+)\r?\n/.exec(text);
      if(match){clearTimeout(timer);resolve(Number(match[1]));}
    });
  });
}
function send(route,body,status,expected,media="application/json",method="POST"){
  const data=typeof body==="string" ? body : JSON.stringify(body);
  return new Promise((resolve,reject)=>{
    const req=http.request({host:"127.0.0.1",port,path:route,method,agent,
      headers:{"Content-Type":media,"Content-Length":Buffer.byteLength(data)}},res=>{
      let value="";
      res.setEncoding("utf8");
      res.on("data",s=>value+=s);
      res.on("error",reject);
      res.on("end",()=>{
        try{
          assert.equal(res.statusCode,status,route+" "+data+" "+value);
          if(expected)assert.deepEqual(JSON.parse(value),expected);
          connected++;
          resolve();
        }catch(err){reject(err);}
      });
    });
    req.setTimeout(5000,()=>req.destroy(Error("request timed out")));
    req.on("error",reject);
    req.end(data);
  });
}
async function checkBasket(gross,shop,platform,member){
  const a=shop && gross>=6000?1000:0, b=platform && gross>=9000?1500:0;
  const discount=member && gross>=10000?a+b:Math.max(a,b);
  await send("/checkout",{gross,shop,platform,member},200,{gross,discount,paid:gross-discount});
}
async function checkRefund(paid,issued,amount,role,frozen,prior){
  const [status,decision] =
    role==="viewer" ? [403,"forbidden"] :
    prior!==0 ? (prior===amount?[200,"duplicate"]:[409,"conflict"]) :
    frozen ? [423,"frozen"] :
    amount>paid-issued ? [422,"exceeds"] :
    role==="agent" && amount>5000-issued ? [403,"escalate"] : [200,"accept"];
  const credit=decision==="accept"?amount:0;
  await send("/refund",{paid,issued,amount,role,frozen,prior},status,
             {decision,credit,issued:issued+credit,remaining:paid-issued-credit});
  return decision;
}
// Reproducible spot checks separate from the frozen acceptance domain.
// Include arbitrary histories and both sides of each cent-level cutoff.
async function sample(){
  const start=connected, outcomes=new Set();
  let state=297547;
  function next(n){
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    return Math.floor(state*n/4294967296);
  }
  for(let i=0;i<512;i++){
    const gross=i===0 ? 10000000 :
      i<=15 ? [6000,9000,10000][i%3]+Math.floor(i/3)-2 : 1+next(i%2?30000:10000000);
    for(let flags=0;flags<8;flags++){
      await checkBasket(gross,!!(flags&2),!!(flags&1),!!(flags&4));
    }
  }
  for(let i=0;i<8192;i++){
    const paid=i%12===0?10000000:1+next(18000);
    const issued=next(1+paid), left=paid-issued, limit=5000-issued;
    const options=[left,left+1,left-1,limit,limit+1,limit-1,1+next(paid),1+next(10000)];
    const amount=Math.max(1,Math.min(10000000,options[next(options.length)]));
    const prior=!issued || next(5)!==0 ? 0 : amount<=issued && next(2) ? amount : 1+next(issued);
    const role=["agent","lead","viewer","agent","lead","agent"][next(6)];
    outcomes.add(await checkRefund(paid,issued,amount,role,!next(10),prior));
  }
  assert.equal(connected-start,12288);
  assert.equal(outcomes.size,7);
  console.log("Independent sample passed: 4096 checkouts, 8192 refunds, all seven outcomes");
}
async function run(){
  port=await listen();
  assert(port>0 && port<65536);
  const flags=[false,true];
  for(const gross of [1,5999,6000,6001,8999,9000,9001,9999,10000,10001,12000,19999,1000000]){
    for(const shop of flags)for(const platform of flags)for(const member of flags){
      await checkBasket(gross,shop,platform,member);
    }
  }
  assert.equal(connected,104);
  const histories=[[7500,0,0],[7500,2500,0],[7500,7000,0],[7500,7500,0],
                   [7500,5000,5000],[8500,1000,0],[8500,7500,7500],[8500,0,0]];
  for(const [paid,issued,prior] of histories){
    for(const amount of [1,499,500,501,4999,5000,5001,7499,7500,7501,8500,8501]){
      for(const role of ["agent","lead","viewer"])for(const frozen of flags){
        await checkRefund(paid,issued,amount,role,frozen,prior);
      }
    }
  }
  assert.equal(connected,680);
  await send("/health","",200,{status:"ok",service:"returns"},"application/json","GET");
  await send("/checkout","",405,null,"application/json","GET");
  const x={gross:10000,shop:true,platform:true,member:true};
  const y={paid:7500,issued:2500,amount:2500,role:"agent",frozen:false,prior:0};
  await send("/refund",y,200,{decision:"accept",credit:2500,issued:5000,remaining:2500});
  await send("/refund",{...y,amount:2501},403,{decision:"escalate",credit:0,issued:2500,remaining:5000});
  await send("/checkout",x,415,null,"text/plain");
  await send("/checkout?override=1",x,400);
  await send("/refund","{",400);
  await send("/checkout",{gross:10000,shop:true,platform:true},400);
  await send("/refund",{paid:7500,issued:2500,amount:100,role:"lead",prior:0},400);
  for(const change of [{gross:0},{gross:1.25},{shop:"yes"},{platform:1},{member:null},
                       {gross:10000001},{discount:0}])await send("/checkout",{...x,...change},400);
  for(const change of [{paid:0},{issued:-1},{issued:7501},{prior:2600},{amount:0},{amount:1.2},
                       {amount:"2"},{role:"admin"},{frozen:0},{extra:true}]){
    await send("/refund",{...y,...change},400);
  }
  console.log("Returns HTTP passed: 104 checkout + 576 refund cases and "+(connected-680)+" additional checks");
  await sample();
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  agent.destroy();
  if(child.exitCode===null)child.kill();
  await exited;
});
