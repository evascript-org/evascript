"use strict";
const {area,assert,run,compiler,viewer,read,hash,fs} = require("./workspace.cjs");
const {file,project,reset,src,write,clean,view} = area("audit");
const manifest = "acceptance/matrix.json", policy = "packages/booking/policy.eva";
const spec = "acceptance/spec.eva", lock = src("acceptance/approved.lock");
let seq = 0;
function audit(mode,args,code=0) {
  const r = JSON.parse(run(compiler,["audit",mode,...args,"--root",project],code));
  assert.equal(r.authority,false);
  assert.equal(r.accepted,mode!=="seal" && code===0);
  return r;
}
function seal(options,code=0) {
  const matrix = JSON.parse(read(src(manifest)));
  write(manifest,{...matrix,...options});
  const fresh = file("suite"+(++seq)+".lock");
  const result = audit("seal",[manifest,"-o",fresh],code);
  if (code) {assert(!fs.existsSync(fresh));return result}
  assert.equal(result.pin,hash(read(fresh)));
  return [fresh,"--pin",result.pin];
}
const check = (suite,status=0,...extra) => audit("check",[...suite,...extra],status);
const replay = (suite,id,status=5) => audit("replay",[...suite,"--case",id],status);
const verify = (suite,p,status) => audit("verify",[...suite,"--report",p],status);
const rows = r => r.batches.flatMap(b=>b.rows);
try {
  reset();
  const approved = [lock,"--pin",hash(read(lock))];
  const valid = check(approved);
  assert.equal(JSON.stringify(valid),read(src("audit.json")));
  assert.deepEqual(valid.counts,{unchanged:2162,intended:720,unexpected:0,missed:0,wrong:0,needs_decision:0});
  assert.deepEqual(valid.suggestions[1].map(v=>v.inScope),[true,true,false]);
  assert.equal(view("changes","--page","changed").filtered,720);
  assert.equal(view("changes","--case",0).selected[0],0);
  assert.equal(view("changes","--page","failures").selected,null);
  assert.equal(view("changes").selected[0],1441);
  assert.equal(view("changes").verified,false);
  const windowTest = () => assert.match(run(viewer,["--folder",project,"--graph","changes","--window-test"]),/workbench window passed/);
  windowTest();
  const matrix = JSON.parse(read(src(manifest)));
  const wrong = read(src("acceptance/rounding.eva")).replace("../packages/booking/window.eva","./window.eva");
  write(policy,wrong);
  assert.equal(view("changes").state,3);
  const bad = check(approved,1);
  assert.equal(JSON.stringify(bad),read(src("counterexample.json")));
  const failures = rows(bad).filter(r=>r[1]==="unexpected");
  assert.equal(bad.violations,59);
  assert.deepEqual(failures.map(r=>r[2]),Array.from({length:59},(_,i)=>[661+i,true]));
  write("audit.json",bad);
  assert.equal(view("changes","--page","failures").filtered,59);
  assert.deepEqual(view("changes","--case",1439).selected,failures.at(-1));
  windowTest();
  assert.deepEqual(rows(replay(approved,1439,1)),[failures.at(-1)]);
  assert.equal(replay(approved,1441).status,"matched");
  assert.equal(replay(approved,2882,3).error,"case_out_of_range");
  const hours = seal({count:50,axis:{...matrix.axis,step:60}});
  assert.equal(check(hours).violations,0);
  assert.equal(check(approved,4).error,"matrix_changed");
  reset();
  const wide = seal({count:4098,batch:1024,axis:{...matrix.axis,through:2048}});
  const report = file("wide.json"), large = check(wide,0,"-o",report);
  assert.deepEqual(large.batches.map(b=>b.start),[0,1024,2048,3072,4096]);
  assert.deepEqual(rows(large).map(r=>r[0]),Array.from({length:4098},(_,i)=>i));
  assert.equal(large.counts.intended,720);
  assert.equal(large.counts.unchanged,3378);
  write("audit.json",large);
  assert.equal(view("changes","--case",4097).selected[0],4097);
  windowTest();
  assert.equal(verify(wide,report,0).verified,true);
  assert.equal(rows(replay(wide,4097))[0][0],4097);
  assert.equal(check([lock,"--pin","0".repeat(64)],4).error,"pin_mismatch");
  reset();
  const tiny = seal({count:10,batch:4,axis:{...matrix.axis,through:4}});
  const small = check(tiny);
  for (const alter of [b=>b.pop(), b=>b.push(b[0]), b=>b[1].version="other",
                        b=>b[0].rows[0][0]=3,b=>b[0].rows[1][4]=true,b=>b.reverse()]) {
    const r = JSON.parse(JSON.stringify(small));
    alter(r.batches);
    write("tampered.json",r);
    assert.equal(verify(tiny,src("tampered.json"),4).error,"report_mismatch");
    write("audit.json",r);
    assert.equal(view("changes").state,2);
  }
  assert.equal(check(tiny,3,"-o",report).error,"new_file_required");
  write(spec,read(src(spec))+"; changed\n");
  assert.equal(check(tiny,4).error,"protected_file_changed");
  write(spec,read(src(spec)).replace('(review/expect "member-12h" (>= minutes 720))',
                                   '(review/question "member-12h" "Include noon?")'));
  const pending = check(seal({}),2);
  assert.equal(pending.counts.needs_decision,5);
  assert.equal(pending.status,"needs_decision");
  const hidden = check(seal({disclosure:"redacted"}),2);
  assert(rows(hidden).every(row=>row.slice(2).every(x=>x===null)));
  write("audit.json",hidden);
  assert.equal(view("changes").selected[2],null);
  assert.equal(seal({variants:[[true],[true]]},3).error,"invalid_matrix");
  reset();
  const cross = seal({count:6,batch:4,axis:{...matrix.axis,from:718,through:720}});
  write(policy,read(src(policy)).replace(">= minutes threshold","> minutes threshold"));
  write("packages/booking/window.eva",read(src("packages/booking/window.eva")).replace("720","719"));
  assert.equal(check(cross).counts.intended,1);
  write(policy,'(import "../../acceptance/spec.eva" :as other)\n'+read(src(policy)));
  assert.match(check(cross,3).error,/^proposal_/);
  fs.unlinkSync(src(policy));
  assert.equal(check(cross,4).error,"editable_missing");
  reset();
  write("audit.json","{");
  assert.equal(view("changes").state,2);
  write("audit.json","x".repeat(1048577));
  assert.equal(view("changes").state,4);
  fs.unlinkSync(src("audit.json"));
  assert.equal(view("changes").state,0);
  windowTest();
  // Fresh directory, no project registry entry, no display strings,
  // a different numeric unit, no optional model history and a callable
  // whose parameter count differs from the appointments policy.
  const other=file("meter");
  fs.mkdirSync(other);
  const meter = (p,t) => fs.writeFileSync(file("meter",p),t);
  meter("baseline.eva","(fn old [x] (* 3 (first x))) (export old)");
  meter("spec.eva",'(import "std/review" :as r) (fn duty [x] (r/expect "rate" (* (first x) 2))) (export duty)');
  meter("oracle.eva",'(import "./baseline.eva" :as a) (import "./spec.eva" :as b) {:baseline a/old :spec b/duty}');
  meter("adapter.eva",'(import "./value.eva" :as v) (fn adapt [f] (lambda [x] (f (first x)))) {:implementation v/rate :adapt adapt}');
  meter("value.eva","(fn rate [units] (* 2 units)) (export rate)");
  meter("meter.json",JSON.stringify({schema:matrix.schema,name:"Meter",version:"meter-1",
    disclosure:"synthetic",axis:{from:0,through:105,step:1,boundaries:[0],unit:"kWh"},
    count:106,batch:73,editable:["value.eva"],columns:["units"],variants:[[]],
    files:["baseline","spec","oracle","adapter"].map(k=>[k,k+".eva"])}));
  const ml = file("meter.lock");
  const mp = JSON.parse(run(compiler,["audit","seal","meter.json","--root",other,"-o",ml])).pin;
  run(compiler,["audit","check",ml,"--pin",mp,"--root",other,"-o",file("meter","audit.json")]);
  const m = JSON.parse(run(viewer,["--folder",other,"--graph","changes","--case",105,"--dump"]));
  assert.equal(m.counts.intended,105);
  assert.deepEqual(m.selected,[105,"intended",[105],315,210,210,"rate",null]);
  console.log("audit: 50 hourly missed all 59 errors, 2882 minutely caught all, 4098 verified, tampering refused");
} finally { clean() }
