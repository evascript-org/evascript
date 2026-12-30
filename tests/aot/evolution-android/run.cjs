"use strict";
// One portable fixture with two independent programs. Only the entry adapters
// differ between a Windows command line and the library ABI.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const {spawnSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const {pathToFileURL} = require("node:url");
const {tmpdir} = require("node:os");
const root = path.resolve(__dirname,"../../..");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const hash = data => createHash("sha256").update(data).digest("hex");
const options = process.argv.slice(3);
assert(process.argv[2] && (!options.length || (options.length === 5 && options[0] === "--android")),
  "run.cjs <eva.exe> [--android <SDK> <NDK> emulator-<console-port> <private-adb-port>]");

function run(exe,args,status=0,opts={}) {
  const r = spawnSync(exe,args,{windowsHide:true,encoding:"utf8",timeout:120000,...opts});
  if (r.error) throw r.error;
  assert.equal(r.status,status,path.basename(exe)+" failed\n"+(r.stderr+r.stdout).slice(0,500));
  return r.stdout;
}

function build(dir, app) {
  const entry = '(import "./' + app + '.eva" :as app)\n';
  const cli = entry + '(fn send [e] (print "effect" (json e)))\n' +
    '(write-bytes "out.bin" (app/request (first (args)) (read-bytes "in.bin") send))\n';
  const lib = entry + '(import "std/extension" :as host)\n' +
    '(fn send [e] (host/call "effect" (json e)))\n' +
    '(fn handle [mode frame] (app/request mode frame send))\nhandle\n';
  fs.writeFileSync(path.join(dir, app+"-cli.eva"), cli);
  fs.writeFileSync(path.join(dir, app+"-lib.eva"), lib);
  const compile = (args, file, to) => run(compiler, ["build", ...args, app+file+".eva", "-o", app+to], 0, {cwd:dir});
  compile(["--windows","--tools"], "-cli", ".exe");
  compile(["--wasm","--library"], "-lib", ".wasm");
  compile(["--android","--library"], "-lib", "");
  const c = fs.readFileSync(path.join(dir,app,"eva_library.c"),"utf8");
  assert(c.includes("int32_t eva_library_call(") && !c.includes(dir) && !c.includes(root));
  assert.deepEqual(fs.readFileSync(path.join(dir,app,"eva_library.h")), fs.readFileSync(path.join(root,"runtime/eva_library.h")));
  const wasm = fs.readFileSync(path.join(dir,app+".wasm"));
  return {module:new WebAssembly.Module(wasm), aotSha256:hash(c), wasmSha256:hash(wasm)};
}

function windows(dir, app, method, input) {
  const out = path.join(dir,"out.bin");
  fs.writeFileSync(path.join(dir,"in.bin"), input);
  if (fs.existsSync(out)) fs.unlinkSync(out);
  const blocked = method === "blocked";
  const log = run(path.join(dir,app+".exe"), [method], blocked ? 1 : 0, {cwd:dir}).trim();
  if (blocked) {
    assert.equal(log, "EvaScript: Effects are disabled during an evolution query");
    assert(!fs.existsSync(out));
    return {blocked:true};
  }
  return {frame:fs.readFileSync(out), log};
}

function wasm(openLibrary, mod, method, input) {
  const lines = [], output = [];
  const instance = openLibrary(mod, {
    write: b => output.push(Buffer.from(b)),
    invoke(key, value) {
      assert.equal(key, "effect");
      lines.push("effect "+value);
      return "";
    }
  });
  if (method === "blocked") {
    assert.throws(() => instance.call(method,input), /EvaScript stopped \(1\)/);
    assert.equal(lines.length + output.length, 0);
    return {blocked:true};
  }
  const frame = Buffer.from(instance.call(method,input));
  lines.push(Buffer.concat(output).toString("utf8").trim());
  return {frame, log:lines.join("\n")};
}

