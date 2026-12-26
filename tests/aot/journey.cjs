"use strict";
const {area,assert,run,compiler,viewer,hash,fs,read}=require("./workspace.cjs");
const {reset,src,project,file,write,view,clean}=area("journey");
const flags=(id,...extra)=>["--folder",project,"--graph","journey","--case",id,...extra];
const jump=(id,kind)=>view("journey","--case",id,"--step",kind);
try{
  reset();
  const doc=JSON.parse(read(src("journey.json")));
  const current=JSON.parse(read(src("audit.json"))), bad=JSON.parse(read(src("counterexample.json")));
  assert.equal(current.violations,0);assert.equal(bad.violations,59);
  assert.equal(current.pin,bad.pin);assert.notDeepEqual(current.proposal,bad.proposal);
  assert.equal(JSON.parse(run(viewer,["--folder",project,"--dump"])).kind,"journey");
  run(compiler,["run","--tools","tools/journey.eva","--",file("joined.json")]);
  assert.equal(read(file("joined.json")),read(src("journey.json")));
  run(compiler,["trace","--root",project,src("timeline.eva"),"-o",file("local.json")]);
  assert.equal(read(file("local.json")),read(src("trace.json")));
  for(const id of [0,1]){
    const item=view("journey","--case",id);
    assert.equal(item.state,1);assert.equal(item.authority,false);
    const minutes=719+id, yes=!!id;
    const components=jump(id,"components"),trace=jump(id,"debug"),data=jump(id,"data");
    const impact=jump(id,"changes"),graph=jump(id,"calls");
    assert.equal(components.interaction.control,"actions.cancel");
    assert.equal(components.selected.observation.minutes,minutes);
    assert.equal(components.selected.observation.B,id);
    assert.equal(trace.evidence,"recorded");
    assert.equal(trace.step,item.selected.links.debug);
    assert.deepEqual(trace.event.slice(0,3),["eval",minutes+" >= 720",String(yes)]);
    assert(trace.variables.some(([kind,name,value])=>name==="minutes"&&value===String(minutes)));
    assert.equal(data.selected.transaction.committed,yes);
    assert.equal(data.selected.transaction.after.seats.B,id);
    assert.equal(data.selected.transaction.after.events,2+id);
    assert.deepEqual(impact.selected.slice(0,6),[2*minutes+1,yes?"intended":"unchanged",[minutes,true],false,yes,yes]);
    assert.equal(graph.symbol,"free?");assert.deepEqual(graph.source,item.source);
    assert.match(run(viewer,flags(id,"--window-test")),/linked review window passed/);
  }
  for(const f of ["trace.json","data.json","audit.json","components.json","counterexample.json","eva.lock"]){
    const input=read(src(f));write(f,input+" ");
    const stale=view("journey");
    assert.equal(stale.state,3,f);assert.equal(stale.selected,null);
    write(f,input);
  }
  const alter=fn=>{
    const copy=structuredClone(doc);fn(copy.body.records[0]);
    copy.digest=hash(JSON.stringify(copy.body));write("journey.json",copy);
  };
  for(const key of ["debug","changes","data","components"]){
    alter(r=>{r.links[key]=doc.body.records[1].links[key]});
    run(viewer,flags(0,"--step",key,"--dump"),2);
  }
  alter(r=>{r.links.calls="../hidden.eva::run"});assert.equal(view("journey").state,3);
  alter(r=>{r.links.debug=0});assert.equal(view("journey").state,2);
  alter(r=>{r.anchors.data=null});assert.equal(view("journey").state,2);
  write("journey.json",doc);
  write("timeline.eva",read(src("timeline.eva"))+"; updated\n");
  assert.equal(view("journey").state,3);
  assert(!fs.existsSync(src("appointments.db")));
  console.log("Linked review passed: two cases, five destinations, replay anchors, stale sources, no application writes.");
} finally {clean()}
