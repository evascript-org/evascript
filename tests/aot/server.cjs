"use strict";
// Optional loopback client. The compiled service runs with an empty PATH.
// No framework, package install, browser or external host is involved.
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const {spawn,spawnSync} = require("node:child_process");
const {once} = require("node:events");
const {performance} = require("node:perf_hooks");
const {setTimeout:delay} = require("node:timers/promises");
const exe = path.resolve(process.argv.slice(2).find(s=>!s.startsWith("--")) ||
                          path.join(__dirname,"../../bin/v3.6.0-preview.1/EvaLocal.exe"));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !["PATH","EVASCRIPT_COMPILER"].includes(name.toUpperCase())));
env.Path="";
const opts={windowsHide:true,env};
const host="127.0.0.1";

async function withServer(limit, idle, test) {
  const start=performance.now();
  const child=spawn(exe,["0",String(limit),String(idle)],opts);
  let output="", error="";
  child.stderr.setEncoding("utf8").on("data",s=>error+=s);
  const done=once(child,"close");
  const watchdog=setTimeout(()=>child.kill(),120000);
  const ready=new Promise((resolve,reject)=>{
    child.on("error",reject);
    child.stdout.setEncoding("utf8").on("data",s=>{
      output+=s;
      const match=output.match(/^LISTEN 127\.0\.0\.1:(\d+)\r?\n/);
      if(match)resolve(Number(match[1]));
    });
    child.once("close",()=>reject(new Error("No listener: "+output+error)));
  });
  const clients = new Set();
  const register = item => {clients.add(item);return item;};
  try {
    const port=await ready;
    assert(port>0 && port<65536);
    console.log("EvaLocal pid="+child.pid+" readyMs="+(performance.now()-start).toFixed(2));
    await test(port,register);
    for (const c of clients)c.destroy();
    const [status]=await done;
    assert.equal(status,0,output+error);
    const line=output.trim().split(/\r?\n/).at(-1);
    assert.match(line,/^STOP /);
    const metrics=Object.fromEntries([...line.matchAll(/(\w+)=(\d+)/g)].map(m=>[m[1],Number(m[2])]));
    if(limit)assert.equal(metrics.requests,limit);
    assert.equal(metrics.arenaGrowth,0);
    console.log(line);
    return metrics;
  } catch (e) {
    console.error((output+error).trim());
    throw e;
  } finally {
    clearTimeout(watchdog);
    for (const c of clients)c.destroy();
    if (child.exitCode===null && child.signalCode===null)child.kill();
    await done;
  }
}
function agent(register,n) {
  return register(new http.Agent({keepAlive:true,maxSockets:n,maxFreeSockets:n,scheduling:"fifo"}));
}
function get(port,pool,url,method="GET",data,headers={}) {
  return new Promise((resolve,reject)=>{
    const req=http.request({host,port,path:url,method,headers,agent:pool,timeout:5000},res=>{
      let body="";
      res.setEncoding("utf8");
      res.on("data",s=>body+=s);
      res.on("error",reject);
      res.on("end",()=>{
        try {
          assert(res.complete);
          assert.equal(res.headers["content-type"],"application/json; charset=utf-8");
          if(method==="HEAD"){assert.equal(body,"");assert(Number(res.headers["content-length"])>0);}
          else assert.equal(Number(res.headers["content-length"]),Buffer.byteLength(body));
          resolve({status:res.statusCode,body:method==="HEAD"?null:JSON.parse(body),headers:res.headers});
        } catch (e){reject(e);}
      });
    });
    req.on("timeout",()=>req.destroy(new Error("Timed out waiting for "+url)));
    req.on("error",reject);
    req.end(data);
  });
}
function checkQuote(response,amount,member) {
  const fee=amount>=(member?40:50)?0:8;
  assert.equal(response.status,200);
  assert.deepEqual(response.body,{amount,member,shipping:fee,total:amount+fee,currency:"CNY"});
}
async function raw(port,register,parts,expected) {
  const socket=register(net.createConnection({host,port}));
  socket.setTimeout(5000,()=>socket.destroy(Error("Missing frame response")));
  let text="";
  socket.setEncoding("utf8").on("data",b=>text+=b);
  const end=once(socket,"end");
  await once(socket,"connect");
  for(const part of parts){socket.write(part);if(parts.length>1)await delay(5);}
  await end;
  assert(text.startsWith("HTTP/1.1 "+expected+" "),text.slice(0,80));
  const [headers,json]=text.split("\r\n\r\n");
  assert.match(headers,/Connection: close/);
  assert.equal(Number(headers.match(/Content-Length: (\d+)/)[1]),Buffer.byteLength(json));
  return JSON.parse(json);
}
async function checks() {
  const badArg=spawnSync(exe,["70000"],{...opts,timeout:5000});
  assert.equal(badArg.status,1);
  assert.match(String(badArg.stdout),/Usage/);
  const stats=await withServer(0,1,async (port,register)=>{
    const pool=agent(register,4);
    const busy=spawnSync(exe,[String(port),"0","1"],{...opts,timeout:4000});
    assert.equal(busy.status,1);
    assert.match(String(busy.stdout),/bind Winsock error/);
    const blocked=register(net.createConnection({host,port}));
    await once(blocked,"connect");
    blocked.write("GET /health HTTP/1.1\r\n");
    const ended=once(blocked,"end");
    blocked.resume();
    assert.equal((await get(port,pool,"/health")).body.status,"ok");
    assert(!blocked.readableEnded);
    const dropped=register(net.createConnection({host,port}));
    await once(dropped,"connect");
    dropped.write("GET /health HTTP/1.1\r\n");
    dropped.destroy();
    assert.equal((await get(port,pool,"/")).body.routes.length,5);
    const rule=(await get(port,pool,"/policy")).body;
    assert.equal(rule.verified,true);
    assert.equal(rule.checkedOrders,202);
    assert.deepEqual(rule.thresholds,{member:40,regular:50});
    assert.deepEqual(rule.counterexample.input,[40,false]);
    assert.equal(rule.counterexample.expected,8);
    assert.equal(rule.counterexample.actual,0);
    const post=(body,type="application/json",url="/shipping")=>
      get(port,pool,url,"POST",body,{"Content-Type":type});
    assert.deepEqual((await get(port,pool,"/policy/member")).body,
      {group:"member",freeShippingAt:40,currency:"CNY"});
    assert.equal((await get(port,pool,"/policy/regular")).body.freeShippingAt,50);
    assert.equal((await get(port,pool,"/policy/guest")).status,404);
    assert.equal((await get(port,pool,"/health","HEAD")).status,200);
    checkQuote(await get(port,pool,"/shipp%69ng?%61mount=4%32&member=%74rue"),42,true);
    for(let amount=0;amount<=100;amount++)for(const member of [true,false]){
      const uri="/shipping?"+(member?"amount="+amount+"&member=true":"member=false&amount="+amount);
      checkQuote(await get(port,pool,uri),amount,member);
      checkQuote(await post(JSON.stringify({amount,member})),amount,member);
    }
    for(const query of ["","amount=1","member=true","amount=01&member=true","amount=&member=false",
      "amount=101&member=false","amount=-1&member=false","amount=1.0&member=true",
      "amount=10&amount=2","amount=2&member=1","amount=42&member=true&member=false"]){
      assert.equal((await get(port,pool,"/shipping?"+query)).status,400,query);
    }
    for(const data of ["", "{", "null","[42,false]","true","0","{}",
        '{"amount":42,"member":false} trailing','{"amount":42,"member":0}',
        '{"amount":42.3,"member":true}', '{"amount":"42","member":true}',
        '{"amount":null,"member":true}', '{"amount":false,"member":true}',
        '{"amount":-1,"member":false}', '{"amount":101,"member":false}',
        '{"amount":39,"amount":42,"member":false}', '{"amount":1e999,"member":false}',
        '{"amount":42,"member":false,"extra":1}', '{"amount":42,"member":"false"}',
        Buffer.from([0xc0,0xaf])]) {
      assert.equal((await post(data)).status,400,String(data));
    }
    const order='{"amount":42,"member":true}';
    checkQuote(await post('{"m\\u0065mber":true, "amount":4.20e1}',"Application/JSON ; charset=utf-8"),42,true);
    checkQuote(await post(order.padEnd(65536," ")),42,true);
    assert.equal((await post(order,"text/plain")).status,415);
    assert.equal((await post(order,"application/jsonp")).status,415);
    assert.equal((await post(order,"application/json","/shipping?member=false")).status,400);
    assert.equal((await get(port,pool,"/shipping","PUT")).headers.allow,"GET, HEAD, POST");
    assert.equal((await get(port,pool,"/missing")).status,404);
    const disallowed=await get(port,pool,"/health","POST");
    assert.equal(disallowed.status,405);
    assert.equal(disallowed.headers.allow,"GET, HEAD");
    const h="GET /health HTTP/1.1\r\nHost: 127.0.0.1:"+port+"\r\n";
    assert.deepEqual(await raw(port,register,[h,"Connection: close\r\n\r","\n"],200),{status:"ok"});
    await raw(port,register,["GET / HTTP/1.1\r\n\r\n"],400);
    await raw(port,register,["GET / HTTP/1.1\r\nHost: localhost\r\nBad header\r\n\r\n"],400);
    await raw(port,register,[h+"Host: localhost\r\n\r\n"],400);
    await raw(port,register,[h+"Content-Length: 1\r\n\r\n"],400);
    await raw(port,register,[h+"Transfer-Encoding: chunked\r\n\r\n"],400);
    await raw(port,register,["GET /"+"x".repeat(1024)+" HTTP/1.1\r\nHost: localhost\r\n\r\n"],414);
    await raw(port,register,[h.padEnd(8192,"x")],431);
    const p="POST /shipping HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nConnection: close\r\n";
    const sized="Content-Length: "+order.length+"\r\n\r\n";
    const chunked="Transfer-Encoding: chunked\r\n\r\n";
    const result={amount:42,member:true,shipping:0,total:42,currency:"CNY"};
    assert.deepEqual(await raw(port,register,[p,sized,order.slice(0,4),order.slice(4)],200),result);
    const first=order.slice(0,5), last=order.slice(5);
    assert.deepEqual(await raw(port,register,[p+chunked+"5\r","\n"+first+"\r\n",
      last.length.toString(16)+"\r\n"+last.slice(0,8),last.slice(8)+"\r\n0\r\n","\r\n"],200),result);
    await raw(port,register,[p+"Content-Length: 65537\r\n\r\n"],413);
    await raw(port,register,[p+"Content-Length: 27\r\n"+sized],400);
    await raw(port,register,[p+"Content-Length: 0\r\n"+chunked],400);
    await raw(port,register,[p+chunked+"xy\r\n"],400);
    await raw(port,register,[p+chunked+"10001\r\n"],413);
    await raw(port,register,[p+"Expect: 100-continue\r\n"+sized],417);
    await raw(port,register,[p+"content-TYPE: text/plain\r\n"+sized+order],400);
    await raw(port,register,[p+"Content-Length: -1\r\n\r\n"],400);
    await raw(port,register,[p+"Content-Length: 0\r\n\r\n"+order],400);
    await raw(port,register,[h+"X: a\r\n".repeat(65)+"\r\n"],431);
    await ended;
    assert.equal((await get(port,pool,"/health")).status,200);
  });
  assert(stats.expired>=1);
  assert(stats.peakClients>=2);
  console.log("All 404 network quotes, validations, framing, timeouts and loopback checks passed");
}
function percentile(sorted,p){return sorted[Math.ceil(p*sorted.length)-1];}
const round3 = x=>+x.toFixed(3);
async function benchmark(){
  const levels=[1,16,32], warm=2000, n=10000, repeats=5;
  const stats=await withServer(levels.length*(warm+repeats*n),10,async (port,register)=>{
    const pool=agent(register,Math.max(...levels));
    async function wave(concurrency,count,latencies) {
      let next=0;
      const start=performance.now();
      async function lane() {
        for (;;) {
          const i=next++;
          if(i>=count)return;
          const amount=i%101,member=i%2===1;
          const url="/shipping?amount="+amount+"&member="+member;
          const sent=performance.now();
          const response=await get(port,pool,url);
          if (latencies)latencies.push(performance.now()-sent);
          checkQuote(response,amount,member);
        }
      }
      await Promise.all(Array.from({length:concurrency},lane));
      return 1000*count/(performance.now()-start);
    }
    for(const concurrency of levels){
      await wave(concurrency,warm);
      const samples=[], speeds=[];
      for(let i=0;i<repeats;i++) speeds.push(Math.round(await wave(concurrency,n,samples)));
      assert.equal(samples.length,n*repeats);
      samples.sort((a,b)=>a-b);
      const row={concurrency,requests:samples.length,rps:percentile([...speeds].sort((a,b)=>a-b),0.5),
        p50ms:round3(percentile(samples,0.50)),p95ms:round3(percentile(samples,0.95)),
        p99ms:round3(percentile(samples,0.99)),speeds};
      console.log(JSON.stringify(row));
    }
  });
  assert.equal(stats.expired,0);
  assert(stats.peakClients<=32);
  assert(stats.peakClients>=16);
  assert(stats.reclaimedKiB>128*1024);
  console.log("Loopback HTTP/1.1 keep-alive benchmark passed");
}
(async()=>{
  if(process.argv.includes("--bench"))await benchmark();
  else await checks();
})().catch(error=>{console.error(error);process.exitCode=1;});
