"use strict";
// The producer runs the learner. A later, independent build gets only the
// source that this particular target emitted, after byte comparison with PE.
const {area,assert,compiler,copyFixture,fs,hash,path,read,root,run} = require("../workspace.cjs");
const {pathToFileURL} = require("node:url");
const device = require("../evolution-android/device.cjs");
const shared = path.resolve(__dirname,"../evolution-android");
const slots = ["relay","sink"];
const marker = "EVASCRIPT_TEST_LEGACY_ONLY";
const get = (dir,name) => fs.readFileSync(path.join(dir,name));
const put = (dir,name,data) => fs.writeFileSync(path.join(dir,name),data,{flag:"wx"});
const copy = (dir,name,from=__dirname) => copyFixture(path.join(from,name),path.join(dir,name));
function folder(parent,name) {
  const dir = path.join(parent,name);
  fs.mkdirSync(dir);
  return dir;
}
function adapt(name,token,replacement) {
  const body = read(path.join(__dirname,name));
  assert.equal(body.split(token).length,2,"Unexpected adapter boundary in "+name);
  return body.replace(token,()=>replacement);
}

// Reuse the existing runner for its independent Windows/Wasm continuation
// oracle. Get the actual bytes at the Windows cut from the unchanged sender.
function reference(base,signature) {
  const check = JSON.parse(run(process.execPath,[path.join(__dirname,"run.cjs"),compiler]));
  assert.equal(check.compiler,signature);
  const ref = check.zero;
  assert(!check.android.executed && !ref.android.executed);
  assert.equal(ref.windows,ref.wasm);
  assert.equal(ref.windows,hash(JSON.stringify(ref.rows)));
  assert.equal(ref.rows.length,26);
  const dir = folder(base,"reference");
  for (const name of ["zero.eva","legacy.eva","handoff.eva"]) copy(dir,name);
  copy(dir,"meter.eva",shared);
  run(compiler,["build","--windows","--tools","zero.eva","-o","old.exe"],0,{cwd:dir});
  const bytes = {};
  for (const [i,app] of slots.entries()) {
    const cwd = folder(dir,app), v = ref.variants[i];
    assert.equal(v.action2,[2,1][i]);
    assert.equal(v.provided,0);
    run(path.join(dir,"old.exe"),[v.action2],0,{cwd});
    const source = get(cwd,"live.eva"), old = get(cwd,"old.evs"), live = get(cwd,"live.evs");
    assert.deepEqual([hash(source),hash(old),hash(live)],[v.generated,v.old,v.live]);
    assert(old.includes(marker) && !live.includes(marker) && !source.includes(marker));
    bytes[app] = {source,old,live};
  }
  return {ref,bytes,sources:check.sources};
}

function build(base,name,generate) {
  const dir = folder(base,name), modules = {}, artifacts = {};
  copy(dir,"receiver.c",shared);
  for (const [i,app] of slots.entries()) {
    const src = folder(dir,app+"-src");
    if (generate) {
      put(src,"generated.eva",generate[app].source);
      copy(src,"receive.eva");
      put(src,"lib.eva",'(import "./receive.eva" :as receiver)\n(import "std/extension" :as host)\n'+
        '(fn emit [e] (host/call "effect" (json e)))\n'+
        '(fn handle [method data] (receiver/unseeded method data emit))\nhandle\n');
      assert.deepEqual(fs.readdirSync(src).sort(),["generated.eva","lib.eva","receive.eva"]);
    } else {
      // Bind only the legacy CLI argument. Keep the actual zero-row
      // declaration, old transition, depth, budget and effects unchanged.
      put(src,"legacy.eva",adapt("legacy.eva","(first (args))",JSON.stringify(String([2,1][i]))));
      put(src,"lib.eva",adapt("zero.eva","(handoff/run counter)",
        "(fn handle [method data] (handoff/run counter method data))\nhandle"));
      copy(src,"meter.eva",shared);
      put(src,"handoff.eva",get(__dirname,"on-device.eva"));
      assert.deepEqual(fs.readdirSync(src).sort(),["handoff.eva","legacy.eva","lib.eva","meter.eva"]);
    }
    const target = path.join(dir,app);
    run(compiler,["build","--wasm","--library","lib.eva","-o","module.wasm"],0,{cwd:src});
    run(compiler,["build","--android","--library","lib.eva","-o","../"+app],0,{cwd:src});
    assert.deepEqual(get(target,"eva_library.h"),get(root,"runtime/eva_library.h"));
    const wasm = get(src,"module.wasm"), c = get(target,"eva_library.c");
    const table = c.toString().replace(/\s+/g,"");
    const contains = s => c.includes(s) || table.includes(Buffer.from(s).join(","));
    const control = generate ? "Unknown transport method" : "Expected rebuild with no input";
    assert(wasm.includes(control) && contains(control));
    assert.equal(wasm.includes(marker),!generate);
    assert.equal(contains(marker),!generate);
    assert(!wasm.includes(base) && !contains(base));
    modules[app] = new WebAssembly.Module(wasm);
    artifacts[app] = {wasm:hash(wasm),aot:hash(c)};
  }
  return {dir,modules,artifacts};
}

