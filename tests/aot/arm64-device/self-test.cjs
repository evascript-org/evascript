"use strict";
const assert=require("node:assert/strict");
const {select,single,inspect}=require("./transport.cjs");
const {checkpoint,installedPath,verifyStage,exercise}=require("./upgrade.cjs");
const {elf}=require("./goal.cjs");

async function selfTest(){
  let rejected=0;
  const deny=fn=>{assert.throws(fn);++rejected;};
  const env={EVA_ARM_TEST_SERIAL:"test123",EVA_ARM_TEST_TARGET:"authorized-dedicated-usb"};
  assert.equal(select([],env),null);
  for(const port of ["0","80","5037","650000","NaN"]) deny(()=>select(["--usb",port],env));
  for(const serial of ["","emulator-5560","192.0.2.1:5555","a b c"])
    deny(()=>select(["--usb","14560"],{...env,EVA_ARM_TEST_SERIAL:serial}));
  deny(()=>select(["--usb","14560"],{...env,EVA_ARM_TEST_TARGET:""}));
  const config=select(["--usb","14560"],env);
  const online="test123 device transport_id:17";
  assert.equal(single(config,online),"17");
  for(const listing of ["",online+"\n"+online,"test123 offline transport_id:17",
    "test123 unauthorized transport_id:17","other device transport_id:17"]) deny(()=>single(config,listing));
  const props=["","","","arm64-v8a","arm64-v8a","36","0","board","lab","aarch64","16384","0","12345678-0000-0000-0000-000000000000"];
  assert.equal(inspect(config,props.join("\n")).pageBytes,16384);
  for(const [i,bad] of [[0,"AVD"],[1,"1"],[2,"1"],[3,"x86_64"],[4,"x86_64,arm64-v8a"],[5,"25"],
    [6,"libndk_translation.so"],[7,"ranchu"],[8,"generic"],[9,"x86_64"],[10,"1024"],[11,"10"],[12,""]])
    deny(()=>inspect(config,props.with(i,bad).join("\n")));
  const pkg="org.eva.t"+"a".repeat(24),p="package:/data/app/~~abc=/"+pkg+"-abc=/base.apk";
  assert.equal(installedPath(pkg,p),p.slice(8));
  for(const bad of [p.replace(pkg,"other"),p+"\n"+p,p.replace("~~abc=",".."),p.replace("base","split")])
    deny(()=>installedPath(pkg,bad));
  const saved=checkpoint(1);
  assert.equal(saved.sha256,"60521d8815fd119a682be6a2e2747520e8991e64dc8f4d806a32a610a3b796d3");
  const output="INSTRUMENTATION_RESULT: eva=seed,40000,183,-,"+saved.sha256+",47,-,"+"e".repeat(64)+"\nINSTRUMENTATION_CODE: -1";
  const read=raw=>verifyStage(raw,"seed",40000,"arm64-v8a","-",saved,"-");
  read(output);
  for(const bad of [output.replace("183","62"),output.replace("40000","50000"),output.replace(",47,",",48,"),
    output.replace(": -1",": 0"),output.replace(saved.sha256,"f".repeat(64))]) deny(()=>read(bad));
  const b=Buffer.alloc(120);
  b.write("7f454c460201","hex"); b.writeUInt16LE(3,16); b.writeUInt16LE(183,18);
  b.writeBigUInt64LE(64n,32); b.writeUInt16LE(56,54); b.writeUInt16LE(1,56);
  b.writeUInt32LE(1,64); b.writeBigUInt64LE(16384n,112); elf(b,"arm64-v8a");
  for(const [p,n] of [[18,62],[80,1],[112,4096],[112,24576],[68,3]]){
    const bad=Buffer.from(b); bad.writeUInt16LE(n,p); deny(()=>elf(bad,"arm64-v8a"));
  }
  let writes=0;
  const fake={guard:async()=>{},info:{abi:"arm64-v8a"},call(){writes++;},
    shell(cmd){if(!cmd.startsWith("pm list packages"))writes++;return "package:"+pkg;}};
  await assert.rejects(exercise(fake,"",pkg,{old:{},new:{}},{},"arm64-v8a",()=>{}),/already reserved/);
  assert.equal(writes,0);++rejected;
  return {rejected,changedExistingApps:false};
}
module.exports={selfTest};
