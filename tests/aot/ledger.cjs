"use strict";
// Disposable Windows gateway. Use real sockets and restart only after the
// writer has completed its response. This does not simulate a power loss.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const os = require("node:os");
const {spawn} = require("node:child_process");
const {once} = require("node:events");

assert(process.argv[2], "Pass the path to a trusted returns package");
const binaries = path.resolve(process.argv[2]);
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  ["SYSTEMROOT","WINDIR","TEMP","TMP","LANG"].includes(key.toUpperCase())));
const parent = fs.realpathSync(os.tmpdir());
const journal = fs.mkdtempSync(path.join(parent,"eva-order-test-"));
const children = new Set();
function start(name,args) {
  return new Promise((resolve,reject) => {
    const exe = path.join(binaries,name+".exe");
    const child = spawn(exe,args.map(String),{env,windowsHide:true,stdio:["ignore","pipe","pipe"]});
    children.add(child);
    let text = "";
    const timer = setTimeout(() => reject(Error(name+" failed to start")),10000);
    child.on("error",err => { clearTimeout(timer); reject(err); });
    child.on("close",code => {
      clearTimeout(timer);
      children.delete(child);
      reject(Error(name+" exited during startup with code "+code));
    });
    child.stdout.on("data",data => {
      text += data;
      const match = /^LISTEN 127\.0\.0\.1:(\d+)\r?\n/.exec(text);
      if (match) {
        clearTimeout(timer);
        resolve({port:Number(match[1]),child});
      }
    });
  });
}
async function stop(child) {
  if (!children.has(child)) return;
  const closed = once(child,"close");
  child.kill();
  await closed;
}
function client(port) {
  return (route,data,expected=200) => new Promise((resolve,reject) => {
    const body = data === undefined ? "" : JSON.stringify(data);
    const req = http.request({
      host:"127.0.0.1",port,path:route,agent:false,method:body?"POST":"GET",
      headers:{"Content-Type":"application/json","Content-Length":Buffer.byteLength(body)}
    },res => {
      let raw = "";
      res.on("data",chunk => raw += chunk);
      res.on("error",reject);
      res.on("end",() => {
        try {
          assert.equal(res.statusCode,expected,route+" "+raw);
          resolve(JSON.parse(raw));
        } catch (err) { reject(err); }
      });
    });
    req.setTimeout(10000,() => req.destroy(Error("Gateway timed out")));
    req.on("error",reject);
    req.end(body);
  });
}
async function test() {
  const old = await start("previous",[0,0,60,2]);
  const current = await start("candidate",[0,0,60,2]);
  const gateway = () => start("gateway",[journal,"returns",old.port,current.port]);
  const first = await gateway();
  const send = client(first.port);
  const mark = name => fs.writeFileSync(path.join(journal,name),"disposable test",{flag:"wx"});
  mark("activated");
  const basket = {order:818,gross:10000,platform:true,shop:true,member:true};
  assert.equal((await send("/orders",basket,201)).paid,7500);
  await send("/orders",{...basket,gross:9999},409);
  await send("/orders/818?paid=10000",undefined,400);
  const refund = {order:818,amount:4900,key:1,role:"agent"};
  const retries = await Promise.all(Array.from({length:10},() => send("/refunds",refund)));
  assert.equal(retries.filter(d => d.credit===4900).length,1);
  assert.equal(retries.filter(d => d.decision==="duplicate" && d.credit===0).length,9);
  assert.equal((await send("/orders/818")).revision,1);
  await send("/refunds",{...refund,key:2,amount:101},403);
  assert.equal((await send("/refunds",{...refund,key:2,amount:100})).issued,5000);
  await send("/refunds",{...refund,key:3,amount:1},403);
  await send("/refunds",{...refund,issued:0},400);

  await stop(first.child);
  const after = client((await gateway()).port);
  assert.equal((await after("/refunds",refund)).credit,0);
  assert.equal((await after("/orders",basket)).paid,7500);
  mark("restored");
  assert.equal((await after("/orders",{...basket,order:819},201)).paid,8500);
  assert.equal((await after("/orders",basket)).paid,7500);
  assert.equal((await after("/orders/818")).issued,5000);

  const state = {order:819,role:"lead"};
  for (let i=1;i<=64;i++) {
    assert.equal((await after("/freeze",{...state,frozen:i%2===1})).revision,i);
  }
  assert.equal((await after("/freeze",{...state,frozen:true},409)).error,"revision_limit");
  assert.equal((await after("/orders/819")).revision,64);
  assert.equal((await after("/orders/818")).revision,2);
  console.log("Order journal passed: 10 simultaneous retries, exact limit, restart, rollback and revision cap");
}
test().catch(err => { console.error(err); process.exitCode=1; }).finally(async () => {
  await Promise.all([...children].map(stop));
  if (path.dirname(journal)===parent && path.basename(journal).startsWith("eva-order-test-")) {
    fs.rmSync(journal,{recursive:true,force:true,maxRetries:3});
  }
});
