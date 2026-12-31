"use strict";
// No device is contacted by the default build or the negative controls.
const {area,assert,compiler,fs,hash,path,run}=require("../workspace.cjs");
const {randomBytes}=require("node:crypto");
const guard=require("./transport.cjs"),goals=require("./goal.cjs");
const {checkpoint,exercise}=require("./upgrade.cjs");
const {selfTest}=require("./self-test.cjs");
const get=f=>fs.readFileSync(f);
const digest=f=>hash(get(f));
let phase="arguments";
const progress=s=>{phase=s;console.error("arm64-device "+s);};

function inputs() {
  const list=["run.cjs","transport.cjs","upgrade.cjs","goal.cjs","self-test.cjs","build.ps1",
    "AndroidManifest.xml","UpgradeProbe.java","goal.c","../workspace.cjs",
    "../goal-android/oracle.cjs","../goal-android/workshop.eva",
    "../../../runtime/eva-library.mjs","../../../runtime/eva_library.h"];
  return Object.fromEntries(list.map(f=>[path.basename(f),digest(path.join(__dirname,f))]));
}

function clean(w,identity,marker) {
  const d=w.dir;
  assert(path.dirname(d)===fs.realpathSync.native(require("node:os").tmpdir()) &&
    fs.realpathSync.native(d)===d && get(w.file(".owner")).toString()===marker);
  const st=fs.lstatSync(d,{bigint:true});
  assert(!st.isSymbolicLink() && st.dev===identity.dev && st.ino===identity.ino);
  w.clean();
  assert(!fs.existsSync(d));
}

async function main() {
  const checks=await selfTest();
  if(process.argv[2]==="--self-test" && process.argv.length===3)
    return {schema:"evascript.android-upgrade-guards/v1",checks,deviceAccess:false};
  assert(process.argv.length>=7);
  const [legacy,sdk,ndk,jdk]=process.argv.slice(3,7).map(v=>fs.realpathSync.native(v));
  const config=guard.select(process.argv.slice(7),process.env);
  const pin=digest(compiler);
  assert(/^EvaScript 5\.0\.0(?:-\S+)? /.test(run(compiler,["--version"]).trim()));
  const before=inputs(),id="org.eva.t"+randomBytes(12).toString("hex");
  // Keep paths short for Windows build tools that still limit native paths.
  const w=area("au"),identity=fs.lstatSync(w.dir,{bigint:true});
  try{
    fs.writeFileSync(w.file(".owner"),id,{flag:"wx"});
    const build=w.file("build"),dir=w.file("goal");
    fs.mkdirSync(build); fs.mkdirSync(dir);
    fs.writeFileSync(w.file("build",".owner"),id,{flag:"wx"});
    const env={...process.env,TEMP:w.dir,TMP:w.dir,TMPDIR:w.dir};
    for(const k of ["EVA_ARM_TEST_SERIAL","EVA_ARM_TEST_TARGET","ANDROID_SERIAL","JAVA_TOOL_OPTIONS","_JAVA_OPTIONS","JDK_JAVA_OPTIONS"])delete env[k];
    const exec=(cmd,args,status=0,opts={})=>run(cmd,args,status,{env,...opts});
    progress("preflight");
    const device=config ? await guard.open(config,sdk,w.dir):null;
    progress("goal");
    const goal=await goals.prepare(dir,compiler,ndk,exec);
    progress("build");
    const pair=JSON.parse(exec("pwsh.exe",["-NoProfile","-NonInteractive","-File",path.join(__dirname,"build.ps1"),
      "-Compiler",compiler,"-Pin",pin,"-LegacyZip",legacy,"-Sdk",sdk,"-Ndk",ndk,"-Jdk",jdk,
      "-AppId",id,"-GoalDir",dir],0,{cwd:build,timeout:600000}));
    progress("audit");
    assert(pair.new.compiler===pin && pair.old.compiler==="a8276a9f87dacc92ea8ac5f03f36fbdd8bfd32d74af874c11c26bcf5fc492864");
    assert.equal(pair.old.header,pair.new.header);
    for(const direction of [pair.forward,pair.reverse]){
      assert.deepEqual({bytes:direction.bytes,sha256:direction.sha256},checkpoint(1));
      assert(direction.reader && direction.writer);
    }
    for(const name of ["old","new"]){
      const runs=fs.readdirSync(w.file("build",name)).filter(s=>s.startsWith(id+"-source-"));
      assert.equal(runs.length,1);
      const p=w.file("build",name,runs[0]);
      const report=JSON.parse(get(path.join(p,"source.json")));
      for(const abi of ["x86_64","arm64-v8a"]){
        const lib=get(path.join(p,path.dirname(report.report),"stage","lib",abi,"libeva_ui.so"));
        const checked=goals.elf(lib,abi), meta=pair[name].so[abi];
        assert.equal(checked.sha256,meta.sha256);
        assert.equal(checked.loadAlign.length,meta.loadSegments);
        meta.loadAlign=checked.loadAlign;
      }
    }
    const report={schema:"evascript.android-upgrade/v1",compiler:pin,sources:before,
      checks,goal,pair,device:device?.info??null,executions:[]};
    if(device){
      for(const abi of [device.info.abi,...(config.translation?["arm64-v8a"]:[])]){
        progress("checking-"+abi);
        const proof=await exercise(device,build,id,pair,goal,abi,progress);
        assert(proof.removed && proof.stages.length===4);
        report.executions.push(proof);
        progress("verified-"+abi);
      }
      report.device.physicalExecution=config.physical && report.executions[0].abi==="arm64-v8a";
    }
    assert.deepEqual(before,inputs());assert.equal(pin,digest(compiler));
    const json=JSON.stringify(report);
    assert(!/[a-z]:[\\/]|\/(?:data|home|Users)\/|emulator-\d+|BEGIN .*PRIVATE KEY/i.test(json));
    assert(!json.includes(id) && (!config || !json.includes(config.serial)));
    return report;
  } finally {
    clean(w,identity,id);
  }
}
main().then(r=>console.log(JSON.stringify(r))).catch(e=>{
  // Never forward raw subprocess output, ADB identifiers or local paths.
  const where=String(e.stack).match(/(?:run|goal|transport|upgrade|self-test)\.cjs:\d+:\d+/);
  const tool=String(e.message).match(/(?:clang|aapt2|java|javac|zipalign|keytool|link)\.exe failed \(\d+\)/i);
  console.error("Validation failed during "+[phase,where?.[0],tool?.[0]].filter(Boolean).join(" ")+"; no passing receipt issued.");
  process.exitCode=1;
});
