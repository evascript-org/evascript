"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const demo = path.resolve(__dirname, "..");
const root = path.resolve(demo, "../../..");
const tools = path.join(root, "tests/aot");
const {localBuild} = require(path.join(tools, "native-host.cjs"));
const hash = raw => createHash("sha256").update(raw).digest("hex");

function execute(file, args, cwd, input) {
  const p = spawnSync(file, args, {cwd, input, encoding:"utf8", windowsHide:true, timeout:90000});
  if (p.error) throw p.error;
  assert.equal(p.status, 0, p.stderr+p.stdout);
  return p.stdout.trim();
}
function build(dir, compiler, layout, approved) {
  const read = name => fs.readFileSync(path.join(demo, name+".eva"), "utf8");
  const source = read(layout)+"\n"+read("protocol");
  assert.equal(hash(source), approved.sourceSha256);
  fs.writeFileSync(path.join(dir, layout+".eva"), source, {flag:"wx"});
  execute(compiler, ["build","--kernel","--wasm",layout+".eva","-o",layout+".wasm"], dir);
  const wasm = fs.readFileSync(path.join(dir, layout+".wasm"));
  assert.equal(hash(wasm), approved.sha256);
  execute(compiler, ["build","--android","--kernel",layout+".eva","-o",layout], dir);
  const folder = path.join(dir, layout);
  const header = fs.readFileSync(path.join(folder, "eva_kernel.h"));
  assert(header.equals(fs.readFileSync(path.join(root, "runtime/eva_kernel.h"))));
  const c = fs.readFileSync(path.join(folder, "eva_kernel.c"));
  assert(!c.includes(dir) && !c.includes(demo));
  const receiver = path.relative(tools, path.join(__dirname, "receiver.c"));
  const binary = localBuild(folder, "eva_kernel", receiver);
  const exe = fs.readFileSync(binary);
  const files = {source:hash(source), wasm:hash(wasm), kernel:hash(c), header:hash(header),
    receiver:hash(fs.readFileSync(path.join(folder, "host.c"))), binary:hash(exe)};
  if (process.platform === "win32") {
    const pe = exe.readUInt32LE(60);
    assert.equal(exe.readUInt16LE(0),0x5a4d);
    assert.equal(exe.readUInt32LE(pe),0x4550);
    assert.equal(exe.readUInt16LE(pe+4),0x8664);
    assert.equal(exe.readUInt16LE(pe+24),0x20b);
    files.nativeFormat = "PE32+ x86_64";
  }
  return {folder, binary, module:new WebAssembly.Module(wasm), files};
}

function elf(file, machine, program) {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(0,6).toString("hex"), "7f454c460201");
  assert.equal(b.readUInt16LE(16), 3); // shared object or position-independent executable
  assert.equal(b.readUInt16LE(18), machine);
  const ph = Number(b.readBigUInt64LE(32)), step = b.readUInt16LE(54);
  const loads = [];
  let interpreter = false, relro = false, nonExecutableStack = false;
  for (let i = 0; i < b.readUInt16LE(56); ++i) {
    const base = ph+i*step, type = b.readUInt32LE(base), flags = b.readUInt32LE(base+4);
    if (type === 1) {
      const alignment = b.readBigUInt64LE(base+48);
      assert(alignment >= 16384n);
      assert.equal((b.readBigUInt64LE(base+8)-b.readBigUInt64LE(base+16)) % alignment, 0n);
      assert.notEqual(flags & 3, 3);
      loads.push(Number(alignment));
    }
    if (type === 3) interpreter = true;
    if (type === 0x6474e552) relro = true;
    if (type === 0x6474e551) nonExecutableStack = !(flags & 1);
  }
  assert(loads.length && relro && nonExecutableStack && interpreter === program);
  return {machine, pageAlignments:loads, bytes:b.length, sha256:hash(b), interpreter, relro, nonExecutableStack};
}
function crossBuild(ndk, targets) {
  if (!ndk) return {compiled:false, executed:false};
  const windows = process.platform === "win32";
  const host = {win32:"windows-x86_64",linux:"linux-x86_64",darwin:"darwin-x86_64"}[process.platform];
  const tool = name => path.join(ndk,"toolchains/llvm/prebuilt",host,"bin",name+(windows ? ".exe" : ""));
  const revision = fs.readFileSync(path.join(ndk,"source.properties"),"utf8").match(/Pkg\.Revision\s*=\s*(\S+)/)[1];
  const builds = [];
  for (const [layout, {folder}] of Object.entries(targets)) {
    for (const [abi, triple, machine] of [["arm64-v8a","aarch64",183],["x86_64","x86_64",62]]) {
      const flags = ["--target="+triple+"-linux-android26","-std=c99","-O2","-ffp-contract=off",
        "-Wall","-Wextra","-Werror","-Wl,-z,max-page-size=16384,-z,relro,-z,now,-z,noexecstack,--no-undefined"];
      const library = "libqueue-"+abi+".so", runner = "receiver-"+abi;
      execute(tool("clang"), [...flags,"-fPIC","-shared","-Wl,-soname,"+library,
        "eva_kernel.c","-o",library], folder);
      const exports = execute(tool("llvm-nm"), ["-D","--defined-only",library], folder);
      for (const symbol of ["create","destroy","call","memory","error","import_count"]) {
        assert(exports.split(/\r?\n/).some(row => row.endsWith(" eva_kernel_"+symbol)));
      }
      execute(tool("clang"), [...flags,"-fPIE","-pie","host.c","./"+library,"-o",runner], folder);
      const deps = execute(tool("llvm-readelf"), ["-d",runner], folder);
      assert(deps.includes("["+library+"]"));
      builds.push({layout, abi, library:elf(path.join(folder,library),machine,false),
        receiver:elf(path.join(folder,runner),machine,true)});
    }
  }
  return {compiled:true, executed:false, minSdk:26, revision, builds};
}

