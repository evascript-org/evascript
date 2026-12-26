"use strict";
const {area,assert,compiler,run,fs,hash,read,viewer}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs");
const {raceOrder}=require("./appointment-order.cjs");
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
async function upgrade(service,older,reader){
  const cwd=file("upgrade"),tool=file("migration.exe"),db=file("upgrade","appointments.db");
  fs.mkdirSync(cwd);
  run(compiler,["build","--storage","--tools","tests/aot/appointment-upgrade.eva","-o",tool]);
  run(tool,["create"],1,{cwd});
  assert(!fs.existsSync(db));
  fs.writeFileSync(file("upgrade","upgrade.test"),"isolated fixture",{flag:"wx"});
  const command=arg=>JSON.parse(run(tool,[arg],0,{cwd}));
  const digest=()=>hash(fs.readFileSync(db));
  assert.deepEqual(command("create"),[1,1,1]);
  run(tool,["create"],1,{cwd});
  const before=digest(), initial=[1,{A:0,B:1},{slot:"A",status:"confirmed"},1,[]];
  assert.deepEqual(command("inspect"),initial);
  for(let i=0;i<3;i++){
    assert.equal(command("fault"),"rollback");
    assert.deepEqual(command("inspect"),initial);
    assert.equal(digest(),before);
    assert(!fs.existsSync(db+"-journal"));
  }
  const page="/workspace/R-01";
  const fallback=async(slot,events)=>serve(older,cwd,1,async req=>{
    const [code,row]=await req(page);
    assert.equal(code,200);
    assert(row.readOnly&&row.service===1&&row.record.slot===slot&&row.events===events);
  });
  await fallback("A",1);
  assert.equal(digest(),before);
  const legacy=order("legacy","R-01");
  // Both current processes start from the same v1 file. Each must see the
  // same upgraded reservation, even if the other migrator ran first.
  const starts=await Promise.allSettled([1,2].map(()=>serve(service,cwd,1,async req=>{
    assert.deepEqual(await req(page),[200,{schema:"appointments.workspace/v1",id:"R-01",service:2,
      readOnly:false,seats:{A:0,B:1},record:{slot:"A",status:"confirmed"},events:1}]);
  })));
  for(const result of starts)if(result.status==="rejected")throw result.reason;
  assert.deepEqual(command("inspect"),[2,{A:0,B:1},{slot:"A",status:"confirmed"},1,[["events"]]]);
  assert.deepEqual(JSON.parse(run(reader,[],0,{cwd})),{seats:{A:0,B:1},
    bookings:[["R-01","A","confirmed",1]],events:0,receipts:1,version:2});
  await serve(service,cwd,4,async req=>{
    const [status,old]=await req(path,legacy);
    assert.equal(status,200);
    assert(old.replayed&&old.record.id===legacy.id&&old.record.slot==="A");
    assert.deepEqual(await req(path,{...legacy,slot:"B"}),[409,{error:"key-conflict"}]);
    const [code,now]=await req(path,order("move",legacy.id,"reschedule","B"));
    assert.equal(code,200);
    assert.equal(now.replayed,false);
    const [ok,view]=await req(page);
    assert(ok===200&&view.service===2&&!view.readOnly&&view.events===2&&view.record.slot==="B");
  });
  assert.deepEqual(command("inspect"),[2,{A:1,B:0},{slot:"B",status:"confirmed"},2,[["events"]]]);
  // Receipts cover both schemas. The optional event journal begins at v2.
  assert.deepEqual(JSON.parse(run(reader,[],0,{cwd})),{seats:{A:1,B:0},
    bookings:[["R-01","B","confirmed",2]],events:1,receipts:2,version:2});
  const after=digest();
  await fallback("B",2);
  await serve(service,cwd,2,async req=>{
    const [code,old]=await req(path,legacy);
    assert(code===200&&old.replayed&&old.record.slot==="A");
    assert.deepEqual(await req("/appointments/R-01"),[200,{slot:"B",status:"confirmed"}]);
  });
  assert.equal(digest(),after);
  console.log("Three disk rollbacks, two concurrent v2 starts, v1 receipt replay and read-only fallback passed.");
}
async function multipleWriters(exe,reader){
  // Run both servers against the same database. Each request is a new
  // loopback connection, with no lock or retry supplied by this client.
  const folder=file("two writers"), rounds=16;
  fs.mkdirSync(folder);
  const snapshot=()=>JSON.parse(run(reader,[],0,{cwd:folder}));
  const winners=[];
  await serve(exe,folder,5*rounds,async first=>{
    await serve(exe,folder,5*rounds,async second=>{
      const both=(x,y=x)=>Promise.all([first(path,x),second(path,y)]);
      for(let i=0;i<rounds;i++){
        const left=order("alpha-"+i,"a-"+i),right=order("beta-"+i,"b-"+i);
        const pair=await both(left,right);
        assert.deepEqual(pair.map(x=>x[0]).sort(),[200,409]);
        const chosen=pair[0][0]===200?left:right;
        assert.equal(pair.find(x=>x[0]===409)[1].error,"full");
        winners.push(chosen.id);
        const retries=await both(chosen);
        assert(retries.every(([code,r])=>code===200&&r.replayed&&r.record.id===chosen.id));
        for(const cmd of [order("move-"+i,chosen.id,"reschedule","B"),cancel(chosen.id,"end-"+i,720)]){
          const rows=await both(cmd);
          assert(rows.every(([code,r])=>code===200&&r.record.id===chosen.id));
          assert.deepEqual(rows.map(r=>r[1].replayed).sort(),[false,true]);
        }
        const state=[200,{A:1,B:1}];
        assert.deepEqual(await Promise.all([first("/slots"),second("/slots")]),[state,state]);
      }
    });
  });
  const expected={seats:{A:1,B:1},bookings:winners.sort().map(id=>[id,"B","cancelled",3]),
                  events:rounds*3,receipts:rounds*3,version:2};
  assert.deepEqual(snapshot(),expected);
  const writer=file("interrupted.exe");
  run(compiler,["build","--storage","--tools","tests/aot/interrupted.eva","-o",writer]);
  fs.writeFileSync(file("two writers","interrupt.test"),"isolated fixture",{flag:"wx"});
  const retry=order("during-lock","pending");
  await serve(exe,folder,3,async req=>{
    const child=require("node:child_process").spawn(writer,[],{cwd:folder,windowsHide:true});
    const done=require("node:events").once(child,"close");
    const timer=setTimeout(()=>child.kill(),12000);
    try{
      const pending=new Promise(resolve=>{
        let output="";
        child.stdout.setEncoding("utf8").on("data",chunk=>{
          output+=chunk;
          if(output.includes("pending test write"))resolve(true);
        });
      });
      assert(await Promise.race([pending,done.then(()=>false)]),"Writer exited before the test write");
      // While A is tentatively reserved, readers see only committed state.
      assert.deepEqual(await req("/slots"),[200,expected.seats]);
      assert.deepEqual(await req("/appointments/pending"),[404,{error:"not-found"}]);
      assert.deepEqual(await req(path,retry),[503,{error:"busy"}]);
      assert(child.kill(),"Writer did not survive the busy timeout");
    }finally{
      clearTimeout(timer);
      if(!child.killed&&child.exitCode===null&&child.signalCode===null)child.kill();
      await done;
    }
  });
  // Let a read-write connection recover the database before inspecting it.
  await serve(exe,folder,2,async req=>{
    assert.deepEqual(await req("/slots"),[200,expected.seats]);
    assert.deepEqual(await req("/appointments/pending"),[404,{error:"not-found"}]);
  });
  assert.deepEqual(snapshot(),expected);
  // A timeout cannot consume a key. Commit once, then replay after restart.
  const reserved=await serve(exe,folder,1,async req=>{
    const [status,reply]=await req(path,retry);
    assert.equal(status,200);
    assert.equal(reply.replayed,false);
    assert.equal(reply.record.id,retry.id);
    return reply;
  });
  await serve(exe,folder,1,async req=>{
    assert.deepEqual(await req(path,retry),[200,{...reserved.result,replayed:true}]);
  });
  assert.deepEqual(snapshot(),{...expected,seats:{A:0,B:1},events:expected.events+1,
    receipts:expected.receipts+1,bookings:[...expected.bookings,[retry.id,"A","confirmed",1]]});
  console.log("Two services, 16 races, 160 paired requests and 48 committed events.");
  console.log("Uncommitted data stayed hidden, busy returned 503, interrupted writer recovered and retry committed once.");
}
async function concurrentSnapshots(exe,reader){
  // Race two different payloads under one key. Refresh the same desktop
  // workspace on both services while alternating writes between them.
  const folder=file("desktop refresh"),moves=32,count=2+3*moves/2;
  fs.mkdirSync(folder);
  let id;
  function expected(events){
    const slot=events%2?"A":"B";
    return [200,{schema:"appointments.workspace/v1",id,service:2,readOnly:false,
      seats:slot==="A"?{A:0,B:1}:{A:1,B:0},events,record:{slot,status:"confirmed"}}];
  }
  await serve(exe,folder,count,async first=>{
    await serve(exe,folder,count,async second=>{
      const pair=await Promise.all([first(path,order("once","left")),second(path,order("once","right"))]);
      assert.deepEqual(pair.map(x=>x[0]).sort(),[200,409]);
      assert.deepEqual(pair.find(x=>x[0]===409)[1],{error:"key-conflict"});
      id=pair.find(x=>x[0]===200)[1].record.id;
      assert(["left","right"].includes(id));
      const page="/workspace/"+id;
      for(let i=1;i<=moves;i++){
        const writer=i%2?first:second;
        const command=order("change-"+i,id,"reschedule",i%2?"B":"A");
        const [a,ack,b]=await Promise.all([first(page),writer(path,command),second(page)]);
        assert.equal(ack[0],200);
        assert.equal(ack[1].replayed,false);
        for(const response of [a,b]){
          const events=response[1].events;
          assert(events===i||events===i+1,JSON.stringify(response));
          assert.deepEqual(response,expected(events),"Mixed old and new values in a workspace snapshot");
        }
      }
      const final=expected(moves+1);
      assert.deepEqual(await Promise.all([first(page),second(page)]),[final,final]);
    });
  });
  assert.deepEqual(JSON.parse(run(reader,[],0,{cwd:folder})),{
    seats:{A:0,B:1},bookings:[[id,"A","confirmed",moves+1]],events:moves+1,receipts:moves+1,version:2});
  console.log("One key with competing payloads, 32 moves and 64 consistent concurrent workspace reads.");
}
async function main(){
  reset();
  const svc=build("service"),older=build("previous"),reader=build("inspect"),quote=build("main","windows");
  await upgrade(svc,older,reader);
  await multipleWriters(svc,reader);
  await concurrentSnapshots(svc,reader);
  await raceOrder(svc,older,reader,file("mixed requests"));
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
