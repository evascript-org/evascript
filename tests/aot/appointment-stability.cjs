"use strict";
// Keep one real HTTP process and a two-event database live. The same
// workload runs briefly in CI. Only --hour measures sustained operation.
const {assert,compiler,run,area,hash,fs}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs");
const {setTimeout:delay}=require("node:timers/promises");
const {dir,file,clean}=area("stable-service");
const full=process.argv[3]==="--hour", cycles=full?14400:16;
const book={key:"book",action:"book",id:"fixed",slot:"A"};
const move={key:"move",action:"reschedule",id:"fixed",slot:"B"};
const refuse={key:"fee",action:"cancel",id:"fixed",member:true,minutes:719};
const cancel={...refuse,key:"cancel",minutes:720};
const page="/workspace/fixed";
const pending={schema:"appointments.workspace/v1",id:"fixed",service:2,readOnly:false,
  seats:{A:1,B:0},record:{slot:"B",status:"confirmed"},events:2};
const cleared={...pending,seats:{A:1,B:1},record:{slot:"B",status:"cancelled"},events:3};
const elapsed=since=>Math.floor(performance.now()-since);
async function exercise(){
  const exe=file("server.exe"),db=file("appointments.db");
  const build=JSON.parse(run(compiler,["package","build","examples/appointments/eva.lock","--root",
    "examples/appointments","--entry","service.eva","--target","storage","-o",exe]));
  assert.equal(build.sha256,hash(fs.readFileSync(exe)));
  const requests=3+cycles*6;
  const result=await serve(exe,dir,requests,async req=>{
    const post=cmd=>req("/appointments",cmd);
    const replay=async cmd=>{
      const [code,reply]=await post(cmd);
      assert.equal(code,200);
      assert.equal(reply.replayed,false);
      assert.equal(reply.record.id,cmd.id);
      assert.equal(reply.record.slot,cmd.slot);
      return [200,{...reply,replayed:true}];
    };
    const original=await replay(book),changed=await replay(move);
    const initial=hash(fs.readFileSync(db)),start=performance.now();
    for(let i=1;i<=cycles;i++){
      if(full){
        // Give other local workloads room. Six short connections per batch.
        const due=i*250;
        while(elapsed(start)<due)await delay(Math.min(250,due-elapsed(start)));
      }
      const batch=await Promise.all([post(book),post(move),post(refuse),
        post({...book,id:"conflict"}),req(page),req("/slots")]);
      assert.deepEqual(batch,[original,changed,[409,{error:"fee-required"}],
        [409,{error:"key-conflict"}],[200,pending],[200,pending.seats]]);
      if(full&&i%240===0)console.log(JSON.stringify({cycles:i,checked:i*6,elapsedMs:elapsed(start)}));
    }
    if(full)assert(elapsed(start)>=3600000);
    assert.equal(hash(fs.readFileSync(db)),initial,"Retries or rejected writes changed durable state");
    assert.deepEqual(await req(page),[200,pending]);
    return elapsed(start);
  },4,full?4200000:45000);
  const metrics=result.log.match(/STOP requests=[^\r\n]+/)[0];
  const leases=result.log.match(/SQLITE opened=(\d+) reused=(\d+) closed=(\d+) busy=(\d+)/);
  assert(leases,result.log);
  const [,opened,reused,closed,busy]=leases.map(Number);
  assert.equal(opened,closed);
  assert.equal(busy,0);
  assert(opened<=8&&reused>0);
  assert.equal(opened+reused,requests);
  assert.match(metrics,/\bexpired=0\b/);
  await serve(exe,dir,3,async req=>{
    assert.deepEqual(await req(page),[200,pending]);
    const [status,answer]=await req("/appointments",cancel);
    assert.equal(status,200);
    assert.equal(answer.replayed,false);
    assert.deepEqual(await req(page),[200,cleared]);
  });
  await serve(exe,dir,1,async req=>assert.deepEqual(await req(page),[200,cleared]));
  console.log(JSON.stringify({run:full?"hour":"short",compiler:hash(fs.readFileSync(compiler)),
    server:build.sha256,elapsedMs:result.result,requests,metrics,opened,reused,closed,busy,
    restarts:2,events:3,status:"passed"}));
}
exercise().catch(error=>{console.error(error);process.exitCode=1}).finally(clean);
