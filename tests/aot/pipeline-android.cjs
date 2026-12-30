"use strict";
// node tests/aot/pipeline-android.cjs ./eva.exe [--host-c] [--android SDK NDK emulator-PORT ADB_PORT]
// The optional Android path uses only the caller's dedicated offline emulator.
const {area,assert,compiler,fs,hash,path,root,run} = require("./workspace.cjs");
const {pathToFileURL} = require("node:url");
const flags = process.argv.slice(3), local = flags[0]==="--host-c";
if (local) flags.shift();
assert(process.argv[2] && (!flags.length || (flags[0]==="--android" && flags.length===5)));
const bridge = local || flags.length ? require("./evolution-android/device.cjs") : null;
const apps = ["relay","sink"], cut = [76,4], marker = "press-maintenance";
const get = (dir,f)=>fs.readFileSync(path.join(dir,f));
const put = (dir,f,b)=>fs.writeFileSync(path.join(dir,f),b,{flag:"wx"});
const json = JSON.stringify, exact = (a,b)=>assert.equal(json(a),json(b));
const folder = (p,k)=>{ const d=path.join(p,k); fs.mkdirSync(d); return d; };

// Independent oracle. Try both stage permutations, both column assignments,
// and either forwarding the intermediate reply or bypassing it.
function unit(id,s,x) {
  const state=s+(id===1?x:2*x), key="slip-"+state;
  return {state,reply:id===1?2*x:s+x,
    effects:[id===1?{id:key,value:x}:{value:x,id:key}]};
}
function series(order,columns,forward,state,x) {
  const out=state.slice(), effects=[];
  let value=x;
  for (const [k,id] of order.entries()) {
    const j=columns[k], r=unit(id,state[j],forward?value:x);
    out[j]=r.state;
    value=r.reply;
    effects.push(...r.effects);
  }
  return [out,value,effects];
}
function identify(c,i) {
  exact(c.fit,["ready","ready"]);
  exact(c.units,[unit(1,19,7),unit(0,19,7)]);
  const options=[[0,1],[1,0]], matches=[];
  for (const order of options) for (const cols of options) for (const link of [false,true]) {
    const observed=[1,3].map(x=>series(order,cols,link,cut,x));
    if (json(observed)===json(c.trials.slice(0,2))) matches.push([order,cols,link]);
  }
  exact(matches,[[options[1-i],options[i],true]]);
  const [order,cols,link]=matches[0];
  const step=(s,x)=>series(order,cols,link,s,x);
  exact(c.opening,step(i?[73,2]:[75,0],1));
  exact(c.opening[0],cut);
  exact(c.trials[2],step(cut,5));
  exact(c.continued,step(c.trials[2][0],2));
  exact(c.collision,step(cut,i?76:24));
  exact(c.history,step(cut,i?36:18));
  const id=i?"slip-156":"slip-100";
  exact(c.collision[2].map(e=>e.id),[id,id]);
  return {order,cols};
}

// Keep the independent consumer inside this two-file SDK test.
const receiver = `; No supplier, old plant, training row or wiring description in this process.
(import "./generated.eva" :as g)
(evolution line
  (current :v2 g/advance g/view)
  (handoff :press [state] (g/accepts? state)))
(fn refuse [receipt] (print (json receipt)) (bytes))
(fn request [forward method data deliver]
  (let [r (evolve-resume line data) live (get r :session)]
    (if (not live) (refuse [(get r :status) (get r :reason) (get r :effects)])
      (let [x (cond (= method "fresh") 5 (= method "more") 2
                    (= method "collision") (if forward 24 76)
                    (= method "history") (if forward 18 36)
                    :else (fail "Unknown press method"))
            t (evolve-step live x) w (get t :witness)]
        (if w
          (refuse [(get t :status) (get w :kind) (get w :id) (get w :index)
                   (= live (get t :session)) (get t :effects)])
          (let [saved (evolve-save (get t :session))]
            (if (or (= method "collision") (= method "history") (not (= :saved (get saved :status))))
              (fail "Unexpected acceptance or failed save") nil)
            (map deliver (get t :effects))
            (print (json [(get r :status) (get r :revision) (get r :effects)
                          (get t :reply) (get saved :version) (get saved :revision)
                          (get saved :effects)]))
            (get saved :bytes)))))))
(export request)
`;

