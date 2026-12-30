"use strict";
// The compiler and the desktop open the very same bytes in a fresh directory.
// Every fixture below is input to an indexer, never a build or a program.
const {area,assert,compiler,viewer,read,run,fs,root,path}=require("./workspace.cjs");
const {dir,file,project,src,reset,write,clean}=area("behavior");
const active = ["--folder",project,"--graph","behavior"];
const focus = (name, ...more) => [...active,"--focus",name,...more];
const scan = (app,args,status=0)=>run(app,args,status,{cwd:dir,maxBuffer:32<<20});
function index() {
  const raw=scan(compiler,["inspect",project,"--json"]);
  assert.equal(raw,scan(viewer,["--folder",project,"--project-json"]));
  assert(!raw.includes("PRIVATE_CANARY"));
  const data=JSON.parse(raw);
  assert.equal(data.complete,true);
  assert.equal(data.behavior.kind,"static");
  assert.equal(data.behavior.truncated,false);
  return data;
}
function show(...args) {
  const raw=scan(viewer,[...focus(...args),"--dump"]);
  assert(!raw.includes("PRIVATE_CANARY"));
  const graph=JSON.parse(raw);
  assert.equal(graph.schema,"evascript.behavior-map/v1");
  assert.equal(graph.executed,false);
  assert.equal(graph.kind,"static");
  assert.equal(graph.indexComplete,true);
  const ids=new Set();
  for(const row of graph.reached) {
    assert(!ids.has(row.id));
    if(ids.size) assert(ids.has(row.parent));
    ids.add(row.id);
  }
  for(const site of graph.sites) assert(ids.has(site.from));
  return graph;
}
const unknown=obj=>obj.sites.filter(x=>x.operation==="dynamic").map(x=>x.detail).sort();
const checkWindow=(...args)=>assert.match(scan(viewer,[...focus(...args),"--window-test"]),/behavior window passed/);
const untouched=()=> {
  for(const dest of [file("unexpected.txt"),src("unexpected.txt"),path.join(root,"unexpected.txt")])
    assert.equal(fs.existsSync(dest),false);
};
try {
  const entry="main.eva::main";
  write("main.eva",[
    '(import "std/sqlite" :as data)',
    '(fn m32 [x] (+ x 1))',
    '(fn skip [] (fail "PRIVATE_CANARY"))',
    '(fn first-call [n] (if (> n 0) (second-call (- n 1)) (Err :refused)))',
    '(fn second-call [n] (first-call n))',
    '(fn save [db] (data/exec db "UPDATE slots SET k=PRIVATE_CANARY" []))',
    '(fn shadow [m32] (m32 5))',
    '(fn unresolved [] (quot 4 2))',
    '(fn main [db f] (first-call (m32 2)) (save db) (f 5) (shadow f))',
    '(quote (fail "PRIVATE_CANARY"))',
    '(write-text "unexpected.txt" "PRIVATE_CANARY")'
  ].join("\n"));
  const ordinary=index();
  assert.equal(ordinary.behavior.kernelOperations,0);
  assert.deepEqual(unknown(ordinary.behavior),["f","m32","quot"]);
  assert(ordinary.calls.some(x=>x.name==="m32" && x.kind==="direct"));
  const map=show(entry);
  assert.equal(map.recording,"absent");
  assert.equal(map.selectedLine,null);
  assert.equal(map.total,map.sites.length);
  assert.deepEqual(unknown(map),["f","m32"]);
  assert.equal(map.reached.length,6);
  assert.equal(map.sites.filter(x=>x.operation==="fail").length,0);
  assert.equal(map.sites.filter(x=>x.category==="effects").length,1);
  assert.equal(map.sites.find(x=>x.operation==="sqlWrite").statement,"UPDATE slots");
  assert(map.sites.some(x=>x.operation==="calculate"));
  assert(map.sites.some(x=>x.detail==="n > 0"));
  assert.deepEqual(show(entry,"--page","failures").sites.map(x=>x.detail),[":refused"]);
  for(const flags of [["--case","0"],["--case","999"],["--page","bogus"],["--page","reads","--case","1"]])
    scan(viewer,[...focus(entry,...flags),"--dump"],2);
  checkWindow(entry);
  write("trace.json","{");
  assert.equal(show(entry).recording,"unavailable");
  untouched();
  fs.unlinkSync(src("trace.json"));
  write("main.eva",[
    '(extern host-log "env" "log" 1)',
    '(fn main [f] (s32 4 (m32 8)) (host-log (quot (m32 4) 2)) (z "PRIVATE_CANARY") (f 1))',
    '(fn shadow [m32] (m32 5))',
    '(fn shr [x] (+ x 1))',
    '(fn helper [] (shr 1))',
    '(write-text "unexpected.txt" "PRIVATE_CANARY")'
  ].join("\n"));
  const kernel=index();
  assert.equal(kernel.behavior.kernelOperations,5);
  assert.deepEqual(unknown(kernel.behavior),["f","m32"]);
  assert(kernel.calls.some(x=>x.kind==="direct" && x.name==="shr"));
  assert(kernel.calls.some(x=>x.kind==="external" && x.name==="host-log" && x.to!==null));
  const native=show(entry);
  assert.deepEqual(unknown(native),["f"]);
  assert.deepEqual(native.sites.filter(x=>x.operation==="nativeCall").map(x=>x.detail),["host-log"]);
  assert.equal(native.recording,"absent");
  checkWindow(entry);
  untouched();
  const pair=area("behavior-twins");
  try {
    // Both module trees intentionally have the same names, aliases and
    // spellings as library operations. Resolve a path, never just a label.
    for(const [name,bound] of [["first",12],["second",24]]){
      pair.write(name+"/main.eva",[
        '(import "./logic.eva" :as db)',
        '(fn route [n] (db/exec n "UPDATE PRIVATE_CANARY SET flag=1"))',
        '(write-text "unexpected.txt" "PRIVATE_CANARY")'
      ].join("\n"));
      pair.write(name+"/logic.eva",[
        '(fn eligible [n] (if (>= n '+bound+') (Ok true) (Err :'+name+'-limit)))',
        '(fn exec [n payload] (eligible n))',
        '(export exec)'
      ].join("\n"));
    }
    const cli=scan(compiler,["inspect",pair.project,"--json"]);
    assert.equal(cli,scan(viewer,["--folder",pair.project,"--project-json"]));
    assert(!cli.includes("PRIVATE_CANARY"));
    for(const [name,bound] of [["first",12],["second",24]]){
      const g=pair.view("behavior","--focus",name+"/main.eva::route");
      assert(g.indexComplete && !g.executed && g.recording==="absent");
      assert.deepEqual(g.reached.map(x=>x.symbol),["route","exec","eligible"]);
      assert(g.reached.every(x=>x.file.startsWith(name+"/")));
      assert(g.sites.some(x=>x.detail==="n >= "+bound));
      assert.deepEqual(g.sites.filter(x=>x.category==="failures").map(x=>x.detail),[":"+name+"-limit"]);
      assert(!g.sites.some(x=>x.operation==="sqlWrite"||x.statement));
      assert(!fs.existsSync(pair.src("unexpected.txt")));
      untouched();
    }
  } finally {pair.clean()}
  reset();
  index();
  const policy="packages/booking/policy.eva::free?";
  const post="service.eva::post";
  const route=show(post,"--page","rules");
  const target=route.sites.findIndex(x=>x.detail==="minutes >= threshold");
  assert(target>=0);
  assert(route.sites.some(x=>x.detail==="48 <= c <= 57"));
  const recorded=show(post,"--page","rules","--case",target+1);
  assert.deepEqual(recorded.selectedLine,{events:2,firstStep:980,lastStep:1318});
  assert.equal(recorded.recording,"validated");
  assert.equal(show(post,"--page","effects").selectedLine,null);
  assert(show(post,"--page","effects").sites.some(x=>x.statement==="UPDATE slots"));
  assert(show(post,"--page","failures").sites.some(x=>x.detail===":fee-required"));
  assert.match(scan(viewer,[...focus(policy),"--window-test"]),/recorded-step=980\s+recorded-step=1318/);
  const rule="packages/booking/policy.eva";
  const source=read(src(rule));
  write(rule,source+"\n; changed after capture\n");
  assert.equal(show(policy).recording,"unavailable");
  assert.equal(show(policy).selectedLine,null);
  write(rule,source);
  write("trace.json",'{"steps":[]}');
  assert.equal(show(policy).recording,"unavailable");
  const many=area("behavior-limit");
  try {
    for(let n=0;n<11;n++)many.write("unit"+n+".eva","(fn play [] "+"(+ 1 2) ".repeat(3000)+")");
    const huge=JSON.parse(scan(compiler,["inspect",many.project,"--json"]));
    assert(huge.complete && !huge.truncated);
    assert(!huge.behavior.truncated);
    assert.equal(huge.behavior.sites.length,33000);
    const limited=many.view("behavior","--focus","unit0.eva::play");
    assert.equal(limited.total,3000);
    assert.equal(limited.indexComplete,true);
  } finally {many.clean()}
  if(!process.argv.includes("--portable")){
    for(const [app,symbol] of [["calculator","model.eva::evaluate"],["fluxdrop","game.eva::play"]]){
      reset(app);
      const graph=show(symbol);
      assert(graph.sites.length && graph.reached.length);
      checkWindow(symbol);
    }
  }
  console.log("Behavior map passed: ordinary, kernel, scope, effects, recorded steps, stale input and native navigation.");
} finally { clean() }
