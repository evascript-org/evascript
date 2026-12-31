"use strict";
const {assert,path,read,hash}=require("../workspace.cjs");
const {createHash}=require("node:crypto");
const {model}=require("./corpus.cjs"), {prepare}=require("./oracle.cjs");
const literal=x=>x===null?"nil":Array.isArray(x)?"["+x.map(literal).join(" ")+"]":JSON.stringify(x);
const bump=(counts,key)=>{counts[key]=(counts[key]||0)+1;};
const exercise=read(path.join(__dirname,"exercise.eva"));
const broken=[
  "budget 3", "input a 0..2", "input extra 0..4096", "require missing: x = ",
  "assume out: x > 0", "require big: x = 536870912", "minimize 1e2", "maximize 0.5",
  "require flag: x + 1", "require call: run(x) = a", "require incomplete: if(a = 1, 0) = x",
  "require bad: absent = x", "output x 1..0", "maximize (a = 0)", "limit -1", "budget 2.0"
];
function request(m) {
  return [m.index,m.text,m.before.text,m.probes,m.requests,m.text+broken[m.index%broken.length]+"\n"];
}
function verify(m,actual,report,receivers) {
  const stats=report.totals;
  assert.equal(actual.length,m.ops.length);
  const row=[m.index,m.family,m.truth.status];
  for(const [i,[op,expect]] of m.ops.entries()) {
    const name=m.family+" "+m.index+" "+op+"["+i+"]";
    const [status,examined,evaluated,witness,searched,rounds,changed,action,decision,
      detected,answers,source]=actual[i];
    const plan=op==="prior"?m.before:m;
    if(op!=="prior") row.push([op,status,witness?.kind??null,searched,rounds]);
    // Record every gap. Defer failure on a missed single cut until the
    // end so an older compiler still produces a complete comparison.
    // Never allow this on a conflict, proof limit, overflow or old check.
    const gap=status==="unknown"&&expect.bounded;
    if(gap) {
      assert(["budget","grammar","frontier","refinement-limit"].includes(witness?.kind),name);
      report.unresolved.push([m.index,op,i,witness.kind,searched]);
      bump(stats.gaps,m.family+"/"+op+"/"+witness.kind);
      if(m.family==="zone") stats.missedCuts++;
    } else {
      assert.equal(status,expect.status,name+" "+JSON.stringify(witness));
      if(expect.witness?.kind==="budget") assert.equal(witness.kind,"budget",name);
      else assert.deepEqual(witness,expect.witness,name+" evidence");
    }
    assert.deepEqual([examined,evaluated],[expect.examined,expect.evaluated],name+" coverage");
    assert.deepEqual([changed,action,decision,detected],
      [gap?false:expect.changed??false,gap?null:expect.action??null,gap?null:expect.decision??null,
        expect.detected??null],name+" publication");
    assert(Number.isInteger(searched)&&searched>=0&&searched<=plan.budget,name+" spent");
    assert(Number.isInteger(rounds)&&rounds>=0&&rounds<=64,name+" rounds");
    if(witness?.kind==="budget") assert.equal(searched,plan.budget,name+" budget");
    if(op==="check"||status==="observed"||["conflict","ambiguous","invalid"].includes(status)
        ||witness?.kind==="limit"||(op==="repair"&&!changed&&status==="ready"))
      assert.equal(searched,0,name+" unexpected search");
    if(status==="ready") {
      const expected=m.answers(plan.rows);
      assert.deepEqual(answers,expected,name+" interpreted decisions");
      assert.equal(typeof source,"string",name);
      assert(source.startsWith("; EvaScript goal/v1 ")&&source.endsWith("(export decide)\n"),name);
      const id=hash(source);
      let entry=receivers.get(id);
      if(!entry) {entry={source,parts:[]};receivers.set(id,entry);}
      assert.equal(entry.source,source);
      entry.parts.push({name,probes:m.probes,expected});
      stats.approvals++;
      stats.decisions+=answers.length;
      if(op==="repair") changed?stats.repairs++:stats.unchanged++;
      if(op==="observe") stats.recoveries++;
    } else assert.deepEqual([answers,source],[null,null],name+" unauthorized artifact");
    if(op==="solve") {
      bump(stats.solved,status);
      stats.byFamily[m.family]??={};
      bump(stats.byFamily[m.family],status);
      if(witness) bump(stats.refusals,witness.kind);
    }
    if(op==="check") bump(stats.checks,witness?.kind||status);
    if(op==="repair") bump(stats.repairStatus,status);
    if(op==="observe") stats.observations++;
    stats.calls++;
    stats.searched+=searched;
    stats.evaluated+=evaluated;
  }
  stats.models++;
  stats.malformed++;
  stats.gridPairs+=m.rows.length*m.domain.length;
  bump(stats.oracle,m.truth.status);
  bump(stats.families,m.family);
  stats.maxInputs=Math.max(stats.maxInputs,m.ins.length);
  stats.maxOutputs=Math.max(stats.maxOutputs,m.outs.length);
  report.cases.push(row);
}
// Recompile every distinct approved source in the batch, in a second
// directory. No contracts, old code, oracle outputs or training file there.
async function receive(owned,entries,stats,digest) {
  for(let from=0;from<entries.length;from+=20) {
    const group=entries.slice(from,from+20);
    const out=await owned(({write,pair})=>{
      const code=group.map(({source},i)=>{
        write("m"+i+".eva",source);
        return '(import "./m'+i+'.eva" :as m'+i+')';
      });
      for(const [i,{parts}] of group.entries())
        for(const {probes} of parts) code.push("(print (json (map m"+i+"/decide "+literal(probes)+")))");
      return pair("cold",code.join("\n")+"\n");
    });
    let i=0;
    for(const {parts} of group) for(const {name,expected} of parts) {
      const line=out[i++];
      assert.deepEqual(JSON.parse(line),expected,name+" cold decisions");
      digest.update(line+"\n");
      stats.coldDecisions+=expected.length;
    }
    assert.equal(i,out.length);
    stats.coldModules+=group.length;
  }
}
module.exports=async (o,report,owned,trace)=>{
  Object.assign(report,{seed:o.seed,offset:o.offset,count:o.count,batch:o.batch,batches:[],unresolved:[],
    caseFormat:"[index, family, oracleStatus, ...[operation, status, witnessKind, searched, rounds]]",
    cases:[]});
  const stats=report.totals={models:0,malformed:0,maxInputs:0,maxOutputs:0,gridPairs:0,calls:0,
    evaluated:0,searched:0,approvals:0,decisions:0,coldModules:0,coldDecisions:0,observations:0,
    repairs:0,unchanged:0,recoveries:0,oracle:{},solved:{},checks:{},refusals:{},repairStatus:{},families:{},
    missedCuts:0,gaps:{},byFamily:{}};
  const corpus=createHash("sha256"),results=createHash("sha256"),cold=createHash("sha256");
  const contracts=new Set(),bodies=new Set(),codes=new Set();
  const end=o.offset+o.count;
  for(let start=o.offset;start<end;start+=o.batch) {
    const t=performance.now(),batch=[],receivers=new Map();
    report.batchInFlight=start;
    for(let i=start;i<Math.min(start+o.batch,end);i++) {
      const m=prepare(model(o.seed,i));
      contracts.add(hash(m.text)); bodies.add(hash(m.body));
      batch.push(m);
    }
    const input=batch.map(request), program=exercise+"\n(run-cases "+literal(input)+" 0)\n";
    for(const q of input) corpus.update(JSON.stringify(q)+"\n");
    const lines=await owned(({pair})=>pair("exercise",program));
    assert.equal(lines.length,batch.length);
    for(const [j,line] of lines.entries()) {
      const m=batch[j];
      try { verify(m,JSON.parse(line),report,receivers); }
      catch(e) {
        report.failure={index:m.index,family:m.family,contract:m.text,previous:m.before.text};
        throw e;
      }
      results.update(line+"\n");
    }
    for(const id of receivers.keys()) codes.add(id);
    await receive(owned,[...receivers.values()],stats,cold);
    const done={start,count:batch.length,ms:Math.round(performance.now()-t),
      resultsSha256:hash(lines.join("\n")+"\n"),modules:receivers.size};
    report.batches.push(done);
    delete report.batchInFlight;
    if(o.progress) trace(done);
  }
  report.distinctContracts=contracts.size;
  report.distinctClauseSets=bodies.size;
  report.distinctSources=codes.size;
  report.unresolvedCalls=report.unresolved.length;
  report.requestsSha256=corpus.digest("hex");
  report.resultsSha256=results.digest("hex");
  report.coldSha256=cold.digest("hex");
  assert.equal(stats.models,o.count);
  assert.equal(stats.decisions,stats.coldDecisions);
  assert.equal(stats.malformed,o.count);
  assert.equal(stats.missedCuts,0,"Unresolved branch calls, see unresolved in the full report");
  if(o.count>=20)
    for(const status of ["ready","invalid","conflict","ambiguous","unknown"]) assert(stats.solved[status]>0,status);
  const proof=await owned(({pair})=>pair("branch",read(path.join(__dirname,"branch.eva"))));
  assert.equal(proof.length,1);
  const [solve,repair,observe,rounds,examples]=JSON.parse(proof[0]);
  report.branch={solve,repair,observe,rounds,examples};
};