function build(base,name,generated) {
  const dir=folder(base,name), programs={}, files={};
  if (flags.length) put(dir,"receiver.c",get(__dirname,"evolution-android/receiver.c"));
  for (const [i,app] of apps.entries()) {
    const src=folder(dir,app+"-src"), native=path.join(dir,app);
    const call="(m/request "+(!i)+" method data deliver)";
    put(src,"main.eva",generated?receiver:get(__dirname,"pipeline-android.eva"));
    if (generated) put(src,"generated.eva",generated[app].source);
    const head='(import "./main.eva" :as m)\n';
    put(src,"cli.eva",head+'(fn deliver [e] (print "effect" (json e)))\n'+
      '(let [method (first (args)) data (read-bytes "in") out '+call+']\n'+
      '  (if (> (count out) 0) (write-bytes "out" out) nil))\n');
    put(src,"lib.eva",head+'(import "std/extension" :as host)\n'+
      '(fn deliver [e] (host/call "effect" (json e)))\n(fn handle [method data] '+call+')\nhandle\n');
    const compile=(...args)=>run(compiler,["build",...args],0,{cwd:src});
    compile("--windows","--tools","cli.eva","-o","app.exe");
    compile("--wasm","--library","lib.eva","-o","app.wasm");
    compile("--android","--library","lib.eva","-o","../"+app);
    const win=get(src,"app.exe"), wasm=get(src,"app.wasm"), c=get(native,"eva_library.c");
    const table=c.toString().replace(/\s+/g,"");
    for (const has of [s=>win.includes(s),s=>wasm.includes(s),s=>c.includes(s)||table.includes(Buffer.from(s).join(","))]) {
      assert.equal(has(marker),!generated);
      assert.equal(has("Unknown press method"),!!generated);
      assert(!has(base));
    }
    assert.deepEqual(get(native,"eva_library.h"),get(root,"runtime/eva_library.h"));
    files[app]={windows:hash(win),wasm:hash(wasm),aot:hash(c)};
    programs[app]={src,native,module:new WebAssembly.Module(wasm)};
  }
  return {dir,programs,files};
}
async function execute(target,{dir,programs},check,openLibrary) {
  if (target==="android") return bridge.verify(dir,flags.slice(1),check,run);
  if (target==="hostC") {
    const {localBuild}=require("./native-host.cjs");
    for (const p of Object.values(programs))
      p.exe=localBuild(p.native,"eva_library",path.join("evolution-android","receiver.c"));
  }
  const rows=check((app,method,input)=>{
    const p=programs[app];
    if (target==="hostC")
      return bridge.response(run(p.exe,[method,input.toString("hex")||"-"],0,{cwd:dir}));
    if (target==="windows") {
      const cwd=fs.mkdtempSync(path.join(p.src,"request-"));
      put(cwd,"in",input);
      const log=run(path.join(p.src,"app.exe"),[method],0,{cwd});
      const exists=fs.existsSync(path.join(cwd,"out")), frame=exists?get(cwd,"out"):Buffer.alloc(0);
      assert.equal(exists,!!frame.length);
      return {log,frame};
    }
    const log=[];
    const vm=openLibrary(p.module,{
      write(bytes){ log.push(Buffer.from(bytes)); },
      invoke(k,e){ assert.equal(k,"effect"); log.push(Buffer.from("effect "+e+"\n")); return ""; }
    });
    const frame=Buffer.from(vm.call(method,input));
    return {log:Buffer.concat(log).toString(),frame};
  });
  return {executed:true,rows};
}
function ask(call,app,method,input=Buffer.alloc(0)) {
  const {frame,log}=call(app,method,input), lines=log.trim().split(/\r?\n/);
  const r=JSON.parse(lines.pop());
  const effects=lines.map(l=>{ assert(l.startsWith("effect ")); return JSON.parse(l.slice(7)); });
  if (frame.length) {
    assert(frame.length<=4096 && frame.toString("ascii",0,4)==="EVS1");
    assert.equal(frame.length,frame.readUInt32LE(4)+16);
    assert(!frame.includes(marker));
  }
  return {r,effects,frame};
}

