"use strict";
// With no Android options there is no SDK, NDK, ADB or emulator dependency.
const {area,assert,compiler,fs,hash,path,root,run}=require("../workspace.cjs");
const {pathToFileURL}=require("node:url");
const {randomUUID}=require("node:crypto");
const judge=require("./oracle.cjs");
const flags=process.argv.slice(3);
function take(option) { if (flags[0]!==option) return false; flags.shift(); return true; }
const prepare=take("--prepare"), text=take("--text"), local=take("--host-c");
const arm=take("--arm64") ? flags.shift() : null;
const device=take("--android");
assert(process.argv[2] && !(prepare && text) && (arm===null || (arm && !arm.startsWith("--"))) &&
  (device ? !prepare && flags.length===4 : !flags.length),
  "run.cjs <eva.exe> [--prepare | --text] [--host-c] [--arm64 NDK] [--android SDK NDK emulator-PORT PRIVATE_PORT]");
if (device) {
  const [, ,serial,port]=flags;
  assert(/^emulator-\d{4}$/.test(serial) && /^[1-9]\d{3,4}$/.test(port) && +port!==5037,
    "Supply an explicit emulator and a private ADB server");
}
const bridge=local || device || arm ? require("../evolution-android/device.cjs") : null;
const shared=path.join(__dirname,"../evolution-android");
const get=(...parts)=>fs.readFileSync(path.join(...parts));
const write=(dir,f,b)=>fs.writeFileSync(path.join(dir,f),b,{flag:"wx"});
const json=JSON.stringify, digest=x=>hash(json(x));
const roles=["relay","sink"], marker="Unknown workshop optimization request";
const points=[...judge.inputs,...judge.outside];
const literal=json(points).replaceAll(","," ");
function sources() {
  const files=["run.cjs","oracle.cjs","workshop.eva","../workspace.cjs","../../../runtime/eva-library.mjs"];
  if (text) files.push("workshop.goal");
  if (bridge) files.push("../evolution-android/device.cjs","../evolution-android/receiver.c",
    "../../../runtime/eva_library.h");
  if (local) files.push("../native-host.cjs");
  return {compiler:hash(get(compiler)),
    sources:Object.fromEntries(files.map(f=>[path.basename(f),hash(get(__dirname,f))]))};
}
function folder(parent,name) {
  const dir=path.join(parent,name);
  fs.mkdirSync(dir);
  return dir;
}

// Each receiver project contains only the newly emitted unit and the calls.
// The transport preflight on an older compiler echoes inputs, never decisions.
function build(base,stage,generated) {
  const dir=folder(base,stage), files={}, programs={};
  const aot=bridge && stage!=="textUnits";
  if (aot && (device || arm)) write(dir,"receiver.c",get(shared,"receiver.c"));
  for (const [i,role] of roles.entries()) {
    const src=folder(dir,role+"-src"), native=path.join(dir,role);
    let header="",expr;
    if (prepare) expr="["+i+" method points]";
    else if (generated) {
      write(src,"generated.eva",generated[i]);
      header='(import "./generated.eva" :as unit)\n';
      expr='(if (= method "decide") (map unit/decide points) (fail "Unexpected unit call"))';
    } else {
      write(src,"workshop.eva",get(__dirname,"workshop.eva"));
      header='(import "./workshop.eva" :as m)\n';
      expr="(m/request "+i+" method points)";
    }
    const main=header+"(def points "+literal+")\n(fn exercise [method] (print (json "+expr+")))\n";
    write(src,"cli.eva",main+"(exercise (first (args)))\n");
    write(src,"lib.eva",main+'(fn handle [method data] (if (empty? data) (exercise method) (fail "Unexpected payload")) (bytes))\nhandle\n');
    const compile=(...args)=>run(compiler,["build",...args],0,{cwd:src});
    compile("--windows","--tools","cli.eva","-o","app.exe");
    compile("--wasm","--library","lib.eva","-o","app.wasm");
    const win=get(src,"app.exe"), wasm=get(src,"app.wasm");
    files[role]={windows:hash(win),wasm:hash(wasm)};
    const contains=[s=>win.includes(s),s=>wasm.includes(s)];
    if (aot) {
      compile("--android","--library","lib.eva","-o","../"+role);
      const c=get(native,"eva_library.c"),table=c.toString().replace(/\s+/g,"");
      assert.deepEqual(get(native,"eva_library.h"),get(root,"runtime/eva_library.h"));
      files[role].aot=hash(c);
      contains.push(s=>c.includes(s)||table.includes(Buffer.from(s).join(",")));
    }
    for (const has of contains) {
      assert.equal(has(marker),!prepare && !generated);
      assert(!has(base));
      if (generated) assert(has("Unexpected unit call"));
    }
    programs[role]={src,native,module:new WebAssembly.Module(wasm)};
  }
  return {dir,files,programs};
}

