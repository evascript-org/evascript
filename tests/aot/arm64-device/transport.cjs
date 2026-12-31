"use strict";
// No auto-discovery. Use only a pre-existing, explicitly selected loopback
// daemon. The runner never starts, pairs, changes settings or disconnects.
const assert=require("node:assert/strict");
const cp=require("node:child_process"),net=require("node:net"),path=require("node:path");

function select(args,env) {
  if(!args.length) return null;
  const [mode,port,...rest]=args, serial=env.EVA_ARM_TEST_SERIAL;
  assert(["--emulator","--usb"].includes(mode) && /^\d{4,5}$/.test(port));
  assert(+port>=1024 && +port<=65535 && +port!==5037 && String(+port)===port);
  const physical=mode==="--usb";
  if(physical){
    assert(!rest.length && env.EVA_ARM_TEST_TARGET==="authorized-dedicated-usb");
    assert(typeof serial==="string" && /^[a-zA-Z0-9_-]{4,96}$/.test(serial) && !/^emulator-/i.test(serial));
  }else{
    assert(!rest.length || (rest.length===1 && rest[0]==="--arm-translation"));
    assert(/^emulator-\d{4}$/.test(serial) && /^[\w.-]{1,80}$/.test(env.EVA_ARM_TEST_TARGET||""));
    const n=+serial.slice(9);
    assert(n>=5554 && n<=5682 && n%2===0 && ![n,n+1].includes(+port));
  }
  return {serial,port,physical,tag:env.EVA_ARM_TEST_TARGET,translation:!!rest.length};
}

function server(port,request) {
  return new Promise((resolve,reject)=>{
    const socket=net.createConnection({host:"127.0.0.1",port:+port});
    let s="";
    socket.setTimeout(3000,()=>socket.destroy(Error("ADB timeout")));
    socket.once("error",reject);
    socket.once("connect",()=>socket.write(request.length.toString(16).padStart(4,"0")+request));
    socket.on("data",b=>{
      s+=b.toString("utf8");
      if(s.length>=8 && (s.length>=8+parseInt(s.slice(4,8),16) || s.length>8192)) socket.destroy();
    });
    socket.once("close",()=>{
      if(/^OKAY[\da-f]{4}/i.test(s) && s.length===8+parseInt(s.slice(4,8),16)) resolve(s.slice(8));
      else reject(Error("Private ADB server required"));
    });
  });
}

function single(config,raw) {
  const lines=raw.trim().split(/\r?\n/);
  assert(lines.length===1);
  const [id,state,...fields]=lines[0].trim().split(/\s+/);
  const transport=fields.filter(f=>/^transport_id:[1-9]\d*$/.test(f));
  assert(id===config.serial && state==="device" && transport.length===1);
  return transport[0].slice(13);
}
const properties=["ro.boot.qemu.avd_name","ro.boot.qemu","ro.kernel.qemu","ro.product.cpu.abi",
  "ro.product.cpu.abilist","ro.build.version.sdk","ro.dalvik.vm.native.bridge","ro.hardware","ro.product.device"];
const identity=properties.map(k=>"getprop "+k).join("; ")+
  "; uname -m; getconf PAGE_SIZE; am get-current-user; cat /proc/sys/kernel/random/boot_id";
function inspect(config,raw) {
  const parts=raw.trimEnd().split(/\r?\n/);
  const [name,a,b,abi,list,api,bridge,hardware,device,kernel,page,user,boot]=parts;
  assert(parts.length===13 && /^[\da-f-]{36}$/.test(boot) && user==="0" && /^\d{2}$/.test(api) && +api>=26);
  assert(["4096","16384","65536"].includes(page) && list.split(",")[0]===abi);
  const translated=list.split(",").includes("arm64-v8a") && bridge==="libndk_translation.so";
  if(config.physical) {
    assert(!name && [a,b,bridge].every(v=>!v||v==="0"));
    assert(abi==="arm64-v8a" && kernel==="aarch64" && hardware && device);
    assert(!/generic|sdk|x86|ranchu|goldfish|qemu|vbox|cuttlefish|vsoc|redroid|emulator/i.test(hardware+" "+device+" "+list));
  }else{
    assert(name===config.tag && (a==="1"||b==="1") && abi==="x86_64" && kernel==="x86_64");
    if(config.translation) assert(translated);
  }
  return {kind:config.physical?"usb-arm64":"emulator",kernel,abi,api:+api,pageBytes:+page,
    armTranslationAvailable:translated,physicalExecution:false};
}

async function open(config,sdk,cwd) {
  const {port,serial}=config;
  const adb=path.resolve(sdk,"platform-tools/adb.exe");
  const env={...process.env,ANDROID_SERIAL:serial,ANDROID_ADB_SERVER_PORT:port,
    ADB_LOCAL_TRANSPORT_MAX_PORT:"1",ADB_MDNS:"0",ADB_MDNS_AUTO_CONNECT:"0"};
  for(const k of ["ADB_TRACE","ADB_SERVER_SOCKET","ANDROID_ADB_SERVER_ADDRESS"])delete env[k];
  const invoke=(args,timeout=30000)=>{
    const r=cp.spawnSync(adb,args,{cwd,env,timeout,windowsHide:true,encoding:"utf8",maxBuffer:1<<20});
    assert(!r.error && r.status===0,"Private ADB request failed");
    return r.stdout.replace(/\r/g,"");
  };
  const version=/version 1\.0\.(\d+)/.exec(invoke(["version"]));
  assert(version && +version[1]===parseInt(await server(port,"host:version"),16));
  const transport=single(config,await server(port,"host:devices-l"));
  if(config.physical) assert((await server(port,"host-usb:get-serialno"))===serial);
  const call=(...args)=>invoke(["-H","127.0.0.1","-P",port,"-t",transport,...args],90000);
  const shell=cmd=>call("shell",cmd).trimEnd();
  const first=shell(identity), info=inspect(config,first);
  const guard=async()=>{
    assert(single(config,await server(port,"host:devices-l"))===transport);
    assert(shell(identity)===first,"Transport changed");
    if(!config.physical) {
      assert(shell("cmd connectivity airplane-mode")==="enabled" && !shell("ip route"));
    }
  };
  await guard();
  return {call,shell,info,guard};
}
module.exports={select,single,inspect,open};
