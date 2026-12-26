"use strict";
// Practice is intentionally ineligible for the independent human goal.
const {area,assert,compiler,viewer,run,read,hash,fs}=require("./workspace.cjs");
const {file,clean}=area("study");
const root=file("practice Ω"), entry="tools/study/session.eva";
const invoke=(op,argv=[],status=0)=>run(compiler,["run","--tools",entry,"--",op,root,...argv],status);
try {
  const {pin,mode}=JSON.parse(invoke("prepare",["practice"]));
  assert.equal(read(file("practice Ω",".gitignore")),"*\n");
  const keyfile=file("practice Ω","key.json"), key=JSON.parse(read(keyfile));
  assert.equal(mode,"practice");assert.equal(hash(read(keyfile)),pin);
  const cmd=(op,...args)=>JSON.parse(invoke(op,[pin,...args]));
  const reject=(op,...args)=>invoke(op,[pin,...args],1);
  reject("prepare","practice");
  invoke("begin",["f".repeat(64),1,1],1);
  reject("begin",1,2);reject("answer",1,1,"approve","visual");
  reject("score");
  const planned={approve:[24,1,0],missed:[24,0,1],unexpected:[24,2,1],incomplete:[16,1,0]};
  const durations=[],receipts=[];
  for(const [i,group] of key.plan.entries()){
    assert.deepEqual(group.map(x=>x.choice).sort(),Object.keys(planned).sort());
    for(const [j,item] of group.entries()){
      const p=i+1,t=j+1, {folder,graph}=cmd("begin",p,t);
      const data=file("practice Ω","P"+p,"T"+t,"data.json"), saved=read(data);
      assert(!saved.includes('"choice":'));
      const doc=JSON.parse(saved), {records,metrics}=doc.body;
      assert.equal(hash(saved),item.report);
      const [n,changed,errors]=planned[item.choice];
      assert.equal(records.length,n);
      assert.deepEqual(metrics.map(x=>x[1]),[24,n,changed,errors]);
      const panel=JSON.parse(run(viewer,["--folder",folder,"--graph",graph,"--dump"]));
      assert.equal(panel.state,1);assert.equal(panel.authority,false);
      if(i===0){
        const only=JSON.parse(run(viewer,["--folder",folder,"--graph",graph,"--page","failures","--dump"]));
        assert.equal(only.filtered,errors);
        assert.equal(only.selected?.key,({missed:"9",unexpected:"4"})[item.choice]);
        reject("begin",p,t);
        reject("answer",p,t,"approve","maybe");
      }
      if(!i&&!j){
        fs.writeFileSync(data,saved+" ");
        reject("answer",p,t,"approve","visual");
        fs.writeFileSync(data,saved);
      }
      const answer=i===0&&item.choice==="unexpected"?"approve":item.choice;
      const used=i===1&&item.choice==="approve"?"source":"visual";
      const receipt=cmd("answer",p,t,answer,used);
      assert.equal(receipt.person,p);assert.equal(receipt.round,t);
      durations.push(receipt.elapsedMs);receipts.push(receipt.receipt);
      if(!i&&!j)reject("answer",p,t,"missed","visual");
    }
  }
  const summary=cmd("score");
  durations.sort((a,b)=>a-b);
  assert.equal(summary.decisions,20);
  assert.equal(summary.mode,"practice");assert.equal(summary.metTargets,null);
  assert.equal(summary.withoutSourceCorrect,18);assert.equal(summary.openedSource,1);
  assert.equal(summary.unsafeApprovals,1);assert.equal(summary.authority,false);
  assert.equal(summary.medianMs,(durations[9]+durations[10])/2);
  assert.deepEqual(summary.receipts,receipts);
  const response=file("practice Ω","observer","P2-T1-decision.json"),d=JSON.parse(read(response));
  d.record.answer="invalid";fs.writeFileSync(response,JSON.stringify(d));
  reject("score");
  console.log("Practice only: 20 blinded cards, incomplete evidence, timing, first responses, edits and answer pin verified");
} finally { clean() }
