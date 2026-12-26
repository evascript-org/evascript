"use strict";
// Exercise the desktop through its real Win32 events. The local proxy
// models a committed mutation whose acknowledgment cannot be decoded.
const {area,assert,root,path,run,compiler,hash,fs,read}=require("./workspace.cjs");
const {serve}=require("./loopback.cjs"), {native}=require("./scene-host.cjs");
const http=require("node:http"), {once}=require("node:events");
const execFile=require("node:util").promisify(require("node:child_process").execFile);
const {dir,file,project,reset,src,clean}=area("desktop");
const portable=process.argv[3]==="--portable"?path.resolve(process.argv[4]):null;
const dest=!portable&&process.argv[3]?path.resolve(process.argv[3]):null;
function build(name,target="storage"){
  const exe=file(name+".exe");
  const receipt=JSON.parse(run(compiler,["package","build",src("eva.lock"),"--root",project,
    "--entry",name+".eva","--target",target,"-o",exe]));
  assert.equal(hash(fs.readFileSync(exe)),receipt.sha256);
  if(portable&&name!=="inspect"){
    const names={desktop:"AppointmentDesk",service:"BookingService",previous:"ReadOnlyService",preview:"Preview"};
    const stored=path.join(portable,names[name]+".exe");
    assert.equal(hash(fs.readFileSync(stored)),receipt.sha256,"portable "+name+" differs from the locked source");
    return stored;
  }
  return exe;
}
const frames=log=>native(log).map(f=>JSON.parse(f.copy));
// The live UI uses HTTP. EvaView joins independently collected preview and
// transaction records. Follow its links instead of locating a matching result.
function reviewCases(){
  const records=name=>JSON.parse(read(src(name+".json"))).body.records;
  const states=records("components"),writes=records("data");
  const cases=records("journey").map(({links})=>({
    preview:states[links.components[2]].observation,
    tx:writes[links.data].transaction
  }));
  assert.deepEqual(cases.map(c=>c.preview.minutes),[719,720]);
  return cases;
}
function matchReview(rows,cases){
  for(const [i,{preview,tx}] of cases.entries()){
    const step=i===0?5:7;
    const {synced,service,readOnly,...live}=rows[step];
    assert(synced&&service===2&&!readOnly);
    assert.deepEqual(live,preview,"Preview and HTTP desktop diverged at "+preview.minutes);
    for(const [row,db] of [[rows[step-1],tx.before],[live,tx.after]]){
      assert.deepEqual({A:row.A,B:row.B},db.seats);
      assert.equal(row.events,db.events);
      assert.deepEqual(db.bookings[0].slice(0,3),["R-01",row.slot,row.status]);
    }
    assert.equal(tx.committed,live.reply==="closed");
  }
}
async function supervisor(service,old,desk,info,cases){
  // The supervisor resolves siblings beside its image, independent of cwd.
  const folder=file("demo space Ω"), bin=name=>path.join(folder,name+".exe");
  fs.mkdirSync(folder);
  const launcher=bin("OpenAppointments");
  run(compiler,["build","--host","tools/appointments/host.eva","tools/appointments/open.eva","-o",launcher]);
  if(portable){
    const receipt=JSON.parse(read(path.join(portable,"images.json")));
    assert.equal(receipt.images.length,6);
    assert.equal(receipt.launcher.sha256,hash(fs.readFileSync(launcher)));
    assert.equal(receipt.launcher.sha256,hash(fs.readFileSync(path.join(portable,"OpenAppointments.exe"))));
    for(const [k,source] of [["script","open"],["host","host"]])
      assert.equal(receipt.launcher[k],hash(fs.readFileSync(path.join(root,"tools/appointments",source+".eva"))));
  }
  const open=(mode,name,exit=0)=>frames(run(launcher,["--"+mode,name],exit,{cwd:dir,timeout:25000}));
  open("exercise","absent",1);
  for(const [exe,name] of [[service,"BookingService"],[old,"ReadOnlyService"],[desk,"AppointmentDesk"]])
    fs.copyFileSync(exe,bin(name));
  for(const broken of ["../escape","has/slash","", "x".repeat(33),"aux.","with space"])open("exercise",broken,1);
  open("probe-read-only","missing",1);
  open("probe","missing",1);
  assert(!fs.readdirSync(folder).some(f=>f.startsWith("session-")));
  // Two simultaneous applications own different databases and ephemeral ports.
  await Promise.all(["left-01","right_02"].map(async name=>{
    const result=await execFile(launcher,["--exercise",name],{windowsHide:true,cwd:dir,timeout:25000});
    const rows=frames(result.stdout);
    assert.deepEqual(rows.map(r=>[r.reply,r.events]),[
      ["loaded",0],["booked",1],["replay",1],["moved",2],["fee",2],["fee-required",2],["free",2],["closed",3]
    ]);
    matchReview(rows,cases);
  }));
  for(const name of ["left-01","right_02"]){
    const session=path.join(folder,"session-"+name);
    const snapshot=info(session);
    assert.equal(snapshot.receipts,3);
    assert.deepEqual(snapshot,cases[1].tx.after);
    const db=()=>hash(fs.readFileSync(path.join(session,"appointments.db")));
    const before=db();
    open("exercise",name,1);
    const [fallback]=open("probe-read-only",name);
    assert(fallback.synced&&fallback.readOnly&&fallback.service===1&&fallback.events===3);
    assert.equal(db(),before);
    const [current]=open("probe",name);
    assert.equal(current.status,"cancelled");
    assert.equal(current.events,3);
    assert(current.synced&&!current.readOnly&&current.service===2);
  }
  assert(!fs.existsSync(file("appointments.db")));
}
async function proxy(handler,fn){
  const failures=[];
  const server=http.createServer((req,res)=>Promise.resolve(handler(req,res)).catch(e=>{
    failures.push(e);res.destroy();
  }));
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {await fn(server.address().port);assert.deepEqual(failures,[])}
  finally {server.closeAllConnections();await new Promise(done=>server.close(done))}
}
async function main(){
  reset();
  const desk=build("desktop","windows"), service=build("service"), old=build("previous"), reader=build("inspect");
  const preview=build("preview","windows"), lib=f=>fs.readFileSync(f).toString("latin1").toLowerCase();
  assert(!lib(preview).includes("winhttp.dll"));assert(!lib(desk).includes("winsqlite3.dll"));
  assert(lib(desk).includes("winhttp.dll")&&lib(service).includes("winsqlite3.dll"));
  assert.match(run(compiler,["check","--wasm",src("desktop.eva")],1),/requires a Windows application/);
  const info=(cwd=dir)=>JSON.parse(run(reader,[],0,{cwd}));
  const cases=reviewCases();
  await supervisor(service,old,desk,info,cases);
  const input=(port,keys,mode="--inspect")=>[mode,...keys,"--","--port",port];
  const app=(port,keys=[],mode)=>frames(run(desk,input(port,keys,mode),0,{cwd:dir}));
  const asyncApp=async(port,keys)=>frames((await execFile(desk,input(port,keys).map(String),{windowsHide:true,cwd:dir,timeout:16000})).stdout);
  const picture=(port,name,keys)=>{
    if(!dest)return;
    fs.mkdirSync(dest,{recursive:true});
    run(desk,["--snapshot",path.join(dest,name+".bmp"),...keys,"--","--port",port],0,{cwd:dir});
  };
  for(const p of ["0","01","65536","1/redirect","false"])
    assert.match(run(desk,["--inspect","--","--port",p],1,{cwd:dir}),/Expected --port/);
  // A fresh project starts with exactly one seat in each time slot.
  await serve(service,dir,9+(dest?3:0),async(_,port)=>{
    const rows=app(port,[49,82,50,37,51],"--window-test");
    assert.deepEqual(rows.map(r=>[r.reply,r.events,r.A,r.B]),[
      ["loaded",0,1,1],["booked",1,0,1],["replay",1,0,1],["moved",2,1,0],
      ["fee",2,1,0],["fee-required",2,1,0]]);
    assert(rows.every(r=>r.synced&&!r.readOnly&&r.service===2));
    assert.equal(rows.at(-1).minutes,719);
    picture(port,"blocked",["Left","3"]);
  });
  const moved=info();
  assert.deepEqual(moved,cases[0].tx.after);
  assert.deepEqual(moved,{seats:{A:1,B:0},bookings:[["R-01","B","confirmed",2]],events:2,receipts:2,version:2});
  await serve(old,dir,3+(dest?1:0),async(req,port)=>{
    const rows=app(port,["1","2","3","r","Escape"]);
    for(const row of rows){
      assert(row.readOnly&&row.synced);assert.equal(row.service,1);assert.equal(row.reply,"fallback");
      assert.equal(row.events,2);assert.equal(row.status,"confirmed");assert.equal(row.B,0);
    }
    assert.equal((await req("/appointments",{key:"no-write"}))[0],404);
    picture(port,"fallback",[]);
  });
  assert.deepEqual(info(),moved);
  await serve(service,dir,5+(dest?1:0),async(_,port)=>{
    const rows=app(port,["3","r"]);
    assert.deepEqual(rows.map(r=>[r.reply,r.status,r.events,r.B]),[
      ["loaded","confirmed",2,0],["closed","cancelled",3,1],["replay","cancelled",3,1]]);
    picture(port,"restarted",[]);
  });
  const closed=info();
  assert.deepEqual(closed,cases[1].tx.after);
  assert.deepEqual(closed,{seats:{A:1,B:1},bookings:[["R-01","B","cancelled",3]],events:3,receipts:3,version:2});
  await serve(old,dir,1,async(_,port)=>{
    const r=app(port)[0];assert(r.readOnly);assert.equal(r.status,"cancelled");assert.equal(r.B,1);
  });
  assert.deepEqual(info(),closed);
  const lost=file("lost reply");fs.mkdirSync(lost);
  const sent=[];
  await serve(service,lost,5,async req=>{
    await proxy(async(incoming,res)=>{
      let body="";for await(const chunk of incoming)body+=chunk;
      const data=body?JSON.parse(body):undefined;
      if(data)sent.push(data);
      const [status,value]=await req(incoming.url,data,incoming.method);
      res.writeHead(status,{"Content-Type":"application/json","Connection":"close"});
      res.end(data&&sent.length===1?"{":JSON.stringify(value));
    },async port=>{
      const rows=await asyncApp(port,["1","r"]);
      assert.deepEqual(rows.map(r=>[r.reply,r.synced,r.status]),[
        ["loaded",true,"empty"],["stale",false,"unknown"],["replay",true,"confirmed"]]);
      assert.equal(rows.at(-1).events,1);
    });
  });
  assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);assert.equal(info(lost).receipts,1);
  let posts=0;
  await proxy((req,res)=>{
    if(req.method==="POST")posts++;
    res.writeHead(200,{"Content-Type":"application/json"});
    res.end(JSON.stringify({schema:"appointments.workspace/v1",id:"R-01",service:2,readOnly:false,
      record:null,seats:{A:2,B:1},events:0}));
  },async port=>{
    const rows=await asyncApp(port,["1","2","3","r"]);
    assert(rows.every(r=>!r.synced&&r.reply==="remoteError"));assert.equal(posts,0);
  });
  const cli=file("cli.eva");
  fs.writeFileSync(cli,'(import "std/cli" :as cli)\n(print (json [(cli/arguments) (cli/options)]))\n');
  assert.deepEqual(JSON.parse(run(compiler,["run",cli,"--","first","--","space Ω",""])),
    [["first","--","space Ω",""],["space Ω",""]]);
  console.log("Desktop passed: two simultaneous native sessions, Win32 booking, retry, move, 719/720 matched EvaView and disk, restart, read-only rollback, lost acknowledgment, invalid snapshot.");
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(clean);
