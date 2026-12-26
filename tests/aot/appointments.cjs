"use strict";
const {area,assert,compiler,run,fs,hash,read,viewer}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs");
const {reset,project,file,dir,src,clean,view,write}=area("appointments");
const build=(entry,target="storage")=>{
  const out=file(entry+".exe");
  const info=JSON.parse(run(compiler,["package","build",src("eva.lock"),"--root",project,
    "--target",target,"--entry",entry+".eva","-o",out]));
  assert.equal(info.sha256,hash(fs.readFileSync(out)));
  return out;
};
const order=(key,id,action="book",slot="A")=>({key,id,action,slot});
const cancel=(id,key,minutes)=>({key,id,action:"cancel",member:true,minutes});
const path="/appointments";
async function main(){
  reset();
  const svc=build("service"),older=build("previous"),reader=build("inspect"),quote=build("main","windows");
  const database=file("appointments.db");
  assert(!fs.readFileSync(quote).toString("latin1").toLowerCase().includes("winsqlite3.dll"));
  assert(fs.readFileSync(svc).toString("latin1").toLowerCase().includes("winsqlite3.dll"));
  assert.match(run(compiler,["check",src("service.eva")],1),/--storage/);
  assert.match(run(compiler,["check","--storage","--wasm",src("service.eva")],1),/Windows application/);
  await serve(quote,dir,4,async req=>{
    for(const [minutes,member,free] of [[719,true,false],[720,true,true],[1439,false,false],[1440,false,true]])
      assert.deepEqual(await req("/cancellation",{minutes,member}),[200,{free}]);
  });
  assert(!fs.existsSync(database));
  const snapshot=()=>JSON.parse(run(reader,[],0,{cwd:dir}));
  let winner;
  const race=await serve(svc,dir,2,async req=>{
    const both=await Promise.all(["one","two"].map(id=>req(path,order("race-"+id,id))));
    assert.deepEqual(both.map(r=>r[0]).sort(),[200,409],JSON.stringify(both));
    winner=both.find(r=>r[0]===200)[1].record.id;
    assert.equal(both.find(r=>r[0]===409)[1].error,"full");
  });
  console.log("Last slot: 1 booking + 1 refusal. "+race.log.split("STOP ")[1].trim());
  const first=snapshot();
  assert.deepEqual(first,{seats:{A:0,B:1},bookings:[[winner,"A","confirmed",1]],events:1,receipts:1,version:2});
  const retries=12;
  await serve(svc,dir,retries+3,async req=>{
    const repeated=await Promise.all(Array.from({length:retries},()=>req(path,order("race-"+winner,winner))));
    assert(repeated.every(([status,r])=>status===200&&r.replayed&&r.record.id===winner));
    assert.deepEqual(await req(path,order("race-"+winner,"impostor","book","B")),[409,{error:"key-conflict"}]);
    assert.deepEqual(await req(path,{...order("bad","x"),interrupt:true}),[400,{error:"invalid"}]);
    assert.deepEqual(await req(path,{...order("wrong","x"),slot:"A' OR 1=1"}),[400,{error:"invalid"}]);
  });
  assert.deepEqual(snapshot(),first);
  const move=order("move",winner,"reschedule","B");
  await serve(svc,dir,2,async req=>{
    const body=await Promise.all([req(path,move),req(path,move)]);
    assert.deepEqual(body.map(r=>r[1].replayed).sort(),[false,true]);
  });
  const moved=snapshot();
  assert.deepEqual(moved,{seats:{A:1,B:0},bookings:[[winner,"B","confirmed",2]],events:2,receipts:2,version:2});
  await serve(svc,dir,3,async req=>{
    assert.deepEqual(await req("/slots"),[200,{A:1,B:0}]);
    assert.deepEqual(await req(path+"/"+winner),[200,{slot:"B",status:"confirmed"}]);
    assert.deepEqual(await req(path,cancel(winner,"early",719)),[409,{error:"fee-required"}]);
  });
  assert.deepEqual(snapshot(),moved);
  const before=hash(fs.readFileSync(database));
  await serve(older,dir,3,async req=>{
    assert.deepEqual(await req("/health"),[200,{status:"ok",service:1,readOnly:true}]);
    assert.deepEqual(await req(path+"/"+winner),[200,{slot:"B",status:"confirmed"}]);
    assert.equal((await req(path,cancel(winner,"no",720)))[0],404);
  });
  assert.equal(hash(fs.readFileSync(database)),before,"fallback must not rewrite data");
  assert.deepEqual(snapshot(),moved);
  await serve(svc,dir,4,async req=>{
    const items=await Promise.all([req(path,cancel(winner,"done",720)),req(path,cancel(winner,"done",720))]);
    assert.deepEqual(items.map(r=>r[1].replayed).sort(),[false,true]);
    assert.deepEqual(await req(path,cancel(winner,"next",720)),[409,{error:"already-cancelled"}]);
    assert.deepEqual(await req("/slots"),[200,{A:1,B:1}]);
  });
  const last=snapshot();
  assert.deepEqual(last,{seats:{A:1,B:1},bookings:[[winner,"B","cancelled",3]],events:3,receipts:3,version:2});
  await serve(svc,dir,2,async req=>{
    assert.deepEqual(await req(path+"/"+winner),[200,{slot:"B",status:"cancelled"}]);
    assert((await req(path,move))[1].replayed);
  });
  assert.deepEqual(snapshot(),last);
  assert(!fs.existsSync(database+"-journal"));
  run(compiler,["run","--tools","--storage","tools/appointment-log.eva","--",file("evidence")]);
  assert.equal(read(file("evidence/data.json")),read(src("data.json")),"refresh transaction evidence");
  const dbPage=view("data","--case",4);
  assert.equal(dbPage.selected.key,"rollback");
  const tx=dbPage.selected.transaction;
  assert.deepEqual(tx.before,tx.after);
  assert.deepEqual(tx.pending,{A:1,B:0});
  assert.deepEqual(tx.after.seats,{A:0,B:1});
  assert.equal(view("data","--case",0).selected.transaction.preview,true);
  assert.equal(view("data","--case",9).selected.transaction.committed,false);
  assert.equal(view("data","--page","failures").filtered,3);
  assert.match(run(viewer,["--folder",project,"--graph","data","--case",4,"--window-test"]),/workbench window passed/);
  write("repository.eva",read(src("repository.eva"))+"; changed\n");
  assert.equal(view("data").state,3);
  console.log("Appointments passed: 12 duplicate retries, conflicting key, reschedule, 719/720, read-only fallback, restart, 3 journal events");
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(clean);
