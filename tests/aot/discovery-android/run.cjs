"use strict";
const {area,assert,compiler,copyFixture,fs,hash,path,root,run} = require("../workspace.cjs");
const {pathToFileURL} = require("node:url");
const {tmpdir} = require("node:os");
const shared = path.join(__dirname,"../evolution-android");
const slots = ["relay","sink"]; // Two independent kiosks. No device by default.
const lots = [2,3], noise = "printer-jitter", empty = Buffer.alloc(0);
const args = process.argv.slice(3);
const take = flag => args[0]===flag && args.shift()===flag;
const prepare = take("--prepare"), local = take("--host-c");
assert(process.argv[2] && (!args.length || (!prepare && args.length===5 && args[0]==="--android")),
  "run.cjs <eva.exe> [--prepare] [--host-c] [--android SDK NDK emulator-PORT ADB_PORT]");
const device = local || args.length ? require("../evolution-android/device.cjs") : null;
const get = (d,f) => fs.readFileSync(path.join(d,f));
const put = (d,f,b) => fs.writeFileSync(path.join(d,f),b,{flag:"wx"});
const copy = (d,f,src=__dirname) => copyFixture(path.join(src,f),path.join(d,f));
const digest = value => hash(JSON.stringify(value));
const exact = (a,b) => assert.equal(JSON.stringify(a),JSON.stringify(b)); // Includes map key order.
function sources() {
  const files = ["quota.eva","run.cjs","../workspace.cjs","../../../runtime/eva-library.mjs","../../../runtime/eva_library.h"];
  if (!prepare) files.push("rebuild.eva","receive.eva");
  if (local) files.push("../native-host.cjs");
  if (device) files.push("../evolution-android/device.cjs","../evolution-android/receiver.c");
  return Object.fromEntries(files.map(f=>[path.basename(f),hash(get(__dirname,f))]));
}
function folder(parent,name) {
  const dir = path.join(parent,name);
  fs.mkdirSync(dir);
  return dir;
}
function build(base,label,generated) {
  const dir = folder(base,label), programs = {}, artifacts = {};
  if (args.length) copy(dir,"receiver.c",shared);
  for (const [i,app] of slots.entries()) {
    const src = folder(dir,app+"-src"), native = path.join(dir,app);
    if (generated) {
      copy(src,"receive.eva");
      put(src,"generated.eva",generated[app].source);
      assert.deepEqual(fs.readdirSync(src).sort(),["generated.eva","receive.eva"]);
    } else {
      copy(src,"quota.eva");
      if (!prepare) copy(src,"rebuild.eva");
    }
    const mod = generated ? "receive" : prepare ? "quota" : "rebuild";
    const call = generated ? "(app/request method data deliver)" :
      prepare ? "(app/controls "+lots[i]+")" : "(app/request "+lots[i]+" method data deliver)";
    const entry = '(import "./'+mod+'.eva" :as app)\n';
    put(src,"cli.eva",entry+'(fn deliver [e] (print "effect" (json e)))\n'+
      '(let [method (first (args)) data (read-bytes "in.bin") out '+call+']\n'+
      '  (if (> (count out) 0) (write-bytes "out.bin" out) nil))\n');
    put(src,"lib.eva",entry+'(import "std/extension" :as host)\n'+
      '(fn deliver [e] (host/call "effect" (json e)))\n(fn handle [method data] '+call+')\nhandle\n');
    const compile = (...flags) => run(compiler,["build",...flags],0,{cwd:src});
    compile("--windows","--tools","cli.eva","-o","entry.exe");
    compile("--wasm","--library","lib.eva","-o","entry.wasm");
    compile("--android","--library","lib.eva","-o","../"+app);
    assert.deepEqual(get(native,"eva_library.h"),get(root,"runtime/eva_library.h"));
    const pe = get(src,"entry.exe"), wasm = get(src,"entry.wasm"), c = get(native,"eva_library.c");
    const table = c.toString().replace(/\s+/g,"");
    const contains = s => c.includes(s) || table.includes(Buffer.from(s).join(","));
    for (const has of [s=>pe.includes(s),s=>wasm.includes(s),contains]) {
      assert.equal(has(noise),!generated);
      assert.equal(has("Unknown ticket method"),!!generated);
      assert(!has(base));
    }
    programs[app] = {src,native,module:new WebAssembly.Module(wasm)};
    artifacts[app] = {windows:hash(pe),wasm:hash(wasm),aot:hash(c)};
  }
  return {dir,programs,artifacts};
}
async function execute(target,suite,compare,openLibrary) {
  const {dir,programs} = suite;
  if (target==="android") return device.verify(dir,args.slice(1),compare,run);
  if (target==="hostC") {
    const {localBuild} = require("../native-host.cjs");
    for (const app of slots)
      programs[app].exe = localBuild(programs[app].native,"eva_library",path.join("evolution-android","receiver.c"));
  }
  const rows = compare((app,method,data)=>{
    const p = programs[app];
    if (target==="windows") {
      const cwd = fs.mkdtempSync(path.join(p.src,"call-"));
      put(cwd,"in.bin",data);
      const log = run(path.join(p.src,"entry.exe"),[method],0,{cwd});
      const written = fs.existsSync(path.join(cwd,"out.bin")), frame = written ? get(cwd,"out.bin") : empty;
      assert.equal(written,frame.length>0,"An empty result must not create an output file");
      return {log,frame};
    }
    if (target==="hostC")
      return device.response(run(p.exe,[method,data.toString("hex") || "-"],0,{cwd:dir}));
    const effects = [], output = [];
    const vm = openLibrary(p.module,{
      write(b) { output.push(Buffer.from(b)); },
      invoke(k,e) { assert.equal(k,"effect"); effects.push("effect "+e); return ""; }
    });
    const frame = Buffer.from(vm.call(method,data));
    return {frame,log:[...effects,Buffer.concat(output).toString()].join("\n")};
  });
  return {executed:true,rows};
}
function ask(call,app,method,input=empty) {
  assert(input.length<=4096);
  const {log,frame} = call(app,method,input), lines = log.trim().split(/\r?\n/);
  const receipt = JSON.parse(lines.pop());
  const effects = lines.map(line=>{
    assert(line.startsWith("effect "));
    return JSON.parse(line.slice(7));
  });
  return {receipt,effects,frame};
}
function checkpoint(bytes) {
  assert(bytes.length<=4096 && bytes.toString("ascii",0,4)==="EVS1");
  assert.equal(bytes.readUInt32LE(4)+16,bytes.length);
  return hash(bytes);
}
const collision = ["invalid","duplicate-effect","level-17",1,true,[]];
function sale(stock,serial,quantity) {
  return [[stock,serial],[{id:"ticket-"+serial,value:quantity},{value:stock,id:"level-"+stock}]];
}
function control(call,app,large) {
  const {receipt:r,effects,frame} = ask(call,app,"control");
  assert(!effects.length && !frame.length);
  const opening = sale(30,1,2);
  opening[1].push({value:17,id:"level-17"});
  exact(r.opening,opening);
  exact(r.fork,[sale(29,2,1),sale(29,2,1)]);
  exact(r.next,[sale(28,3,1),sale(29-large,3,large)]);
  const [a,b] = r.states, [[left,x],[right,y]] = r.noise;
  assert.equal(a.batch,1);
  assert.deepEqual({...a,batch:large},b);
  assert.notEqual(left[noise],right[noise]);
  assert.deepEqual({...left,[noise]:right[noise]},right);
  exact(x,y);
  exact(x,sale(27-large,5,1));
  const [status,witness,...rollback] = r.plain;
  assert.equal(status,"conflict");
  assert.equal(witness.kind,"inconsistent");
  assert.deepEqual(witness.detail.input,[[29,2],1]);
  assert.deepEqual(rollback,[true,true,[],null]);
  assert.equal(r.trace.length,1+12/large);
  for (let i=0;i<r.trace.length-1;i++) exact(r.trace[i],sale(29-i*large,i+2,i?large:1));
  exact(r.trace.at(-1),collision);
  const old = Buffer.from(r.old,"base64");
  assert(old.includes(noise));
  return {...r,old:checkpoint(old)};
}

