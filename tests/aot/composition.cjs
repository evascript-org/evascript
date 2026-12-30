"use strict";
// node tests/aot/composition.cjs <compiler>
// Train on synthetic transitions. Compile emitted modules in a separate
// directory and resume actual EVS1 frames without importing the trainer.
const {area,assert,compiler,copyFixture,fs,path,root,run} = require("./workspace.cjs");
const native = process.platform==="win32" ? "windows" : "linux";
// The source-only switch lets an older bootstrap compiler run the library
// without claiming its embedded std/synthesis already contains this API.
const embedded = !process.argv.includes("--source-only");
const small = x => Number.isInteger(x) && x>=-536870912 && x<=536870911;
const shape = (s,n) => Array.isArray(s) && s.length===n && s.every(small);
const edge = (state,reply,effects=[]) => ({state,reply,effects});
const project = (f,s) => f.visible===0 ? s[0] : s.slice(0,f.visible);
const label = 'swap "x" \\ Ω 🙂';
const prefix = 'item-"\\🙂-';
const longPrefix = "界".repeat(42); // 126 UTF-8 bytes. Only two digits fit.
const fixtures = [
  {
    name:"coupled",mode:"numeric",visible:2,hidden:["clock"],
    rows:[[2,8,11,3,15],[9,1,7,5,25],[-3,12,1,9,3],[12,0,3,-1,5],[-2,-9,15,4,8]]
      .map(([a,b,k,i,j])=>[[a,b,k],[i,j]]),
    probes:[[[14,-1,8],[10,13]],[[0,0,0],[7,1]],[[3,4,-2],[1,20]],
            [[3,4,5],[1,-2]],[[536870911,3,2],[1,7]],[[3,4,536870911],[0,20]],
            [[2,3,4],[9]],[[1,2,3],1],[[1,2,3],[0,0]],[[1,2],[3,6]]],
    step([a,b,k],x) {
      if (!shape(x,2) || !small(a+x[0]) || !small(k+1) || k+1<0 || x[1]<0 || k+1===x[1]) return null;
      return edge([b,a+x[0],k+1],[a,x[1]],
        [{value:x[0],id:prefix+(k+1)},{id:prefix+x[1],value:null}]);
    }
  },
  {
    name:"actions",mode:"actions",visible:0,hidden:["other"],foreign:"changed",
    rows:[[2,5],[-5,12],[4,8]].flatMap(s=>[label,false,7].map(i=>[s,i])),
    probes:[[[8,7],label],[[1,0],false],[[9,4],7],[[1,2],true],
            [[1,2],"7"],[[1,2],[]],[[8,7],null],[[1,"bad"],label],[null,label]],
    step([a,b],i) {
      if (i===label) return edge([b,a],null,[{id:label,value:false}]);
      if (i===false) return edge([a,b],false);
      if (i===7) return edge([11,-5],label,[{value:a,id:"fixed"}]);
      return null;
    }
  },
  {
    name:"product",mode:"numeric",visible:0,hidden:[],
    rows:[[2,5],[4,-3],[-3,9],[8,1],[1,2]].map(([a,b])=>[[a],b]),
    probes:[[[0],0],[[3],8],[[-536870912],-1],[[-536870912],1],
            [[23170],23170],[[23171],23171],[[1],1.5],[1,2],[[2],[3]]],
    step([a],i) {return small(i) && small(a*i) ? edge([a*i || 0],null) : null;}
  },
  {
    name:"outbox",mode:"actions",visible:1,hidden:[],
    rows:[2,5,17,27].map(k=>[[k],"post"]),
    probes:[-1,0,9,99,100].map(k=>[[k],"post"]),
    step([k],i) {
      if (i!=="post" || k<0 || k>99) return null;
      return edge([k+1],k,[{id:"first",value:false},{value:k,id:longPrefix+k}]);
    }
  },
  {
    name:"ring",mode:"actions",visible:16,hidden:[],
    rows:[Array.from({length:16},(_,j)=>j+1),Array.from({length:16},(_,j)=>j*2-1)].map(s=>[s,"next"]),
    probes:[[Array.from({length:16},(_,j)=>-j-3),"next"],[Array(16).fill(7),"unknown"]],
    step(s,i) {return i==="next" ? edge([...s.slice(1),s[0]],true) : null;}
  }
];
// A second transition function keeps the exact same labels, dimensions,
// starting vector and event layout. Only its first state writer changed.
const original = fixtures.find(f=>f.name==="actions");
fixtures.push({...original,name:"changed",foreign:"actions",step(s,i) {
  const r=original.step(s,i);
  if (r && i===label) r.state[0]=s[0];
  return r;
}});
function literal(x) {
  if (x===null) return "nil";
  if (Array.isArray(x)) return "["+x.map(literal).join(" ")+"]";
  if (typeof x==="object") return "{"+Object.entries(x).map(([k,v])=>":"+k+" "+literal(v)).join(" ")+"}";
  return JSON.stringify(x);
}
function oracle(f,s,i) {
  const ok=shape(s,Math.max(1,f.visible)+f.hidden.length), r=ok?f.step(s,i):null;
  return [r,ok,ok?project(f,s):null,r?project(f,r.state):null,
          JSON.stringify(r?.effects??null),JSON.stringify(r?.effects??null)];
}
function train(f) {
  const rows=f.rows.map(([s,i])=>{
    const r=f.step(s,i);
    return [s,i,r.state,r.reply,r.effects];
  });
  const hidden="["+f.hidden.map(key=>":"+key).join(" ")+"]";
  return "(trial :"+f.mode+" "+literal(rows)+" "+f.visible+" "+hidden+" "+
    literal([...f.rows,...f.probes])+")";
}
const exercise = `
(fn inspect [step wrap view advance accepts probes]
  (map (lambda [q]
    (let [s (first q) i (get q 1) w (wrap s) r (step s i) next (advance w i)]
      (if (if r (and (= next (assoc r :state (wrap (get r :state)))) (accepts (get next :state)))
                (= next nil))
        [r (accepts w) (view w) (if next (view (get next :state)) nil)
         (json (if r (get r :effects) nil)) (json (if next (get next :effects) nil))]
        (fail "step and advance disagree")))) probes))`;