function wasmCall(openLibrary,modules) {
  return (app,method,data)=>{
    const calls = [], text = [];
    const vm = openLibrary(modules[app],{
      invoke(k,e) { assert.equal(k,"effect"); calls.push("effect "+e); return ""; },
      write(b) { text.push(Buffer.from(b)); }
    });
    const frame = Buffer.from(vm.call(method,data));
    return {frame,log:[...calls,Buffer.concat(text).toString()].join("\n")};
  };
}

function localCall(dir) {
  const {localBuild} = require("../native-host.cjs");
  const programs = {};
  for (const app of slots)
    programs[app] = localBuild(path.join(dir,app),"eva_library",path.join("evolution-android","receiver.c"));
  return (app,method,data)=>device.response(run(programs[app],[method,data.toString("hex") || "-"],0,{cwd:dir}));
}

function parse(result) {
  const lines = result.log.trim().split(/\r?\n/);
  const receipt = JSON.parse(lines.pop());
  const effects = lines.map(line=>{
    assert(line.startsWith("effect "));
    const event = JSON.parse(line.slice(7));
    assert.deepEqual(Object.keys(event),["id","value"]);
    return event;
  });
  return {receipt,effects,frame:result.frame};
}

// No incoming checkpoint, learned program or training observations.
function rebuild(call,oracle,produced) {
  const proof = [];
  for (const [i,app] of slots.entries()) {
    const {receipt:out,effects,frame} = parse(call(app,"rebuild",Buffer.alloc(0)));
    const sender = {receipt:out.receipt,effects};
    assert.deepEqual(sender,oracle.ref.variants[i].sender);
    const audit = out.receipt.at(-1);
    assert(audit.rounds>1 && audit.refinements.length===audit.rounds-1);
    assert.deepEqual(effects.map(e=>e.id),["evt-1","evt-13"]);
    const source = Buffer.from(out.source,"utf8"), old = Buffer.from(out.old,"base64");
    produced[app] = {source,old,live:frame};
    assert.deepEqual(produced[app],oracle.bytes[app]);
    const {action2,provided,depth,collisionAt} = oracle.ref.variants[i];
    proof.push({app,action2,provided,depth,collisionAt,inputBytes:0,sourceBytes:source.length,generated:hash(source),
      old:hash(old),oldBytes:old.length,live:hash(frame),liveBytes:frame.length,sender});
  }
  return proof;
}

// The two first inputs per receiver intentionally have the wrong version
// and the wrong program. Only successful transitions replace the live frame.
function continueFrom(call,produced,expected) {
  const rows = [];
  for (const [i,app] of slots.entries()) {
    const v = produced[app], other = produced[slots[1-i]];
    let current = v.live;
    const cases = expected.filter(row=>row.app===app);
    for (const [index,row] of cases.entries()) {
      const input = index===0 ? v.old : index===1 ? other.live : current;
      const {receipt,effects,frame} = parse(call(app,row.method,input));
      const observed = {app,method:row.method,input:hash(input),receipt,effects,output:hash(frame),bytes:frame.length};
      assert.deepEqual(observed,row);
      if (frame.length) {
        assert.equal(frame.toString("ascii",0,4),"EVS1");
        assert.equal(frame.length,frame.readUInt32LE(4)+16);
        assert(!frame.includes(marker));
        current = frame;
      } else assert.deepEqual(effects,[]);
      rows.push(observed);
    }
    assert.deepEqual(rows.at(-1).receipt,["invalid","duplicate-effect","evt-13",true,[]]);
  }
  assert.deepEqual(rows,expected);
  return hash(JSON.stringify(rows));
}

