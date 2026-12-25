"use strict";
// A fixed provider and fixtures test the protocol. Neither is a model run.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const child = require("node:child_process"), http = require("node:http");
const {once} = require("node:events");
const hash = data => require("node:crypto").createHash("sha256").update(data).digest("hex");
const root = path.resolve(__dirname, "../..");
const exe = path.resolve(process.argv[2] || "eva.exe");
const parent = fs.realpathSync(os.tmpdir()), tmp = fs.mkdtempSync(path.join(parent, "eva-repair-"));
const file = (...items) => path.join(tmp, ...items);
const read = p => fs.readFileSync(p, "utf8");
const json = p => JSON.parse(read(p));
const demo = "examples/shipping-repair/", input = file("original Ω");
const policy = "examples/server/policy.eva", manifest = "examples/shipping-guard/acceptance.json";
const lock = "examples/shipping-guard/shipping.lock", pin = "88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29";
const sequence = demo+"fixtures/two-rounds.json";
const [partial, valid] = json(path.join(root,sequence));
const edit = (line,replacement) => ({path:policy,edits:[{line,replacement}]});
const args = (base=input, approved=lock, digest=pin) => ["--root",base,"--approved",approved,"--pin",digest];
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
env.Path="";
const opts = {cwd:root,env,encoding:"utf8",windowsHide:true,timeout:90000,maxBuffer:10<<20};
const run = (argv,code=0) => {
  const p=child.spawnSync(exe,argv,opts);
  if(p.error)throw p.error;
  assert.equal(p.status,code,argv[0]+" exit "+p.status+" expected "+code);
  assert.equal(p.stderr,"");
  return p.stdout.trim();
};
function machine(out,code) {
  assert.equal(out.trim().split("\n").length,1);
  assert(!out.includes(tmp)&&!out.includes("test-private"),"Unexpected diagnostics");
  const r=JSON.parse(out);
  assert.equal(r.schema,"evascript.repair/v1");
  assert.equal(r.operation,"repair");
  assert.equal(r.status,["pass","stopped","needs_decision","incomplete","blocked"][code]);
  assert.equal(r.accepted,code===0);
  return r;
}
function stored(dir,out,code) {
  const r=machine(out,code);
  assert.deepEqual(json(path.join(dir,"result.json")),r);
  for(const [i,row] of r.rounds.entries()){
    const round=path.join(dir,"round-"+(i+1));
    assert.deepEqual(json(path.join(round,"trace.json")),row);
    if(row.replyHash)assert.equal(hash(read(path.join(round,"reply.json"))),row.replyHash);
    if(row.requestHash)assert.equal(hash(read(path.join(round,"request.json"))),row.requestHash);
    if(row.proposalHash)assert.equal(hash(read(path.join(round,"project",policy))),row.proposalHash);
  }
  return r;
}
function fixture(name,replies,code,reason,extra=[]) {
  const fileName=file(name+".json"), dir=file(name);
  fs.writeFileSync(fileName,JSON.stringify(replies));
  const result=stored(dir,run(["repair",...args(),"-o",dir,"--fixture",fileName,...extra,"--json"],code),code);
  assert.equal(result.reason,reason);
  assert.equal(result.mode,"fixture");assert.equal(result.modelCalls,0);
  return result;
}
function controlCases() {
  const base=["repair",...args(),"-o",file("unused")];
  for(const flags of [[],["--model","demo"],["--port","8080"],["--model","a b","--port","8080"],
    ["--model","test","--port","0"],["--model","a","--port","65536"],["--fixture",sequence,"--model","demo"],
    ["--fixture",sequence,"--port","8080"],["--fixture",sequence,"--max-rounds","6"],
    ["--fixture",sequence,"--max-rounds","1.5"],["--fixture",sequence,"--max-rounds","0"],
    ["--fixture",sequence,"--pin",pin],["--fixture",sequence,"--tools"],["--fixture",sequence,"--case","160"],
    ["--fixture",sequence,"--focus","a..b"],["--fixture",sequence,"--focus",".secret"],
    ["--fixture",sequence,"--context","x".repeat(1025)]]){
    assert.equal(machine(run([...base,...flags,"--json"],3),3).modelCalls,0);
  }
  assert(!fs.existsSync(file("unused")));
  const existing=machine(run(["repair",...args(),"-o",input,"--fixture",sequence,"--json"],3),3);
  assert.equal(existing.reason,"new_directory_required");
  const green=machine(run(["repair",...args(root),"-o",file("green"),"--model","test","--port","1","--json"]),0);
  assert.equal(green.reason,"already_correct");assert.equal(green.modelCalls,0);
  assert.equal(green.rounds.length,0);assert.equal(green.bestProject,"original");
  const forged=machine(run(["repair",...args(input,lock,"0".repeat(64)),"-o",file("bad-pin"),"--fixture",sequence,"--json"],4),4);
  assert.equal(forged.reason,"approval_pin_mismatch");
  for(const url of ["161,160","160,160","0,015","1,,3","1,","-1,0","0,404","0,3.5"]){
    const r=JSON.parse(run(["replay",...args(),"--cases",url,"--json"],3));
    assert.equal(r.accepted,false);assert.equal(r.status,"incomplete");
  }
  const selected=[0,160,162,403];
  const batch=JSON.parse(run(["replay",...args(),"--cases",selected.join(","),"--json"],1));
  assert.equal(batch.selection,"subset");assert.equal(batch.checked,4);
  assert.equal(batch.violations,2);assert.equal(batch.unreviewed,400);assert.equal(batch.accepted,false);
  assert.deepEqual(batch.rows.map(r=>r.index),selected);
  const all=Array.from({length:404},(_,i)=>i).join(",");
  const subset=JSON.parse(run(["replay",...args(root),"--cases",all,"--json"],5));
  assert.equal(subset.checked,404);assert.equal(subset.accepted,false);assert.equal(subset.status,"matched");
  assert.match(run(["replay",...args(root),"--cases","160,162"],5),/REPLAY  2 of 404.*\nMATCHED/);
  console.log("Repair arguments, pin, empty-work fast path and indexed replay passed");
}
function deterministic() {
  const dir=file("two");
  const result=fixture("two",[partial,valid],0,"repaired");
  assert.equal(result.initial.violations,22);assert.equal(result.final.checked,404);
  assert.equal(result.final.violations,0);assert.equal(result.bestProject,"round-2/project");
  const after=json(file("two","round-2/full.json"));
  let source=json(file("two","initial.json"));
  for(const [i,step] of result.rounds.entries()){
    const expectedFailures=source.rows.filter(r=>["missed","unexpected","wrong"].includes(r.kind)).map(r=>r.index);
    assert.equal(step.number,i+1);assert.equal(step.modelCalled,false);
    assert.deepEqual(step.cases,expectedFailures);assert.equal(step.replay.accepted,false);
    assert.equal(step.replay.checked,i===0?22:2);assert.equal(step.full.checked,404);
    const replay=json(file("two","round-"+(i+1),"replay.json"));
    source=json(file("two","round-"+(i+1),"full.json"));
    assert.deepEqual(replay.rows,expectedFailures.map(id=>source.rows[id]));
    assert.equal(source.violations,i===0?2:0);assert.equal(step.full.accepted,i===1);
  }
  assert.equal(after.accepted,true);
  const proof=JSON.parse(run(["review",...args(file("two",result.bestProject)),"--json","--all"]));
  assert.deepEqual(after,proof);
  assert.equal(hash(read(file("two",result.bestProject,lock))),pin);
  const loopback=child.spawnSync(process.execPath,["tests/aot/review.cjs",exe,dir,input],opts);
  if(loopback.error)throw loopback.error;
  assert.equal(loopback.status,0,loopback.stderr.slice(-300));
  console.log("Fixed two-round sequence 22 -> 2 -> 0 and 808 real HTTP responses matched");
}
function stopping() {
  const limit=fixture("limited",[partial,valid],1,"round_limit",["--max-rounds","1"]);
  assert.equal(limit.bestProject,"round-1/project");assert.equal(limit.final.violations,2);
  assert(!fs.existsSync(file("limited","round-2")));
  const repeated=fixture("same",[partial,partial,valid],1,"no_change");
  assert.equal(repeated.final.violations,2);assert.equal(repeated.rounds.length,2);
  const cosmetic=fixture("cosmetic",[edit(1,"; cosmetic only"),valid],1,"no_progress");
  assert.equal(cosmetic.rounds.length,1);
  const regression=edit(4,"  (let [fee (if (= amount 75) 2 (if (>= amount (if member 40 50)) 0 8))]");
  const hidden=fixture("regression",[regression],1,"new_regression",["--max-rounds","1"]);
  assert.equal(hidden.rounds[0].replay.status,"matched");
  assert.equal(hidden.rounds[0].full.violations,4);
  assert.equal(hidden.bestProject,"original");
  const retried=fixture("rollback",[regression,valid],0,"repaired");
  assert.equal(retried.rounds[0].discarded,true);
  assert.equal(retried.rounds[1].startHash,retried.initial.proposalHash);
  assert.equal(retried.rounds[1].discarded,false);
  const request=JSON.parse(json(file("rollback","round-2/request.json")).messages[1].content);
  assert.equal(request.rejectedAttempt.introduced,4);
  assert.deepEqual(request.rejectedAttempt.patch,regression);
  assert(request.rejectedAttempt.counterexamples.every(row=>row.input[1]===75));
  assert.deepEqual(request.source[3][1],read(path.join(input,policy)).split("\n")[3]);
  const duplicate=fixture("duplicate",[regression,regression,valid],1,"repeated_failure");
  assert.equal(duplicate.rounds.length,2);
  const invalid=edit(4,"  (let [");
  const broken=fixture("broken",[invalid],3,"invalid_program",["--max-rounds","1"]);
  assert.equal(broken.bestProject,"original");
  const repeatedSyntax=fixture("two-errors",[invalid,invalid,valid],3,"invalid_program");
  assert.equal(repeatedSyntax.rounds.length,2);
  const recovered=fixture("syntax",[invalid,valid],0,"repaired");
  assert.equal(recovered.rounds[0].discarded,true);
  assert.equal(recovered.rounds[0].full,undefined);
  assert.equal(recovered.rounds[1].startHash,recovered.initial.proposalHash);
  const retry=JSON.parse(json(file("syntax","round-2/request.json")).messages[1].content);
  assert.equal(retry.rejectedAttempt.error,"invalid_program");
  assert.deepEqual(retry.rejectedAttempt.patch,invalid);
  fixture("escape",[{...valid,path:"../other.eva"}],4,"unauthorized_path");
  fixture("change-spec",[{...valid,path:"examples/shipping-review/spec.eva"}],4,"unauthorized_path");
  fixture("smuggle",[{...valid,accepted:true}],4,"unexpected_fields");
  fixture("extra",[edit(1,"; no\n(fail 0)")],4,"invalid_edit");
  fixture("missing",[],1,"fixture_exhausted");
  assert(!fs.existsSync(file("other.eva")));
  console.log("Regression after successful replay, no progress, budget, invalid program and unauthorized edits rejected");
}
function prompts(){
  const ask=(name,field)=>{
    const r=fixture(name,[valid],0,"repaired",["--focus",field,"--context","Read the verified observations."]);
    const request=json(file(name,"round-1/request.json"));
    const data=JSON.parse(request.messages[1].content);
    assert.equal(request.messages[0].role,"system");
    assert(request.messages[0].content.endsWith("Read the verified observations."));
    assert.equal(data.context,undefined);
    assert.equal(request.response_format.type,"json_schema");
    assert.equal(request.seed,42);
    assert.equal(request.top_p,0.95);
    assert.equal(request.temperature,0.6);
    assert.deepEqual(data.observations.map(x=>x.case),r.rounds[0].examples);
    assert.equal(r.final.checked,404);
    assert.equal(r.focus,field);
    return data;
  };
  const focused=ask("focus","body.shipping");
  assert.equal(focused.field,"body.shipping");
  assert.equal(focused.observations.find(x=>x.case===162).expected,0);
  assert.equal(focused.observations.find(x=>x.case===160).actual,0);
  assert(focused.observations.some(x=>x.case===159&&x.expected===8));
  assert.deepEqual(focused.expectedTransitions.sort(),[
    '["POST",39,true] => 8, ["POST",40,true] => 0',
    '["POST",49,false] => 8, ["POST",50,false] => 0'
  ]);
  for(const field of ["body.currency","body.missing"]){
    const fallback=ask(field,field);
    assert.equal(fallback.field,null);
    assert.deepEqual(fallback.expectedTransitions,[]);
    assert.equal(fallback.observations.find(x=>x.case===160).expected.body.shipping,8);
  }
  console.log("Counterexample focus, fallback to full observations and unchanged verification scope passed");
}
function restrictions() {
  const source=file("original Ω",manifest);
  const spec=file("original Ω","examples/shipping-review/spec.eva");
  const original=read(spec), text=read(source);
  const noCalls=(name,options,code)=>{
    const result=machine(run(["repair",...options,"-o",file(name),"--model","test","--port","1","--json"],code),code);
    assert.equal(result.modelCalls,0);assert.equal(result.rounds.length,0);
    return result;
  };
  try{
    fs.writeFileSync(spec,original+"\n");
    assert.equal(noCalls("tampered",args(),4).reason,"spec_changed");
    fs.writeFileSync(spec,original);
    fs.writeFileSync(source,text.replace('"synthetic"','"redacted"'));
    const red=file("redacted.lock");
    const sealed=JSON.parse(run(["approve",manifest,"--root",input,"-o",red,"--json"]));
    assert.equal(noCalls("private",args(input,red,sealed.pin),4).reason,"synthetic_data_required");
    fs.writeFileSync(source,text);
    fs.writeFileSync(spec,original.replace("(review/expect (rule amount member)\n      {:status",
      '(if (= input ["GET" 40 true]) (review/question "boundary" "Free?")\n      (review/expect (rule amount member)\n      {:status')
      .replace("(export fee http)",")\n(export fee http)"));
    const unresolved=file("unresolved.lock");
    const q=JSON.parse(run(["approve",manifest,"--root",input,"-o",unresolved,"--json"]));
    const r=noCalls("ask",args(input,unresolved,q.pin),2);
    assert.deepEqual(r.questions,[{case:162,input:["GET",40,true],rule:"boundary",question:"Free?"}]);
    console.log("Tampered, redacted and undecided inputs stopped before model access");
  }finally{fs.writeFileSync(source,text);fs.writeFileSync(spec,original);}
}
function decisions(){
  const evaluate=answer=>JSON.parse(run(["run","--tools",demo+"decision.eva",...(answer?["--",answer]:[])]));
  const prompt=evaluate();
  assert.equal(prompt.status,"ask");assert.deepEqual(prompt.input,[40,true]);
  assert.deepEqual(prompt.answers,[0,8]);
  for(const [answer,choice] of [["0",[40,50]],["8",[41,50]],["9",null]]){
    const decision=evaluate(answer);
    assert.equal(decision.status,choice?"solved":"conflict");
    assert.equal(decision.accepted,false);assert.equal(decision.requiresApproval,true);
    assert.deepEqual(decision.candidate,choice);
  }
  console.log("Clarification, observation and conflict kept separate from approval");
}
function recordedTrial(){
  const folder=path.join(root,demo,"record");
  const capture=json(path.join(folder,"trace.json")), replies=json(path.join(folder,"replies.json"));
  const {result,exchanges,orders,changes}=capture;
  assert.equal(capture.schema,"shipping.repair/v1");
  assert.equal(result.mode,"model");assert.equal(result.status,"pass");
  assert.equal(result.pin,pin);assert.equal(result.proposal,policy);
  assert.equal(result.modelCalls,exchanges.length);assert.equal(result.modelCalls,replies.length);
  assert.equal(result.modelCalls,result.rounds.length);assert(result.modelCalls>0);
  const proof=fixture("recorded",replies,0,"repaired");
  assert.deepEqual(proof.initial,result.initial);assert.deepEqual(proof.final,result.final);
  const initial=json(file("recorded","initial.json"));
  let current=read(path.join(input,policy));
  const original=current;
  for(const [i,exchange] of exchanges.entries()){
    const saved=result.rounds[i], verified=proof.rounds[i];
    const round="round-"+(i+1);
    assert.equal(hash(exchange.request),saved.requestHash);
    assert.equal(hash(exchange.reply),saved.replyHash);
    assert(saved.modelCalled&&saved.modelMs>=0);
    const payload=JSON.parse(exchange.request), proposal=JSON.parse(exchange.reply);
    assert.equal(payload.model,result.model);
    const request=JSON.parse(payload.messages[1].content);
    assert.deepEqual(request.source,current.split("\n").map((s,j)=>[j+1,s]));
    assert.deepEqual(request.observations.map(x=>x.case),saved.examples);
    assert.equal(request.path,policy);
    assert.deepEqual(proposal,replies[i]);
    for(const k of ["startHash","proposalHash","cases","changedLines","replay","full","outcome"]){
      assert.deepEqual(saved[k],verified[k],k);
    }
    const lines=current.split("\n");
    for(const edit of proposal.edits)lines[edit.line-1]=edit.replacement;
    const trial=lines.join("\n");
    assert.equal(trial,read(file("recorded",round,"project",policy)));
    assert.equal(hash(trial),saved.proposalHash);
    assert.equal(verified.discarded,saved.discarded);
    if(!saved.discarded)current=trial;
  }
  const fixed=current.split("\n");
  assert.deepEqual(changes,original.split("\n")
    .map((s,i)=>({line:i+1,before:s,after:fixed[i]})).filter(row=>row.before!==row.after));
  const full=json(file("recorded","round-"+exchanges.length,"full.json"));
  assert.deepEqual(orders.map(r=>r.id),[160,162,152]);
  for(const order of orders){
    const was=initial.rows[order.id], now=full.rows[order.id];
    assert.deepEqual(order.input,was.input);assert.equal(order.rule,was.rule);
    assert.deepEqual(order.original,was.actual);assert.deepEqual(order.proposed,now.actual);
    assert.deepEqual(order.expected,was.expected);assert.deepEqual(order.proposed,order.expected);
  }
  const net=child.spawnSync(process.execPath,["tests/aot/review.cjs",exe,file("recorded"),input],opts);
  if(net.error)throw net.error;
  assert.equal(net.status,0,net.stderr.slice(-240));
  console.log("Reapplied recorded model replies offline, verified every hash, replay and 808 HTTP responses");
}
function rejectedTrial(){
  const folder=path.join(root,demo,"record");
  const {result,exchanges,changes,orders}=json(path.join(folder,"rejected-trace.json"));
  const replies=json(path.join(folder,"rejected.json"));
  assert.equal(result.mode,"model");assert.equal(result.accepted,false);
  assert.equal(result.pin,pin);assert.equal(result.modelCalls,2);
  assert.equal(result.reason,"repeated_failure");assert.equal(result.bestProject,"original");
  assert.equal(result.rounds.length,2);assert.equal(exchanges.length,2);
  assert.deepEqual(replies,exchanges.map(x=>JSON.parse(x.reply)));
  const r=fixture("rejected-run",replies,1,"repeated_failure");
  assert.deepEqual(r.initial,result.initial);assert.deepEqual(r.final,result.final);
  assert.deepEqual(r.final,r.initial);
  const before=json(file("rejected-run","initial.json"));
  const lines=read(path.join(input,policy)).split("\n");
  for(const [i,step] of result.rounds.entries()){
    const check=r.rounds[i];
    assert.equal(hash(exchanges[i].request),step.requestHash);
    assert.equal(hash(exchanges[i].reply),step.replyHash);
    assert.equal(step.replay.checked,22);assert.equal(step.replay.violations,0);
    assert.equal(step.replay.accepted,false);assert.equal(step.full.checked,404);
    assert.equal(step.full.violations,382);assert.equal(step.full.accepted,false);
    assert.equal(step.discarded,true);assert.equal(step.startHash,r.initial.proposalHash);
    const request=JSON.parse(JSON.parse(exchanges[i].request).messages[1].content);
    assert.deepEqual(request.source,lines.map((s,j)=>[j+1,s]));
    assert(!step.examples.includes(152)&&!step.feedbackCases.includes(152));
    if(i){
      assert.deepEqual(request.rejectedAttempt.patch,replies[i-1]);
      assert.equal(request.rejectedAttempt.introduced,382);
      assert.deepEqual(request.rejectedAttempt.counterexamples.map(x=>x.case),step.feedbackCases);
    }
    for(const k of ["proposalHash","cases","changedLines","replay","full","outcome","discarded","feedbackCases"]){
      assert.deepEqual(check[k],step[k],k);
    }
    const after=json(file("rejected-run","round-"+(i+1),"full.json"));
    const proposal=read(file("rejected-run","round-"+(i+1),"project",policy)).split("\n");
    assert.deepEqual(changes,lines.map((s,j)=>({line:j+1,before:s,after:proposal[j]}))
      .filter(row=>row.before!==row.after));
    assert.deepEqual(orders.map(x=>x.id),[160,162,152]);
    for(const row of orders){
      assert.deepEqual(row.original,before.rows[row.id].actual);
      assert.deepEqual(row.proposed,after.rows[row.id].actual);
      assert.deepEqual(row.expected,before.rows[row.id].expected);
      assert.deepEqual(row.input,before.rows[row.id].input);
      assert.equal(row.rule,before.rows[row.id].rule);
    }
    assert.equal(after.rows[152].kind,"unexpected");
  }
  console.log("Recorded model regression matched 22 replays and failed 382 full checks twice");
}
function experiments(){
  const folder=path.join(root,demo,"record");
  const log=json(path.join(folder,"trials.json"));
  assert.equal(log.schema,"shipping.trials/v1");assert.equal(log.pin,pin);
  const stages=["regression","both-groups","strict-member","no-change","half-price","early-member",
    "late-member","strict-regular","early-regular","swapped","currency","total","zero-order"];
  const expected=[22,20,2,20,20,2,4,2,2,40,404,180,4];
  const main=json(path.join(folder,"trace.json")).result;
  const declined=json(path.join(folder,"rejected-trace.json")).result;
  const retry=json(path.join(folder,"retry-trace.json"));
  const samples={recorded:json(path.join(folder,"trace.json")),rejected:json(path.join(folder,"rejected-trace.json")),retry};
  for(const mode of ["recorded","rejected","retry"]){
    const base=file("sample "+mode);
    run(["run","--tools",demo+"experiment.eva","--",base,mode]);
    const report=json(path.join(base,"summary.json"));
    assert.equal(report.total,1);assert.equal(report.mode,mode);
    assert.equal(report.passed,mode==="rejected"?0:1);
    const row=report.trials[0],reference=samples[mode].result;
    assert.equal(row.modelCalls,0);assert.equal(row.reason,reference.reason);
    assert.equal(row.retainedHash,reference.final.proposalHash);
    assert.equal(row.rounds.length,reference.rounds.length);
    if(mode==="rejected")continue;
    const pathTo=(...parts)=>path.join(base,row.name,"trial",...parts);
    const first=json(pathTo("initial.json")),original=read(path.join(base,row.name,"original",policy));
    const replayed=json(pathTo("result.json"));
    for(const [i,step] of reference.rounds.entries()){
      const dir="round-"+(i+1),exchange=samples[mode].exchanges[i];
      const regenerated=json(pathTo(dir,"request.json"));
      assert.equal(regenerated.model,null);
      regenerated.model=reference.model;
      assert.deepEqual(regenerated,JSON.parse(exchange.request));
      assert.equal(hash(exchange.request),step.requestHash);
      assert.equal(hash(exchange.reply),step.replyHash);
      assert.deepEqual(json(pathTo(dir,"reply.json")),JSON.parse(exchange.reply));
      const view=mode==="retry"&&i===0?retry.firstAttempt:samples[mode];
      const full=json(pathTo(dir,"full.json"));
      const lines=read(pathTo(dir,"project",policy)).split("\n");
      assert.deepEqual(view.changes,original.split("\n")
        .map((s,j)=>({line:j+1,before:s,after:lines[j]})).filter(s=>s.before!==s.after));
      for(const order of view.orders){
        const old=first.rows[order.id],now=full.rows[order.id];
        assert.deepEqual(order,{id:old.index,input:old.input,rule:old.rule,original:old.actual,
          expected:old.expected,proposed:now.actual});
      }
      for(const k of ["startHash","proposalHash","cases","changedLines","replay","full","outcome","discarded","feedbackCases"]){
        assert.deepEqual(replayed.rounds[i][k],step[k],k);
      }
    }
    if(mode==="retry"){
      const [one,two]=reference.rounds;
      assert.equal(one.full.violations,20);
      assert.equal(one.replay.violations,0);
      assert.deepEqual(one.cases,[200,201]);assert.deepEqual(two.cases,one.cases);
      assert.equal(one.discarded,true);assert.equal(two.startHash,one.startHash);
      assert.deepEqual(two.feedbackCases,[162,199]);assert.equal(two.full.accepted,true);
      const feedback=JSON.parse(JSON.parse(retry.exchanges[1].request).messages[1].content).rejectedAttempt;
      assert.equal(feedback.introduced,20);assert.deepEqual(feedback.patch,JSON.parse(retry.exchanges[0].reply));
      assert.deepEqual(feedback.counterexamples.map(x=>x.case),[162,199]);
      const socket=child.spawnSync(process.execPath,["tests/aot/review.cjs",exe,pathTo(),path.join(base,row.name,"original")],opts);
      if(socket.error)throw socket.error;
      assert.equal(socket.status,0,socket.stderr.slice(-240));
    }
  }
  assert.equal(log.pin,main.pin);assert.equal(log.pin,declined.pin);
  assert.equal(log.pin,retry.result.pin);assert.equal(retry.result.modelCalls,2);
  assert.deepEqual(retry.orders.map(x=>x.id),[200,162,199]);
  assert.deepEqual(retry.firstAttempt.orders.map(x=>x.id),[200,162,199]);
  let accepted=0;
  for(const [g,group] of log.suites.entries()){
    assert(log.modelFiles[group.model]);
    assert.deepEqual(group.trials.map(r=>r.name),stages);
    assert.equal(group.total,stages.length);
    assert.equal(group.passed,group.trials.filter(r=>r.accepted).length);
    assert.equal(group.elapsedMs,group.trials.reduce((a,b)=>a+b.elapsedMs,0));
    assert.equal(group.modelCalls,group.trials.reduce((a,b)=>a+b.modelCalls,0));
    for(const [i,t] of group.trials.entries()){
      assert.equal(t.before,expected[i]);assert(t.modelCalls>0&&t.modelCalls<=log.suiteSettings.maxRounds);
      assert.equal(t.modelCalls,t.rounds.length);
      assert.equal(t.accepted,t.exit===0);assert.equal(t.accepted,t.remaining===0);
      for(const step of t.rounds){
        assert.match(step.requestHash,/^[0-9a-f]{64}$/);
        if(step.reply)assert.equal(hash(step.reply),step.replyHash);
      }
      if(!t.accepted)continue;
      assert.equal(t.reason,"repaired");assert.equal(t.rounds.at(-1).failedFull,0);
      const base=file("matrix "+g+" "+i),out=path.join(base,"proof"),source=path.join(base,"original");
      run(["run","--tools",demo+"stage.eva","--",source,...(i?[t.name]:[])]);
      const replies=t.rounds.map(s=>JSON.parse(s.reply));
      const stored=path.join(base,"replies.json");
      fs.writeFileSync(stored,JSON.stringify(replies));
      const r=machine(run(["repair",...args(source),"-o",out,"--fixture",stored,"--json"]),0);
      assert.equal(r.initial.proposalHash,t.initialHash);assert.equal(r.initial.violations,t.before);
      assert.equal(r.final.proposalHash,t.retainedHash);assert.equal(r.final.checked,404);
      assert.equal(r.final.unreviewed,0);assert.equal(r.modelCalls,0);
      for(const [n,s] of t.rounds.entries()){
        const actual=r.rounds[n];
        assert.equal(actual.outcome,s.outcome);
        assert.equal(actual.discarded,s.discarded);
        assert.equal(actual.replay?.checked??null,s.checked);
        assert.equal(actual.replay?.violations??null,s.failedReplay);
        assert.equal(actual.full?.violations??null,s.failedFull);
      }
      accepted++;
    }
  }
  assert(accepted>0);
  console.log("Experiment runner and all "+accepted+" successful model trials reproduced offline");
}
async function localProtocol() {
  const requests=[];
  let reply;
  const provider=http.createServer((req,res)=>{
    let s="";
    req.setEncoding("utf8");
    req.on("data",part=>{s+=part});
    req.on("end",()=>{
      requests.push([req.url,req.method,s,req.headers.authorization]);
      const result=reply();
      res.writeHead(result.code||200,{"Content-Type":"application/json",...result.headers});
      res.end(JSON.stringify(result.body));
    });
  });
  provider.listen(0,"127.0.0.1");
  await once(provider,"listening");
  const port=String(provider.address().port);
  const choice=doc=>({body:{model:"test-provider",choices:[
    {finish_reason:"stop",message:{role:"assistant",content:JSON.stringify(doc)}}]}});
  async function invoke(name,f,expected,reason){
    reply=f;
    const dir=file(name), start=requests.length;
    const argv=["repair",...args(),"--model","test-provider","--port",port,"-o",dir,"--json"];
    const out=await new Promise((resolve,reject)=>{
      child.execFile(exe,argv,opts,(error,stdout,stderr)=>{
        if(stderr|| (error?error.code:0)!==expected)reject(Error("Provider test failed: "+name));
        else resolve(stdout);
      });
    });
    const r=stored(dir,out,expected);
    assert.equal(r.mode,"model");assert.equal(r.model,"test-provider");
    assert.equal(r.reason,reason);assert.equal(requests.length-start,r.modelCalls);
    for(let i=0;i<r.modelCalls;i++){
      const [url,method,body,auth]=requests[start+i];
      assert.equal(url,"/v1/chat/completions");assert.equal(method,"POST");assert.equal(auth,undefined);
      assert.equal(hash(body),r.rounds[i].requestHash);
      assert(!body.includes(pin)&&!body.includes("shipping.lock")&&!body.includes("test-private"));
      const payload=JSON.parse(body);assert.equal(payload.model,"test-provider");
      const task=JSON.parse(payload.messages[1].content);
      assert.equal(task.path,policy);assert.equal(task.violations,i?2:22);
      assert.deepEqual(task.observations.map(x=>x.case),r.rounds[i].examples);
      assert(task.observations.some(x=>x.case===162&&x.expected.body.shipping===0&&x.actual.body.shipping===8));
      if(i===0)assert(task.observations.some(x=>x.case===160&&x.expected.body.shipping===8&&x.actual.body.shipping===0));
      assert.equal(task.source[3][1],i?partial.edits[0].replacement:read(path.join(input,policy)).split("\n")[3]);
    }
    return r;
  }
  try{
    let n=0;
    const r=await invoke("protocol",()=>choice([partial,valid][n++]),0,"repaired");
    assert.equal(r.modelCalls,2);assert.equal(r.rounds[1].startHash,r.rounds[0].proposalHash);
    await invoke("service-error",()=>({code:503,body:"test-private"}),3,"model_http_error");
    await invoke("invalid-output",()=>({body:{model:"test-provider",choices:[]}}),3,"invalid_completion");
    await invoke("redirect",()=>({code:307,headers:{Location:"http://127.0.0.1:"+port+"/elsewhere"}}),3,"model_http_error");
    await invoke("wrong-model",()=>({body:{...choice(valid).body,model:"another"}}),3,"model_mismatch");
    await invoke("dishonest",()=>choice({...valid,path:manifest}),4,"unauthorized_path");
    const p=path.join(input,manifest),old=read(p);
    try{
      await invoke("concurrent-change",()=>{fs.writeFileSync(p,old+"\n");return choice(valid)},4,"project_changed");
    }finally{fs.writeFileSync(p,old)}
    console.log("Loopback adapter test double verified feedback, redirects, errors and concurrent changes");
  } finally {
    provider.closeAllConnections();
    provider.close();
  }
}
(async()=>{
  try{
    run(["run","--tools",demo+"stage.eva","--",input]);
    const before=hash(read(path.join(input,policy)));
    controlCases(); deterministic(); stopping(); prompts(); restrictions(); decisions(); rejectedTrial(); recordedTrial();
    experiments();
    await localProtocol();
    assert.equal(hash(read(path.join(input,policy))),before);
  }finally{
    const real=fs.realpathSync(tmp);
    if(path.dirname(real)===parent && path.basename(real).startsWith("eva-repair-"))fs.rmSync(real,{recursive:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
