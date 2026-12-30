"use strict";
const {area, assert, compiler, copyFixture, fs, hash, path, read, root, run} = require("../workspace.cjs");
const {pathToFileURL} = require("node:url");
const device = require("../evolution-android/device.cjs");
const shared = path.resolve(__dirname, "../evolution-android");
const marker = "EVASCRIPT_TEST_LEGACY_ONLY";
const transportLimit = 4096; // receiver.c and device.cjs, before hex encoding
const effects = n => [{id:"evt-"+n,value:n}];
const put = (dir,name,data) => fs.writeFileSync(path.join(dir,name),data,{flag:"wx"});
const get = (dir,name) => fs.readFileSync(path.join(dir,name));
const copy = (dir,name,base=__dirname) => copyFixture(path.join(base,name),path.join(dir,name));
function folder(parent,name) {
  const dir = path.join(parent,name);
  fs.mkdirSync(dir);
  return dir;
}
function sources() {
  const files = ["contract.json","legacy.eva","send.eva","zero.eva","handoff.eva","receive.eva","run.cjs",
    "../workspace.cjs","../evolution-android/device.cjs","../evolution-android/receiver.c",
    "../evolution-android/meter.eva","../../../runtime/eva-library.mjs","../../../runtime/eva_library.h"];
  return Object.fromEntries(files.map(name=>[path.basename(name),hash(get(__dirname,name))]));
}

// The two names are slots in the existing device harness. Both are receivers.
function variants(other) {
  const spec = read(path.join(__dirname,"contract.json"));
  const a = JSON.parse(spec);
  assert.equal(a.schema,"evascript.synthesis/v1");
  assert.equal(a.mode,"actions");
  assert.equal(a.budget,50000);
  assert.equal(a.cases.length,12);
  for (const row of a.cases) assert.deepEqual(Object.keys(row[4][0]),["id","value"]);
  const b = structuredClone(a);
  for (const row of b.cases) {
    if (row[1] !== 2) continue;
    const n = row[0]+other;
    row.splice(2,3,n,n,effects(n));
  }
  return [["relay",spec,2],["sink",JSON.stringify(b),other]];
}

// Execute the actual old implementation on Windows, including the held-out
// states. Never send this program, its traces, or the training set to a target.
function prepare(base,app,spec,delta) {
  const dir = folder(base,app+"-sender"), contract = JSON.parse(spec);
  put(dir,"contract.json",spec);
  copy(dir,"legacy.eva");
  copy(dir,"meter.eva",shared);
  put(dir,"check.eva",`(import "./legacy.eva" :as old)
(fn probe [row]
  (let [s (first row) x (get row 1) r (old/step (old/initial s) x)]
    [s x (old/view (get r :state)) (get r :reply) (get r :effects)]))
(print (json [(map probe (old/rows (read-text "contract.json"))) (map probe [[0 1] [1 2] [1 0]])
              (old/step (old/initial 1) 9)]))
`);
  const audit = JSON.parse(run(compiler,["run","--tools","check.eva","--",delta],0,{cwd:dir}));
  const row = (s,x,n) => [s,x,n,n,effects(n)];
  assert.deepEqual(audit,[contract.cases,[row(0,1,1),row(1,2,1+delta),row(1,0,1)],null]);
  for (const x of [0,1,2]) {
    const samples = contract.cases.filter(r=>r[1]===x).map(r=>r[0]);
    assert.equal(new Set(samples).size,4);
    assert(samples.every(n=>n>7),"Keep the live trace out of training");
  }
  assert(!contract.cases.some(r=>r[1]===9));
  return {app,dir,spec,delta,proof:{action2:delta,contract:hash(spec),legacy:hash(JSON.stringify(audit))}};
}

function fitContract(base,{app,spec,proof}) {
  const isolated = folder(base,app+"-contract");
  put(isolated,"contract.json",spec);
  try {
    proof.fit = JSON.parse(run(compiler,["synth","contract.json","-o","generated.eva"],0,{cwd:isolated}));
  } catch (error) {
    if (/Expected \.eva source synth/.test(error.message))
      throw new Error("This compiler lacks 'eva synth'. Use --prepare for the legacy checks only.");
    throw error;
  }
  const generated = get(isolated,"generated.eva");
  const fit = proof.fit;
  assert.equal(fit.schema,"evascript.synthesis-result/v1");
  assert.deepEqual([fit.status,fit.mode,fit.cases,fit.branches,fit.bytes],["ready","actions",12,3,generated.length]);
  assert(Number.isSafeInteger(fit.examined) && fit.examined>0 && fit.examined<=50000);
  return generated;
}

