"use strict";
// Run offline, including on a clean SDK extraction. Only generated code
// and the checkpoint enter the fresh receiving process.
const {area,assert,compiler,fs,path,read,root,run}=require("./workspace.cjs");
const os=require("node:os");
const native=process.platform==="win32"?"windows":"linux";
const w=area("discover"), {project,src,write}=w;
const owner=fs.lstatSync(w.dir,{bigint:true});
const opts={cwd:project,env:{...process.env,TEMP:w.dir,TMP:w.dir,TMPDIR:w.dir}};
const cli=(args,status=0)=>run(compiler,args,status,opts);
const example=name=>path.join(root,"examples","continuity",name);
const fixture=name=>read(example(name));
const json=x=>JSON.parse(x);
function build(script,name,target) {
  const out=w.file(name+"."+(target==="wasm"?"wasm":native==="windows"?"exe":"elf"));
  cli(["build","--"+target,script,"-o",out]);
  if(target==="linux")fs.chmodSync(out,0o700);
  return out;
}
function wasm(file,blocked=false) {
  const bytes=fs.readFileSync(file), chunks=[], stops=[];
  assert(WebAssembly.validate(bytes));
  const guest=new WebAssembly.Instance(new WebAssembly.Module(bytes),{eva:{
    write(p,n) {
      chunks.push(Buffer.from(new Uint8Array(guest.exports.memory.buffer,p,n)));
      return n;
    },
    stop(n){stops.push(n)}
  }});
  if(blocked) {
    assert.throws(()=>guest.exports.main(),WebAssembly.RuntimeError);
    assert.deepEqual(stops,[1]);
    assert.equal(chunks.length,0);
    return;
  }
  assert.equal(guest.exports.main(),0);
  assert.deepEqual(stops,[]);
  return Buffer.concat(chunks).toString().replaceAll("\r\n","\n");
}
function pair(script,name) {
  const a=run(build(script,name,native),[],0,opts).replaceAll("\r\n","\n");
  assert.equal(wasm(build(script,name,"wasm")),a);
  return a;
}
const service=`(fn move [s i] {:state (assoc s :v (+ (get s :v) i)) :reply i :effects []})
(fn view [s] (get s :v))
(evolution gate (initial {:v 3 :hidden 4})
  (current :v1 move view) (rebuild :v2 :numeric [] 5000)
  (inputs [0 1]) (depth 2) (budget 100)
  (discover 4 [:hidden]) (intervene [s] true) (compose)
  (preserve :value [x y] (= x y)))
(print (get (evolve-probe (evolve-start gate)) :status))`;
function frontend() {
  const fields=Array.from({length:17},(_,i)=>":x"+i).join(" ");
  const invalid=[
    ["discover 4","discover 129"],["discover 4","discover -1"],["discover 4","discover (+ 1 2)"],
    ["4 [:hidden]",""],["4 [:hidden]","4 [] []"],["[:hidden]","[:x :x]"],["[:hidden]","[x]"],
    ["[:hidden]",":x"],["[:hidden]","["+fields+"]"],["(discover 4 [:hidden])",""],
    ["(compose)","(compose)(compose)"],["(compose)","(compose [])"],
    ["(compose)","(compose [1])"],["(compose)","(compose [0 1 2 3 4 5 6])"],
    ["(compose)","(compose [1 2] [3 4])"],
    ["(intervene [s] true)","(intervene [s t] true)"],["(intervene [s] true)","(intervene s true)"],
    ["(intervene [s] true)",'(intervene [s] (print "bad"))'],
    ["(intervene [s] true)","(intervene [s] true)(intervene [s] false)"],
    ["(compose)","(discover 1)"],[":numeric []",":machine []"],[":numeric []",":numeric [[1 2 3 4 []]]"],
    ["(rebuild :v2 :numeric [] 5000)","(candidate :v2 view move view)"],
    [":numeric [] 5000)",":actions [] 5000)","bank"]
  ];
  let count=0;
  function reject(text,code="E_EVOLUTION") {
    const file="bad"+count++ +".eva";
    write(file,text);
    const out=json(cli(["check","--json",file],1)),d=out.diagnostics[0];
    assert(!out.ok && d.line>0 && d.column>0 && d.byteLength>0);
    assert.equal(d.code,code,text);
  }
  invalid.forEach(([from,to,kind])=>reject((kind?service.replace("(compose)","(compose [a b])"):service).replace(from,to)));
  for(const k of ["keys","select","pick"])reject(service+"\n(__evolution-"+k+" gate)","E_NAME");
  write("valid.eva",service);
  assert.equal(pair("valid.eva","valid").trim(),":observed");
  const guarded=service.replace("[s] true",'[s] (invoke print "UNEXPECTED")');
  write("guard.eva","(fn invoke [op arg] (op arg))\n"+guarded);
  const bad=run(build("guard.eva","guard",native),[],1,opts);
  assert(!bad.includes("UNEXPECTED"));
  wasm(build("guard.eva","guard","wasm"),true);
  if(native==="windows") {
    const index=json(cli(["inspect",example("discover.eva"),"--json"]));
    assert.deepEqual(index.diagnostics,[]);
    for(const op of ["discover","compose","intervene","evolve-probe","evolve-rebuild"])
      assert(index.behavior.sites.some(s=>s.operation===op),op);
  }
  return count;
}
function compileContract() {
  const school=json(fixture("school.json")), input="学校.json", output="cold/route.eva";
  const invoke=(doc,file,code=0)=>{
    write(input,doc);
    const r=json(cli(["synth",input,"-o",file],code));
    assert.equal(r.schema,"evascript.synthesis-result/v1");
    return r;
  };
  fs.mkdirSync(src("cold"));
  const unavailable=invoke(school,"missing/new.eva",3);
  assert.equal(unavailable.reason,"output_unavailable");
  assert(!fs.existsSync(src("missing")));
  const linked=invoke(school,output);
  assert.equal(linked.status,"ready");
  assert.deepEqual(linked.order,[1,0]);
  assert.deepEqual(linked.modules,[{stage:0,state:[0],from:"input"},{stage:1,state:[1],from:0}]);
  const bytes=read(src(output));
  assert(!/\(import\b|sy\/|class-day|:mentors|:graduates|:legacy/.test(bytes));
  assert.equal(linked.bytes,Buffer.byteLength(bytes));
  const shuffled=invoke({...school,cases:[...school.cases].reverse(),
    components:[...school.components].reverse().map(rows=>rows.slice().reverse())},"permuted.eva");
  assert.deepEqual(shuffled.order,[0,1]);
  assert.equal(read(src("permuted.eva")),bytes);
  assert.equal(invoke(school,output,3).reason,"new_file_required");
  assert.equal(read(src(output)),bytes);
  const composed={...json(fixture("reservations.json")),schema:school.schema};
  const writers=invoke(composed,"stock.eva");
  assert.deepEqual(writers.modules.map(x=>x.output),[0,1,"reply","effects"]);
  write("stock-check.eva",`(import "./stock.eva" :as g)
(print (json (g/step [7 56] 9)))`);
  assert.deepEqual(json(pair("stock-check.eva","stock")),
    {state:[0,57],reply:7,effects:[{id:"reservation-57",value:7}]});
  assert.equal(invoke({schema:school.schema,mode:"actions",budget:1000,
    cases:[[[0],"a",[5],null,[]],[[1],"b",[4],true,[]]]},"actions.eva").branches,2);
  let denied=1;
  function refuse(doc,status,reason) {
    const dest="denied-"+(++denied)+".eva";
    const r=invoke(doc,dest,3);
    assert.equal(r.status,status);
    if(reason)assert.equal(r.reason,reason);
    assert(!fs.existsSync(src(dest)));
    return r;
  }
  for(const components of [null,"",[],[school.components[0]],Array(7).fill(school.components[0]),
      [null,[]],[1,2],[[null],school.components[0]],[school.components[0],Array(129).fill([1,2,3,4,[]])]])
    refuse({...school,components},"invalid");
  for(const patch of [{extra:1},{mode:"machine"},{mode:"actions"},{budget:1000001},
      {schema:"evascript.synthesis/v1"},{cases:[[1,1,2,1,[]]]},{cases:[null]}])
    refuse({...school,...patch},"invalid");
  refuse({...school,budget:1},"unknown","budget");
  refuse({...school,budget:linked.examined-1},"unknown","budget");
  assert.equal(invoke({...school,budget:linked.examined},"limit.eva").status,"ready");
  refuse({...school,cases:[school.cases[0]]},"ambiguous","wiring");
  refuse({...school,cases:[[[1,4],2,[77,5],1,[]]]},"conflict","no-wiring");
  refuse({...composed,cases:[[0,1,2,3,[]]]},"invalid");
  refuse({...composed,mode:"machine"},"invalid");
  refuse({...composed,cases:[[[3],1,[1],3,[]],[[3],1,[2],3,[]]]},"conflict","inconsistent");
  // Build logs retain structural diagnostics without raw stimuli, even
  // when the failing learner is inside a component or a discrete branch.
  const secret="LAB-INTERNAL", field=654321;
  const row=[[field],secret,[1],0,[]];
  const check=r=>{
    assert(!/LAB-INTERNAL|654321/.test(JSON.stringify(r)));
    assert(!("branch" in r));
    return r;
  };
  const conflict=doc=>{
    const r=check(refuse(doc,"conflict","inconsistent"));
    assert.deepEqual(r.witness,{kind:"conflicting-rows",first:0,second:1});
    return r;
  };
  for(const schema of [school.schema,"evascript.synthesis/v1"]) {
    const spec={schema,mode:"actions",budget:0,cases:[row]};
    conflict({...spec,cases:[row,[[field],secret,[2],0,[]]]});
    const r=check(refuse(spec,"unknown","budget"));
    if(schema===school.schema)assert.deepEqual(r.witness,{kind:"module",output:0});
  }
  const parts=[[[field,1,1,0,[]],[field,1,2,0,[]]],school.components[1]];
  assert.equal(conflict({...school,components:parts}).component,0);
  check(refuse({schema:"evascript.synthesis/v1",mode:"machine",budget:0,
                cases:[[secret,secret,"next",0,[]]]},"unknown","budget"));
  return {denied,bytes};
}
function coldStart(bytes) {
  write("school.eva",fixture("school.eva"));
  write("sender.eva",`(import "std/synthesis" :as sy)
(import "./school.eva" :as school)
(let [r (school/connect) p (get r :program) saved (evolve-save (get r :session))]
  (print (json [(get r :status) (sy/source p) (get saved :status) (base64 (get saved :bytes))])))`);
  const [status,source,saved,b64]=json(pair("sender.eva","sender"));
  assert.equal(status,"committed");
  assert.equal(saved,"saved");
  assert.equal(source,bytes);
  fs.unlinkSync(src("school.eva"));
  fs.unlinkSync(src("sender.eva"));
  fs.unlinkSync(src("学校.json"));
  const frame=Buffer.from(b64,"base64");
  assert.equal(frame.subarray(0,4).toString(),"EVS1");
  write("cold/main.eva",`(import "./route.eva" :as g)
(evolution receiver (current :connected g/advance g/view)
  (handoff :school [s] (g/accepts? s)))
(let [r (evolve-resume receiver (bytes ${[...frame].join(" ")}))
      a (evolve-step (get r :session) 2)
      b (evolve-step (get a :session) 7)
      c (evolve-step (get b :session) 11)
      d (evolve-step (get c :session) 3)]
  (print (json [(get r :status) (get r :effects) (get a :reply) (get b :reply)
                (get c :reply) (get d :reply) (get d :effects)
                (g/step [11 18] 4) (g/step [1 536870911] 1)])))`);
  assert.deepEqual(fs.readdirSync(src("cold")).sort(),["main.eva","route.eva"]);
  assert.deepEqual(json(pair("cold/main.eva","cold")),
    ["resumed",[],1,2,4,3,[],{state:[15,22],reply:4,effects:[]},null]);
  return frame.length;
}
// Exercise all six stages with neither the state nor the program order
// matching execution order. No observed row uses the final test input.
function sixStages() {
  function expected(s,input) {
    const state=s.slice(),effects=[];
    let reply=input;
    [3,5,0,2,1,4].forEach((col,k)=>{
      state[col]+=reply;
      effects.push({id:"zone-"+(k+1)+"-"+state[col],value:reply});
      reply+=k+1;
    });
    return [s,input,state,reply,effects];
  }
  const components=[5,3,1,4,6,2].map(k=>
    [[11,8],[2,5],[7,3],[13,0],[3,19],[83,4]].map(([s,i])=>
      [s,i,s+i,i+k,[{id:"zone-"+k+"-"+(s+i),value:i}]]));
  const cases=[expected([1,2,3,4,5,6],1),expected([17,21,40,33,11,54],8),expected([3,0,5,9,2,11],3)];
  write("six.json",{schema:"evascript.composition/v1",mode:"numeric",budget:100000,components,cases});
  const r=json(cli(["synth","six.json","-o","six.eva"]));
  assert.deepEqual(r.order,[2,5,1,3,0,4]);
  assert.deepEqual(r.modules.map(m=>m.state),[[3],[5],[0],[2],[1],[4]]);
  write("run-six.eva",`(import "./six.eva" :as g)
(print (json (g/step [101 21 12 5 9 30] 7)))`);
  const [,,state,reply,effects]=expected([101,21,12,5,9,30],7);
  assert.deepEqual(json(pair("run-six.eva","six")),{state,reply,effects});
}
function evidenceScope() {
  // The full review snapshot is sensitive. A probe, learned program
  // and migrated checkpoint must omit this unrelated annotation.
  write("scope.eva",`(import "std/synthesis" :as sy)
(fn move [s i] {:state (assoc s :n (+ (get s :n) i)) :reply i :effects []})
(fn view [s] (get s :n))
(evolution scoped
  (initial {:n 4 :note "SYNTHETIC-NOTE"}) (current :old move view)
  (rebuild :new :numeric [] 10000) (scenarios [{:n 7 :note "OTHER-NOTE"}])
  (inputs [1 2]) (depth 2) (budget 100) (discover 12)
  (preserve :value [a b] (= a b)) (handoff :scope [s] true))
(let [s (evolve-start scoped) probe (evolve-probe s)
      result (evolve-rebuild s) d (get result :decision)
      snap (get d :snapshot) saved (evolve-save (get result :session))]
  (print (json [(get result :status) (get (get snap :state) :note) probe
                (get d :refinements) (sy/source (get result :program))
                (get d :migrated) (base64 (get saved :bytes))])))`);
  const [status,note,probe,edges,program,migration,encoded]=json(pair("scope.eva","scope"));
  assert.equal(status,"committed");
  assert.equal(note,"SYNTHETIC-NOTE");
  assert.deepEqual(probe.hidden,[]);
  assert(!/SYNTHETIC-NOTE|OTHER-NOTE/.test(JSON.stringify([probe,edges,program,migration])));
  const frame=Buffer.from(encoded,"base64");
  assert.equal(frame.subarray(0,4).toString(),"EVS1");
  assert(!frame.includes("SYNTHETIC-NOTE") && !frame.includes("OTHER-NOTE"));
}
function integration() {
  const script=path.join(root,"tests/aot/discovery.eva");
  assert.match(pair(script,"integration"),/Discovery and composition checks passed/);
  write("boundaries.eva",`(import "std/synthesis" :as sy)
(def torn [:pipeline-v1])
(def a [:synthesis-v1 :numeric 0 0 [[nil [[:add [:var 0] [:var 1]] [:var 1]] []]]])
(def b [:synthesis-v1 :numeric 0 0 [[nil [[:var 0] [:fixed nil]] []]]])
; The first assignment overflows. The next one is the unique answer.
(def linked (sy/link [a b] [[[536870911 1] 1 [536870911 2] nil []]] 100 2 []))
(print (json [(sy/step torn [1 2] 3) (sy/wrap torn [1]) (sy/view [torn []])
              (sy/accepts? torn []) (sy/advance torn [] 1) (get linked :status)
              (sy/step (get linked :program) [536870911 8] 4)]))`);
  assert.deepEqual(json(pair("boundaries.eva","boundaries")),
    [null,null,null,false,null,"ready",{state:[536870911,12],reply:null,effects:[]}]);
}
try {
  fs.mkdirSync(project);
  const diagnostics=frontend();
  integration();
  sixStages();
  evidenceScope();
  const {denied,bytes}=compileContract(),frame=coldStart(bytes);
  console.log(JSON.stringify({ok:true,diagnostics,denied,frame,bytes:Buffer.byteLength(bytes),targets:[native,"wasm"]}));
} finally {
  const after=fs.lstatSync(w.dir,{bigint:true});
  assert(after.isDirectory() && owner.dev===after.dev && owner.ino===after.ino);
  assert.equal(fs.realpathSync.native(w.dir),w.dir);
  assert.equal(path.dirname(w.dir),fs.realpathSync.native(os.tmpdir()));
  w.clean();
}