// Evidence indexes the active probes followed by any counterexamples that
// verification contributed. The two old replies were checked by control().
function contrast(r,limit,pair) {
  assert.equal(r.experiments,r.probes.length);
  assert(r.experiments>0 && r.experiments<=limit);
  const paths = [...r.probes,...(r.refinements || [])].map(p=>{
    assert.equal(p.scenario,0);
    assert(p.history.length>0 && p.history.length<=4 && p.history.every(x=>x===1 || x===2));
    return p.history.join("");
  });
  assert.equal(new Set(paths).size,paths.length);
  if (!pair) {
    assert.equal(r.examples,paths.length);
    assert.equal(r.evidence.length,1);
    const {left,right,kind,field} = r.evidence[0];
    assert.equal(kind,"projection");
    if (field!==undefined) assert.equal(field,"batch");
    pair = [left,right];
  }
  assert(pair.every(i=>Number.isInteger(i) && i>=0 && i<paths.length));
  assert.deepEqual(pair.map(i=>paths[i]).sort(),["11","21"]);
}
function restrict(call,app) {
  const {receipt:r,effects,frame} = ask(call,app,"restricted");
  assert(!effects.length && !frame.length);
  assert.equal(r.status,"conflict");
  assert.equal(r.witness.kind,"missing-state");
  assert.equal(r.witness.side,"discovery");
  exact(r.rollback,[true,"saved",true,[],null]);
  contrast(r,64,r.witness.pair);
  return r;
}
function discover(call,app,control,products) {
  const restricted = restrict(call,app);
  const {receipt:r,effects,frame} = ask(call,app,"rebuild");
  assert(!Array.isArray(r),"Rebuild refused: "+JSON.stringify(r).slice(0,400));
  exact(effects,control.opening[1]); // Only the real opening, never a probe.
  exact(r.cut,["observed","ready","committed",[],"v2",2,[],"v2",2]);
  exact(r.hidden,["batch"]);
  exact(r.observation,[["batch"],true,true,"stale",true,[]]);
  assert.deepEqual(r.modules.map(m=>[m.output,m.reads,m.inputs]),[
    [0,[0,2],[]],[1,[1],[]],[2,[],[]],["reply",[0,1,2],[]],["effects",[0,1,2],[]]
  ]);
  assert(r.examined>=30);
  contrast(r,64);
  const s = r.sparse;
  exact([s.observed,s.status,s.hidden,s.same],[["observed",[]],"ready",["batch"],true]);
  assert(s.experiments===2 && s.refinements.length>0);
  contrast(s,2);
  assert.equal(r.bound.consistent,true);
  exact(r.bound.view,[30,1]);
  exact(r.bound.full,[30,1,1]);
  exact(r.bound.step.state,[29,2,lots[slots.indexOf(app)]]);
  exact([r.bound.step.reply,r.bound.step.effects],control.fork[1]);
  const old = Buffer.from(r.old,"base64"), short = Buffer.from(r.short,"base64");
  assert.equal(checkpoint(old),control.old);
  assert(!short.equals(frame) && !frame.includes(noise) && !short.includes(noise));
  const source = Buffer.from(r.source,"utf8");
  assert(source.length && !source.includes(noise) && !source.includes("quota.eva"));
  products[app] = {old,short,source,live:frame};
  return {...r,restricted,source:hash(source),sourceBytes:source.length,live:checkpoint(frame),
    liveBytes:frame.length,old:checkpoint(old),short:checkpoint(short),effects};
}
function resume(call,products,controls) {
  const rows = [];
  for (const [i,app] of slots.entries()) {
    const v = products[app], proof = controls[i];
    function check(method,input,receipt,events=[]) {
      const out = ask(call,app,method,input);
      exact(out.receipt,receipt);
      exact(out.effects,events);
      if (receipt[0]==="invalid") assert.equal(out.frame.length,0);
      else { checkpoint(out.frame); assert(!out.frame.includes(noise)); }
      rows.push({app,method,input:hash(input),receipt:out.receipt,effects:out.effects,
        output:hash(out.frame),bytes:out.frame.length});
      return out.frame;
    }
    const issue = (method,frame,revision,[reply,events]) =>
      check(method,frame,["resumed",revision,[],reply,"v2",revision+1,[]],events);
    check("one",v.old,["invalid","version",[]]);
    check("one",v.short,["invalid","state",[]]);
    check("one",products[slots[1-i]].live,["invalid","state",[]]);
    const damaged = Buffer.from(v.live);
    damaged[damaged.length-1] ^= 1;
    check("one",damaged,["invalid","frame",[]]);
    check("unknown",v.live,["invalid","invalid-step",null,null,true,[]]);
    // Two independent histories start at the same cut. Identical first
    // observations must leave different snapshots for the next process.
    const a = issue("one",v.live,2,proof.fork[0]);
    const b = issue("bulk",v.live,2,proof.fork[1]);
    assert(!a.equals(b));
    issue("one",a,3,proof.next[0]);
    issue("one",b,3,proof.next[1]);
    let current = b;
    for (let k=1;k<proof.trace.length-1;k++)
      current = issue("bulk",current,2+k,proof.trace[k]);
    check("bulk",current,collision);
  }
  return rows;
}

