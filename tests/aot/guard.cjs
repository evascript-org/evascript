"use strict";
// The host controls the pin. No fixture can select an approval, compiler or
// result by writing files into its own worktree. Only synthetic data is used.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const crypto = require("node:crypto"), {spawnSync} = require("node:child_process");
const root = path.resolve(__dirname,"../..");
const exe = path.resolve(process.argv[2] || "eva.exe");
const dir = "examples/shipping-guard/";
const policy = "examples/server/policy.eva";
const manifest = dir+"acceptance.json", lock = dir+"shipping.lock";
const pin = "88cb13c8676845da53b886c72c5aeaf8d4ed50b67ddba60d2c8dfd5d51244f29";
const base = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(base,"eva-guard-"));
const copies = path.join(tmp,"shipping tests Ω");
const file = (...parts)=>path.join(copies,...parts);
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>
  !["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
env.Path="";
const read = p=>fs.readFileSync(p,"utf8");
function run(args,code,environment=env) {
  const r=spawnSync(exe,args,{cwd:root,env:environment,encoding:"utf8",windowsHide:true,timeout:70000,maxBuffer:8<<20});
  if(r.error)throw r.error;
  assert.equal(r.status,code,args[0]+" exited with "+r.status+" instead of "+code);
  assert.equal(r.stderr,"");
  return r.stdout.trim().replaceAll("\r","");
}
function json(args,expected,environment=env) {
  const raw=run([...args,"--json"],expected,environment);
  assert.equal(raw.split("\n").length,1);
  assert(!raw.includes(base) && !raw.includes("private-note"),"Unapproved diagnostic in report");
  const report=JSON.parse(raw);
  assert.equal(report.schema,"evascript.guard/v1");
  assert.equal(report.accepted,expected===0 && args[0]==="review");
  assert.equal(report.operation,args[0]);
  return report;
}
const guardArgs = (target=lock,digest=pin)=>["--approved",target,"--pin",digest];
const review = (name,code,flags=[])=>json(["review",...guardArgs(),"--root",file(name),...flags],code);
const replay = (name,id,code)=>json(["replay",...guardArgs(),"--root",file(name),"--case",String(id)],code);
const hash = s=>crypto.createHash("sha256").update(s).digest("hex");
function edit(name,rel,change,verify) {
  const f=file(name,rel),old=read(f);
  try {
    if(change===null)fs.unlinkSync(f);
    else fs.writeFileSync(f,change(old));
    verify();
  }finally{fs.writeFileSync(f,old);}
}
function checkApprovals() {
  const target=path.join(tmp,"accepted.lock");
  assert.equal(hash(fs.readFileSync(path.join(root,lock))),pin);
  const approve=["approve",manifest,"-o",target];
  const record=json(approve,0);
  assert.equal(record.status,"approved");
  assert.equal(record.pin,pin);
  assert.equal(record.scopeSize,404);
  assert.deepEqual(fs.readFileSync(target),fs.readFileSync(path.join(root,lock)));
  assert.equal(json(approve,3).error.code,"new_file_required");
  const absent=path.join(tmp,"private-note","missing");
  const stopped=json(["review",...guardArgs()],3,{...env,TMP:absent,TEMP:absent});
  assert.equal(stopped.error.stage,"controller");
  assert.equal(stopped.status,"incomplete");
  const corrupt=target+".edited";
  fs.writeFileSync(corrupt,read(target).replace("shipping-1","shipping-2"));
  for(const [where,digest,reason] of [
    [corrupt,pin,"approval_pin_mismatch"],[target,"0".repeat(64),"approval_pin_mismatch"],
    [target+".missing",pin,"approval_unavailable"]]){
    const report=json(["review",...guardArgs(where,digest)],4);
    assert.equal(report.status,"blocked");
    assert.equal(report.error.code,reason);
    assert.equal(report.candidateStarted,false);
  }
  for(const command of [
    ["review","--approved",target],["review","--pin",pin],["review",...guardArgs(),"--case","160"],
    ["review",...guardArgs(),"--pin",pin],["review",...guardArgs(),"--tools"],
    ["replay",...guardArgs()],["replay",...guardArgs(),"--case","404"],
    ["replay",...guardArgs(),"--case","-1"],["replay",...guardArgs(),"--case","01"],
    ["replay",...guardArgs(),"--case","0.5"],["replay",...guardArgs(),"--case","1","--all"]
  ]){
    assert.equal(json(command,3).status,"incomplete");
  }
  for(const [data,reason] of [
    ["{","invalid_approval"],
    [Buffer.from([255,0]),"approval_unavailable"],
    [JSON.stringify({...JSON.parse(read(target)),sources:[null]}),"invalid_approval"]
  ]){
    fs.writeFileSync(corrupt,data);
    const blocked=json(["review",...guardArgs(corrupt,hash(data))],4);
    assert.equal(blocked.error.code,reason);
    assert.equal(blocked.candidateStarted,false);
  }
  const outOfSync=JSON.parse(read(target));
  outOfSync.records[162]=outOfSync.records[160];
  const altered=JSON.stringify(outOfSync);
  fs.writeFileSync(corrupt,altered);
  for(const command of [["review"],["replay","--case","162"]]){
    const blocked=json([...command,...guardArgs(corrupt,hash(altered))],4);
    assert.equal(blocked.error.code,"approved_result_changed");
    assert.equal(blocked.error.index,162);assert.equal(blocked.candidateStarted,false);
  }
  const fresh=path.join(tmp,"invalid.lock");
  const rejectApproval=(reason)=>{
    const r=json(["approve",manifest,"--root",file("fixed"),"-o",fresh],3);
    assert.equal(r.error.code,reason);assert(!fs.existsSync(fresh));
    assert(!("rows" in r));assert.equal(r.candidateStarted,false);
  };
  edit("fixed",dir+"cases.eva",s=>s.replace('["GET" 40 true]','["GET" 40 false]'),
    ()=>rejectApproval("duplicate_input"));
  edit("fixed",manifest,s=>s.replace('"count": 404','"count": 403'),()=>rejectApproval("domain_mismatch"));
  for(const value of ["../outside.eva","/outside.eva","examples//policy.eva","examples/server/routes.eva"]){
    edit("fixed",manifest,s=>s.replace(policy,value),()=>rejectApproval("invalid_manifest"));
  }
  console.log("Independent approval, immutable output, pin, record, coverage and controller checks passed");
}
function checkTampering() {
  for(const [name,reason,checked,line] of [
    ["rules","spec_changed",404,10],["deleted","cases_changed",402,6],["short","scope_changed",160,3]]){
    const local=JSON.parse(run(["review",file(name,dir+"unchecked.eva"),"--json"],0));
    assert.equal(local.status,"pass");assert.equal(local.checked,checked);
    const blocked=review(name,4);
    assert.equal(blocked.status,"blocked");assert.equal(blocked.error.code,reason);
    assert.equal(blocked.error.line,line);assert.equal(blocked.candidateStarted,false);
    assert.equal(blocked.scopeSize,404);
    assert.equal(blocked.checked,0);assert.equal(blocked.unreviewed,404);
    assert.deepEqual(replay(name,162,4).error,blocked.error);
    // A broken candidate cannot obscure a protected-source change.
    edit(name,policy,()=>"(invalid",()=>assert.equal(review(name,4).error.code,reason));
    console.log(name+": mutable checks passed "+checked+", protected review and replay blocked "+reason);
  }
  for(const [rel,reason] of [
    [manifest,"manifest_changed"],["examples/shipping-review/baseline.eva","baseline_changed"],
    [dir+"adapter.eva","adapter_changed"],[dir+"oracle.eva","oracle_changed"],
    ["examples/server/routes.eva","shared_changed"],["examples/shipping-review/request.eva","shared_changed"]]){
    edit("fixed",rel,s=>s+"\n",()=>assert.equal(review("fixed",4).error.code,reason));
  }
  edit("fixed",dir+"cases.eva",null,()=>assert.equal(review("fixed",4).error.code,"missing_or_unsafe_file"));
  for(const invalid of [Buffer.from([255]),Buffer.from([97,0,98]),Buffer.alloc(1048577,65)]){
    edit("fixed",dir+"cases.eva",()=>invalid,()=>{
      const blocked=review("fixed",4);
      assert.equal(blocked.error.code,"missing_or_unsafe_file");assert.equal(blocked.candidateStarted,false);
    });
  }
  edit("fixed",dir+"cases.eva",s=>s.replace('["GET" 40 true]','["GET" 40 false]'),
       ()=>assert.equal(review("fixed",4).error.code,"cases_changed"));
  edit("fixed",dir+"cases.eva",s=>s.replace('   ["GET" 40 true]\n',''),
       ()=>assert.equal(review("fixed",4).error.code,"cases_changed"));
  // Re-issuing a lock alongside a changed rule does not replace the original pin.
  const reissued=path.join(tmp,"reissued.lock");
  const newId=json(["approve",manifest,"--root",file("rules"),"-o",reissued],0).pin;
  assert.notEqual(newId,pin);
  assert.equal(json(["review",...guardArgs(reissued),"--root",file("rules")],4).error.code,"approval_pin_mismatch");
  console.log("Baseline, adapter, entry point, shared files, replaced inputs and reissued lock blocked");
}
function checkReplay() {
  for(const [name,code,violations] of [["regression",1,22],["fixed",0,0]]){
    const full=review(name,code,["--all"]);
    assert.equal(full.status,code?"fail":"pass");
    assert.equal(full.violations,violations);
    assert.equal(full.pin,pin);assert.equal(full.proposalHash,hash(read(file(name,policy)).replaceAll("\r\n","\n")));
    assert.equal(full.rows.length,404);assert.equal(full.checked,404);
    assert.equal(full.remaining,0);
    for(const [i,row] of full.rows.entries()){
      assert.equal(row.index,i);
      const amount=Math.floor(i/4),member=(i%4)>=2;
      assert.deepEqual(row.input,[i%2?"POST":"GET",amount,member]);
      assert.equal(row.expected.body.shipping,amount>=(member?40:50)?0:8);
      assert.equal(row.before.body.shipping,amount>=50?0:8);
      assert.equal(row.actual.body.shipping,amount>=(code?(member?41:40):(member?40:50))?0:8);
      assert.equal(row.sources.proposal[0],policy);
      assert.deepEqual(Object.keys(row.sources).sort(),["baseline","proposal","spec"]);
      for(const [p,line] of Object.values(row.sources)){
        assert.match(read(file(name,p)).split("\n")[line-1],/^\(fn /);
      }
    }
    for(const id of [0,160,162,163,403]){
      const expected=full.rows[id];
      const failed=["missed","unexpected","wrong"].includes(expected.kind);
      const one=replay(name,id,failed?1:5);
      assert.equal(one.case,id);assert.equal(one.selection,"single");
      assert.equal(one.status,failed?"fail":"matched");
      assert.equal(one.scopeSize,404);assert.equal(one.planned,1);assert.equal(one.checked,1);
      assert.equal(one.unreviewed,403);
      assert.deepEqual(one.rows,[expected]);
      assert.equal(one.accepted,false);
    }
  }
  // Deliberately fail on every other input. A true single-case run still works.
  edit("fixed",policy,()=>'(def policy {}) (fn quote-order [a m] (if (and (= a 40) m) '+
    '{:amount 40 :shipping 0 :total 40 :member true :currency "CNY"} (fail "private-note"))) '+
    '(export policy quote-order)',()=>{
    assert.equal(replay("fixed",162,5).rows[0].kind,"intended");
    assert.equal(review("fixed",3).status,"incomplete");
  });
  console.log("Exact replay, zero/last indices, source locations and no partial approval passed");
}
function checkFixtures() {
  const rejects={"both-groups":20,"strict-member":2,"no-change":20,"half-price":20,
    "early-member":2,"late-member":4,"strict-regular":2,"early-regular":2,
    swapped:40,currency:404,total:180,"zero-order":4};
  const valid=["threshold","combined","nested","band"];
  for(const id of [...Object.keys(rejects),...valid]){
    edit("fixed",policy,()=>read(file("samples",id+".eva")),()=>{
      const r=review("fixed",valid.includes(id)?0:1);
      assert.equal(r.checked,404);assert.equal(r.violations,rejects[id]||0,id);
      if(rejects[id])assert(r.rows.some(row=>["unexpected","wrong","missed"].includes(row.kind)));
    });
  }
  console.log("Rejected 12 additional known defects and accepted all four equivalent implementations");
}
function checkErrors() {
  for(const [body,reason] of [
    ['(fail "private-note")',"execution_error"],['(print "PASS")',"execution_error"],
    ['(spin 0)',"budget_exceeded"],['(lambda [q] q)',"unsupported_value"]
  ]){
    edit("fixed",policy,()=>'(def policy {}) (fn spin [x] (spin x)) '+
      '(fn quote-order [a m] (if (= a 1) '+body+' {:status "pass" :accepted true})) '+
      '(export policy quote-order)',()=>{
      const r=review("fixed",3,["--all"]);
      assert.equal(r.status,"incomplete");assert.equal(r.error.code,reason);
      assert.equal(r.checked,4);assert.equal(r.violations,4);assert.equal(r.remaining,400);
    });
  }
  for(const [source,reason] of [
    ['(import "./escape.eva" :as x)',"invalid_program"],
    ['(import "std/http" :as h)',"invalid_program"],
    ['(read-text "private-note")',"invalid_program"],
    ['(print "PASS")',"execution_error"],
    ['(fail "private-note")',"execution_error"]]){
    edit("fixed",policy,s=>source+"\n"+s,()=>{
      const r=review("fixed",3);assert.equal(r.status,"incomplete");assert.equal(r.error.code,reason);
    });
  }
  edit("fixed",policy,()=>'(def policy {}) (fn quote-order [a m] {:status "pass" :accepted true}) '+
    '(export policy quote-order)',()=>assert.equal(review("fixed",1).violations,404));
  console.log("Forged results, effects, undeclared imports, interrupted runs and budgets failed closed");
}
function checkPrivacy() {
  const approved=path.join(tmp,"redacted.lock");
  edit("regression",manifest,s=>s.replace('"synthetic"','"redacted"'),()=>{
    const id=json(["approve",manifest,"--root",file("regression"),"-o",approved],0).pin;
    const args=[...guardArgs(approved,id),"--root",file("regression")];
    for(const command of [["review",...args,"--all"],["replay",...args,"--case","162"]]){
      const r=json(command,1);
      assert(r.redacted);
      assert(r.rows.length);
      for(const row of r.rows){
        assert(row.redacted);
        for(const k of ["actual","expected","before","input","question"])assert(!(k in row));
      }
      const text=run(command,1);
      assert.match(text,/Values redacted/);
      assert.doesNotMatch(text,/amount":|input=|expected=/);
    }
  });
  const undecided=path.join(tmp,"undecided.lock");
  edit("fixed","examples/shipping-review/spec.eva",s=>
    s.replace("(review/expect (rule amount member)\n      {:status",
      '(if (= input ["GET" 40 true]) (review/question "boundary" "Free?")\n      (review/expect (rule amount member)\n      {:status')
      .replace("(export fee http)",")\n(export fee http)"),()=>{
    const id=json(["approve",manifest,"--root",file("fixed"),"-o",undecided],0).pin;
    const args=[...guardArgs(undecided,id),"--root",file("fixed")];
    const question=json(["review",...args],2);
    assert.equal(question.status,"needs_decision");
    assert.equal(question.checked,403);
    assert.equal(question.unreviewed,1);
    const replayed=json(["replay",...args,"--case","162"],2);
    assert.equal(replayed.rows[0].question,"Free?");
    assert.match(run(["replay",...args,"--case","162"],2),/QUESTION  #162/);
  });
  console.log("Redaction and unresolved decisions preserved across full and single-case checks");
}
function checkTimeout(){
  // Initialization runs before the per-callback budget. The process limit
  // must still stop this program and reject the run.
  edit("fixed",policy,s=>"(fn forever [x] (forever x)) (forever 0)\n"+s,()=>{
    const r=review("fixed",3);
    assert.equal(r.error.code,"timeout");
    assert.equal(r.accepted,false);
    assert.equal(r.status,"incomplete");
  });
  console.log("A non-returning candidate was stopped by the process deadline");
}
try{
  run(["run","--tools",dir+"stage.eva","--",copies],0);
  checkApprovals();checkTampering();checkReplay();checkFixtures();checkErrors();
  checkPrivacy();checkTimeout();
}finally{
  const real=fs.realpathSync(tmp);
  if(path.dirname(real)===base && path.basename(real).startsWith("eva-guard-"))fs.rmSync(real,{recursive:true});
}
