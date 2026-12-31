"use strict";
// Black-box tests only. No real credential, operator approval or public
// endpoint enters this disposable checkout.
const fs=require("node:fs"), path=require("node:path"), os=require("node:os");
const {spawnSync}=require("node:child_process");
const {createHash}=require("node:crypto");
const assert=require("node:assert/strict");
const {copyFixture}=require("./workspace.cjs");
const exe=path.resolve(process.argv[2]||"eva.exe");
const project=path.resolve(__dirname,"../..");
const parent=fs.realpathSync(os.tmpdir());
const tmp=fs.mkdtempSync(path.join(parent,"eva-release-"));
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  ["SYSTEMROOT","WINDIR","TEMP","TMP","LANG"].includes(key.toUpperCase())));
env.Path="";
const file=p=>path.join(tmp,p);
const read=p=>fs.readFileSync(file(p),"utf8");
const parsed=p=>JSON.parse(read(p));
const sha=data=>createHash("sha256").update(data).digest("hex");
const digest=p=>sha(fs.readFileSync(file(p)));
const exists=p=>fs.existsSync(file(p));
const write=(p,data)=>fs.writeFileSync(file(p),data);
function call(program,args,exit=0){
  const result=spawnSync(program,args,{cwd:tmp,env,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:4<<20});
  if(result.error)throw result.error;
  const text=result.stdout+result.stderr;
  assert.equal(result.status,exit,args.join(" ")+"\n"+text.slice(-800));
  return text;
}
function run(...args){return call(exe,["run","--tools","tools/release.eva","--",...args]);}
function fail(...args){return call(exe,["run","--tools","tools/release.eva","--",...args],1);}
function clone(src,dst){copyFixture(file(src),file(dst));}
function mutate(p,operation,change=b=>Buffer.concat([b,Buffer.from("\n")])){
  const saved=fs.readFileSync(file(p));
  try{write(p,change(saved));operation();}
  finally{write(p,saved);}
}
function checkCapture(){
  const record="examples/returns/record/", trace=parsed(record+"trace.json");
  assert.equal(trace.provider,"deepseek");
  assert.equal(trace.model,"deepseek-flash");
  assert.equal(trace.pin,digest("examples/returns/returns.lock"));
  assert.equal(trace.final.proposalHash,digest("examples/returns/policy.eva"));
  assert.equal(trace.exchanges.length,3);
  for(const {phase,requestHash,replyHash} of trace.exchanges){
    const msg=record+phase+"-request.json", raw=read(msg), data=JSON.parse(raw);
    assert.equal(sha(raw),requestHash);
    assert.equal(digest(record+phase+".json"),replyHash);
    assert.equal(data.model,trace.model);
    assert.equal(data.response_format.type,"json_object");
    assert.doesNotMatch(raw,/authorization|bearer |DEEPSEEK_API_KEY|[A-Za-z]:\\\\/i);
    if(phase!=="repair")assert.doesNotMatch(raw,/expectedTransitions|observations|spec\.eva/);
  }
  assert.deepEqual(parsed(record+"replies.json"),[parsed(record+"repair.json")]);
  const approval="examples/returns/returns.lock";
  const protect=["--approved",approval,"--pin",trace.pin,"--root","."];
  const refused=JSON.parse(call(exe,["repair",...protect,"-o","reject","--deepseek","deepseek-flash",
                          "--port","1","--json"],3));
  assert.equal(refused.reason,"invalid_deepseek_options");
  assert(!exists("reject"));
  mutate("examples/returns/previous.eva",()=>{
    assert.match(call(exe,["run","--tools","tools/trial.eva","--","returns","reject2","deepseek",
                           "deepseek-flash"],1),/pinned before sending/);
    assert(!exists("reject2/request.json"));
  });
  const noKey=call(exe,["run","--tools","tools/trial.eva","--","returns","no-key","deepseek",
                        "deepseek-flash"],1);
  assert.match(noKey,/deepseek_key_or_model_required/);
  assert(!exists("no-key/reply.json"));
  for(const part of ["spec","cases","scope","routes"]){
    mutate("examples/returns/"+part+".eva",()=>{
      const rejected=JSON.parse(call(exe,["review",...protect,"--json"],4));
      assert.equal(rejected.status,"blocked");
      assert.equal(rejected.candidateStarted,false);
      assert.equal(rejected.accepted,false);
    });
  }
  write("binary.eva",'(print (sha256 (bytes 0 65 255 0)))\n');
  assert.equal(call(exe,["run","--tools","binary.eva"]).trim(),sha(Buffer.from([0,65,255,0])));
}
function inspect(dir,doc,stage,index){
  const viewer=file(dir+"/package/EvaView.exe");
  const args=["--release",dir+"/"+doc+".json","--page",stage];
  if(index!==undefined)args.push("--case",String(index));
  const state=JSON.parse(call(viewer,[...args,"--inspect"]));
  assert.equal(state.view,"release");assert.equal(state.page,index===undefined?stage:"cases");
  assert.equal(state.sourceVisible,false);assert.equal(state.supervised,false);
  if(index!==undefined)assert.equal(state.case,index);
  return state;
}
function windowChecks(dir,doc){
  const output=call(file(dir+"/package/EvaView.exe"),["--release",dir+"/"+doc+".json","--window-test"]);
  assert.match(output,/release window passed/);
}
function validateTrial(dir){
  const first=parsed(dir+"/ai/draft-check.json");
  assert.equal(first.error.code,"invalid_program");
  assert.equal(first.candidateStarted,false);
  assert.equal(first.checked,0);
  const r=parsed(dir+"/ai/controller.json");
  assert.equal(r.mode,"fixture");assert.equal(r.modelCalls,0);
  assert.equal(r.initial.violations,7);
  assert.deepEqual(r.rounds[0].cases,[200,206,248,254,260,488,494]);
  assert.equal(r.rounds[0].replay.accepted,false);
  assert.equal(r.rounds[0].replay.unreviewed,673);
  assert.equal(r.rounds[0].replay.violations,0);
  assert.equal(r.final.checked,680);
  const plan=parsed(dir+"/plan.json");
  assert.equal(plan.id,sha(JSON.stringify(plan.body)));
  const {bindings, facts}=plan.body;
  const version=call(exe,["--version"]).match(/^EvaScript (\S+) /);
  assert(version,"Missing compiler version");
  assert.equal(bindings.compiler,version[1]);
  assert.equal(bindings.compilerHash,sha(fs.readFileSync(exe)));
  assert.equal(bindings.report,digest(dir+"/package/acceptance.json"));
  assert.equal(bindings.proposal,digest("examples/returns/policy.eva"));
  assert.equal(bindings.artifacts.linux,digest(dir+"/package/candidate.elf"));
  assert.equal(bindings.artifacts.candidate,digest(dir+"/package/candidate.exe"));
  assert.equal(facts.syntaxRetry,true);
  assert.equal(facts.provider,"deepseek");
  assert.equal(digest(dir+"/ai/request.json"),digest("examples/returns/record/draft-request.json"));
  assert.equal(digest(dir+"/ai/syntax-request.json"),digest("examples/returns/record/syntax-request.json"));
  assert.equal(facts.live,false);
  assert.deepEqual([facts.initial,facts.failed,facts.changed,facts.unchanged],[7,0,12,668]);
  assert.equal(facts.cases.length,12);
  assert.equal(inspect(dir,"plan","cases",200).facts.calls,0);
  const row=facts.cases.find(x=>x[0]===200);
  assert.equal(row[4].body.decision,"accept");assert.equal(row[6].body.decision,"escalate");
  windowChecks(dir,"plan");
  assert(!exists(dir+"/decision.json"));assert(!exists(dir+"/run"));
  return plan;
}
function integrity(dir,plan){
  const files=["package/candidate.exe","package/previous.exe","package/candidate.elf","package/previous.elf",
    "package/EvaView.exe","package/gateway.exe","package/acceptance.json","ai/trial/round-1/replay.json",
    "ai/trial/round-1/full.json","ai/trial/initial.json","ai/trial/round-1/project/examples/returns/policy.eva",
    "ai/trial/round-1/project/examples/returns/scope.eva","ai/trial/round-1/project/examples/returns/cases.eva",
    "ai/trial/round-1/project/examples/returns/spec.eva","ai/trial/round-1/project/examples/returns/returns.lock"];
  const blocked=()=>{
    assert.match(fail("approve","returns",dir,plan.id),/evidence|approval|Approval/);
    assert(!exists(dir+"/decision.json"));assert(!exists(dir+"/run"));
  };
  for(const name of files)mutate(dir+"/"+name,blocked);
  const sources=["examples/returns/policy.eva","tools/pilot/gateway.eva","examples/viewer/release/view.eva",
                 "compiler/src/index-resolve.eva","runtime/core.def"];
  for(const name of sources)mutate(name,blocked);
  assert.match(fail("verify","shipping",dir),/evidence/);
  mutate(dir+"/plan.json",()=>{
    call(file(dir+"/package/EvaView.exe"),["--release",dir+"/plan.json","--inspect"],1);
    blocked();
  },data=>Buffer.from(data.toString().replace('"checked":680','"checked":679')));
  // A forged report can carry a matching self-computed hash. Recreate
  // the actual answers and compare the complete packet before any vote.
  mutate(dir+"/plan.json",blocked,data=>{
    const copy=JSON.parse(data);copy.body.facts.initial=0;
    copy.id=sha(JSON.stringify(copy.body));return Buffer.from(JSON.stringify(copy));
  });
  assert.match(fail("approve","returns",dir,"0".repeat(64)),/Exact current release ID/);
  assert(!exists(dir+"/decision.json"));
  write("refuse.eva",'(with-service "'+dir+'/package/candidate.exe" "'+"0".repeat(64)+
                     '" ["0"] (lambda [p] (print p)))\n');
  assert.match(call(exe,["run","--tools","refuse.eva"],1),/digest mismatch/);
  console.log("Release integrity passed: "+(files.length+sources.length)+" file changes, forged report and stale approval blocked");
}
function validateRun(dir,size){
  const {rollout,decision,plan}=parsed(dir+"/result.json");
  assert.equal(decision.approved,false);assert.equal(decision.via,"automation");
  assert.equal(decision.release,plan.id);
  assert.equal(rollout.ok,true);assert.equal(rollout.restored,true);
  for(const name of ["previous","candidate","rollback"]){
    assert.equal(rollout[name].checked,size);assert.equal(rollout[name].violations,0);
  }
  const stages=rollout.traffic.map(x=>x.steps);
  assert.deepEqual(stages.map(x=>x[0].response.body.active),["previous","candidate","restored"]);
  assert(stages.flat().every(step=>step.ok));
  assert.equal(read(dir+"/run/activated"),plan.id);assert.equal(read(dir+"/run/restored"),plan.id);
  if(size===680){
    assert.deepEqual(stages.map((s,i)=>s[i===1?2:1].response.body.paid),[8500,7500,8500]);
    assert.deepEqual(stages[1].slice(3,8).map(x=>x.response.status),[200,200,409,403,403]);
    assert.equal(stages[1][9].response.status,423);
    assert.equal(stages[2][3].response.body.remaining,2400);
    assert.equal(stages[2][4].response.body.credit,0);
    assert.equal(stages[2][5].response.status,422);
    assert.equal(stages[2][6].response.body.credit,2400);
    assert.equal(stages[2][7].response.body.remaining,0);
  }else assert.deepEqual(stages.map(x=>x[1].response.body.shipping),[8,0,8]);
  assert.equal(inspect(dir,"result","rollout").rollout.restored,true);
  windowChecks(dir,"result");
  assert.match(fail("exercise",size===680?"returns":"shipping",dir),/previous decision/);
}
try{
  // The offline reviewer embeds the same parser, symbol index and primitive
  // names as the compiler. Keep these inputs inside the approval boundary.
  const indexFiles=fs.readFileSync(path.join(project,"compiler/sources.txt"),"utf8")
    .split(/\r?\n/).filter(p=>/^compiler\/src\/index(-[a-z]+)?\.eva$/.test(p));
  for(const dir of ["stdlib","tools","examples/returns","examples/server","examples/shipping-guard",
                     "examples/shipping-review","examples/shipping-repair","examples/viewer","evaui/native",
                     "runtime/core.def","runtime/binary.def","runtime/files.def","compiler/src/syntax.eva",...indexFiles,
                     "examples/calculator/arithmetic.eva","runtime/integrity.eva","runtime/win-api.eva"]){
    copyFixture(path.join(project,dir),file(dir));
  }
  checkCapture();
  run("prepare","returns","returns trial","recorded");
  const plan=validateTrial("returns trial");
  integrity("returns trial",plan);
  clone("returns trial/ai","failed/ai");
  clone("returns trial/ai","declined/ai");
  run("prepare","returns","failed","evidence");
  run("prepare","returns","declined","evidence");
  const reject=parsed("declined/plan.json");
  assert.notEqual(reject.id,plan.id);
  assert.match(fail("approve","returns","declined",plan.id),/Exact current release ID/);
  run("decline","returns","declined",reject.id);
  assert(!exists("declined/run"));assert.equal(parsed("declined/result.json").rollout,null);
  assert.match(fail("exercise","returns","declined"),/previous decision/);
  clone("returns trial/ai","question/ai");
  run("prepare","returns","question","evidence");
  run("clarify","returns","question",parsed("question/plan.json").id);
  const question=parsed("question/result.json");
  assert.equal(question.decision.choice,"clarify");
  assert.equal(question.decision.approved,false);
  assert.equal(question.rollout,null);
  assert(!exists("question/run"));
  assert.match(fail("approve","returns","question",question.plan.id),/previous decision/);
  run("exercise","returns","returns trial");validateRun("returns trial",680);
  console.log(call(process.execPath,[path.join(__dirname,"ledger.cjs"),"returns trial/package"]).trim());
  assert.match(fail("fault","returns","failed"),/Rollout failed/);
  const failure=parsed("failed/result.json").rollout;
  assert.equal(failure.ok,false);assert.equal(failure.restored,true);
  assert.equal(failure.traffic[1].injectedProbe.status,404);
  assert.equal(failure.rollback.violations,0);
  run("prepare","shipping","shipping","recorded");
  run("exercise","shipping","shipping");validateRun("shipping",404);
  console.log("Release rehearsal passed: Windows HTTP 3 x (680 + 404), rollback after failed probe, decline, clarification and no approval reuse");
}finally{
  if(path.dirname(tmp)===parent && path.basename(tmp).startsWith("eva-release-")){
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
  }
}
