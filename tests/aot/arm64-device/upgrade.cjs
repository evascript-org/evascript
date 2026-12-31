"use strict";
const {assert,fs,hash,path}=require("../workspace.cjs");
const {crc32}=require("node:zlib");

// Independent encoder of the existing Pocket/P1 text and EVCP v1 record.
function checkpoint(done,corrupt=false) {
  const body=Buffer.from("1买牛奶🥛\n"+(done===2?"1":"0")+"delete1");
  const checksum=Buffer.alloc(4);
  checksum.writeUInt32LE(crc32(body));
  const text=Buffer.concat([Buffer.from("P1:"+checksum.toString("base64")+"\n"),body]);
  const header=Buffer.alloc(12);
  header.write("EVCP");
  header.writeUInt16BE(1,4);
  header.writeUInt16BE(text.length,6);
  header.writeUInt32BE(crc32(text),8);
  if(corrupt)header[8]^=1;
  const data=Buffer.concat([header,text]);
  return {bytes:data.length,sha256:hash(data)};
}

function installedPath(pkg,line) {
  const match=/^package:(\/data\/app\/(?:[A-Za-z0-9_+=~.-]+\/)?([a-z0-9.]+)-[A-Za-z0-9_+=~-]+\/base\.apk)$/.exec(line);
  assert(match && match[2]===pkg && !match[1].includes("/../"));
  return match[1];
}
function verifyStage(raw,phase,code,abi,before,after,goal) {
  const lines=raw.trim().split(/\r?\n/);
  const results=lines.filter(l=>l.startsWith("INSTRUMENTATION_RESULT: eva="));
  assert(results.length===1 && lines.at(-1)==="INSTRUMENTATION_CODE: -1" &&
    !lines.some(l=>/INSTRUMENTATION_FAILED|INSTRUMENTATION_ABORTED|shortMsg=/.test(l)));
  const fields=results[0].slice(results[0].indexOf("=")+1).split(",");
  const image=fields.pop(),machine=abi==="arm64-v8a"?183:62;
  assert.deepEqual(fields,[phase,String(code),String(machine),before,after.sha256,String(after.bytes),goal]);
  assert(/^[a-f0-9]{64}$/.test(image));
  return {phase,code,machine,before,after:after.sha256,bytes:after.bytes,
    goal:goal==="-"?null:goal,surfacePng:image};
}

async function exercise(device,dir,id,build,goal,abi,progress) {
  assert(/^org\.eva\.t[a-f0-9]{24}$/.test(id));
  const {info,guard,call,shell}=device,probe=id+".test";
  const translation=info.abi!==abi;
  assert(abi===info.abi || (info.kind==="emulator" && info.armTranslationAvailable && abi==="arm64-v8a"));
  const record={abi,translation,stages:[],verifiedApks:[],removed:false};
  const known=new Map([[id,[build.old.apk,build.new.apk]],[probe,[build.probe]]]);
  const attempted=new Set();
  function listed(pkg) {
    assert(known.has(pkg));
    return shell("pm list packages -u --user 0 "+pkg).split("\n").filter(Boolean);
  }
  function current(pkg) {
    const rows=listed(pkg);
    assert(rows.every(r=>r==="package:"+id || r==="package:"+probe));
    if(!rows.includes("package:"+pkg))return null;
    const apk=installedPath(pkg,shell("pm path --user 0 "+pkg));
    const digest=shell("sha256sum "+apk).split(/\s+/)[0];
    assert(known.get(pkg).includes(digest),"Unrecognized install; refusing mutation");
    return digest;
  }
  async function install(name,pkg,expected,previous) {
    progress("install-"+name);
    const file=path.join(dir,"pair",name+".apk");
    assert(hash(fs.readFileSync(file))===expected);
    await guard();
    assert(current(pkg)===previous);
    attempted.add(pkg);
    const ok=call("install","--no-incremental","--streaming",previous?"-r":"-R","--user","0",
      "-t","--abi",abi,file);
    assert(/^Success$/m.test(ok));
    await guard();
    assert(current(pkg)===expected);
    // Filter on-device. Never collect a global package dump.
    const details=shell("dumpsys package "+pkg+" | grep -E '^[[:space:]]*(primaryCpuAbi|versionCode)='");
    assert(details.includes("primaryCpuAbi="+abi));
    if(pkg===id)assert(details.includes("versionCode="+build[name].code+" "));
    record.verifiedApks.push({name,sha256:expected,primaryCpuAbi:abi});
  }
  async function stage(phase,before,after) {
    progress("probe-"+phase);
    const version=phase==="seed"?build.old:build.new;
    await guard();
    assert(current(id)===version.apk && current(probe)===build.probe);
    const raw=shell("am instrument --user 0 -w -e phase "+phase+" -e expected "+before+
      " "+probe+"/org.evascript.nativeui.UpgradeProbe");
    record.stages.push(verifyStage(raw,phase,version.code,abi,before,after,phase==="upgrade"?goal.windows:"-"));
  }
  const one=checkpoint(1),two=checkpoint(2);
  await guard();
  assert(listed(id).length===0 && listed(probe).length===0,"Test ID already reserved");
  try {
    await install("old",id,build.old.apk,null);
    await install("probe",probe,build.probe,null);
    await stage("seed","-",one);
    await install("new",id,build.new.apk,build.old.apk);
    await stage("upgrade",one.sha256,two);
    await guard();
    assert(current(id)===build.new.apk);
    shell("am force-stop --user 0 "+id);
    await stage("restart",two.sha256,two);
    await stage("damage",two.sha256,checkpoint(2,true));
    await guard();
    return record;
  } finally {
    // Never use a package name alone to authorize removal, even after a
    // failed install. Only the exact signed artifacts from this call qualify.
    let errors=0;
    for(const pkg of [probe,id])if(attempted.has(pkg)){
      try{
        await guard();
        if(current(pkg)===null)continue;
        assert(/^Success$/m.test(shell("pm uninstall --user 0 "+pkg)));
        assert(current(pkg)===null);
      }catch{ errors++; }
    }
    if(errors){progress("cleanup-unverified");throw Error("Android cleanup not verified");}
    record.removed=true;
  }
}
module.exports={exercise,installedPath,verifyStage,checkpoint};