// Keep all values and actions fixed. Object equality alone would miss a
// reversed notification layout and an incorrectly shared program identity.
function checkOrder(base,spec,generated) {
  const reversed = JSON.parse(spec);
  for (const row of reversed.cases) {
    const [{id,value}] = row[4];
    row[4] = [{value,id}];
  }
  const other = fitContract(base,{app:"reversed",spec:JSON.stringify(reversed),proof:{}});
  assert.notDeepEqual(other,generated);
  const dir = folder(base,"event-order");
  put(dir,"first.eva",generated);
  put(dir,"second.eva",other);
  put(dir,"probe.eva",`(import "./first.eva" :as a)
(import "./second.eva" :as b)
(print (json [(a/step 1 2) (b/step 1 2)
              (a/accepts? (b/wrap 1)) (b/accepts? (a/wrap 1))
              (a/advance (b/wrap 1) 2) (b/advance (a/wrap 1) 2)]))
`);
  const [a,b,...cross] = JSON.parse(run(compiler,["run","probe.eva"],0,{cwd:dir}));
  assert.deepEqual(a,{state:3,reply:3,effects:effects(3)});
  assert.deepEqual(a,b);
  const keys = [a,b].map(step=>Object.keys(step.effects[0]));
  assert.deepEqual(keys,[["id","value"],["value","id"]]);
  assert.deepEqual(cross,[false,false,null,null]);
  return {generated:hash(other),keys,cross};
}

function zeroSender(base,app,delta) {
  const dir = folder(base,app+"-sender");
  copy(dir,"legacy.eva");
  copy(dir,"meter.eva",shared);
  return {app,dir,delta,zero:true,proof:{action2:delta,provided:0,depth:3,collisionAt:12/delta}};
}