// No recursive delete on an unchecked path. Inspect the entire private tree
// first, reject links, then remove only its files and now-empty directories.
function cleanup(dir, parent, stamp) {
  const current = fs.lstatSync(dir);
  assert.equal(current.ino, stamp.ino);
  assert.equal(current.dev, stamp.dev);
  assert.equal(path.dirname(dir), parent);
  assert(/^eva-queue-native-[A-Za-z0-9]+$/.test(path.basename(dir)));
  const guest = path.join(dir,"guest");
  const started = path.join(guest,"started"), stopped = path.join(guest,"stopped");
  const pending = [];
  function inspect(file) {
    const s = fs.lstatSync(file);
    assert(!s.isSymbolicLink() && fs.realpathSync(file) === file);
    assert(file === dir || file.startsWith(dir+path.sep));
    if (s.isDirectory()) for (const leaf of fs.readdirSync(file)) inspect(path.join(file,leaf));
    else assert(s.isFile() && !s.isSymbolicLink());
    // Probe emulator logs first. Preserve raw replies and the shutdown
    // receipt until all other files and their subdirectories have gone.
    const name = path.basename(file);
    let order = s.isDirectory() ? 2 : 1;
    if (file === guest || file === dir) order = 5;
    else if (path.dirname(file) === guest && !s.isDirectory()) {
      if (/^(qemu|server)\.(out|err)$/.test(name)) order = 0;
      if (name.endsWith(".jsonl")) order = 3;
      if (["started","stopped","result.json"].includes(name)) order = 4;
    }
    pending.push({file, s, order});
  }
  inspect(dir);
  if (fs.existsSync(started)) {
    const tag = fs.readFileSync(started,"utf8");
    assert.match(tag,/^EvaQueue[0-9a-f]{12}$/);
    assert(fs.existsSync(stopped) && fs.readFileSync(stopped,"utf8") === tag,
      "Cannot confirm emulator shutdown. Preserving isolated workspace " + dir);
    const session = JSON.parse(fs.readFileSync(path.join(guest,"result.json")));
    assert(session.closed === true && session.avd === tag);
    assert.deepEqual(session.openPorts,[]);
  }
  const wait = new Int32Array(new SharedArrayBuffer(4));
  const deadline = performance.now()+30000;
  for (const {file,s} of pending.sort((a,b) => a.order-b.order)) {
    for (;;) {
      try {
        const item = fs.lstatSync(file);
        assert(!item.isSymbolicLink() && item.dev === s.dev && item.ino === s.ino &&
          item.isDirectory() === s.isDirectory() && fs.realpathSync(file) === file);
        if (s.isDirectory()) fs.rmdirSync(file); else fs.unlinkSync(file);
        break;
      } catch (error) {
        // Windows can still have a redirected handle open briefly after
        // both the launcher and its child have exited.
        if (!["EBUSY","EPERM","EACCES"].includes(error.code) || performance.now() >= deadline) throw error;
        Atomics.wait(wait,0,0,200);
      }
    }
  }
}
function verify(check, onBuilt, args = process.argv.slice(2)) {
  const ix = args.indexOf("--ndk");
  if (ix !== -1) assert.equal(ix, args.length-2, "Use --ndk <directory> after positional arguments");
  const ndk = ix < 0 ? null : path.resolve(args.splice(ix, 2)[1]);
  assert(args.length <= 2);
  const compiler = path.resolve(args[0] || path.join(root,process.platform === "win32" ? "eva.exe" : "eva"));
  const parent = fs.realpathSync(path.resolve(args[1] || require("node:os").tmpdir()));
  const prior = {TEMP:process.env.TEMP,TMP:process.env.TMP,TMPDIR:process.env.TMPDIR};
  const dir = fs.mkdtempSync(path.join(parent, "eva-queue-native-"));
  const stamp = fs.lstatSync(dir);
  let failed;
  try {
    process.env.TEMP = process.env.TMP = process.env.TMPDIR = dir;
    const trace = JSON.parse(execute(process.execPath, [path.join(demo, "run.cjs"), compiler, dir], dir));
    assert(trace.ok && trace.cutover.ok && trace.policy.result.status === "ok");
    const targets = {};
    for (const layout of ["linear","ring"]) {
      targets[layout] = build(dir, compiler, layout, trace.builds.find(b => b.name === layout));
    }
    const results = check(targets, trace);
    const android = crossBuild(ndk, targets);
    if (onBuilt) onBuilt({dir, targets, trace, results, android});
    return {schema:"evascript.queue-portable/v1", ok:true, compiler:trace.compiler,
      platform:process.platform, arch:process.arch, policy:trace.policy.resultSha256,
      files:{linear:targets.linear.files,ring:targets.ring.files}, ...results, android};
  } catch (error) {
    failed = error;
    throw error;
  } finally {
    for (const [key,value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    try {
      cleanup(dir, parent, stamp);
    } catch (error) {
      if (failed) throw new AggregateError([failed,error],"Verification and cleanup both failed");
      throw error;
    }
  }
}
module.exports = {execute, hash, verify, cleanup};
