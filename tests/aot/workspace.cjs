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
function area(tag) {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "eva-"+tag+"-"));
  const file = (...p) => path.join(dir,...p);
  const project = file("copy Ω");
  function reset(name = "appointments") {
    if (fs.existsSync(project)) fs.rmSync(project,{recursive:true,force:true});
    fs.cpSync(path.join(root,"examples",name),project,{recursive:true});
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
module.exports = {area,assert,root,path,run,compiler,viewer,read,hash,fs};
