"use strict";
// Optional independent checks. Native builds, ZIP creation and all viewer
// operations run without PATH, a compiler installation or a script host.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const {spawnSync} = require("node:child_process");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../..");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const packaged = path.resolve(process.argv[3] || "EvaView.exe");
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !["PATH","EVASCRIPT_COMPILER"].includes(name.toUpperCase())));
env.Path = "";
const parent = fs.realpathSync.native(os.tmpdir());
const dir = fs.mkdtempSync(path.join(parent, "EvaView Ω "));
const local = name => path.join(dir, name);
const view = local("EvaView.exe");
const put = (name, data) => { const dest = local(name); fs.writeFileSync(dest, data); return dest; };
const raw = filename => fs.readFileSync(filename, "utf8").replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n");
let checks = 0;
function run(app, args, code = 0, cwd = dir) {
  const r = spawnSync(app,args,{cwd, windowsHide:true, env, timeout:20000, maxBuffer:8<<20});
  if (r.error) throw r.error;
  const out = r.stdout.toString("utf8");
  assert.equal(r.status, code, args.join(" ").slice(0,260)+"\n"+out.slice(0,400)+r.stderr.toString());
  checks++;
  return out;
}
const invoke = (args, code) => run(view, args, code);
function inspect(...args) {
  const out = invoke(["--inspect", ...args]).trimEnd();
  return Object.fromEntries(out.split(/\r?\n/).map(s => {
    const i = s.indexOf("="); assert(i>0,s);
    return [s.slice(0,i), s.slice(i+1)];
  }));
}
const dump = (mode, filename) => invoke(["--dump","--view",mode,"--",filename]);
function verifyPNG(name, w, h, args) {
  const dst = local(name+".png");
  invoke(["--snapshot", dst, ...args]);
  const b = fs.readFileSync(dst);
  assert.equal(b.subarray(0,8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(b.readUInt32BE(16),w);
  assert.equal(b.readUInt32BE(20),h);
  assert(b.length>8000);
}
function verifyAppIcon(pe, header, ico) {
  const opt = header+24, section = opt+pe.readUInt16LE(header+20)+80;
  assert.equal(pe.readUInt16LE(header+6),3);
  assert.equal(pe.toString("ascii",section,section+5),".rsrc");
  const base = pe.readUInt32LE(section+20), rva=pe.readUInt32LE(section+12);
  assert.equal(pe.readUInt32LE(opt+128),rva);
  const size=pe.readUInt32LE(opt+132);
  assert(size>0 && base+size<=pe.length);
  function entry(parent, id, directory=true) {
    const count=pe.readUInt16LE(parent+14);
    for(let i=0;i<count;i++) {
      const item=parent+16+8*i;
      if(pe.readUInt32LE(item)!==id)continue;
      const target=pe.readUInt32LE(item+4);
      assert.equal(target>>>31,Number(directory));
      const pos=base+(target&0x7fffffff);
      assert(pos>=base && pos+16<=base+size);
      return pos;
    }
    assert.fail("Missing resource "+id);
  }
  function payload(type, id) {
    const leaf=entry(entry(entry(base,type),id),0,false);
    const start=base+pe.readUInt32LE(leaf)-rva, end=start+pe.readUInt32LE(leaf+4);
    assert(start>=base && end<=base+size);
    return pe.subarray(start,end);
  }
  const group=payload(14,1);
  assert.deepEqual(group.subarray(0,6),ico.subarray(0,6));
  const sizes=[16,20,24,32,40,48,64,96,128,256];
  assert.equal(group.readUInt16LE(4),sizes.length);
  assert.equal(group.length,6+sizes.length*14);
  for(const [i,dimension] of sizes.entries()) {
    const src=6+i*16, dest=6+i*14;
    assert.deepEqual(group.subarray(dest,dest+12),ico.subarray(src,src+12));
    assert.equal(group[dest]||256,dimension);
    assert.equal(group[dest+1]||256,dimension);
    const start=ico.readUInt32LE(src+12), n=ico.readUInt32LE(src+8);
    assert.deepEqual(payload(3,group.readUInt16LE(dest+12)),ico.subarray(start,start+n));
  }
}
function sourceList(folder) {
  return fs.readdirSync(folder,{withFileTypes:true}).flatMap(entry=>{
    const full=path.join(folder,entry.name);
    if(entry.isDirectory() && !entry.isSymbolicLink()) return sourceList(full);
    return entry.isFile() && entry.name.endsWith(".eva") ? [full] : [];
  });
}
try {
  const raster = local("surface.exe");
  run(compiler,["build","--host","tests/aot/surface-host.eva","tests/aot/surface.eva","-o",raster],0,root);
  const surfaceReport = run(raster,[]);
  assert.match(surfaceReport,/PASS grayscale glyphs, clipping, mixed text and atlas lifetime/);
  assert.match(surfaceReport,/PASS growable client storage and release/);
  assert.match(surfaceReport,/PASS integral row boundaries under fractional scaling/);
  assert.match(surfaceReport,/PASS paged arenas and nested callbacks/);
  assert.match(surfaceReport,/PASS native multiline editor/);
  assert.match(surfaceReport,/PASS bounded memory picture/);
  assert.match(surfaceReport,/PASS retained surface, 75 cycles/);
  for (const [i, source] of ["(def OUT 9223372036854775808)\n(fn out [args] OUT)", "(fn out [args] -9223372036854775809)"].entries()) {
    const host = put("overflow-" + i + ".eva", source + "\n(expose test-surface out 0)\n");
    const target = local("overflow-" + i + ".exe");
    assert.match(run(compiler,["build","--host",host,"tests/aot/surface.eva","-o",target],1,root),
      /outside signed 64-bit range/);
    assert.equal(fs.existsSync(target),false);
  }
  const publish = local("revision.exe"), editFile = local("Unicode revision 文件.txt");
  run(compiler,["build","--host","tests/aot/save-host.eva","tests/aot/save.eva","-o",publish],0,root);
  assert.match(run(publish,[editFile]),/PASS local revision and atomic replace/);
  assert.equal(fs.readFileSync(editFile,"utf8"),"new text\n");
  run(publish,[editFile],2);
  assert.equal(fs.readFileSync(editFile,"utf8"),"new text\n");
  assert.equal(fs.readdirSync(dir).some(x => x.includes(".evawrite-")), false);
  const desktop = path.join(root,"examples/viewer/desktop.eva");
  const entry = path.join(root,"examples/viewer/viewer.eva");
  const arithmetic = path.join(root,"examples/calculator/arithmetic.eva");
  run(compiler,["check","--host",desktop,entry]);
  run(compiler,["build","--host",desktop,entry,"-o",view]);
  // Byte-for-byte comparison without building an enormous textual binary diff on failure.
  assert.ok(fs.readFileSync(view).equals(fs.readFileSync(packaged)), "Rebuilt EvaView.exe differs from the packaged viewer");
  const pe=fs.readFileSync(view);
  const header=pe.readUInt32LE(60);
  assert.equal(pe.readUInt16LE(header+4),0x8664);
  assert.equal(pe.readUInt16LE(header+24+68),2);
  const ico=fs.readFileSync(path.join(root,"examples/viewer/assets/EvaView.ico"));
  verifyAppIcon(pe,header,ico);
  assert.match(invoke(["--help"]),/EvaView 4\.0/);
  assert.match(invoke(["--window-test"]),/native window passed/);
  const otherDriveCase = dir.replace(/^[a-z]:/i, drive =>
    drive === drive.toUpperCase() ? drive.toLowerCase() : drive.toUpperCase());
  if (dir !== otherDriveCase)
    assert.match(run(view, ["--window-test"], 0, otherDriveCase), /native window passed/);
  const project = local("项目 Ω"), branch=path.join(project,"01 source","utils");
  const nested=path.join(branch,"shared.EVA"), direct=path.join(project,"shared.EVA");
  fs.mkdirSync(branch,{recursive:true});
  fs.mkdirSync(path.join(project,"assets"));
  fs.writeFileSync(nested,"(fn nested [x] (* x x))");
  fs.writeFileSync(direct,"(fn direct [x] (+ x x))");
  fs.writeFileSync(path.join(project,"z.eva"),"(print 23)");
  fs.writeFileSync(path.join(project,"unused.eva.bak"),"ignored");
  fs.writeFileSync(path.join(project,"other.txt"),"ignored");
  const tree=inspect("--folder",project+path.sep);
  assert.equal(tree.folder,project);
  assert.equal(tree.folders,"2");
  assert.equal(tree.files,"2");
  assert.equal(tree["folder-home"],"0");
  assert.equal(tree.path,direct);
  assert.deepEqual(inspect(project),tree);
  assert.deepEqual(inspect("--",project),tree);
  assert.equal(inspect("--view","visual","--folder",project).view,"visual");
  assert.equal(invoke(["--dump","--folder",project]),raw(direct));
  assert(invoke(["--window-test","--folder",project]).includes("tree-path="+nested));
  const empty=path.join(project,"assets");
  const home=inspect(empty);
  assert.equal(home.files,"0");
  assert.equal(home.folders,"0");
  assert.equal(home.file,"");
  assert.equal(home.rows,"0");
  assert.equal(home["folder-home"],"1");
  assert.equal(inspect(path.join(project,"01 source"))["folder-home"],"1");
  assert.equal(invoke(["--dump",empty]),"");
  verifyPNG("folder",1280,832,["--folder",project]);
  verifyPNG("empty-folder",1280,832,["--folder",empty]);
  fs.writeFileSync(path.join(empty,"big.eva"),Buffer.alloc(524289,65));
  assert.equal(inspect(empty)["folder-home"],"0");
  assert.equal(inspect(empty).file,"big.eva");
  invoke(["--inspect","--folder",local("no such directory")],1);
  invoke(["--inspect","--folder",direct],1);
  invoke(["--inspect","--folder"],2);
  invoke(["--inspect","--folder",project,"--demo"],2);
  invoke(["--inspect","--folder",project,direct],2);
  console.log("Ten embedded icon frames and Unicode folder navigation passed");
  assert.equal(inspect("--demo").builtin,"1");
  assert.equal(inspect("--self").builtin,"2");
  assert.equal(invoke(["--self","--dump"]),raw(entry));
  assert.equal(invoke(["--demo","--view","eva","--dump"]),raw(arithmetic));
  const trials = [
    ["220","11","0.1","20","true"], ["160","12","0.2","40","true"],
    ["20","13","0.1","0.1","true"], ["5","14","20","20","true"],
    ["nil","9","0","0","false"]
  ];
  for(const mode of ["eva","clean","visual"]) {
    for(let i=0;i<trials.length;i++){
      const state=inspect("--demo","--view",mode,"--trial",String(i+1));
      assert.equal(state.view,mode);
      assert.deepEqual(["result","source-line","ratio","operand","valid"].map(k=>state[k]), trials[i]);
      if(mode!=="eva")assert.equal(state.rows,"16");
    }
    verifyPNG(mode,1280,832,["-demo","-view",mode,"-trial","1","-scale","1"]);
  }
  verifyPNG("scaled",1600,1040,["--self","--scale","1.25"]);
  assert.match(dump("clean",arithmetic),/return \{ratio, operand, valid, result\}/);
  assert.match(dump("visual",arithmetic),/WHEN\s+not valid\s+→\s+nil/);
  assert.equal(inspect("--view","visual","--line","14",arithmetic)["selected-row"],"13");
  assert.equal(inspect("--view","visual","--find","oPERATOR",arithmetic).hits,"5");
  assert.equal(inspect("--view","clean","--line","1",arithmetic)["source-line"],"2");
  const copy = put("copy.EVA",fs.readFileSync(arithmetic));
  assert.equal(inspect(copy).demo,"1");
  fs.appendFileSync(copy,"; changed");
  assert.equal(inspect(copy).demo,"0");
  invoke(["--inspect","--trial","1",copy],1);
  const code = "; comment\r\n(import \"./missing.eva\" :as absent)\r\n"+
    "(fn calculate [a b c]\r\n  (- a (- b c)))\r\n"+
    "(write-text \"side-effect.bin\" \"bad\")\r\n"+
    "'(match x _ 1 x 2)\r\n(/ 1 0)\r\n(print \"x\\\";[]\")";
  const draft = put("code Ω 🌐.eva", "\uFEFF"+code);
  assert.equal(dump("eva",draft),code.replaceAll("\r",""));
  const clean=dump("clean",draft);
  for(const part of ["a - (b - c)", "side-effect.bin", "'(match x _ 1 x 2)", "1 / 0", "x\\\";[]"])
    assert(clean.includes(part),part);
  assert.equal(inspect(draft).ending, "CRLF");
  assert.equal(inspect(draft).definitions,"1");
  assert.equal(fs.existsSync(local("side-effect.bin")),false);
  assert.equal(fs.readFileSync(draft,"utf8"),"\uFEFF"+code);
  const branches=put("branches.eva","(fn price [x] (if x (cond (> x 10) :large :else (match x 1 :one)) nil))");
  const nodes=dump("visual",branches);
  for(const label of ["FN","IF","COND","WHEN","MATCH","CASE","ELSE","nil"]) assert(nodes.includes(label));
  const unicode=put("-name.eva",'; ΩΣ🌐\r(def a "ωσ🌐")\r(print "👩‍💻")\r');
  assert.equal(inspect("--find","ωσ🌐","--","-name.eva").hits,"2");
  assert.equal(inspect(unicode).ending,"CR");
  assert.equal(dump("eva",unicode),raw(unicode));
  const damaged=["", "; empty file", "(", "(fn good [] 1)\n(fn unfinished [x]",
    "(fn bad [x] (+ 1 (match x _ 0 3 4)))", "(cond false 0 :else)",
    "(let [missing] nil)", "(if x)", "(fn x [a] {1})", "'",
    "(print \"unfinished)", '(print "\\q")', "[)", ")(", "(quote)", "(match x)", "(".repeat(400)];
  for (const text of damaged) {
    const file=put("draft.eva",text);
    const meta=inspect("--view","clean",file);
    assert.equal(meta.view,"eva",text);
    assert(meta.fallback);
    assert.equal(dump("visual",file),text);
  }
  verifyPNG("incomplete",1280,832,["--view","clean",put("draft.eva",damaged[3])]);
  for (const data of [Buffer.from([0xff,0x80]), Buffer.from([0x41,0,0x42]),
                      Buffer.from([0xef,0xbf])]) {
    invoke(["--inspect",put("invalid.eva",data)],1);
  }
  const oversized=put("oversized.eva","");
  fs.truncateSync(oversized,384<<20);
  invoke(["--inspect",oversized],1);
  fs.unlinkSync(oversized);
  invoke(["--inspect",put("not-source.txt","(print 1)")],1);
  invoke(["--inspect",local("missing.eva")],1);
  for (const args of [["--trial","6"],["--demo","--self"],["--view","unknown"],
                      ["--snapshot","sample.eva"],["--line","0"],["--find"],["a.eva","b.eva"]])
    invoke(["--inspect",...args],2);
  const big=put("large.eva","a".repeat(524289));
  assert.equal(inspect("--find","aaa",big).hits, "174763");
  assert.equal(inspect("--view","visual",big).view,"visual");
  verifyPNG("wide-line",1280,832,["--find","aa",big]);
  fs.writeFileSync(big,"\n".repeat(524288));
  assert.equal(inspect("--line","524289",big)["source-line"],"524289");
  fs.writeFileSync(big,"()\n".repeat(32001));
  assert.equal(inspect("--view","visual",big).view,"visual");
  assert.equal(inspect("--view","visual",big).rows,"32001");
  fs.writeFileSync(big,"(print \""+"\u0301".repeat(5000)+"\")");
  verifyPNG("combining",1280,832,[big]);
  console.log("Window events, 15 traces, UTF-8, read-only projections, PNG and limits passed");
const hostCode='(embed TEXT "./note.eva")\n(fn host-read [args] (rt-str TEXT))\n(expose note host-read 0)';
  put("note.eva","embedded text");
  put("part.eva",hostCode);
  const custom=put("origin.eva",'(include "./part.eva") (include "./x/../part.eva")');
  const app=put("app.eva","(print (note))");
  assert.match(run(compiler,["run","--host",custom,app]),/embedded text/);
  assert.match(run(compiler,["check",app],1),/Unknown name/);
  for(const flag of ["--wasm","--web","--kernel","--ui"]){
    assert.match(run(compiler,["check",flag,"--host",custom,app],1),/host/);
  }
  function badHost(source,reason) {
    const name=put("bad-host.eva",source);
    assert.match(run(compiler,["check","--host",name,app],1),reason);
  }
  badHost('(include "./bad-host.eva")',/Circular host include/);
  badHost('(include "./part.txt")',/relative \.eva/);
  badHost('(app-icon "./bad.png")',/relative \.ico/);
  badHost('(app-icon "./missing.ico")',/Invalid Windows icon/);
  put("ok.ico",ico);
  badHost('(app-icon "./ok.ico") (app-icon "./ok.ico")',/one app-icon/);
  for(const broken of [ico.subarray(0,5),ico.subarray(0,ico.length-1),Buffer.alloc(50)]) {
    put("broken.ico",broken);
    badHost('(app-icon "./broken.ico")',/Invalid Windows icon/);
  }
  const invalid=Buffer.from(ico);
  invalid.writeUInt32LE(0xffffffff,18);
  put("broken.ico",invalid);
  badHost('(app-icon "./broken.ico")',/Invalid Windows icon/);
  badHost('(expose note absent 0)',/expose/);
  badHost('(fn other [a b] 0) (expose note other 0)',/expose/);
  badHost('(fn other [a] 0) (expose print other 0)',/Duplicate host primitive/);
  badHost('(fn other [a] 0) (expose note other 33)',/expose/);
  assert.match(run(compiler,["--view","first.eva","second.eva"],1),/Usage/);
  console.log("Host opt-in, includes, assets, primitive validation and target guards passed");
  const folders = ["compiler","runtime","evaui","examples","tools","stdlib","tests"];
  const all = folders.flatMap(name=>sourceList(path.join(root,name)));
  for(const filename of all) {
    const meta=inspect("--view","visual",filename);
    assert.equal(meta.view,"visual",filename+" "+JSON.stringify(meta));
    assert.equal(Number(meta["source-lines"]),raw(filename).split("\n").length,filename);
  }
  console.log(all.length+" project sources opened, "+checks+" viewer and compiler invocations passed");
} finally {
  const resolved = fs.realpathSync.native(dir);
  if(resolved===dir && path.dirname(resolved)===parent && path.basename(resolved).startsWith("EvaView Ω ")) {
    fs.rmSync(resolved,{recursive:true});
  }
}