async function main() {
  const args = process.argv.slice(3);
  const local = args[0]==="--host-c";
  if (local) args.shift();
  assert(process.argv[2] && (!args.length || (args.length===5 && args[0]==="--android")),
    "on-device.cjs <eva.exe> [--host-c] [--android SDK NDK emulator-PORT ADB_PORT]");
  const signature = hash(fs.readFileSync(compiler));
  const sources = () => Object.fromEntries(["on-device.cjs","on-device.eva","../native-host.cjs",
    "zero.eva","legacy.eva","receive.eva","handoff.eva","run.cjs","../workspace.cjs","../evolution-android/meter.eva",
    "../evolution-android/device.cjs","../evolution-android/receiver.c","../../../runtime/eva-library.mjs","../../../runtime/eva_library.h"]
    .map(f=>[path.basename(f),hash(get(__dirname,f))]));
  const own = sources(), work = area("synthesis-on-device");
  const base = work.dir, owner = fs.lstatSync(base,{bigint:true});
  try {
    const oracle = reference(base,signature), {ref} = oracle;
    for (const [name,digest] of Object.entries(own)) {
      if (Object.hasOwn(oracle.sources,name)) assert.equal(oracle.sources[name],digest);
    }
    const {openLibrary} = await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
    const solver = build(base,"solver");
    const artifacts = Object.fromEntries(slots.map((app,i)=>{
      const {wasm,aot} = ref.variants[i];
      return [app,{wasm,aot}];
    }));
    const result = {schema:"evascript.synthesis-on-device/v1",compiler:signature,
      sources:{...oracle.sources,...own},solver:solver.artifacts,receiver:artifacts,windows:ref.windows,rows:ref.rows,
      hostC:{executed:false},android:{executed:false}};
    async function execute(target) {
      const check = (suite,callback)=>{
        if (target==="android") return device.verify(suite.dir,args.slice(1),callback,run);
        const call = target==="hostC" ? localCall(suite.dir) : wasmCall(openLibrary,suite.modules);
        return {executed:true,rows:callback(call)};
      };
      const produced = {};
      const first = await check(solver,call=>{
        const proof = rebuild(call,oracle,produced);
        if (!result.rebuilds) result.rebuilds = proof;
        assert.deepEqual(proof,result.rebuilds);
        return hash(JSON.stringify(proof));
      });
      // Only now compile the source returned by this very target. Never
      // compile or run unverified code from a device or an external file.
      const receiver = build(base,target+"-receiver",produced);
      assert.deepEqual(receiver.artifacts,result.receiver);
      const last = await check(receiver,call=>continueFrom(call,produced,ref.rows));
      assert.equal(last.rows,result.windows);
      if (target==="android") {
        for (const key of ["api","abi","release","pageBytes","airplaneMode"])
          assert.equal(first[key],last[key]);
        last.files = {solver:first.files,receiver:last.files};
      }
      result[target] = {...last,rebuilds:first.rows};
    }
    await execute("wasm");
    if (local) await execute("hostC");
    if (args.length) await execute("android");
    return result;
  } finally {
    const live = fs.lstatSync(base,{bigint:true});
    assert(!live.isSymbolicLink() && live.dev===owner.dev && live.ino===owner.ino);
    assert.equal(fs.realpathSync(base),base);
    work.clean();
    assert.deepEqual(sources(),own);
    assert.equal(hash(fs.readFileSync(compiler)),signature);
  }
}
main().then(report=>console.log(JSON.stringify(report))).catch(error=>{
  console.error(error.message);
  process.exitCode = 1;
});