function trainer(lib) {
  return `(import "${lib}" :as cm)
(import "std/collections" :as seq)
${exercise}
(fn reorder [rows] (seq/append (seq/reverse rows) (first rows)))
(fn checkpoint [api full]
  (let [s ((get api :wrap) full)
        plan (evolution (initial s)
               (current :active (get api :advance) (get api :view))
               (rebuild :later :numeric [] 1) (inputs [1]) (depth 1) (budget 1)
               (preserve :same [a b] (= a b)) (handoff :portable [x] true))
        frame (evolve-save (evolve-start plan))]
    (base64 (get frame :bytes))))
(fn trial [mode rows visible hidden probes]
  (let [r (cm/assemble mode rows 50000 visible hidden) p (get r :program) a (cm/bind p)
        b (cm/assemble mode (reorder rows) (get r :examined) visible hidden)]
    (if (and a (cm/program? p) (= r b) (= (cm/source p) (cm/source (get b :program)))
             (= (cm/describe p) (get r :modules)))
      (let [bound (inspect (get a :step) (get a :wrap) (get a :view) (get a :advance) (get a :accepts?) probes)
            direct (inspect (lambda [s i] (cm/step p s i)) (lambda [s] (cm/wrap p s)) cm/view
                            (lambda [w i] (cm/advance p w i)) (lambda [w] (cm/accepts? p w)) probes)]
        (if (= direct bound)
          [(cm/source p) (checkpoint a (first (first rows))) (cm/describe p) bound]
          (fail "direct and bound modules disagree")))
      (fail (json r)))))
(print (json [${fixtures.map(train).join("\n")}] ))`;
}
function receiver(frames) {
  const imports=fixtures.map(({name:n})=>`(import "./${n}.eva" :as ${n})`);
  const checks=fixtures.map(({name:n,rows,probes,foreign},j)=>{
    const mismatched=foreign?fixtures.findIndex(f=>f.name===foreign):(j+1)%fixtures.length;
    return `(let [receiver (evolution (current :active ${n}/advance ${n}/view)
                            (handoff :portable [s] (${n}/accepts? s)))
      accepted (evolve-resume receiver (get frames ${j}))
      other (evolve-resume receiver (get frames ${mismatched}))
      live (evolve-step (get accepted :session) ${literal(rows[0][1])})]
      [(get accepted :status) (get accepted :effects) (get other :status) (get other :reason)
       (get live :reply) (json (get live :effects))
       (inspect ${n}/step ${n}/wrap ${n}/view ${n}/advance ${n}/accepts? ${literal([...rows,...probes])})])`;
  });
  return imports.join("\n")+exercise+"\n(def frames ["+frames.join("\n")+"])\n"+
    "(print (json ["+checks.join("\n")+"]))\n";
}
function wasm(file) {
  const parts=[];
  const vm=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)),{eva:{
    write(at,n) {parts.push(Buffer.from(new Uint8Array(vm.exports.memory.buffer,at,n)));return n;},
    stop(status) {throw Error("Wasm exit "+status+" "+Buffer.concat(parts).toString());}
  }});
  assert.equal(vm.exports.main(),0);
  return Buffer.concat(parts).toString();
}
function main(w) {
  const opts={cwd:w.dir,env:{...process.env,TMP:w.dir,TEMP:w.dir,TMPDIR:w.dir}};
  function pair(tag,input) {
    const image=w.file(tag+(native==="windows"?".exe":".elf")), guest=w.file(tag+".wasm");
    run(compiler,["build","--"+native,input,"-o",image],0,opts);
    run(compiler,["build","--wasm",input,"-o",guest],0,opts);
    if (native!=="windows") fs.chmodSync(image,0o700);
    const a=run(image,[],0,opts).trim(),b=wasm(guest).trim();
    assert.equal(a,b,tag+" native and Wasm differ");
    return JSON.parse(a);
  }
  // CI may place the checkout and TEMP on different Windows drives.
  const folder=path.join(root,"stdlib/synthesis");
  let relative=path.relative(w.dir,folder);
  if (path.isAbsolute(relative)) {
    copyFixture(folder,w.file("lib"));
    relative="./lib";
  }
  const entry=w.file("trainer.eva");
  fs.writeFileSync(entry,trainer(relative.split(path.sep).join("/")+"/composition.eva"),{flag:"wx"});
  const built=pair("train",entry);
  if (embedded) {
    const standard=w.file("standard.eva");
    fs.writeFileSync(standard,trainer("std/synthesis"),{flag:"wx"});
    assert.deepEqual(pair("standard",standard),built,"embedded and direct modules disagree");
  }
  assert.equal(built.length,fixtures.length);
  const frames=[], expected=[];
  let probes=0, modules=0;
  for (const [j,f] of fixtures.entries()) {
    const [source,encoded,manifest,data]=built[j];
    const answers=[...f.rows,...f.probes].map(([s,i])=>oracle(f,s,i));
    assert.deepEqual(data,answers,f.name+" bound");
    assert.equal(manifest.length,Math.max(1,f.visible)+f.hidden.length+2);
    assert(!source.includes("(import ") && !source.includes("std/synthesis"));
    assert.equal((source.match(/^\(fn part-\d+ /gm)||[]).length,manifest.length);
    w.write(f.name+".eva",source);
    const frame=Buffer.from(encoded,"base64");
    assert.equal(frame.subarray(0,4).toString(),"EVS1");
    frames.push("(bytes "+[...frame].join(" ")+")");
    expected.push(["resumed",[],"invalid","state",answers[0][0].reply,answers[0][4],answers]);
    probes+=answers.length;
    modules+=manifest.length;
  }
  w.write("cold.eva",receiver(frames));
  assert.deepEqual(pair("cold",w.src("cold.eva")),expected,"standalone replay");
  return {ok:true,models:fixtures.length,modules,probes,frames:frames.length,embedded,targets:[native,"wasm"]};
}
const w=area("composition"), stamp=fs.lstatSync(w.dir,{bigint:true});
let result;
try { result=main(w); }
finally {
  const actual=fs.lstatSync(w.dir,{bigint:true});
  assert.equal(fs.realpathSync.native(w.dir),w.dir);
  assert.equal(path.dirname(w.dir),fs.realpathSync.native(require("node:os").tmpdir()));
  assert(actual.isDirectory() && stamp.dev===actual.dev && stamp.ino===actual.ino);
  w.clean();
}
console.log(JSON.stringify(result));
