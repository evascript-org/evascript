"use strict";
// Compile the real policy and two storage implementations in a private directory.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {spawnSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const {checkedPolicy} = require("../checked.cjs");
const digest = raw => createHash("sha256").update(raw).digest("hex");
const compiler = path.resolve(process.argv[2] || path.join(__dirname, "../../..",
  process.platform === "win32" ? "eva.exe" : "eva"));
const parent = fs.realpathSync(path.resolve(process.argv[3] || require("node:os").tmpdir()));
const dir = fs.mkdtempSync(path.join(parent, "eva-two-lanes-"));
const stamp = fs.lstatSync(dir);
const local = name => path.join(dir, name);
const source = name => fs.readFileSync(path.join(__dirname, name+".eva"), "utf8");
function eva(args) {
  const p = spawnSync(compiler, args, {
    cwd:dir, windowsHide:true, encoding:"utf8", timeout:60000,
    env:{...process.env, TEMP:dir, TMP:dir, TMPDIR:dir}
  });
  if (p.error) throw p.error;
  assert.equal(p.status, 0, p.stderr+p.stdout);
  return p.stdout.trim();
}
function solve() {
  const {result, proof, steps, source} = checkedPolicy(eva,dir);
  assert.deepEqual(steps.map(s => s.action), ["freeze","capture","restore","check","switch"]);
  return {result, proof, inputSha256:source, resultSha256:proof.resultSha256};
}
function compile(name, layout, shared) {
  const program = layout+"\n"+shared;
  fs.writeFileSync(local(name+".eva"), program, {flag:"wx"});
  eva(["build","--kernel","--wasm",name+".eva","-o",name+".wasm"]);
  const bytes = fs.readFileSync(local(name+".wasm"));
  const module = new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), [{module:"host",name:"deliver",kind:"function"}]);
  return {name, module, sourceSha256:digest(program), sha256:digest(bytes)};
}
// One simulated external reservation per name. An existing or uncertain
// reservation never authorizes dispatch. Never overwrite a previous record.
function once(name, record) {
  assert(["route","notify"].includes(name));
  let fd;
  try {
    fd = fs.openSync(local(name+".once"), "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(record)+"\n");
    fs.fsyncSync(fd);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
function run() {
  const policy = solve();
  const linear = source("linear"), ring = source("ring"), wire = source("protocol");
  // Deliberately deliver the newest ticket while consuming the oldest.
  // Encoding, state transitions, version and clock remain unchanged.
  const selector = "(fn selected [lane] (item lane 0))";
  assert.equal(ring.split(selector).length, 2);
  const faulty = ring.replace(selector, "(fn selected [lane] (item lane (- (size lane) 1)))");
  const builds = {
    linear:compile("linear", linear, wire),
    ring:compile("ring", ring, wire),
    faulty:compile("faulty", faulty, wire)
  };
  assert.equal(new Set(Object.values(builds).map(b => b.sha256)).size, 3);
  const experiment = require("./experiment.cjs");
  const result = experiment(policy.result, builds, once);
  const reservations = {};
  for (const name of ["notify","route"]) {
    reservations[name] = JSON.parse(fs.readFileSync(local(name+".once"), "utf8"));
    assert.deepEqual(reservations[name], result.writes[name]);
  }
  return {schema:"evascript.two-lanes/v1", ok:true, compiler:eva(["--version"]), policy,
    builds:Object.values(builds).map(({name, sourceSha256, sha256}) => ({name, sourceSha256, sha256})),
    ...result};
}
function cleanup() {
  const current = fs.lstatSync(dir);
  assert(current.isDirectory() && !current.isSymbolicLink() && stamp.dev === current.dev && stamp.ino === current.ino);
  assert.equal(fs.realpathSync(dir), dir);
  assert.equal(path.dirname(dir), parent);
  assert(/^eva-two-lanes-[A-Za-z0-9]+$/.test(path.basename(dir)));
  const files = ["route.once","notify.once"];
  for (const name of ["linear","ring","faulty"]) files.push(name+".eva",name+".wasm");
  for (const name of files) {
    const p = local(name);
    if (fs.existsSync(p)) {
      assert(fs.lstatSync(p).isFile() && fs.realpathSync(p) === p);
      fs.unlinkSync(p);
    }
  }
  fs.rmdirSync(dir);
}
let report;
try { report = run(); } finally { cleanup(); }
console.log(JSON.stringify(report));