function exercise(call, fromWindows) {
  const rows = [];
  function check(app, method, input, receipt, values) {
    const result = call(app,method,input);
    if (method === "blocked") {
      assert.deepEqual(result,{blocked:true});
      rows.push({app,method,blocked:true,effects:[]});
      return;
    }
    const lines = result.log.split(/\r?\n/);
    const actual = JSON.parse(lines.pop());
    const effects = lines.map(line => {
      assert(line.startsWith("effect "));
      return JSON.parse(line.slice(7));
    });
    assert.deepEqual(actual, receipt);
    assert.deepEqual(effects, values.map(n => ({id:"evt-"+n, value:n})));
    const frame = result.frame;
    if (receipt[0] === "invalid") assert.equal(frame.length,0);
    else assert.equal(frame.toString("ascii",0,4),"EVS1");
    rows.push({app,method,receipt:actual,effects,bytes:frame.length,sha256:hash(frame)});
    return frame;
  }
  const empty = Buffer.alloc(0);
  const seed = check("relay","start",empty,[[1,3],"saved","v1",2,[]],[1,3]);
  const v1 = fromWindows || seed;
  assert.deepEqual(seed,v1);
  const v2 = check("relay","bridge",v1,
    [[["resumed",[],"ready",14,"committed",[]],"duplicate-effect",[],5],"saved","v2",4,[]],[5]);
  const last = check("sink","continue",v2,
    [["resumed",[],"duplicate-effect",[],6],"saved","v2",5,[]],[6]);
  assert.deepEqual(check("sink","observe",last,[["resumed",[]],"saved","v2",5,[]],[]),last);
  assert.deepEqual(check("relay","stale",v1,
    [[["resumed",[],"ready",14,"stale",[]],true],"saved","v1",2,[]],[]),v1);
  check("sink","continue",v1,["invalid","version",[]],[]);
  const corrupt = Buffer.from(v1);
  corrupt[corrupt.length-1] ^= 1;
  check("relay","bridge",corrupt,["invalid","frame",[]],[]);
  check("relay","blocked",empty);
  // Valid EVS1 frames from a different producer, same channel and versions.
  const quietV1 = check("relay","emptyfirst",empty,[[1,3,[],[]],"saved","v1",2,[]],[]);
  const quietV2 = check("relay","emptysecond",empty,[["committed",5,[]],"saved","v2",4,[]],[]);
  assert.deepEqual([v1.length,v2.length,last.length],[82,132,143]);
  assert.deepEqual([quietV1.length,quietV2.length],[60,99]);
  assert.deepEqual(check("sink","observe",quietV2,[["resumed",[]],"saved","v2",4,[]],[]),quietV2);
  check("relay","bridge",quietV1,["invalid","ledger",[]],[]);
  check("sink","continue",quietV2,["invalid","ledger",[]],[]);
  return {seed,v2,last,rows};
}

async function main() {
  const {openLibrary} = await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
  const parent = fs.realpathSync(tmpdir());
  const dir = fs.mkdtempSync(path.join(parent,"eva-evolution-android-")), stamp = fs.lstatSync(dir);
  try {
    const compilerHash = hash(fs.readFileSync(compiler));
    const sources = {};
    for (const name of ["meter.eva","relay.eva","sink.eva","receiver.c","run.cjs","device.cjs"]) {
      const data = fs.readFileSync(path.join(__dirname,name));
      sources[name] = hash(data);
      if (!name.endsWith(".cjs")) fs.writeFileSync(path.join(dir,name),data,{flag:"wx"});
    }
    const programs = {relay:build(dir,"relay"), sink:build(dir,"sink")};
    const win = (...args) => windows(dir,...args);
    const reference = exercise(win);
    function compare(call) {
      const other = exercise(call,reference.seed);
      assert.deepEqual(other,reference);
      // The receiving process reads the actual foreign output.
      assert.deepEqual(win("sink","continue",other.v2).frame,other.last);
      return hash(JSON.stringify(other.rows));
    }
    const wasmRows = compare((app,...args) => wasm(openLibrary,programs[app].module,...args));
    const android = options.length
      ? await require("./device.cjs").verify(dir,options.slice(1),compare,run)
      : {executed:false};
    assert.equal(hash(fs.readFileSync(compiler)),compilerHash,"Compiler changed while testing");
    return {schema:"evascript.evolution-android/v1",compiler:compilerHash,sources,
      windows:hash(JSON.stringify(reference.rows)), wasmModules:{relay:programs.relay.wasmSha256,sink:programs.sink.wasmSha256},
      wasm:wasmRows, aot:{relay:programs.relay.aotSha256,sink:programs.sink.aotSha256},
      android,rows:reference.rows};
  } finally {
    const current = fs.lstatSync(dir);
    assert(!current.isSymbolicLink() && stamp.dev === current.dev && stamp.ino === current.ino);
    assert.equal(fs.realpathSync(dir),dir);
    assert.equal(path.dirname(dir),parent);
    assert(/^eva-evolution-android-[a-zA-Z0-9]+$/.test(path.basename(dir)));
    fs.rmSync(dir,{recursive:true,maxRetries:8,retryDelay:150});
  }
}
main().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