function emit(base,item) {
  const {dir,delta,proof,zero} = item;
  const expected = zero ? null : fitContract(base,item);
  const entry = zero ? "zero.eva" : "send.eva";
  copy(dir,entry);
  copy(dir,"handoff.eva");
  run(compiler,["build","--windows","--tools",entry,"-o","send.exe"],0,{cwd:dir});
  // The zero-sample process starts in an empty directory with just one
  // numeric argument for the old implementation. It gets no training file.
  const cwd = zero ? folder(dir,"empty") : dir;
  const output = run(path.join(dir,"send.exe"),[delta],0,{cwd});
  proof.sender = readLog(output);
  const {receipt,effects:sent} = proof.sender;
  assert.deepEqual(receipt.slice(0,-1),[1,"v1",1,[],"ready","committed",[],"v2",2,[]]);
  assert.deepEqual(sent,zero ? [...effects(1),...effects(13)] : effects(1));
  const generated = get(cwd,"live.eva");
  const text = generated.toString("utf8");
  assert(text.trim() && !text.includes(marker) && !text.includes(base));
  assert(!/\(\s*import\s+"(?!std\/)|"std\/synthesis"|contract\.json/.test(text),
    "Generated source must stand alone without the sender, training files or solver");
  const search = receipt.at(-1);
  if (zero) {
    assert.deepEqual(fs.readdirSync(cwd).sort(),["live.eva","live.evs","old.evs"]);
    assert(search.rounds>1 && search.rounds<=32);
    assert.equal(search.examples,search.rounds);
    assert.equal(search.refinements.length,search.rounds-1);
    assert(search.examined>14 && search.examined<=500 && search.searched>0 && search.searched<=50000);
    assert.deepEqual(search.refinements[0].history,[2]);
    assert(search.refinements.some(w=>w.history.length>1));
    for (const w of search.refinements) {
      assert(w.side==="candidate" && w.candidate==="v2" && w.history.length<=3);
      assert(w.history.every(action=>action===1 || action===2));
    }
  } else {
    assert.deepEqual(search,{examples:12,rounds:1,refinements:[],searched:proof.fit.examined,examined:2+4+8});
    assert.deepEqual(generated,expected,"CLI and committed program disagree");
  }
  item.old = get(cwd,"old.evs");
  item.live = get(cwd,"live.evs");
  assert(item.old.includes(marker) && !item.live.includes(marker));
  proof.generated = hash(generated);
  proof.old = hash(item.old);
  proof.live = hash(item.live);
  proof.oldBytes = item.old.length;
  proof.liveBytes = item.live.length;
  return generated;
}

function build(base,item,generated) {
  const dir = folder(base,item.app+"-receiver");
  put(dir,"generated.eva",generated);
  copy(dir,"receive.eva");
  const entry = '(import "./receive.eva" :as receiver)\n';
  const request = item.zero ? "receiver/unseeded" : "receiver/request";
  put(dir,"cli.eva",entry+`(fn emit [e] (print "effect" (json e)))
(write-bytes "output.evs" (${request} (first (args)) (read-bytes "input.evs") emit))
`);
  put(dir,"lib.eva",entry+`(import "std/extension" :as host)
(fn emit [e] (host/call "effect" (json e)))
(fn handle [method data] (${request} method data emit))
handle
`);
  assert.deepEqual(fs.readdirSync(dir).sort(),["cli.eva","generated.eva","lib.eva","receive.eva"]);
  const compile = (...args) => run(compiler,["build",...args],0,{cwd:dir});
  compile("--windows","--tools","cli.eva","-o","receive.exe");
  compile("--wasm","--library","lib.eva","-o","receive.wasm");
  compile("--android","--library","lib.eva","-o","native");
  const out = folder(base,item.app);
  for (const file of ["eva_library.c","eva_library.h"]) copy(out,file,path.join(dir,"native"));
  assert.deepEqual(get(out,"eva_library.h"),get(root,"runtime/eva_library.h"));
  const wasm = get(dir,"receive.wasm"), c = get(out,"eva_library.c");
  // AOT string literals are bytes in a decimal C initializer. A plain text
  // search alone would miss even a positive control in the generated source.
  const table = c.toString("utf8").replace(/\s+/g,"");
  const contains = s => c.includes(s) || table.includes(Buffer.from(s).join(","));
  const control = "Unknown transport method";
  assert(wasm.includes(control) && contains(control));
  assert(!wasm.includes(marker) && !contains(marker) && !contains(base) && !wasm.includes(base));
  item.module = new WebAssembly.Module(wasm);
  item.proof.wasm = hash(wasm);
  item.proof.aot = hash(c);
  item.windows = (method,input) => {
    const cwd = fs.mkdtempSync(path.join(dir,"call-"));
    put(cwd,"input.evs",input);
    const log = run(path.join(dir,"receive.exe"),[method],0,{cwd});
    return {log,frame:get(cwd,"output.evs")};
  };
}

function readLog(log) {
  const lines = log.trim().split(/\r?\n/);
  const actual = JSON.parse(lines.pop());
  const delivered = lines.map(line=>{
    assert(line.startsWith("effect "));
    const event = JSON.parse(line.slice(7));
    assert.deepEqual(Object.keys(event),["id","value"]);
    return event;
  });
  return {receipt:actual,effects:delivered};
}

// Use the actual Wasm intermediate frame at the Android boundary. Compare
// replies, host invocations and byte-identical checkpoints with fresh PE runs.
function trace(items,call,fromWasm) {
  const routes = {}, rows = [], frames = [];
  for (const item of items) {
    const {app,old,live,delta} = item, n = 1+delta;
    function test(method,frame,receipt,events=[]) {
      const r = call(app,method,frame);
      const observed = readLog(r.log);
      assert.deepEqual(observed,{receipt,effects:events});
      if (receipt[0]==="invalid") assert.equal(r.frame.length,0);
      else assert(r.frame.subarray(0,4).equals(Buffer.from("EVS1")) && !r.frame.includes(marker));
      rows.push({app,method,input:hash(frame),...observed,output:hash(r.frame),bytes:r.frame.length});
      frames.push(r.frame);
      return r.frame;
    }
    const retry = (frame,value) => test("retry",frame,["invalid","duplicate-effect","evt-"+value,true,[]]);
    const missing = frame => test("missing",frame,["invalid","invalid-step",null,true,[]]);
    test("next",old,["invalid","version",[]]);
    test("next",items.find(v=>v!==item).live,["invalid","state",[]]);
    if (item.zero) test("retry",live,["invalid","invalid-step",null,true,[]]);
    else retry(live,1);
    missing(live);
    routes[app] = test("route",live,["resumed",2,[],n,"v2",3,[]],effects(n));
    const middle = fromWasm ? fromWasm[app] : routes[app];
    assert.deepEqual(middle,routes[app]);
    if (item.zero) {
      // No synthetic retry action. Let fresh processes move beyond depth 3.
      // On the ordinary step reaching 13 the original notification must win.
      const stop = item.proof.collisionAt;
      assert(Number.isInteger(stop) && stop>item.proof.depth);
      let current = middle;
      for (let i=2; i<stop; ++i) {
        const value = 1+i*delta;
        current = test("route",current,["resumed",i+1,[],value,"v2",i+2,[]],effects(value));
      }
      test("route",current,["invalid","duplicate-effect","evt-13",true,[]]);
      continue;
    }
    retry(middle,n);
    missing(middle);
    const end = test("next",middle,["resumed",3,[],n+1,"v2",4,[]],effects(n+1));
    retry(end,n+1);
  }
  return {rows,routes,frames};
}

// Build two isolated programs per suite. Finish every offline check before
// allowing the optional device helper to contact the specified emulator.
function exercise(base,items,openLibrary,report) {
  for (const item of items) {
    const generated = emit(base,item);
    if (!item.zero && item===items[0]) report.eventOrder = checkOrder(base,item.spec,generated);
    build(base,item,generated);
  }
  const [a,b] = items;
  assert.deepEqual(a.old,b.old);
  assert.notDeepEqual(a.live,b.live);
  if (!a.zero) assert.notEqual(a.proof.contract,b.proof.contract);
  for (const key of ["generated","wasm","aot"]) assert.notEqual(a.proof[key],b.proof[key]);
  const byName = Object.fromEntries(items.map(t=>[t.app,t]));
  const reference = trace(items,(app,...input)=>byName[app].windows(...input));
  const snapshots = [...items.flatMap(x=>[x.old,x.live]),...reference.frames.filter(b=>b.length)];
  for (const bytes of snapshots) {
    assert.equal(bytes.toString("ascii",0,4),"EVS1");
    assert.equal(bytes.readUInt32LE(4)+16,bytes.length);
  }
  report.maxFrameBytes = Math.max(...snapshots.map(b=>b.length));
  assert(report.maxFrameBytes<=transportLimit,"EVS1 exceeds the Android test receiver buffer");
  const wasm = trace(items,(app,method,input)=>{
    const lines = [], log = [];
    const vm = openLibrary(byName[app].module,{
      write:bytes=>log.push(Buffer.from(bytes)),
      invoke(key,data) { assert.equal(key,"effect"); lines.push("effect "+data); return ""; }
    });
    const frame = Buffer.from(vm.call(method,input));
    return {frame,log:[...lines,Buffer.concat(log).toString()].join("\n")};
  });
  assert.deepEqual(wasm,reference);
  report.rows = reference.rows;
  report.windows = hash(JSON.stringify(reference.rows));
  report.wasm = hash(JSON.stringify(wasm.rows));
  return async options=>{
    copy(base,"receiver.c",shared);
    report.android = await device.verify(base,options,call=>{
      const native = trace(items,call,wasm.routes);
      assert.deepEqual(native,reference);
      return hash(JSON.stringify(native.rows));
    },run);
  };
}

async function main() {
  const args = process.argv.slice(3);
  const other = args[0]==="--other" ? Number(args.splice(0,2)[1]) : 1;
  const preflight = args.length===1 && args[0]==="--prepare";
  assert(process.argv[2] && [1,3].includes(other) && (preflight || !args.length ||
    (args.length===5 && args[0]==="--android")),
    "run.cjs <eva.exe> [--other 1|3] [--prepare | --android SDK NDK emulator-PORT ADB_PORT]");
  const signature = hash(fs.readFileSync(compiler)), inputs = sources(), work = area("synthesis-android");
  const base = work.dir, owner = fs.lstatSync(base,{bigint:true});
  try {
    const items = variants(other).map(v=>prepare(base,...v));
    const report = {schema:"evascript.synthesis-android/v1",compiler:signature,sources:inputs,
      variants:items.map(t=>t.proof),stage:"prepared",android:{executed:false}};
    if (preflight) return report;
    const {openLibrary} = await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
    const seededDevice = exercise(base,items,openLibrary,report);
    const zeroBase = folder(base,"zero");
    const zeroItems = items.map(t=>zeroSender(zeroBase,t.app,t.delta));
    report.zero = {variants:zeroItems.map(t=>t.proof),android:{executed:false}};
    const zeroDevice = exercise(zeroBase,zeroItems,openLibrary,report.zero);
    report.stage = "synthesized";
    if (args.length) {
      await seededDevice(args.slice(1));
      await zeroDevice(args.slice(1));
      for (const key of ["api","abi","release","pageBytes","airplaneMode"])
        assert.equal(report.android[key],report.zero.android[key]);
    }
    return report;
  } finally {
    const live = fs.lstatSync(base,{bigint:true});
    assert(!live.isSymbolicLink() && live.dev===owner.dev && live.ino===owner.ino);
    assert.equal(fs.realpathSync(base),base);
    work.clean();
    assert.equal(hash(fs.readFileSync(compiler)),signature,"Compiler changed during test");
    assert.deepEqual(sources(),inputs,"Inputs changed during test");
  }
}
main().then(report=>console.log(JSON.stringify(report))).catch(error=>{
  console.error(error.message);
  process.exitCode = 1;
});