function wire(call,i,packages) {
  const app=apps[i], {r,effects,frame}=ask(call,app,"wire");
  const {order,cols}=identify(r.control,i), [,reply,sent]=r.control.opening;
  exact(r.order,order);
  exact(r.stages,order.map((id,k)=>[[cols[k]],id]));
  assert.deepEqual(r.modules,cols.map((c,k)=>({stage:k,state:[c],from:k?0:"input"})));
  exact(r.shape,["pipeline-v1","numeric",2,[],0]);
  exact(r.cut,[reply,"v1",1,"ready","committed",[],"v2",2,[]]);
  exact(effects,sent);
  exact(r.held,r.control.trials[2]);
  exact(r.branch.slice(0,2),r.held.slice(1));
  assert.equal(r.blocked,null);
  assert.equal(r.experiments,r.probes.length);
  assert(r.experiments>0 && r.experiments<=32 && r.examined>=30);
  for (const {scenario,history} of r.probes)
    assert(scenario===0 && history.length && history.length<=4 && history.every(x=>x===1 || x===3));
  const old=Buffer.from(r.old,"base64"), source=Buffer.from(r.source);
  assert(old.includes(marker) && !source.includes(marker) && source.length && frame.length);
  const branch=Buffer.from(r.branch[2],"base64");
  packages[app]={old,source,live:frame,branch};
  return {...r,app,effects,old:hash(old),branch:hash(branch),source:hash(source),sourceBytes:source.length,
    live:hash(frame),bytes:frame.length};
}
function resume(call,packages,proof) {
  const rows=[];
  for (const [i,app] of apps.entries()) {
    const {old,live}=packages[app], c=proof[i].control;
    function check(method,input,expected,events=[]) {
      const {r,effects,frame}=ask(call,app,method,input);
      exact(r,expected);
      exact(effects,events);
      assert.equal(!!frame.length,r[0]==="resumed");
      rows.push({app,method,input:hash(input),receipt:r,effects,output:hash(frame),bytes:frame.length});
      return frame;
    }
    check("fresh",old,["invalid","version",[]]);
    check("fresh",packages[apps[1-i]].live,["invalid","state",[]]);
    check("collision",live,["invalid","invalid-step",null,null,true,[]]);
    check("history",live,["invalid","duplicate-effect","slip-76",1-i,true,[]]);
    const advance=(method,frame,revision,step)=>check(method,frame,
      ["resumed",revision,[],step[1],"v2",revision+1,[]],step[2]);
    const fresh=advance("fresh",live,2,c.trials[2]); // Input 5 was never probed.
    assert.deepEqual(fresh,packages[app].branch);
    advance("more",fresh,3,c.continued);
  }
  return rows;
}
function inputs() {
  const files=["workspace.cjs","pipeline-android.eva","pipeline-android.cjs",
    "../../runtime/eva-library.mjs","../../runtime/eva_library.h"];
  if (bridge) files.push("evolution-android/device.cjs","evolution-android/receiver.c");
  if (local) files.push("native-host.cjs");
  return {compiler:hash(fs.readFileSync(compiler)),
    sources:Object.fromEntries(files.map(f=>[path.basename(f),hash(get(__dirname,f))]))};
}
async function main() {
  const before=inputs(), w=area("pipeline-android"), base=w.dir, owner=fs.lstatSync(base,{bigint:true});
  try {
    const {openLibrary}=await import(pathToFileURL(path.join(root,"runtime/eva-library.mjs")));
    const producer=build(base,"producer");
    const report={schema:"evascript.pipeline-android/v1",...before,producers:producer.files,
      hostC:{executed:false},android:{executed:false}};
    let reference;
    for (const target of ["windows","wasm",...(local?["hostC"]:[]),...(flags.length?["android"]:[])]) {
      const pkg={};
      const first=await execute(target,producer,call=>{
        const proof=apps.map((_,i)=>wire(call,i,pkg));
        assert.notEqual(proof[0].source,proof[1].source);
        if (!reference) { reference=pkg; report.proof=proof; }
        assert.deepEqual(pkg,reference);
        exact(proof,report.proof);
        return hash(json(proof));
      },openLibrary);
      // Cross the process boundary only after verifying emitted bytes.
      const consumer=build(base,target+"-receiver",pkg);
      if (!report.receivers) report.receivers=consumer.files;
      assert.deepEqual(consumer.files,report.receivers);
      const last=await execute(target,consumer,call=>{
        const rows=resume(call,pkg,report.proof);
        if (!report.rows) report.rows=rows;
        exact(rows,report.rows);
        return hash(json(rows));
      },openLibrary);
      if (target==="android") {
        for (const k of ["api","abi","release","airplaneMode","pageBytes"]) assert.equal(first[k],last[k]);
        last.files={producers:first.files,receivers:last.files};
      }
      report[target]={...last,proof:first.rows};
    }
    return report;
  } finally {
    const d=fs.lstatSync(base,{bigint:true});
    assert(d.isDirectory() && !d.isSymbolicLink() && owner.dev===d.dev && owner.ino===d.ino);
    assert.equal(base,fs.realpathSync.native(base));
    assert.equal(path.dirname(base),fs.realpathSync.native(require("node:os").tmpdir()));
    w.clean();
    assert.deepEqual(inputs(),before);
  }
}
main().then(r=>console.log(json(r))).catch(e=>{ console.error(e.message); process.exitCode=1; });
