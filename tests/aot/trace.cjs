"use strict";
// Exercise the released interfaces, including a project the debugger has never
// seen. No project-specific replay logic belongs in the viewer.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const {spawnSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const assert = require("node:assert/strict");
const eva = path.resolve(process.argv[2] || "eva.exe");
const viewer = path.resolve(process.argv[3] || "EvaView.exe");
const cwd = path.resolve(__dirname, "../..");
const parent = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(parent, "eva-replay-"));
const project = path.join(tmp, "new project Ω");
const directory = name => fs.mkdirSync(name, {recursive:true});
const file = name => path.join(project, name);
let runs = 0;
function run(app,args,code=0) {
  const p = spawnSync(app, args.map(String), {encoding:"utf8", cwd, windowsHide:true, timeout:30000, maxBuffer:4<<20});
  if (p.error) throw p.error;
  runs++;
  const output = (p.stdout+p.stderr).replaceAll("\r","");
  assert.equal(p.status,code,args.join(" ")+"\n"+output.slice(0,400));
  return output;
}
const flags = (dir,...args) => ["--folder",dir,"--graph","debug",...args];
const debug = (dir,...args) => JSON.parse(run(viewer,flags(dir,...args,"--dump")));
const dump = (...args) => debug(project,...args);
function wasm(p) {
  let text="";
  const m=new WebAssembly.Module(fs.readFileSync(p));
  const app=new WebAssembly.Instance(m,{eva:{
    write(addr,n){text+=Buffer.from(app.exports.memory.buffer,addr,n).toString();return n},
    stop(status){throw Error("WASM exit "+status+" "+text)}
  }});
  assert.equal(app.exports.main(),0);
  return text.replaceAll("\r","");
}
const hash = p => createHash("sha256").update(fs.readFileSync(p)).digest("hex");
const read = p => JSON.parse(fs.readFileSync(p,"utf8"));
function verifySteps(data,files) {
  const stack=[];
  for (const [op,name,text,[path,line],depth,refs] of data.steps) {
    if (op==="call") stack.push(name);
    assert.equal(depth,stack.length);
    if (op==="return" || op==="tail") assert.equal(name,stack.pop());
    assert.ok(files.get(path)?.[line-1]?.trim(),"invalid source link "+path+" "+line);
    assert.equal(typeof text,"string");
    assert.deepEqual([...new Set(refs)],refs);
  }
  if(!data.truncated) assert.equal(stack.length,0);
}
try {
  const sample="tests/aot/trace.eva", web=path.join(tmp,"trace.wasm");
  const output=run(eva,["run",sample]);
  assert.equal(output,"once\nTrace passed\n");
  run(eva,["build","--wasm",sample,"-o",web]);
  assert.equal(wasm(web),output);
  const booking=path.join(cwd,"examples/booking");
  const entry=path.join(booking,"main.eva");
  const live=(script,args=[],code=0,extra=[])=>run(eva,["debug","--window-test",...args,script,"--",...extra],code);
  const ordinary=run(eva,["run",entry]);
  // The hidden desktop window uses the same control targets as an
  // interactive session, including returning to the same comparison.
  assert.equal(live(entry),ordinary);
  assert.equal(live(entry,["--at","policy.eva:15"]),ordinary);
  assert.equal(live(entry,["--at","policy.eva:9"]),ordinary);
  // The negative-minutes error is never reached by the three live inputs.
  assert.equal(live(entry,["--at","policy.eva:13"]),ordinary);
  for(const point of ["policy.eva:0","policy.eva:1a","missing.eva:1","../policy.eva:3","policy.eva:700"]) {
    assert.match(live(entry,["--at",point],1),/line/i);
  }
  assert.match(run(eva,["debug","--window-test",entry,"--tools"],1),/Unexpected debug/);
  const r=read(path.join(booking,"fields.json")), lines=new Map();
  for(const s of r.sources) lines.set(s.path,fs.readFileSync(path.join(booking,s.path),"utf8").split("\n"));
  assert.doesNotMatch(lines.get("policy.eva").join("\n"),/observe-field|\btrace\b|\bexplain\b/);
  let total=0;
  for(const [index,c] of r.cases.entries()) {
    const {steps}=c.run;
    verifySteps(c.run,lines);
    total+=steps.length;
    assert.equal(c.run.truncated,false);
    assert.equal(steps[0][1],"cancel");
    assert.equal(steps.at(-1)[0],"return");
    const end=debug(booking,"--case",index+1,"--step",steps.length);
    assert.equal(end.evidence,"recorded");
    assert.deepEqual(end.event,steps.at(-1));
    assert.equal(end.next,null);
    assert.deepEqual(end.stack,["cancel","main"]);
    const options=steps.filter(e=>e[0]==="branch"&&e[1]==="Option");
    const calls=steps.filter(e=>e[0]==="call").map(e=>e[1]);
    if(c.run.value.ok) {
      assert.deepEqual(calls,["cancel","decide","window"]);
      assert.deepEqual(steps.find(e=>e[0]==="write"&&e[1]==="Quote.free")[5],["Booking.minutes","Booking.member"]);
      assert.deepEqual(steps.find(e=>e[0]==="write"&&e[1]==="Quote.threshold")[5],["Booking.member"]);
      assert.equal(options[0][2],c.input.note?"Some":"None");
      const pos=steps.findIndex(e=>e[0]==="let"&&e[1]==="free")+1;
      const state=debug(booking,"--case",index+1,"--step",pos);
      assert.equal(state.event[2],String(c.run.value.value.free));
      assert.equal(state.variables[0][1],"free");
      assert.deepEqual(state.stack,["decide","cancel","main"]);
      assert.equal(state.variables.some(v=>v[1]==="text"),false);
      assert.deepEqual(state.previous[5],["Booking.minutes","Booking.member"]);
      assert.equal(state.previous[1],c.input.minutes+" >= "+c.run.value.value.threshold);
    } else {
      assert.equal(steps.some(e=>e[0]==="write"),false);
      if(c.run.value.error.record) {
        assert.deepEqual(calls,["cancel"]);
        assert.deepEqual(steps.map(e=>e[0]),["call","arg","reject","branch","return"]);
        assert.equal(steps[3][2],"Err");
      } else assert.deepEqual(calls,["cancel","decide"]);
    }
  }
  const pair=debug(booking,"--case",2,"--compare",1,"--step",24);
  assert.equal(pair.aligned,true);
  assert.deepEqual(pair.changes,[["free","false","true",24],["minutes","719","720",11]]);
  assert.equal(pair.reference[2],"false");
  assert.equal(pair.nextBranch,26);
  assert.equal(debug(booking,"--case",2,"--step",17).over,22);
  assert.equal(debug(booking,"--case",2,"--step",16).over,22);
  assert.equal(debug(booking,"--case",2,"--step",31).field,8);
  assert.equal(debug(booking,"--case",2,"--step",34).variables.some(v=>v[1]==="free"),false);
  const rejected=debug(booking,"--page","failures","--case",7,"--step",3,"--compare",2);
  assert.equal(rejected.split,3);
  assert.equal(rejected.aligned,false);
  assert.deepEqual(rejected.changes,[]);
  assert.equal(rejected.field,3);
  assert.equal(rejected.event[2],"Err(:type)");
  assert.deepEqual(rejected.visible,[5,6,7,8,9,10,11,13]);
  assert.equal(debug(booking,"--case",10,"--compare",2,"--step",14).aligned,false);
  for(const a of [["--step",0],["--case",7,"--step",6],["--compare",14],["--step","x"],
                  ["--case",2,"--page","failures"],["--field","Quote.free"]])
    run(viewer,flags(booking,...a,"--dump"),2);
  for (const [id,step] of [[2,24],[7,3],[10,13],[12,26]]) {
    const png=path.join(tmp,id+".png");
    run(viewer,flags(booking,"--case",id,"--step",step,"--compare",1,"--snapshot",png));
    assert.equal(fs.readFileSync(png).subarray(1,4).toString(),"PNG");
    assert.match(run(viewer,flags(booking,"--case",id,"--step",step,"--window-test")),/debug window passed/);
  }

  // A new, multi-directory ordinary script. There are no debug forms.
  directory(file("app"));
  const src=file("app/main.eva"), helper=file("math.eva"), capture=file("trace.json");
  const program=[
    '(import "../math.eva" :as math)',
    '(fn probe [a]',
    '  (let [x (math/inc a)]',
    '    (let [x (+ 1 x)] (print x))',
    '    (if (> x 1) (print x) (fail "never"))))',
    '(probe 3)'
  ].join("\n");
  fs.writeFileSync(src,program); fs.writeFileSync(helper,"(fn inc [n] (+ n 1))\n(export inc)\n");
  assert.equal(dump().evidence,"missing");
  const record=["trace","--root",project,src,"-o",capture];
  assert.match(run(eva,["trace",src,"-o",capture],1),/outside --root/);
  assert.equal(fs.existsSync(capture),false);
  assert.equal(run(eva,record),run(eva,["run",src]));
  const saved=read(capture), digest=hash(capture);
  assert.equal(live(src,["--root",project,"--at","math.eva:1"]),"5\n4\n");
  assert.equal(hash(capture),digest);
  assert.equal(saved.schema,"evascript.trace/v1");
  assert.equal(saved.truncated,false);
  assert.deepEqual(saved.sources.map(e=>e.path),["app/main.eva","math.eva"]);
  for(const item of saved.sources) assert.equal(item.sha256,hash(file(item.path)));
  assert.equal(JSON.stringify(saved).includes(tmp),false);
  verifySteps(saved,new Map([["app/main.eva",program.split("\n")],["math.eva",["inc"]]]));
  const shadow=saved.steps.findIndex(e=>e[0]==="let"&&e[1]==="x"&&e[2]==="5")+1;
  assert.deepEqual(dump("--step",shadow).variables[0],["let","x","5",shadow,"4"]);
  assert.deepEqual(dump("--step",shadow+2).variables.map(e=>e[2]),["4","3"]);
  assert.match(run(viewer,flags(project,"--step",shadow,"--window-test")),/debug window passed/);
  assert.equal(hash(capture),digest);
  assert.match(run(eva,record,1),/path exists/);
  assert.equal(hash(capture),digest);
  fs.writeFileSync(src,program.replace("probe 3","probe 5"));
  assert.equal(dump().evidence,"stale");
  fs.writeFileSync(src,program);
  function invalid(fn,reason="invalid") {
    const d=structuredClone(saved); fn(d); fs.writeFileSync(capture,JSON.stringify(d));
    const v=dump();
    assert.equal(v.evidence,reason);
    assert.equal(v.event,null);
    assert.deepEqual(v.variables,[]);
    assert.equal(v.count,0);
  }
  invalid(d=>d.steps[0][3][0]="../math.eva");
  invalid(d=>d.steps[0][3][1]=100);
  invalid(d=>d.steps[1][4]=21);
  invalid(d=>d.steps[0][0]="unknown");
  invalid(d=>d.steps.find(e=>e[0]==="return")[1]="wrong");
  invalid(d=>d.steps.find(e=>e[0]==="scope")[2]="100");
  invalid(d=>d.steps.find(e=>e[0]==="branch")[2]="maybe");
  invalid(d=>d.steps.pop());
  invalid(d=>d.sources.pop());
  invalid(d=>d.sources[0]=d.sources[1],"stale");
  fs.writeFileSync(capture," ".repeat(262145));
  assert.equal(dump().evidence,"limit");
  fs.writeFileSync(capture,"{");
  assert.equal(dump().evidence,"invalid");

  // The real calculator reducer can be traced without a GUI or a second
  // implementation of arithmetic in the viewer.
  const calc=path.join(tmp,"keys"), keys=path.join(calc,"keys.eva");
  directory(calc);
  for(const name of ["number.eva","zh-CN.eva","model.eva","arithmetic.eva"])
    fs.copyFileSync(path.join(cwd,"examples/calculator",name),path.join(calc,name));
  fs.writeFileSync(keys,'(import "./model.eva" :as m)\n(print (get (reduce m/press m/initial ["2" "+" "3" "="]) :display))\n');
  const keysLog=path.join(calc,"trace.json");
  assert.equal(run(eva,["run",keys]),"5\n");
  assert.equal(run(eva,["trace",keys,"-o",keysLog]),"5\n");
  const keyTrace=read(keysLog);
  assert.equal(keyTrace.truncated,false);
  assert.deepEqual(keyTrace.steps.filter(e=>e[0]==="arg"&&e[1]==="key"&&e[4]===1).map(e=>e[2]),
    ["2","+","3","="].map(k=>JSON.stringify(k)));
  assert.equal(debug(calc,"--step",keyTrace.steps.length).event[0],"end");
  assert.equal(live(keys),"5\n");

  const simple=file("main.eva");
  function fixture(content,code=0,args=[]) {
    fs.writeFileSync(simple,content);
    fs.unlinkSync(capture);
    const out=run(eva,["trace",simple,"-o",capture,"--",...args],code);
    return {out,wire:read(capture)};
  }
  const cap=fixture("(fn loop [i] (if (= i 0) 42 (loop (- i 1)))) (print (loop 10000))");
  assert.equal(cap.out,"42\n");
  assert.equal(cap.wire.truncated,true);
  assert.equal(cap.wire.steps.length,2048);
  assert.equal(dump("--step",2048).truncated,true);
  assert.equal(live(simple),"42\n");
  const err=fixture('(fn stop [n]\n  (let [fee (* 2 n)]\n    (fail "example failure")))\n(stop 3)',1);
  assert.equal(err.out,"EvaScript: example failure\n");
  assert.equal(JSON.stringify(err.wire).includes("example failure"),false);
  const final=dump("--step",err.wire.steps.length);
  assert.equal(final.event[0],"error");
  assert.deepEqual(final.event[3],["main.eva",3]);
  assert.equal(final.variables[0][2],"6");
  assert.equal(live(simple,[],1),err.out);
  assert.equal(live(simple,["--at","main.eva:4"],1),err.out);
  const secret=fixture('(fn show [apiToken] (let [alias apiToken] alias))\n(show "synthetic-marker")');
  assert.equal(JSON.stringify(secret.wire).includes("synthetic-marker"),false);
  const argv=fixture('(print (count (args)))',0,["a b","Ω"]);
  assert.equal(argv.out,"2\n");
  assert.equal(live(simple,[],0,["a b","Ω"]),argv.out);
  const renamed=fixture('(fn trace [v] (* v v)) (print (trace 7))');
  assert.equal(renamed.out,"49\n");
  const early=fixture('(fn choose [s] (match s :on (print 1) :off (print 2) _ (print 3))) (choose :other)');
  assert.deepEqual(early.wire.steps.filter(e=>e[0]==="match").map(e=>e[2]),["false","false","true"]);
  assert.equal(early.out,"3\n");
  const self=fixture('(fn example [n] (let [v n] (if (> n 0) (example (- n 1)) v))) (example 4)');
  assert.equal(self.wire.steps.filter(e=>e[0]==="tail").length,4);
  assert.equal(dump().evidence,"recorded");
  fs.writeFileSync(simple,'(read-text "not-allowed")');
  fs.unlinkSync(capture);
  assert.match(run(eva,["trace",simple,"-o",capture],1),/requires.*--tools/);
  assert.match(live(simple,[],1),/requires.*--tools/);
  assert.equal(fs.existsSync(capture),false);
  fs.writeFileSync(simple,'(import "std/parallel" :as par)\n(print (par/map 2 (lambda [x] x) [1]))');
  assert.match(run(eva,["trace",simple,"-o",capture],1),/single-threaded/);
  assert.equal(fs.existsSync(capture),false);
  fs.writeFileSync(simple,'(trace 1 2)');
  assert.match(run(eva,["check",simple],1),/argument|arity|Expected/i);
  console.log("Replay passed: "+total+" booking events, 13 cases, cross-project captures, scope, limits, faults and live native controls ("+runs+" invocations)");
} finally {
  if(path.dirname(tmp)===parent && path.basename(tmp).startsWith("eva-replay-"))
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
}
