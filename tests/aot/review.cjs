"use strict";
// Independent CLI and socket tests. No dependencies, downloads or fixed ports.
const assert = require("node:assert/strict");
const child = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {once} = require("node:events");
const {isDeepStrictEqual:equal} = require("node:util");

const root = path.resolve(__dirname, "../..");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const parent = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(parent, "eva-review-"));
const file = name => path.join(tmp, name);
const example = name => "examples/shipping-review/"+name+".eva";
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
env.Path="";
const opts = {cwd:root,env,windowsHide:true};
function run(args,code=0) {
  const p=child.spawnSync(compiler,args,{...opts,encoding:"utf8",timeout:25000,maxBuffer:8*1024*1024});
  if(p.error)throw p.error;
  assert.equal(p.status,code,args.join(" ")+"\n"+(p.stdout+p.stderr).slice(0,600));
  return p.stdout.replaceAll("\r","");
}
function json(args,code) {
  const raw=run(["review",...args,"--json"],code);
  assert.equal(raw.trim().split("\n").length,1,"one JSON document per command");
  const report=JSON.parse(raw);
  assert.equal(report.schema,"evascript.review/v1");
  assert.equal(report.status,["pass","fail","needs_decision","incomplete"][code]);
  return report;
}
function checkSummary() {
  // status, changed, intended, unexpected, missed, wrong, unanswered
  const fixtures={
    main:[0,10,10,0,0,0,0], unexpected:[1,20,10,10,0,0,0],
    missed:[1,9,9,0,1,0,0], unchanged:[1,0,0,0,10,0,0],
    "wrong-value":[1,10,0,0,0,10,0], question:[2,10,9,0,0,0,1]
  };
  for(const [name,[code,changed,intended,unexpected,missed,wrong,questions]] of Object.entries(fixtures)){
    const r=json([example(name)],code);
    assert.equal(r.completed,202);
    assert.equal(r.checked,202-questions);
    assert.equal(r.remaining,0);
    assert.equal(r.changed,changed);
    assert.equal(r.violations,unexpected+missed+wrong);
    assert.equal(r.rows.length,intended+r.violations+questions);
    assert.deepEqual(r.counts,{unchanged:202-r.rows.length,intended,unexpected,missed,wrong,needs_decision:questions});
    assert.equal(r.selection,"changes_and_issues");
    assert.equal(r.error,null);
    if(questions)assert.deepEqual(r.rows.find(row=>row.question).input,[40,true]);
  }
  const short=run(["review",example("api-regression")],1);
  assert.match(short,/UNEXPECTED #160 .*input=\["GET",40,false\]/);
  assert.match(short,/MISSED #162 .*input=\["GET",40,true\]/);
  assert.equal((short.match(/  input=/g)||[]).length,3);
  const long=run(["review","--all",example("main")]);
  assert.equal((long.match(/  input=/g)||[]).length,202);
  assert.equal(run(["review",example("missed"),"--json"],1),
               run(["review","--json",example("missed")],1));
  console.log("All fee outcomes, representative cases, full output and stable JSON passed");
}

function negativeCases(){
  const script=file("example with spaces.eva");
  const put=source=>fs.writeFileSync(script,source);
  const suite=(body,suffix="",spec='(r/expect "constant" 8)')=>
    '(import "std/review" :as r)\n'+
    '(fn spin [n] (spin (+ n 1)))\n'+
    '(fn old [x] 8)\n'+
    '(fn oracle [x] '+spec+')\n'+
    '(fn proposal [x] (if (= (first x) 2) '+body+' 0))\n'+
    '{:name "Synthetic" :domain "1..3" :inputs [[1] [2] [3]] :baseline old '+
    ':proposal proposal :spec oracle :budget 100 '+suffix+'}';
  for(const [body,reason] of [
    ['(fail "internal diagnostic")',"execution_error"],
    ['(/ 1 0)',"execution_error"],['(print "PASS")',"execution_error"],
    ['(spin 0)',"budget_exceeded"],['(lambda [x] x)',"unsupported_value"],
    ['{:k 1 "k" 2}',"unsupported_value"],['(bytes [2])',"unsupported_value"]
  ]){
    put(suite(body));
    const r=json([script],3);
    assert.deepEqual(r.error,{stage:"proposal",code:reason,index:1,input:[2]});
    assert.equal(r.completed,1);
    assert.equal(r.remaining,2);
    assert.equal(r.violations,1);
    assert.equal(r.rows[0].kind,"unexpected");
    assert.doesNotMatch(JSON.stringify(r),/internal diagnostic/);
  }
  for(const [source,stage] of [
    [suite("8").replace("(fn old [x] 8)",'(fn old [x] (fail "old"))'),"baseline"],
    [suite("8","",'(fail "rule")'),"spec"],
    [suite("8","",'{}'),"spec"],
    [suite("8","",'(r/expect "rule" 8)').replace("[[1] [2] [3]]","[]"),"suite"],
    [suite("8",":surprise true"),"suite"],
    [suite("8").replace("[[1] [2] [3]]","[[1] [2] [1]]"),"inputs"],
    ['{:status :pass}',"suite"],['(print "PASS")',"suite"],
    ['(fail "private details")',"suite"],['(import "std/review" :as r) (__review-rows [] nil)',"compile"],
    ['(not-valid 1)',"compile"]
  ]){
    put(source);
    const r=json([script],3);
    assert.equal(r.error.stage,stage);
    assert.doesNotMatch(JSON.stringify(r),/private details/);
  }
  for(const flag of ["--tools","--linux","--kernel","--wasm","--host","--ui","--unknown"]){
    assert.equal(json([flag,script],3).error.stage,"compile");
  }
  assert.equal(json([],3).error.stage,"compile");
  const many=Array.from({length:4097},(_,i)=>"["+i+"]");
  const domain=n=>'(import "std/review" :as r) (fn charge [x] 8) '+
    '{:name "Boundary" :domain "integers" :inputs ['+many.slice(0,n).join(" ")+'] '+
    ':baseline charge :proposal charge :spec (lambda [x] (r/expect "fee" 8))}';
  put(domain(4097));
  assert.equal(json([script],3).error.code,"domain_limit");
  put(domain(4096));
  const limit=json([script,"--all"],0);
  assert.equal(limit.completed,4096);
  assert.equal(limit.rows.length,4096);
  assert.equal(limit.rows[4095].index,4095);
  console.log("Interrupted runs, duplicate inputs, effect guards, privacy and invalid suites passed");
}

function getQuote(port,pool,[method,amount,member]) {
  const post=method==="POST";
  const data=post?JSON.stringify({amount,member}):null;
  return new Promise((resolve,reject)=>{
    const req=http.request({host:"127.0.0.1",port,agent:pool,method,timeout:5000,
      path:post?"/shipping":"/shipping?amount="+amount+"&member="+member,
      headers:post?{"Content-Type":"application/json","Content-Length":Buffer.byteLength(data)}:{}},res=>{
      let text="";
      res.setEncoding("utf8").on("data",chunk=>text+=chunk);
      res.on("error",reject);
      res.on("end",()=>{try{resolve({status:res.statusCode,body:JSON.parse(text)});}catch(e){reject(e);}});
    });
    req.on("timeout",()=>req.destroy(Error("HTTP test timed out")));
    req.on("error",reject);
    req.end(data);
  });
}
async function network(source,suite,code,captured){
  const r=captured||json([example(suite),"--all"],code);
  assert.equal(r.selection,"all");
  assert.equal(r.planned,404);
  assert.equal(r.rows.length,404);
  if(captured&&code)assert(r.violations>0);
  else assert.equal(r.violations,code?22:0);
  const exe=file(suite+".exe");
  run(["build",source,"-o",exe]);
  const srv=child.spawn(exe,["0","404","12","4"],opts);
  const done=once(srv,"close");
  let output="";
  const pool=new http.Agent({keepAlive:true,maxSockets:1});
  const watchdog=setTimeout(()=>srv.kill(),30000);
  try {
    const port=await new Promise((resolve,reject)=>{
      srv.on("error",reject);
      srv.stdout.setEncoding("utf8").on("data",s=>{
        output+=s;
        const m=/LISTEN 127\.0\.0\.1:(\d+)/.exec(output);
        if(m)resolve(+m[1]);
      });
      srv.once("close",()=>reject(Error("Listener stopped: "+output)));
    });
    const failures={unexpected:0,missed:0,wrong:0};
    for (const [index,row] of r.rows.entries()) {
      const amount=Math.floor(index/4), member=index%4>=2, method=index%2?"POST":"GET";
      assert.deepEqual(row.input,[method,amount,member]);
      assert.equal(row.index,index);
      const receipt=fee=>({status:200,body:{amount,member,shipping:fee,total:amount+fee,currency:"CNY"}});
      assert.deepEqual(row.before,receipt(amount>=50?0:8));
      assert.deepEqual(row.expected,receipt(amount>=(member?40:50)?0:8));
      const actual=await getQuote(port,pool,row.input);
      assert.deepEqual(row.actual,actual);
      const unchanged=equal(actual,row.before);
      const kind=equal(actual,row.expected)?(unchanged?"unchanged":"intended"):
        (equal(row.before,row.expected)?"unexpected":(unchanged?"missed":"wrong"));
      assert.equal(row.kind,kind);
      if (kind in failures) failures[kind]++;
    }
    assert.deepEqual(failures,code?(captured?{
      unexpected:r.counts.unexpected,missed:r.counts.missed,wrong:r.counts.wrong
    }:{unexpected:20,missed:2,wrong:0}):{unexpected:0,missed:0,wrong:0});
    assert.equal(failures.unexpected+failures.missed+failures.wrong,r.violations);
    const [exitCode]=await done;
    assert.equal(exitCode,0,output);
    assert.match(output,/STOP requests=404 .*handlerErrors=0/);
    console.log(suite+" matched all 404 network responses: "+JSON.stringify(failures));
  } finally {
    pool.destroy();
    clearTimeout(watchdog);
    if (srv.exitCode===null && srv.signalCode===null)srv.kill();
    await done;
  }
}

(async()=>{
  try{
    if(process.argv[3]){
      // Explicit opt-in for a trusted, inspected repair. Exercise both real
      // network listeners against their independently observed API rows.
      const dir=path.resolve(process.argv[3]), original=path.resolve(process.argv[4]);
      const read=p=>JSON.parse(fs.readFileSync(path.join(dir,p),"utf8"));
      const outcome=read("result.json");
      assert.equal(outcome.schema,"evascript.repair/v1");
      assert.equal(outcome.accepted,true);
      assert.equal(outcome.reason,"repaired");
      const step="round-"+outcome.rounds.length;
      assert.equal(outcome.bestProject,step+"/project");
      const before=read("initial.json"),after=read(step+"/full.json");
      for(const r of [before,after]){
        assert.equal(r.schema,"evascript.guard/v1");assert.equal(r.operation,"review");
        assert.equal(r.pin,outcome.pin);assert.equal(r.unreviewed,0);
      }
      assert.equal(after.proposalHash,outcome.final.proposalHash);
      assert.equal(before.proposalHash,outcome.initial.proposalHash);
      assert.equal(after.accepted,true);assert.equal(before.accepted,false);
      await network(path.join(original,"examples/server/main.eva"),"api-regression",1,before);
      await network(path.join(dir,outcome.bestProject,"examples/server/main.eva"),"api",0,after);
      return;
    }
    checkSummary();
    negativeCases();
    await network("tests/aot/review-server.eva","api-regression",1);
    await network("examples/server/main.eva","api",0);
  } finally {
    if(path.dirname(tmp)===parent&&path.basename(tmp).startsWith("eva-review-")){
      for (const name of ["example with spaces.eva","api-regression.exe","api.exe"]){
        if(fs.existsSync(file(name)))fs.unlinkSync(file(name));
      }
      fs.rmdirSync(tmp);
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