// Each invocation starts a process or a fresh Wasm instance. Only one JSON
// line is allowed. The host must receive neither a callback nor result bytes.
function readCall(call,role,method) {
  const r=call(role,method,Buffer.alloc(0));
  assert(!r.blocked && r.frame.length===0);
  const line=r.log.trim();
  assert(line && !/[\r\n]/.test(line),"Unexpected extra output or effect");
  return JSON.parse(line);
}
function inspectElf(dir,abi,files) {
  const loads={};
  for (const role of roles) {
    const b=get(dir,role+".elf");
    assert.equal(hash(b),files[role]);
    assert.equal(b.readUInt16LE(18),abi==="arm64-v8a"?183:62);
    const segments=[];
    for(let i=0,p=Number(b.readBigUInt64LE(32));i<b.readUInt16LE(56);i++,p+=b.readUInt16LE(54)){
      if(b.readUInt32LE(p)!==1) continue;
      const alignment=Number(b.readBigUInt64LE(p+48));
      assert(alignment>=16384 && alignment%16384===0);
      assert.equal((b.readBigUInt64LE(p+8)-b.readBigUInt64LE(p+16))%16384n,0n);
      segments.push(alignment);
    }
    assert(segments.length);
    loads[role]=segments;
  }
  return loads;
}
async function execute(target,{dir,programs},exercise,openLibrary) {
  if (target==="android") {
    const result=await bridge.verify(dir,flags,exercise,run);
    result.ptLoadAlign=inspectElf(dir,result.abi,result.files);
    return result;
  }
  if (target==="hostC") {
    const {localBuild}=require("../native-host.cjs");
    for (const p of Object.values(programs))
      p.exe=localBuild(p.native,"eva_library",path.join("evolution-android","receiver.c"));
  }
  const rows=exercise((role,method,input)=>{
    const p=programs[role];
    if (target==="hostC") return bridge.response(run(p.exe,[method,"-"],0,{cwd:dir}));
    if (target==="windows")
      return {log:run(path.join(p.src,"app.exe"),[method],0,{cwd:dir}),frame:Buffer.alloc(0)};
    const lines=[];
    const vm=openLibrary(p.module,{write:b=>lines.push(Buffer.from(b)),invoke(){assert.fail("Unexpected host call");}});
    return {frame:vm.call(method,input),log:Buffer.concat(lines).toString("utf8")};
  });
  return {executed:true,rows};
}

