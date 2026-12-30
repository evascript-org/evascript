"use strict";
// This opt-in runner neither creates a device nor selects a default transport.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const {randomBytes,createHash} = require("node:crypto");
const net = require("node:net");

function build(dir, ndk, abi, run) {
  const clang = path.resolve(ndk,"toolchains/llvm/prebuilt/windows-x86_64/bin/clang.exe");
  const arm = abi === "arm64-v8a";
  assert(arm || abi === "x86_64");
  const target = (arm ? "aarch64" : "x86_64")+"-linux-android26";
  const hashes = {};
  for (const app of ["relay","sink"]) {
    run(clang, ["--target="+target,"-std=c99","-O2","-ffp-contract=off","-Wall","-Wextra","-Werror",
      "-fPIE","-pie","-Wl,-z,max-page-size=16384,-z,relro,-z,now,-z,noexecstack",
      "-I"+app,app+"/eva_library.c","receiver.c","-lm","-o",app+".elf"],0,{cwd:dir});
    const b = fs.readFileSync(path.join(dir,app+".elf"));
    assert.equal(b.subarray(0,6).toString("hex"),"7f454c460201");
    assert.equal(b.readUInt16LE(16),3);
    assert.equal(b.readUInt16LE(18),arm ? 183 : 62);
    let loads = 0;
    for (let i=0,p=Number(b.readBigUInt64LE(32)); i<b.readUInt16LE(56); i++,p+=b.readUInt16LE(54)) {
      if (b.readUInt32LE(p) !== 1) continue;
      assert(b.readBigUInt64LE(p+48) >= 16384n);
      ++loads;
    }
    assert(loads > 0);
    hashes[app] = createHash("sha256").update(b).digest("hex");
  }
  return hashes;
}

function response(log) {
  const lines = log.trim().split(/\r?\n/);
  const end = /^result (0|-3) (\d+) (-|(?:[a-f0-9]{2})+)$/.exec(lines.pop());
  assert(end, "Invalid Android ABI response");
  assert.equal(+end[2],lines.filter(l => l.startsWith("effect ")).length);
  if (end[1] === "-3") {
    assert.equal(lines.length,0);
    assert.equal(end[3],"-");
    return {blocked:true};
  }
  return {log:lines.join("\n"),frame:Buffer.from(end[3] === "-" ? "" : end[3],"hex")};
}

// Check the already running loopback server before using the adb client.
// An absent or mismatched daemon must not be started or replaced by the test.
async function checkServer(port, version) {
  await new Promise((resolve,reject) => {
    const socket = net.createConnection({host:"127.0.0.1",port:+port});
    let reply = "";
    socket.setTimeout(3000, () => socket.destroy(new Error("ADB server timeout")));
    socket.once("error",reject);
    socket.once("connect", () => socket.write("000chost:version"));
    socket.on("data",b => {
      reply += b.toString("ascii");
      if (reply.length >= 12) socket.destroy();
    });
    socket.once("close",() => {
      if (/^OKAY0004[0-9a-f]{4}$/i.test(reply) && parseInt(reply.slice(8),16) === version) resolve();
      else reject(new Error("Expected a matching dedicated ADB server"));
    });
  });
}

async function verify(dir, [sdk,ndk,serial,port], compare, run) {
  assert(/^emulator-\d{4}$/.test(serial),"Only a dedicated emulator serial is accepted");
  const consolePort = +serial.slice(9);
  assert(consolePort >= 5554 && consolePort <= 5682 && consolePort%2 === 0);
  assert(/^[1-9]\d{3,4}$/.test(port) && +port >= 1024 && +port <= 65535 &&
    ![5037,consolePort,consolePort+1].includes(+port),"Supply a private ADB port");
  const adb = path.resolve(sdk,"platform-tools/adb.exe");
  const env = {...process.env,ANDROID_SERIAL:serial,ANDROID_ADB_SERVER_PORT:port,
    ADB_LOCAL_TRANSPORT_MAX_PORT:"1",ADB_MDNS:"0",ADB_MDNS_AUTO_CONNECT:"0"};
  delete env.ADB_SERVER_SOCKET;
  const version = /version 1\.0\.(\d+)/.exec(run(adb,["version"],0,{cwd:dir,env}));
  assert(version);
  await checkServer(port,+version[1]);
  const exec = (...a) => run(adb,["-H","127.0.0.1","-P",port,"-s",serial,...a],0,{cwd:dir,env,timeout:30000}).trim();
  const shell = cmd => exec("shell",cmd);
  const identify = () => shell("getprop ro.boot.qemu.avd_name; getprop ro.boot.qemu; getprop ro.kernel.qemu; "+
    "getprop ro.product.cpu.abi; getprop ro.build.version.sdk; cat /proc/sys/kernel/random/boot_id");
  const identity = identify();
  const [name,boot,kernel,abi,api,nonce] = identity.split(/\r?\n/);
  assert(name && (boot === "1" || kernel === "1") && +api >= 26 && nonce,"Expected an Android emulator");
  const offline = () => {
    assert.equal(identify(),identity,"Emulator changed");
    assert.equal(shell("cmd connectivity airplane-mode"),"enabled","Use an offline test emulator");
    assert.equal(shell("ip route"),"","Unexpected network route");
  };
  offline();
  const release = shell("getprop ro.build.version.release");
  const pageBytes = +shell("getconf PAGE_SIZE");
  assert(/^\d+(\.\d+)*$/.test(release) && pageBytes > 0);
  const files = build(dir,ndk,abi,run);
  const remote = "/data/local/tmp/eva-evolution-"+randomBytes(12).toString("hex");
  offline();
  shell("mkdir "+remote);
  try {
    for (const app of Object.keys(files)) {
      const target = remote+"/"+app;
      exec("push",path.join(dir,app+".elf"),target);
      assert.equal(shell("sha256sum "+target).split(/\s+/)[0],files[app]);
      shell("chmod 700 "+target);
    }
    const rows = compare((app,method,input) => {
      assert(Object.hasOwn(files,app) && /^[a-z]+$/.test(method) && input.length <= 4096);
      return response(shell(remote+"/"+app+" "+method+" "+(input.toString("hex") || "-")));
    });
    offline();
    return {executed:true,abi,api:+api,release,pageBytes,airplaneMode:true,rows,files};
  } finally {
    assert.equal(identify(),identity,"Refusing cleanup on another emulator");
    shell("rm -f "+remote+"/relay "+remote+"/sink && rmdir "+remote);
  }
}
module.exports = {verify,build,response};
