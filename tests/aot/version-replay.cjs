"use strict";
// With an independently pinned second compiler this also executes 180
// restores. Never load a program or a compiler path supplied by a record.
const {area, assert, compiler, fs, hash, path, read, run} = require("./workspace.cjs");
const {isDeepStrictEqual} = require("node:util");
const w = area("version-replay");
const option = key => {
  const pos = process.argv.indexOf(key);
  return pos === -1 ? null : process.argv[pos+1];
};
const inspect = file => JSON.parse(read(file));
const digest = file => hash(fs.readFileSync(file));
const invoke = (exe, args, status=0) => JSON.parse(run(exe, ["timeline",...args], status));
const old = option("--previous");
const testing = old ? path.resolve(old) : null;
const output = option("--evidence");
const dir = output ? path.resolve(output) : w.file("records");
const business = rows => rows.map(({source,...rest}) => rest);
const totals = {cases:[], restores:0, recomputed:0, points:0, refused:0, crossRead:0};
const name = s => path.join(dir,s+".json");
const json = x => JSON.stringify(x);
function save(p,doc) {
  fs.writeFileSync(p, json(doc)+"\n", {flag:"wx"});
  return {path:p,pin:digest(p),doc};
}
function execute(exe,plan,key) {
  const dst=name(key), result=invoke(exe,["run",plan,"-o",dst]);
  const doc=inspect(dst), pin=digest(dst);
  assert.equal(result.status,"executed");
  assert.equal(result.sha256,pin);
  assert.equal(result.driverCalls,doc.count*2);
  for(const s of ["A","B"]) {
    const p=doc.programs[s];
    assert.equal(p.compiler,digest(exe));
    assert.equal(p.program,hash(json(["eva-step/1",p.entry,p.files])));
    assert.equal(doc[s].length,doc.count+1);
    for(const [i,r] of doc[s].entries()){
      assert.equal(r.step,i);
      assert.equal(r.source.snapshot,hash(json([i,r.request,r.response,r.state])));
    }
  }
  return {path:dst,pin,doc,plan,key};
}
function compare(a,b,error=null,side=null) {
  const result=invoke(compiler,["compare",a.path,"--pin",a.pin,"--against",b.path,"--against-pin",b.pin.toUpperCase()],error?3:0);
  assert.equal(result.driverCalls,0);
  if(error){
    assert.equal(result.error,error);
    if(side)assert.equal(result.record,side);
    return result;
  }
  assert.deepEqual([result.status,result.mode,result.count,result.leftSha256,result.rightSha256],
    ["compared","recorded",a.doc.count,a.pin,b.pin]);
  assert.equal(result.equal,result.A.equal && result.B.equal);
  for(const s of ["A","B"]) {
    const info=result[s], x=a.doc[s], y=b.doc[s];
    for(const key of ["response","state"]) {
      const changed=x.map((r,i)=>[i,r[key],y[i][key]]).filter(r=>!isDeepStrictEqual(r[1],r[2]));
      const upper=key==="response"?"Response":"State";
      assert.equal(info[key+"Changes"],changed.length);
      assert.equal(info["first"+upper]?.step,changed[0]?.[0]);
      assert.equal(info["terminal"+upper+"Equal"],changed.at(-1)?.[0]!==a.doc.count);
    }
    assert.equal(info.equal,!info.responseChanges && !info.stateChanges);
  }
  return result;
}
function restore(exe,ref,s,i,other,error) {
  const key=ref.key+"-"+s+i+(error?"-wrong-"+totals.refused:"");
  const point=save(name(key+"-point"),other.doc[s][i]);
  const dst=name(key);
  const info=invoke(exe,["resume",ref.plan,"--record",ref.path,"--pin",ref.pin,
    "--side",s,"--step",i,"--snapshot",point.path,"-o",dst],error?3:0);
  if(error) {
    assert.equal(info.error,error);
    assert.equal(info.driverCalls,0);
    assert(!fs.existsSync(dst));
    totals.refused++;
    return {...info,point:point.pin};
  }
  const resumed=inspect(dst);
  assert.equal(info.driverCalls,14-i);
  assert.equal(info.sha256,digest(dst));
  assert.deepEqual(resumed.points,ref.doc[s].slice(i));
  assert.equal(resumed.record,ref.pin);
  assert.equal(resumed.mode,i===14?"verified-end":"resumed");
  totals.restores++;
  totals.recomputed+=14-i;
  totals.points+=resumed.points.length;
  return {...info,point:point.pin};
}
function matrix(){
  w.reset("timeline/booking");
  for(const minutes of [718,719,720]){
    const plan=w.src(minutes+".json");
    const a=execute(testing,plan,minutes+"-previous");
    const b=execute(compiler,plan,minutes+"-current");
    for(const [exe,ref] of [[compiler,a],[testing,b]]){
      const readOnly=invoke(exe,["verify",ref.path,"--pin",ref.pin]);
      assert.deepEqual([readOnly.status,readOnly.driverCalls],["verified",0]);
      totals.crossRead++;
    }
    const report=compare(a,b);
    assert(report.equal);
    const example={minutes,plan:digest(plan),report,resumes:[],refused:[]};
    for(const s of ["A","B"]){
      assert.equal(report[s].sameCompiler,false);
      assert(report[s].sameProgram && report[s].sameId);
      assert.deepEqual(business(a.doc[s]),business(b.doc[s]));
      const rows=b.doc[s];
      const free=minutes>=(s==="A"?720:719);
      assert.equal(rows[4].response.reason ?? rows[4].response.status,free?"committed":"fee-required");
      assert.equal(rows[6].response.reason ?? rows[6].response.status,free?"committed":"full");
      assert.equal(rows[14].response.status,"replayed");
      assert.deepEqual(rows[14].response.reply.record,rows[1].response.reply.record);
      assert.equal(rows[14].state.events,free?7:5);
      assert.equal(rows[14].state.records[free?"P3":"P1"].slot,"A");
      for(let i=0;i<=14;i++){
        example.resumes.push({side:s,step:i,previous:restore(testing,a,s,i,a),current:restore(compiler,b,s,i,b)});
      }
      for(const [exe,ref,other] of [[compiler,a,a],[testing,b,b],[compiler,b,a],[testing,a,b]]) {
        example.refused.push({side:s,step:6,using:ref.key,compiler:digest(exe),
          result:restore(exe,ref,s,6,other,"BUILD_MISMATCH")});
      }
    }
    totals.cases.push(example);
    console.log(minutes+" minutes matched, both compilers, both sides, all 15 anchors");
  }
  assert.deepEqual([totals.restores,totals.recomputed,totals.points,totals.refused,totals.crossRead],
    [180,1260,1440,24,6]);
}
function examples() {
  w.reset("timeline/counter");
  const plan=w.src("plan.json"), left=execute(compiler,plan,"counter");
  const p=inspect(plan);
  p.A=p.B;
  w.write("other.json",p);
  const right=execute(compiler,w.src("other.json"),"limited");
  const z=compare(left,right);
  assert.deepEqual([z.equal,z.A.sameProgram,z.A.terminalStateEqual,z.A.terminalResponseEqual,z.B.equal],
    [false,false,true,false,true]);
  assert.deepEqual(z.A.firstState,{step:1,path:[],left:{present:true,value:11},right:{present:true,value:10}});
  assert.deepEqual(z.A.firstResponse,{...z.A.firstState,step:2});
  assert(compare(left,left).equal);
  const wrong="0".repeat(64);
  compare({...left,pin:wrong},right,"PIN_MISMATCH","left");
  compare(left,{...right,pin:wrong},"PIN_MISMATCH","right");
  const bad=inspect(right.path);
  bad.diff.rows[0].stateChanged=true;
  compare(left,save(name("bad"),bad),"DIFF_MISMATCH","right");
  const point=inspect(right.path);
  point.A[1].state++;
  compare(save(name("point"),point),right,"RECORD_POINT_MISMATCH","left");
  w.write("other.json",{...p,initial:4});
  compare(left,execute(compiler,w.src("other.json"),"initial"),"INITIAL_MISMATCH");
  p.inputs[0].request=2;
  w.write("other.json",p);
  assert.equal(compare(left,execute(compiler,w.src("other.json"),"request"),"INPUT_MISMATCH").position,1);
  w.write("other.json",{...p,inputs:[],count:0});
  const zero=execute(compiler,w.src("other.json"),"zero");
  assert(compare(zero,zero).equal);
  compare(left,zero,"INPUT_MISMATCH");

  const fixture={id:"样例",entry:"a.eva",files:["a.eva"]};
  w.write("case.json",{...p,count:1,inputs:[{step:1,request:{}}],A:fixture,B:fixture});
  const record=(key,state,response)=>{
    w.write("a.eva","(fn step [s r] ["+state+" "+response+"])\n(export step)\n");
    return execute(compiler,w.src("case.json"),key);
  };
  const prefix='{"a.b" [false {"[" [0 ';
  const l=record("old",prefix+'nil]}]}','{"k" nil}');
  const r=record("new",prefix+'false]}]}','{"x" "null"}');
  fs.unlinkSync(w.src("a.eva"));
  const fields=compare(l,r);
  assert.deepEqual(fields.B.firstState,{step:1,path:["a.b",1,"[",1],left:{value:null,present:true},right:{value:false,present:true}});
  assert.deepEqual(fields.A.firstResponse,{step:1,path:["k"],left:{value:null,present:true},right:{present:false}});
  const long="中".repeat(150);
  const none=record("none","{}","[]");
  const more=record("more",'{'+json(long)+' '+json(long)+'}',"[nil]");
  const x=compare(none,more);
  assert.deepEqual(x.A.firstState.path,[{keySha256:hash(long)}]);
  assert.deepEqual(x.B.firstState.right,{present:true,omitted:true,bytes:452,sha256:hash(json(long))});
  assert.deepEqual(x.B.firstResponse,{step:1,path:[0],left:{present:false},right:{present:true,value:null}});
  assert(!json(x).includes(long));
  assert.equal(digest(left.path),left.pin);
  assert.equal(digest(right.path),right.pin);
  console.log("Pinned timeline comparison passed, including reconvergence, missing values and no source tree");
}
try {
  if(testing) {
    assert.match(option("--previous-sha256")||"",/^[a-f0-9]{64}$/i);
    assert.equal(digest(testing),option("--previous-sha256").toLowerCase(),"Previous compiler digest");
    assert.notEqual(digest(compiler),digest(testing));
    totals.previous=digest(testing);
  }
  totals.current=digest(compiler);
  fs.mkdirSync(dir);
  examples();
  if(testing)matrix();
  save(name("summary"),totals);
} finally { w.clean(); }