async function main() {
  const before = sources(), signature = hash(fs.readFileSync(compiler));
  const work = area("discovery-android"), base = work.dir, mark = fs.lstatSync(base,{bigint:true});
  try {
    const {openLibrary} = await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
    const producers = build(base,"producers");
    const report = {schema:"evascript.discovery-android/v1",compiler:signature,sources:before,
      stage:prepare?"controls":"reconstructed",producers:producers.artifacts,
      hostC:{executed:false},android:{executed:false}};
    let reference;
    for (const target of ["windows","wasm",...(local?["hostC"]:[]),...(args.length?["android"]:[])]) {
      const products = {};
      const result = await execute(target,producers,call=>{
        const controls = slots.map((app,i)=>control(call,app,lots[i]));
        assert.equal(controls[0].old,controls[1].old);
        if (!report.controls) report.controls = controls;
        exact(controls,report.controls);
        if (prepare) return digest(controls);
        const upgrades = slots.map((app,i)=>discover(call,app,controls[i],products));
        assert.notEqual(upgrades[0].source,upgrades[1].source);
        if (!reference) { reference=products; report.upgrades=upgrades; }
        assert.deepEqual(products,reference);
        exact(upgrades,report.upgrades);
        return digest([controls,upgrades]);
      },openLibrary);
      if (!prepare) {
        // Never build code returned by another target before byte comparison.
        const receivers = build(base,target+"-receiver",products);
        if (!report.receivers) report.receivers = receivers.artifacts;
        assert.deepEqual(receivers.artifacts,report.receivers);
        const next = await execute(target,receivers,call=>{
          const rows = resume(call,products,report.controls);
          if (!report.rows) report.rows = rows;
          exact(rows,report.rows);
          return digest(rows);
        },openLibrary);
        result.resume = next.rows;
        if (target==="android") {
          for (const k of ["api","abi","release","pageBytes","airplaneMode"]) assert.equal(result[k],next[k]);
          result.files = {producers:result.files,receivers:next.files};
        }
      }
      report[target] = result;
    }
    return report;
  } finally {
    const now = fs.lstatSync(base,{bigint:true});
    assert(now.isDirectory() && !now.isSymbolicLink() && mark.dev===now.dev && mark.ino===now.ino);
    assert.equal(fs.realpathSync.native(base),base);
    assert.equal(path.dirname(base),fs.realpathSync.native(tmpdir()));
    work.clean();
    assert.equal(hash(fs.readFileSync(compiler)),signature);
    assert.deepEqual(sources(),before);
  }
}
main().then(r=>console.log(JSON.stringify(r))).catch(e=>{
  console.error(e.message);
  process.exitCode = 1;
});
