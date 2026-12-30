"use strict";
// Independent oracle for the native project index and the desktop graph.
// The compiler and standalone viewer are the only programs being exercised.
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const crypto = require("node:crypto"), assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const viewer = path.resolve(process.argv[3] || "EvaView.exe");
const root = path.resolve(__dirname, "../..");
const parent = fs.realpathSync(os.tmpdir());
const tmp = fs.mkdtempSync(path.join(parent, "Eva index Ω "));
const local = name => path.join(tmp, name);
const view = local("EvaView.exe");
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !["PATH", "EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const put = (name, text) => {
  const file=local(name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,text);
  return file;
};
let checks=0;
function run(app,args,code=0) {
  const r=spawnSync(app,args,{cwd:tmp,env:clean,encoding:"utf8",windowsHide:true,
    timeout:20000,maxBuffer:32<<20});
  if (r.error) throw r.error;
  assert.equal(r.status,code,args.join(" ")+" "+r.stdout.slice(0,220)+" "+r.stderr.slice(0,160));
  checks++;
  return r.stdout.trim().replaceAll("\r","");
}
function index(dir,code=0) {
  const output=run(compiler,["inspect",dir,"--json"],code);
  assert.ok(!output.toLowerCase().includes(tmp.toLowerCase().split(path.sep).at(-1)));
  const obj=JSON.parse(output);
  assert.equal(obj.schema,"evascript.project/v1");
  assert.equal(obj.complete,code===0);
  if (fs.statSync(dir).isDirectory()) {
    const same=run(view,["--folder",dir,"--project-json"],code);
    assert.equal(hash(same),hash(output),"viewer and compiler must agree on every byte");
  }
  return obj;
}
function sourceLines(files,dir) {
  const res=new Map();
  for (const file of files) {
    assert(!path.isAbsolute(file.path) && !file.path.includes("\\"));
    const raw=fs.readFileSync(path.join(dir,file.path));
    assert.equal(hash(raw),file.sha256);
    res.set(file.path,raw.toString("utf8").replace(/^\uFEFF/,"").split(/\r\n?|\n/));
  }
  return res;
}
function verifyProject(dir,app,expected) {
  const ix=index(dir);
  const count=ix.symbols.filter(s=>s.kind==="fn").length;
  const direct=ix.calls.filter(s=>s.kind==="direct");
  assert.deepEqual([ix.files.length,count,ix.imports.length,direct.length],expected);
  assert.equal(ix.directCalls,direct.length);
  assert.equal(ix.functions,count);
  assert.equal(ix.entries,1);
  assert.equal(ix.files.find(f=>f.entry).path,app);
  assert.equal(ix.externalImports,1);
  assert.equal(ix.unresolvedCalls,0);
  assert.deepEqual(ix.diagnostics,[]);
  const lines=sourceLines(ix.files,dir);
  const checkSite=(file,token,spelling)=>{
    const row=Buffer.from(lines.get(file)[token.line-1]);
    assert.equal(row.subarray(token.column-1,token.column-1+token.byteLength).toString(),spelling);
  };
  for (const def of ix.symbols) {
    if (def.kind!=="entry") checkSite(def.file,def,def.name);
    assert(def.line<=def.endLine);
  }
  for (const e of [...ix.calls,...ix.references]) {
    const source=ix.symbols[e.from];
    checkSite(source.file,e,e.name);
    if(e.to===null) continue;
    const target=ix.symbols[e.to];
    if (e.kind==="direct") assert.equal(target.kind,"fn");
    if (source.file===target.file) assert.equal(e.name,target.name);
    else {
      const link=ix.imports.find(l=>l.from===source.file&&l.as===e.name.split("/")[0]);
      assert(link && target.exported && link.to===target.file);
      assert.equal(e.name,link.as+"/"+target.name);
    }
  }
  assert.deepEqual(ix.references.filter(e=>e.kind==="callback").map(e=>e.role).sort(),["bind","update","view"]);
  const one=index(path.join(dir,app));
  assert.equal(one.scope,"entry");
  assert.deepEqual(one.files.map(m=>m.path).sort(),ix.files.map(m=>m.path).sort());
  assert.equal(one.directCalls,ix.directCalls);
  const names=e=>[e.from,e.to].map(id=>ix.symbols[id].file+"::"+ix.symbols[id].name).join(" -> ");
  return direct.map(names);
}
function demo(name,entry,counts,focus,edge,group,first) {
  const dir=path.join(root,"examples",name),args=["--folder",dir];
  const edges=verifyProject(dir,entry,counts);
  assert(edges.includes(edge));
  assert.match(run(view,[...args,"--inspect"]),/^graph=structure$/m);
  for (const graph of ["structure","dependencies","calls"]) {
    const select=graph==="calls"?["--focus",focus]:[];
    const png=local(name+"-"+graph+".png");
    run(view,[...args,"--graph",graph,...select,"--snapshot",png]);
    const bytes=fs.readFileSync(png);
    assert.equal(bytes.readUInt32BE(16),1280);
    assert.equal(bytes.readUInt32BE(20),832);
    assert(bytes.length>20000);
  }
  const result=run(view,[...args,"--graph","calls","--focus",focus,"--window-test"]);
  for (const line of ["grouped-sites="+group,"neighbor="+first,"definition="+focus.split("::")[1],
                      "EvaView project window passed"]) assert(result.split("\n").includes(line),line);
  console.log(name,counts.join(" / "),"files, functions, imports, direct sites and native navigation verified");
}
try {
  fs.copyFileSync(viewer,view);
  demo("calculator","eva06.eva",[7,49,10,112],"model.eva::evaluate",
       "model.eva::evaluate -> arithmetic.eva::calculate",5,"calculate");
  demo("fluxdrop","main.eva",[4,44,6,97],"game.eva::play",
       "game.eva::play -> game.eva::drop",2,"move");
  const dir=local("booking"), marker=local("unexpected.txt");
  put("booking/member/policy.eva","(fn free [mins] (>= mins 720))\n(export free)\n");
  put("booking/guest/policy.eva","(fn free [mins] (>= mins 1440))\n(export free)\n");
  put("booking/second.eva","(import \"./member/policy.eva\" :as p)\n(p/free 719)\n");
  const entry=put("booking/main.eva",[
    '\uFEFF(import "./member/./policy.eva" :as member)',
    '(import "./nested/../guest/policy.eva" :as guest)',
    '(import "std/json" :as json)',
    '(fn recur [n] (if (> n 0) (recur (- n 1)) n))',
    '(fn local [x] (recur x))',
    '(fn check [local] (let [before (member/free 719) recur local] (recur 1) (local 2) (guest/free 719)))',
    '(fn ignored [] (lambda [recur] (recur 9)))',
    '(fn indirect [m] ((get m :f) true))',
    '(fn pipe [x] (-> x (local) (recur)))',
    "(def literal '(member/free 1)) ; (guest/free 0)",
    '(def message "(recur 88) DO_NOT_INDEX_STRING_CONTENTS")',
    '(quote (local false))',
    '(write-text "unexpected.txt" "must not run")',
    '(print {:update local} {:bind local :view local :update local})',
    '(print (check local) (json/parse "false"))'
  ].join("\r\n"));
  const ix=index(dir);
  assert.equal(ix.entries,2);
  assert.equal(ix.references.filter(item=>item.kind==="callback").length,0);
  assert.equal(ix.files.length,4);
  assert.equal(ix.imports.find(l=>l.as==="json").kind,"standard");
  assert.equal(ix.imports.find(l=>l.as==="guest").to,"guest/policy.eva");
  const names=e=>ix.symbols[e.from].name+"->"+(e.to===null?e.kind:ix.symbols[e.to].file+"::"+ix.symbols[e.to].name);
  assert.deepEqual(ix.calls.filter(e=>e.kind==="dynamic").map(names),
    ["check->dynamic","check->dynamic","ignored->dynamic","indirect->dynamic"]);
  assert.deepEqual(ix.calls.filter(e=>e.kind==="direct").map(names),[
    "recur->main.eva::recur","local->main.eva::recur",
    "check->member/policy.eva::free","check->guest/policy.eva::free",
    "pipe->main.eva::local","pipe->main.eva::recur","<entry>->main.eva::check","<entry>->member/policy.eva::free"]);
  assert.equal(index(entry).files.length,3);
  assert(!JSON.stringify(ix).includes("DO_NOT_INDEX_STRING_CONTENTS"));
  const target=run(view,["--folder",dir,"--graph","calls","--focus","guest/policy.eva::free","--window-test"]);
  assert.match(target,/definition=free/);
  assert(!fs.existsSync(marker)&&!fs.existsSync(path.join(dir,"unexpected.txt")));
  assert.equal(run(compiler,["inspect",dir,"--json"]),JSON.stringify(ix));
  run(view,["--folder",dir,"--graph","calls","--focus","policy.eva::free","--inspect"],2);
  run(view,["--folder",dir,"--graph","invalid","--inspect"],2);
  put("booking/guest/policy.eva","(fn free [mins] (>= mins 1441))\n(export free)\n");
  const next=index(dir);
  assert.deepEqual(next.files.filter((m,i)=>m.sha256!==ix.files[i].sha256).map(m=>m.path),["guest/policy.eva"]);
  put("bad/a.eva",'(import "./b.eva" :as b)\n(import "./missing.eva" :as miss)\n(b/secret)\n');
  put("bad/b.eva",'(import "./a.eva" :as a)\n(fn secret [] true)\n');
  put("bad/partial.eva","(fn broken [x]\n  (x]");
  put("bad/valid.eva","(fn fine [] 7)\n(fine)");
  put("bad/dup.eva","(fn repeated [] 2) (fn repeated [] 3) (repeated)");
  put("bad/escaping.eva",'(import "../booking/guest/policy.eva" :as outside)\n(outside/free 0)');
  fs.truncateSync(put("bad/large.eva",""),68<<20);
  put("bad/depth.eva","(".repeat(300)+")".repeat(300));
  put("bad/binary.eva",Buffer.from([0,255,254]));
  const bad=index(local("bad"),1);
  const codes=bad.diagnostics.map(d=>d.code);
  for (const code of ["E_CYCLE","E_NOT_EXPORTED","E_DELIMITER","E_MISSING_IMPORT","E_AMBIGUOUS",
                      "E_DUPLICATE","E_FILE_LIMIT","E_PARSE_LIMIT","E_ENCODING"]) assert(codes.includes(code),code);
  assert.equal(bad.imports.filter(l=>l.cycle).length,2);
  assert.equal(bad.diagnostics.find(d=>d.code==="E_DELIMITER").line,2);
  assert.equal(bad.externalImports,1);
  assert.equal(bad.calls.filter(c=>c.kind==="direct").length,1);
  assert(bad.calls.some(c=>c.kind==="external"&&c.to===null));
  assert(!bad.files.some(f=>f.path.includes("policy")));
  const args=["--folder",local("bad"),"--graph","issues"];
  run(view,[...args,"--snapshot",local("issues.png")]);
  assert.match(run(view,[...args,"--window-test"]),/project window passed/);
  // Cross page boundaries in discovery, static analysis and source navigation.
  for(let n=0;n<1024;n++) put("limit/f"+String(n).padStart(4,"0")+".eva","(fn item [] 1) (item)");
  const exact=index(local("limit"));
  assert.deepEqual([exact.files.length,exact.functions,exact.directCalls,exact.truncated],[1024,1024,1024,false]);
  const atCap=run(view,["--folder",local("limit"),"--graph","calls","--focus","f1023.eva::item","--window-test"]);
  assert.match(atCap,/definition=item/);
  put("limit/last.eva"," ".repeat(524289)+"\n".repeat(32001)+"(fn item [] 2) (item)");
  const grown=index(local("limit"));
  assert.deepEqual([grown.files.length,grown.functions,grown.directCalls,grown.truncated],[1025,1025,1025,false]);
  assert.equal(grown.files.at(-1).lines,32002);
  assert.match(run(view,["--folder",local("limit"),"--graph","calls","--focus","last.eva::item","--window-test"]),/definition=item\s+line=32002/);
  put("symbols/main.eva",Array.from({length:26000},(_,i)=>"(fn item"+i+" [] 0)").join("\n")+"\n(item25999)");
  const symbols=index(local("symbols"));
  assert.equal(symbols.functions,26000);
  assert.equal(symbols.directCalls,1);
  assert.match(run(view,["--folder",local("symbols"),"--graph","calls","--focus","main.eva::item25999","--window-test"]),/definition=item25999/);
  {
    const names=Array.from({length:750},(_,i)=>"leaf"+i);
    const calls=names.map(name=>"("+name+")").join(" ");
    put("wide/main.eva",names.map(name=>"(fn "+name+" [] 0)").join("\n")+"\n(fn fan [] "+calls+" "+calls+")");
    const wide=run(view,["--folder",local("wide"),"--graph","calls","--focus","main.eva::fan","--inspect"]);
    assert.match(wide,/project-calls=1500\b/);
    assert.match(wide,/project-outgoing-groups=750\b/);
  }
  for (let n=0;n<140;n++) put("chain/m"+n+".eva",n===139?"(fn last [] 1)":'(import "./m'+(n+1)+'.eva" :as child)');
  assert.equal(index(local("chain")).imports.length,139);
  assert(!fs.existsSync(marker));
  console.log("Project checks passed:",checks,"including two entry points, shadowed bindings, partial results and zero side effects");
} finally {
  if (path.dirname(tmp)===parent && path.basename(tmp).startsWith("Eva index Ω ")) {
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
}
