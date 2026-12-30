"use strict";
// Only synthetic fixtures enter the process. Each suite owns a distinct tree.
const assert = require("node:assert/strict");
const cp = require("node:child_process"), fs = require("node:fs"), os = require("node:os");
const path = require("node:path"), {createHash} = require("node:crypto");
const root = path.resolve(__dirname, "../..");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const viewer = path.resolve(process.argv[3] || "EvaView.exe");
const read = f => fs.readFileSync(f, "utf8");
const hash = data => createHash("sha256").update(data).digest("hex");
function run(exe, args, status = 0, opts = {}) {
  const r = cp.spawnSync(exe, args.map(String), {cwd:root, windowsHide:true, encoding:"utf8",
    timeout:120000, maxBuffer:8<<20, ...opts});
  if (r.error) throw r.error;
  assert.equal(r.status, status, path.basename(exe)+" "+args.join(" ")+"\n"+(r.stderr+r.stdout).slice(0,500));
  return r.stdout;
}
// Recursive fs.cpSync on Node 22 for Windows can change non-ASCII names.
// Copy each path as a string and fail on links or overlapping fixtures.
function copyFixture(source, target) {
  const entry = fs.lstatSync(source);
  if (entry.isDirectory()) {
    fs.mkdirSync(target, {recursive:true});
    for (const name of fs.readdirSync(source)) {
      copyFixture(path.join(source,name), path.join(target,name));
    }
    return;
  }
  assert(entry.isFile(), "Expected a regular fixture file: "+source);
  fs.mkdirSync(path.dirname(target), {recursive:true});
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}
function area(tag) {
  // Windows runners may pass an 8.3 alias in TEMP. Use the same native
  // spelling at creation and when checking directory identity on cleanup.
  const parent = fs.realpathSync.native(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, "eva-"+tag+"-"));
  const file = (...p) => path.join(dir,...p);
  const project = file("copy Ω");
  function reset(name = "appointments") {
    if (fs.existsSync(project)) fs.rmSync(project,{recursive:true,force:true});
    copyFixture(path.join(root,"examples",name),project);
  }
  const src = p => path.join(project,p);
  const write = (p,data) => {
    fs.mkdirSync(path.dirname(src(p)),{recursive:true});
    fs.writeFileSync(src(p),typeof data==="string"?data:JSON.stringify(data));
  };
  const clean = () => fs.rmSync(dir,{recursive:true, force:true,maxRetries:3});
  const view = (kind, ...flags) => JSON.parse(run(viewer,["--folder",project,"--graph",kind,...flags,"--dump"]));
  return {dir,file,project,reset,src,write,clean,view};
}
module.exports = {area,assert,root,path,run,compiler,viewer,read,hash,fs,copyFixture};
