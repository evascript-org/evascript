"use strict";
// The customer has one binary. Empty PATH and no source checkout in the test tree.
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const win = process.platform === "win32";
const compiler = path.resolve(process.argv[2] || (win ? "eva.exe" : "eva"));
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "eva apps Ω "));
const at = (...parts) => path.join(root, ...parts);
const exe = at(win ? "renamed tool.exe" : "renamed tool");
const env = {...process.env, EVASCRIPT_COMPILER:at("missing"), EVASCRIPT_PWSH:at("missing")};
for (const k of Object.keys(env)) if (k.toLowerCase() === "path") env[k] = "";
const read = name => fs.readFileSync(at(name));
const write = (name, data) => fs.writeFileSync(at(name), data);
const manifest = name => JSON.parse(read(name + "/app.json"));
const matches = (a, b, description) => assert(a.equals(b), description);
function invoke(args, cwd = ".", failure = false, program = exe) {
  const r = spawnSync(program, args, {cwd:at(cwd), env, windowsHide:true, encoding:"utf8", timeout:45000});
  if (r.error) throw r.error;
  const text = r.stdout + r.stderr;
  assert(r.status !== null && (failure ? r.status > 0 : r.status === 0),
    args.join(" ") + " returned " + r.status + "\n" + text.slice(0, 1000));
  return text;
}
const rejects = (args, message, cwd = ".") => assert.match(invoke(args, cwd, true), message);
// Verify both directories in the deterministic, uncompressed project ZIP.
function entries(zip) {
  const data = read(zip), end = data.length - 22, out = new Map();
  assert.equal(data.readUInt32LE(end), 0x06054b50);
  const total = data.readUInt16LE(end+10);
  let pos = data.readUInt32LE(end+16);
  for (let i = 0; i < total; i++) {
    assert.equal(data.readUInt32LE(pos), 0x02014b50);
    assert.equal(data.readUInt16LE(pos+10), 0);
    const size = data.readUInt32LE(pos+24), len = data.readUInt16LE(pos+28);
    const name = data.toString("utf8", pos+46, pos+46+len);
    const local = data.readUInt32LE(pos+42), start = local+30+len;
    assert.equal(data.readUInt32LE(local), 0x04034b50);
    assert.equal(data.toString("utf8", local+30, start), name);
    assert.equal(data.readUInt32LE(local+18), size);
    assert(!out.has(name));
    out.set(name, {bytes:data.subarray(start, start+size), mode:data.readUInt16LE(pos+40)});
    pos += 46+len;
  }
  assert.equal(pos, end);
  return out;
}
function exercise() {
  fs.copyFileSync(compiler, exe);
  fs.chmodSync(exe, 0o755);
  fs.mkdirSync(at("templates/app"), {recursive:true});
  write("templates/app/ui.eva", "(fail \"Wrong template\")");
  fs.mkdirSync(at("android"));
  write("android/Pack-Project.ps1", "throw 'Unexpected local script'");
  const help = invoke(["--help"]);
  for (const verb of ["new","build","test","pack"]) {
    assert(help.includes("eva "+verb));
    assert.match(invoke([verb,"--help"]), /eva new .+--template/);
  }
  rejects(["new","bad.name"], /application name/);
  rejects(["new","CON"], /application name/);
  rejects(["new","Unknown","--template","other"], /Unknown template/);
  assert(!fs.existsSync(at("Unknown")));
  rejects(["build","."], /app.json/);
  invoke(["new","Counter"]);
  assert.equal(manifest("Counter").format,"eva-app/1");
  assert.equal(manifest("Counter").kind,"web");
  assert.deepEqual(fs.readdirSync(at("Counter")).sort(),
    [".gitignore","README.md","app.json","assets","platforms","scripts","src","tests"]);
  assert.match(read("Counter/.gitignore").toString(), /\/build\/\n\/dist\//);
  for (const dir of ["assets","scripts","platforms"]) assert(fs.existsSync(at("Counter",dir,".gitkeep")));
  const original = read("Counter/src/main.eva");
  rejects(["new","Counter","--template","console"], /new project directory/);
  matches(read("Counter/src/main.eva"), original, "new overwrote existing files");
  invoke(["build"], "Counter/src");
  assert.equal(read("Counter/build/.eva-build").toString(), "Counter");
  write("Counter/build/.eva-build","Other");
  rejects(["build","Counter"], /different application/);
  write("Counter/build/.eva-build","Counter");
  assert.match(invoke(["test"],"Counter"), /Passed 1 test/);
  const page = "Counter/dist/web/Counter.html", zip = "Counter/dist/packages/Counter.zip";
  assert.match(read(page).toString(), /WebAssembly/);
  matches(read(page), read("Counter/build/web/Counter.html"), "wrong staged output");
  write("Counter/dist/web/stale.txt", "old");
  write("Counter/assets/secret.jks", "private");
  write("Counter/assets/文 件.txt", "public");
  const doc = {...manifest("Counter"), assets:["assets/文 件.txt"], metadata:{number:1.25,open:true,owner:null}};
  const configure = patch => write("Counter/app.json", JSON.stringify({...doc,...patch}));
  configure({});
  invoke(["pack","--root","Counter"]);
  const contents = entries(zip);
  assert.deepEqual([...contents.keys()], ["Counter.html","assets/文 件.txt","README.md"]);
  matches(contents.get("Counter.html").bytes, read(page), "wrong ZIP payload");
  matches(contents.get("assets/文 件.txt").bytes, read("Counter/dist/web/assets/文 件.txt"), "asset mismatch");
  const previous = read(zip);
  invoke(["pack"],"Counter/src");
  matches(previous, read(zip), "repeated pack changed ZIP bytes");
  fs.mkdirSync(at("Counter/tests/sub"));
  write("Counter/tests/sub/bad.eva",'(fail "nested failure")');
  rejects(["test","Counter"], /nested failure/);
  rejects(["pack"], /nested failure/, "Counter");
  matches(previous, read(zip), "failed tests replaced the previous package");
  write("Counter/tests/sub/bad.eva",'(print "now passes")');
  assert.match(invoke(["test","Counter"]), /Passed 2 test/);
  for (const patch of [{format:"unknown"}, {product:"../other"}, {entry:"src/../other.eva"},
                      {assets:["assets/../app.json"]}, {assets:["assets/missing"]},
                      {assets:["assets/logo","assets/LOGO"]}]) {
    configure(patch);
    rejects(["build","Counter"], /eva-app\/1|Invalid|entry|public asset|Missing file/);
  }
  write("Counter/app.json", '{"id":"Counter","id":"Other"}');
  rejects(["build","Counter"], /Duplicate object key/);
  write("Counter/app.json", JSON.stringify(doc)+" extra");
  rejects(["test","Counter"], /JSON/);
  configure({});
  rejects(["pack","Counter","--apk"], /--apk needs/);
  rejects(["build","Counter","--target","unknown"], /Unknown build target/);
  rejects(["build","Counter","--web","--windows"], /Repeated/);
  rejects(["pack","Counter","--no-tests"], /Unknown option/);
  // The evolution template is an ordinary console app. Its contract,
  // migration and tests must come from the embedded SDK, even offline.
  assert.match(help, /--template [^\]]*evolution/);
  fs.mkdirSync(at("examples/continuity"), {recursive:true});
  write("examples/continuity/main.eva", "(fail \"Wrong example\")");
  invoke(["new","Dispatch","--template","evolution"]);
  assert.equal(manifest("Dispatch").kind, "console");
  assert.match(read("Dispatch/src/dispatch.eva").toString(), /\(evolution dispatch/);
  const checks = invoke(["test","Dispatch"]);
  assert.match(checks, /Evolution checks passed/);
  assert.match(checks, /Rebuild checks passed/);
  assert.match(checks, /Discovery checks passed/);
  assert.match(checks, /Wiring checks passed/);
  const capacity = JSON.parse(invoke(["run","src/capacity.eva"],"Dispatch"));
  assert.deepEqual([capacity.detected.priority,capacity.action,capacity.decision,capacity.nextSearch],
    [2,"repaired",[2,2],0]);
  const discovery = invoke(["run","src/discover.eva"], "Dispatch");
  assert.match(discovery, /:reachable :ambiguous/);
  assert.match(discovery, /:reason :separate/);
  assert.match(discovery, /:hidden \[:rack :sealing\]/);
  assert.match(discovery, /:committed :line-v2 :effects \[\]/);
  assert.match(discovery, /:shipped 4 3 5/);
  const linked = invoke(["run","src/connect.eva"], "Dispatch");
  assert.match(linked, /:history \[2\] :reason :wire/);
  assert.match(linked, /:order \[1 0\]/);
  assert.match(linked, /:comparisons 39 :committed :connected/);
  assert.match(linked, /:graduates 1 2/);
  const rebuilt = invoke(["run","src/rebuild.eva"], "Dispatch");
  assert.match(rebuilt, /:committed :stock-v2 :effects \[\]/);
  assert.match(rebuilt, /:reserved 5 3/);
  assert.match(rebuilt, /reservation-43/);
  invoke(["build","Dispatch"]);
  const generated = JSON.parse(invoke(["synth","assets/reservations.json","-o","build/recovered.eva"],"Dispatch"));
  assert.equal(generated.status, "ready");
  assert.equal(generated.cases, 5);
  invoke(["check","build/recovered.eva"], "Dispatch");
  const connected = JSON.parse(invoke(["synth","assets/school.json","-o","build/connected.eva"],"Dispatch"));
  assert.equal(connected.status, "ready");
  assert.deepEqual(connected.order, [1,0]);
  invoke(["check","build/connected.eva"],"Dispatch");
  const image = win ? "windows/Dispatch.exe" : "linux/Dispatch.elf";
  const output = invoke([], "Dispatch", false, at("Dispatch/dist", image));
  assert.match(output, /:history \[:join :join :serve\]/);
  assert.match(output, /:selected :fifo/);
  invoke(["pack","Dispatch"]);
  const archive = entries("Dispatch/dist/packages/Dispatch.zip");
  matches(archive.get(path.basename(image)).bytes, read("Dispatch/dist/"+image), "wrong evolution app");
  // A normal project consumes just a generated decision. No executable or
  // output path is configurable. Always recheck the rules before each verb.
  assert.match(help,/--template [^\]]*goal/);
  invoke(["new","Orders","--template","goal"]);
  const assignment=manifest("Orders"), decision="Orders/build/goal/decision.eva";
  assert.equal(assignment.kind,"console");
  assert.equal(assignment.goal,"assets/dispatch.goal");
  const policy="Orders/assets/dispatch.goal", originalRule=read(policy).toString();
  const appPath="Orders/dist/"+(win?"windows/Orders.exe":"linux/Orders.elf");
  const answer=()=>JSON.parse(invoke([],"Orders",false,at(appPath))).decision;
  assert(!fs.existsSync(at(decision)));
  const created=invoke(["test"],"Orders/src");
  assert.match(created,/"status":"ready"/);
  assert.match(created,/Goal application checks passed/);
  assert.match(invoke(["build","Orders"]),/"searched":0/);
  const first=read(decision);
  assert.deepEqual(answer(),[3,2]);
  // Changing the objective must propagate through pack, without shipping
  // rule files, examples or the source of the generated decision.
  write(policy,originalRule.replace("maximize sent","minimize sent"));
  assert.match(invoke(["pack","Orders"]),/"changed":true/);
  assert.deepEqual(answer(),[0,5]);
  const prior=read(decision), priorApp=read(appPath), priorZip=read("Orders/dist/packages/Orders.zip");
  assert(!first.equals(prior));
  assert.deepEqual([...entries("Orders/dist/packages/Orders.zip").keys()].sort(),
    [path.basename(appPath),"README.md"].sort());
  const unchanged=()=>{
    matches(read(decision),prior,"last valid decision replaced");
    matches(read(appPath),priorApp,"installed application changed");
    matches(read("Orders/dist/packages/Orders.zip"),priorZip,"installed package changed");
    assert(!fs.existsSync(at("Orders/build/goal/next.eva")));
  };
  for(const [verb,bad,status] of [
    ["build",originalRule.replace("maximize sent",""),"ambiguous"],
    ["test",originalRule.replace("maximize sent","require exact: sent > stock"),"conflict"],
    ["pack",originalRule.replace("500000","0"),"unknown"],
    ["build",originalRule.replace("sent <= stock","sent <= missing"),"invalid"]
  ]){
    write(policy,bad);
    rejects([verb,"Orders"],new RegExp('"status":"'+status+'"'));
    unchanged();
  }
  for(const goal of ["../Orders/assets/dispatch.goal","src/main.eva","assets/../src/policy.goal"]){
    write("Orders/app.json",JSON.stringify({...assignment,goal}));
    rejects(["build","Orders"],/under assets/);
    unchanged();
  }
  write("Orders/app.json",JSON.stringify({...assignment,goal:"assets/dispatch.zh-CN.goal"}));
  write(decision,"(print 777)\n");
  rejects(["build","Orders"],/"reason":"candidate"/);
  assert.equal(read(decision).toString(),"(print 777)\n");
  write(decision,prior);
  write("Orders/build/goal/next.eva","in use");
  rejects(["test","Orders"],/staging path/);
  assert.equal(read("Orders/build/goal/next.eva").toString(),"in use");
  fs.unlinkSync(at("Orders/build/goal/next.eva"));
  unchanged();
  assert.match(invoke(["build","Orders"]),/"changed":true/);
  assert.deepEqual(answer(),[3,2]);
  assert.deepEqual(fs.readdirSync(at("Orders/src")),["main.eva"]);
  assert.deepEqual(fs.readdirSync(at("Orders/build/goal")),["decision.eva"]);
  invoke(["new","Worker","--template","console"]);
  fs.mkdirSync(at("Worker/build"));
  write("Worker/build/keep","existing");
  invoke(["build","Worker"]);
  assert(!fs.existsSync(at("Worker/build/.eva-build")));
  assert.equal(read("Worker/build/keep").toString(),"existing");
  const host = win ? "windows/Worker.exe" : "linux/Worker.elf";
  assert.match(invoke([], "Worker", false, at("Worker/dist",host)), /Hello from Worker!/);
  invoke(["build","--wasm","Worker"]);
  assert(WebAssembly.validate(read("Worker/dist/wasm/Worker.wasm")));
  invoke(["build","--wasm","Worker/src/main.eva","-o","original.wasm"]);
  matches(read("original.wasm"), read("Worker/dist/wasm/Worker.wasm"), "single-file build changed");
  invoke(["pack","Worker","--target","linux"]);
  const linux = entries("Worker/dist/packages/Worker.zip").get("Worker.elf");
  assert.equal(linux.mode, 0o100755);
  matches(linux.bytes, read("Worker/dist/linux/Worker.elf"), "wrong Linux image");
  fs.renameSync(at("Worker/tests/smoke.eva"),at("Worker/tests/smoke.txt"));
  rejects(["test","Worker"], /No .eva test/);
  invoke(["new","Desk","--template","desktop"]);
  invoke(["pack","Desk"]);
  assert.equal(entries("Desk/dist/packages/Desk.zip").get("Desk.exe").bytes.toString("ascii",0,2), "MZ");
  invoke(["new","My-Phone","--template","android"]);
  invoke(["pack","My-Phone"]);
  const mobileZip = "My-Phone/dist/packages/My-Phone.zip", mobile = entries(mobileZip);
  for (const name of ["native/eva_native.c","native/eva_native.h","android/Build-Native.ps1",
                      "android/Pack-Project.ps1","android/native/bridge.c","android/host/EvaActivity.java"]) {
    assert(mobile.get(name).bytes.length > 100, name);
  }
  assert.equal(JSON.parse(mobile.get("android.json").bytes).applicationId, "org.evascript.app.my_phone");
  const portable = read(mobileZip);
  rejects(["pack","--apk","My-Phone"], win ? /EVASCRIPT_PWSH/ : /requires Windows/);
  matches(read(mobileZip), portable, "unavailable Android toolchain damaged source kit");
  if (win) {
    // The SDK beside the executable has a changed pack script. The host
    // must refuse it before starting any external process.
    for (const [name, item] of mobile) {
      if (!name.startsWith("android/") || name==="android/Pack-Project.ps1") continue;
      assert(!name.includes("..") && !name.includes("\\") && !name.includes(":"));
      fs.mkdirSync(path.dirname(at(name)), {recursive:true});
      write(name, item.bytes);
    }
    env.EVASCRIPT_PWSH = at("placeholder.exe");
    write("placeholder.exe","no executable");
    rejects(["pack","--apk","My-Phone"], /Android SDK host file differs/);
    matches(read(mobileZip), portable, "modified Android host damaged source kit");
  }
  const phone = manifest("My-Phone");
  phone.android[0].applicationId = "com.invalid.DASH-test";
  write("My-Phone/app.json", JSON.stringify(phone));
  rejects(["pack","My-Phone"], /applicationId/);
  matches(read(mobileZip), portable, "invalid Android ID damaged source kit");

  // An existing symlink or Windows junction cannot redirect generated files.
  invoke(["new","Linked"]);
  fs.mkdirSync(at("outside"));
  const link = at("Linked/build");
  fs.symlinkSync(at("outside"), link, win ? "junction" : "dir");
  try {
    rejects(["build","Linked"], /without links/);
    assert.deepEqual(fs.readdirSync(at("outside")), []);
  } finally {
    fs.unlinkSync(link);
  }
  console.log("Standalone project commands passed with all six templates, five targets and an empty PATH.");
}
try {
  exercise();
} finally {
  assert.equal(fs.realpathSync(root), root);
  assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
  assert(path.basename(root).startsWith("eva apps Ω "));
  fs.rmSync(root, {recursive:true, force:true, maxRetries:3});
}