function correct(r) {
  assert.equal(r.status,"ready");
  assert.equal(r.examined,judge.inputs.length);
  assert.equal(r.evaluated,judge.summary().pairs);
}
function rejected(r,i) {
  assert.equal(r.status,"conflict");
  const {input,optimum}=judge.differences[0];
  assert.equal(r.witness.kind,"objective");
  assert.deepEqual(r.witness.input,input);
  assert.deepEqual(r.witness.actual,optimum[1-i]);
  assert.deepEqual(r.witness.expected,optimum[i]);
  assert.equal(r.witness.priority,2);
  assert.deepEqual(r.witness.expectedScores,[1,optimum[i][i]]);
  assert.deepEqual(r.witness.actualScores,[1,optimum[1-i][i]]);
}
function noInstall(r) {
  assert.deepEqual([r.hasProgram,r.decision,r.action],[false,null,null]);
}
function invalidInput(r) {
  noInstall(r);
  assert.deepEqual([r.status,r.witness.kind,r.evaluated,r.searched],["invalid","input",0,0]);
}
function observed(r) {
  assert.deepEqual([r.status,r.action,r.changed,r.decision],["observed","kept",false,[2,2]]);
  assert.deepEqual([r.examined,r.evaluated,r.searched,r.rounds,r.examples],[1,25,0,0,0]);
}
function observation({kept,detected,failed,unresolved,repaired,answers,old},violation) {
  observed(kept);
  assert.equal(kept.hasProgram,false);
  noInstall(failed);
  assert.deepEqual([failed.status,failed.witness.kind,failed.searched],["unknown","budget",0]);
  assert.deepEqual(unresolved,violation);
  assert.deepEqual(old,violation.actual);
  assert.deepEqual(detected,violation);
  correct(repaired);
  assert.deepEqual(repaired.refinements[0],detected);
  assert.deepEqual([repaired.action,repaired.changed,repaired.decision],["repaired",true,[1,3]]);
  judge.feedback(0,repaired);
  judge.validate(0,answers);
}
function proof(call) {
  const trials=roles.map((role,i)=>{
    const r=readCall(call,role,"trial");
    judge.validate(1-i,r.before);
    judge.validate(i,r.after);
    correct(r.own); correct(r.checked);
    rejected(r.rejected,i); rejected(r.reversed,1-i);
    assert.deepEqual(r.continued,judge.differences[0].optimum[1-i]);
    const {optimum}=judge.differences[0];
    for (const step of [r.solve,r.repair,r.again]) {
      correct(step);
      assert(step.hasProgram);
    }
    judge.feedback(1-i,r.solve);
    judge.feedback(i,r.repair);
    judge.feedback(i,r.again);
    assert.deepEqual([r.solve.action,r.solve.decision],["created",optimum[1-i]]);
    assert.deepEqual([r.repair.action,r.repair.decision],["repaired",optimum[i]]);
    assert.deepEqual([r.again.action,r.again.decision,r.again.searched],["kept",[2,2],0]);
    assert.equal(r.blockedSource,null);
    assert.deepEqual(r.again.refinements,[]);
    assert.equal(r.invalid.length,judge.outside.length);
    r.invalid.forEach(invalidInput);
    assert.deepEqual(r.repair.refinements[0],r.rejected.witness);
    assert(r.originalUnchanged && r.repair.changed===true && r.again.changed===false);
    assert(typeof r.source==="string" && r.source.length>0 && !r.source.includes(marker));
    assert(!/\(\s*(?:import|goal)\s|std\/goal/.test(r.source));
    return r;
  });
  assert.notEqual(trials[0].source,trials[1].source);
  const failures=readCall(call,"relay","boundaries");
  const {constraint,accepted,missing,impossible,tied,limited,cutoff,refusal}=failures;
  for (const failure of [constraint,missing,impossible,tied,limited,cutoff,refusal]) noInstall(failure);
  invalidInput(failures.excluded);
  assert.equal(constraint.status,"conflict");
  assert.equal(constraint.witness.kind,"constraint");
  assert.equal(constraint.witness.rule,"capacity");
  assert.deepEqual(constraint.witness.input,[1,4]);
  assert.deepEqual(constraint.witness.actual,[1,4]);
  observation(failures.observation,constraint.witness);
  assert.deepEqual([accepted.status,accepted.examined,accepted.evaluated],["ready",15,375]);
  assert.equal(missing.status,"conflict");
  assert.equal(missing.witness.kind,"output");
  assert.deepEqual(missing.witness.input,[1,4]);
  assert.equal(missing.witness.actual,null);
  assert.equal(impossible.status,"conflict");
  assert.equal(impossible.witness.kind,"infeasible");
  assert.deepEqual(impossible.witness.input,[1,4]);
  assert.equal(tied.status,"ambiguous");
  assert.equal(tied.witness.kind,"tie");
  assert.deepEqual(tied.witness.input,[1,4]);
  assert.deepEqual([tied.witness.first,tied.witness.second],[[0,4],[1,3]]);
  assert.equal(limited.status,"unknown");
  assert.equal(limited.searched,0);
  assert.deepEqual([cutoff.status,cutoff.examined,cutoff.evaluated],["unknown",0,0]);
  assert.deepEqual(cutoff.witness,{kind:"limit",required:625,available:624});
  assert.equal(refusal.status,"conflict");
  assert(failures.originalUnchanged);
  assert.deepEqual(failures.continued,[[1,4],[4,4]]);
  correct(failures.rechecked);
  return {trials,failures};
}
function compact({trials,failures}) {
  return {trials:trials.map(r=>({...r,source:hash(r.source),sourceBytes:Buffer.byteLength(r.source)})),failures};
}

// Run the text front end on the computer only. Neither the program's own
// header nor the CLI status can substitute for replaying the generated code.
function textPrograms(base,emitted) {
  const cwd=folder(base,"text-cli"), file="workshop.goal";
  write(cwd,file,get(__dirname,file));
  write(cwd,"first.eva",emitted[0]);
  write(cwd,"second.eva",emitted[1]);
  const commands={};
  function check(name,args,status="ready") {
    const line=run(compiler,["goal",file,...args],["ready","observed"].includes(status)?0:3,{cwd}).trim();
    assert(!/[\r\n]/.test(line));
    const r=JSON.parse(line);
    assert.equal(r.schema,"evascript.goal-result/v1");
    assert.equal(r.status,status);
    if (status==="ready") correct(r);
    if (status==="conflict") rejected(r,0);
    if (r.refinements) {
      assert(Array.isArray(r.program));
      judge.feedback(0,r,["总工时","甲按需","乙按需"]);
    }
    const {examined,evaluated,searched,rounds,examples,changed,witness,decision,reason,action,detected}=r;
    commands[name]={status,examined,evaluated,searched,rounds,examples,changed,witness,decision,reason,action,detected};
    return r;
  }
  const created=check("create",["-o","generated.eva","--explain"]);
  assert(created.refinements.length && created.bytes===get(cwd,"generated.eva").length);
  const example=judge.differences[0];
  assert.deepEqual(check("run",["--run",json(example.input)]).decision,example.optimum[0]);
  const invalid=check("fraction",["--run","[1.5,2]"],"invalid");
  assert.deepEqual([invalid.witness.kind,invalid.decision,invalid.searched],["input",null,0]);
  check("generated",["--check","generated.eva"]);
  check("sameGoal",["--check","first.eva"]);
  check("wrongPriority",["--check","second.eva"],"conflict");
  const repaired=check("repair",["--repair","second.eva","-o","fixed.eva","--explain"]);
  assert(repaired.changed && repaired.refinements.length && repaired.bytes===get(cwd,"fixed.eva").length);
  check("repaired",["--check","fixed.eva"]);
  const observe=["-o","observed.eva"];
  observed(check("kept",["--observe","[2,2]","[2,2]",...observe],"observed"));
  assert(!fs.existsSync(path.join(cwd,"observed.eva")));
  const next=check("takeover",["--observe","[1,4]","[1,4]",...observe]);
  assert.deepEqual([next.action,next.changed,next.decision,next.detected.rule],["repaired",true,[1,3],"总工时"]);
  check("replacement",["--check","observed.eva"]);
  // A genuine header on a different implementation must not pass review.
  const header=get(cwd,"generated.eva").toString().split(/\r?\n/,1)[0];
  write(cwd,"altered.eva",header+"\n(fn decide [xs] [0 0])\n(export decide)\n");
  assert.equal(check("altered",["--check","altered.eva"],"invalid").reason,"candidate");
  assert.equal(check("alteredRepair",["--repair","altered.eva","-o","discard.eva"],"invalid").reason,"candidate");
  assert(!fs.existsSync(path.join(cwd,"discard.eva")));
  assert.deepEqual(get(cwd,"first.eva"),emitted[0]);
  assert.deepEqual(get(cwd,"second.eva"),emitted[1]);
  const units=["generated.eva","fixed.eva"].map(n=>get(cwd,n));
  for (const b of units) assert(b.length && !b.includes(marker) && !b.includes("std/goal"));
  return {commands,units};
}

async function exercise(base,before,openLibrary) {
  const report={schema:"evascript.goal-android/v1",...before,domain:judge.summary(),
    mode:prepare?"transport":"goal",hostC:{executed:false},android:{executed:false},
    arm64:{compiled:false,executed:false}};
  const targets=["windows","wasm",...(local?["hostC"]:[]),...(device?["android"]:[])];
  const phase=async(stage,check,emitted)=>{
    const suite=build(base,stage,emitted);
    report[stage]=suite.files;
    let reference,last;
    for (const target of (stage==="textUnits"?["windows","wasm"]:targets)) {
      const result=await execute(target,suite,call=>{
        last=check(call);
        if (reference===undefined) reference=last;
        else assert.deepEqual(last,reference,"Disagreement on "+target+" "+stage);
        return digest(stage==="solver" ? compact(last) : last);
      },openLibrary);
      const entry=report[target]??={};
      if (target==="android") {
        for (const k of ["abi","api","release","airplaneMode","pageBytes"]) {
          if (entry.executed) assert.equal(result[k],entry[k]);
          entry[k]=result[k];
        }
        (entry.files??={})[stage]=result.files;
        (entry.ptLoadAlign??={})[stage]=result.ptLoadAlign;
      }
      entry.executed=true;
      entry[stage]=result.rows;
    }
    if (arm && stage!=="textUnits") {
      const files=bridge.build(suite.dir,arm,"arm64-v8a",run);
      report.arm64[stage]={files,ptLoadAlign:inspectElf(suite.dir,"arm64-v8a",files)};
      report.arm64.compiled=true;
    }
    return last;
  };
  if (prepare) {
    await phase("transport",call=>roles.map((role,i)=>{
      const v=readCall(call,role,"echo");
      assert.deepEqual(v,[i,"echo",points]);
      return v;
    }));
    return report;
  }
  // Compile the last target's actual source only after every target matched
  // Windows. No solver, goal definition or reference answers enter the unit.
  const solved=await phase("solver",proof), {trials}=solved;
  const emitted=trials.map(r=>Buffer.from(r.source,"utf8"));
  Object.assign(report,compact(solved));
  report.decisions=await phase("unit",call=>roles.map((role,i)=>{
    const answers=readCall(call,role,"decide");
    judge.validate(i,answers);
    assert.deepEqual(answers,trials[i].after);
    return answers;
  }),emitted);
  for (const k of targets) {
    assert.equal(report[k].solver,digest({trials:report.trials,failures:report.failures}));
    assert.equal(report[k].unit,digest(report.decisions));
  }
  if (text) {
    const {commands,units}=textPrograms(base,emitted);
    const decisions=await phase("textUnits",call=>roles.map(role=>{
      const rows=readCall(call,role,"decide");
      judge.validate(0,rows);
      assert.deepEqual(rows,report.decisions[0]);
      return rows;
    }),units);
    report.text={commands,sources:units.map(b=>hash(b)),decisions};
    for (const target of ["windows","wasm"])
      assert.equal(report[target].textUnits,digest(decisions));
  }
  return report;
}
async function main() {
  const before=sources(), w=area("goal-android"), base=w.dir;
  const owner=fs.lstatSync(base,{bigint:true}), tag=randomUUID();
  try {
    write(base,".owner",tag);
    const {openLibrary}=await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
    return await exercise(base,before,openLibrary);
  } finally {
    assert.equal(fs.realpathSync.native(base),base);
    assert.equal(path.dirname(base),fs.realpathSync.native(require("node:os").tmpdir()));
    assert.equal(get(base,".owner").toString(),tag);
    for(let retry=0;;retry++) {
      const st=fs.lstatSync(base,{bigint:true});
      assert(st.isDirectory() && !st.isSymbolicLink() && st.dev===owner.dev && st.ino===owner.ino);
      try { w.clean(); break; }
      catch(e) {
        if (retry>=3 || !["EBUSY","ENOTEMPTY","EPERM"].includes(e.code)) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,500*(retry+1));
      }
    }
    assert(!fs.existsSync(base));
    assert.deepEqual(sources(),before);
  }
}
main().then(report=>console.log(json(report))).catch(e=>{console.error(e.stack); process.exitCode=1;});
