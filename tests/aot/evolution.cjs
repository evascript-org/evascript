"use strict";
// Offline integration tests. The generated process and Wasm module rely only
// on the SDK embedded in the supplied executable, never on --sdk or PATH.
const {assert, compiler, fs, path, root, run} = require("./workspace.cjs");
const win = process.platform === "win32";
const parent = fs.realpathSync.native(path.resolve(process.argv[3] || require("node:os").tmpdir()));
const dir = fs.mkdtempSync(path.join(parent, "eva-contract-"));
const marker = fs.lstatSync(dir, {bigint:true});
const opts = {cwd:dir, env:{...process.env, TEMP:dir, TMP:dir, TMPDIR:dir}, timeout:30000};
const file = name => path.join(dir, name);
function write(name, source) {
  const p = file(name);
  fs.writeFileSync(p, source, {flag:"wx"});
  return p;
}
const cli = (args, code = 0) => run(compiler, args, code, opts);
const build = (src, name, ...flags) => {
  const out = file(name);
  cli(["build", ...flags, src, "-o", out]);
  return out;
};
function native(src, name, ...flags) {
  const out = build(src, name + (win ? ".exe" : ".elf"), win ? "--windows" : "--linux", ...flags);
  if (!win) fs.chmodSync(out, 0o700);
  return (args = [], code = 0) => run(out,args,code,opts).replaceAll("\r\n","\n");
}
function wasm(src, name, denied = false) {
  const data = fs.readFileSync(build(src, name+".wasm", "--wasm"));
  assert(WebAssembly.validate(data));
  const chunks = [], stops = [];
  const instance = new WebAssembly.Instance(new WebAssembly.Module(data), {eva:{
    write(p,n) {
      chunks.push(Buffer.from(new Uint8Array(instance.exports.memory.buffer, p, n)));
      return n;
    },
    stop(code) { stops.push(code); } // A returning hook must still stop the guest.
  }});
  if (denied) {
    assert.throws(() => instance.exports.main(), WebAssembly.RuntimeError);
    assert.deepEqual(stops, [1]);
    assert.equal(chunks.length, 0);
    return;
  }
  assert.equal(instance.exports.main(), 0);
  assert.deepEqual(stops, []);
  return Buffer.concat(chunks).toString().replaceAll("\r\n","\n");
}
function pair(src, name) {
  const text = native(src,name)();
  assert.equal(wasm(src,name), text);
  return text;
}

const counter = `(fn move [s x] {:state (+ s x) :reply s :effects []})
(fn keep [v] v)
(evolution counter
  (initial 0)
  (current :old move keep)
  (candidate :new keep move keep)
  (inputs [1 2])
  (depth 2)
  (budget 6)
  (preserve :n [x y] (= x y)))
(print (get (evolve-check (evolve-start counter)) :status))`;
function frontEnd() {
  const cases = [
    ["(depth 2)", "(depth 0)"], ["(depth 2)", "(depth 17)"],
    ["(depth 2)", "(depth [1])"], ["(budget 6)", "(budget 1000001)"],
    ["(budget 6)", "(budget 4294967298)"], ["(budget 6)", "(budget (+ 1 1))"],
    ["(inputs [1 2])", "(inputs [])"], ["(initial 0)", "(initial 0) (initial 1)"],
    [":new keep", ":old keep"], [":new keep", "V2 keep"],
    ["(depth 2)", "(length 2)"], ["[x y]", "[x x]"], ["[x y]", "[x y x]"],
    ["[x y]", "[x]"], ["(initial 0)", "(initial 0) (handoff :p [s t] true)"],
    ["(depth 2)", "(depth 2) (scenarios [1])"],
    ["(depth 2)", "(depth 2) (rebuild :v3 :numeric [] 200)"],
    ...["(rebuild :new :numeric [])", "(rebuild :new :neural [] 99)",
        "(rebuild :old :actions [] 500)", "(rebuild 42 :numeric [] 500)",
        "(rebuild :new :machine [] 1000001)", "(rebuild :new :machine [] (+ 1 1))",
        "(rebuild :new :actions [] 25) (rebuild :x :actions [] 25)",
        "(rebuild :new :actions [] 25) (scenarios []) (scenarios [])",
        "(rebuild :new :actions [] 25) (scenarios ["+"0 ".repeat(17)+"])"]
       .map(clause=>["(candidate :new keep move keep)",clause]),
    ["(budget 6)", ""], ["(candidate :new keep move keep)", ""],
    ["(preserve :n [x y] (= x y))", ""],
    ["(depth 2)", "(depth 2) (preserve :n [a b] true)"],
    [":old move keep", ":old keep keep"], [":new keep move keep", ":new move move keep"],
    [":new keep move keep", ":new keep (lambda [x] x) keep"],
    [":new keep move keep", ":new keep move 0"],
    ["(depth 2)", "(depth 2) (handoff :p [v] true) (handoff :q [v] true)"]
  ];
  function failure(source, code, name) {
    const src=write(name+".eva",source);
    const out=JSON.parse(cli(["check","--json",src],1));
    assert.equal(out.ok,false);
    const [d] = out.diagnostics;
    assert.equal(d.code,code,source);
    assert.equal(d.path,path.basename(src));
    assert(d.line>=1 && d.column>=1 && d.byteLength>0);
    return d;
  }
  cases.forEach(([from,to],i) => failure(counter.replace(from,to),"E_EVOLUTION","bad"+i));
  const d=failure(counter.replace("(depth 2)","(depth 0)"),"E_EVOLUTION","depth");
  assert.deepEqual([d.line,d.column],[8,10]);
  for (const [i,op] of ["fields","id","wrap","issued?","query","data","store","load","same?"].entries())
    failure(counter+"\n(__evolution-"+op+" counter)","E_NAME","private"+i);
  write("bad-import.eva","(fn imported [x] x) (export imported)");
  failure('(import "./bad-import.eva" :as api)\n'+counter.replace(":old move",":old api/imported"),
          "E_EVOLUTION","wrong-arity");
  const viaMacro = write("macro.eva",`(defmacro current [x] (list '+ x 1))
(defmacro agrees [x y] (list '= x y))
`+counter.replace("(= x y)","(agrees x y)"));
  assert.equal(pair(viaMacro,"macros").trim(),":ready");
  const automatic=write("automatic.eva",`(defmacro rebuild [x] (list '+ x 1))
(defmacro seeds [x] (list 'vector x))
`+counter.replace("(candidate :new keep move keep)",
    "(rebuild :new :numeric [] 500) (scenarios (seeds 7))").replace("(budget 6)","(budget 60)"));
  assert.equal(pair(automatic,"automatic").trim(),":ready");
  const shadow = write("shadow.eva",`(fn evolve-check [n] (+ n 1))
(let [evolve-start (lambda [x] (evolve-check x))] (print (evolve-start 4)))
(print (quote (evolution (bogus 0))))`);
  assert.equal(pair(shadow,"shadow").trim(),"5\n(evolution (bogus 0))");
  if (win) {
    // These bind ordinary local names. They must not change storage semantics.
    const legacy = write("typed-scope.eva",`(import "std/sqlite" :as db)
(record Readout {:value Int})
(fn typed [[evolve-step Int]] (+ evolve-step 1))
(print (typed 3))
(print (match (Some 5) (Some evolve-check) evolve-check (None) 0))
(print (let-ok [evolve-start (Ok 6)] (Ok evolve-start)))
(print (let [{:value evolve-merge} (Readout {:value 7})] evolve-merge))
(print (db/memory (lambda [id] (Ok (= id (+ id 0))))))`);
    assert.equal(native(legacy,"typed-scope","--storage")().trim(),"4\n5\n(Ok 6)\n7\n(Ok true)");
    const linked = write("linked-scope.eva", `(import "std/sqlite" :as db)
(print (db/memory (lambda [id] (Ok (= id (+ id 0))))))\n` + counter);
    assert.equal(native(linked,"linked-scope","--storage")().trim(),"(Ok false)\n:ready");
  }
  // The source index is part of the Windows workbench.
  if (!win) return cases.length+11;
  const regen = JSON.parse(cli(["inspect",path.join(root,"examples/continuity/rebuild.eva"),"--json"]));
  assert.deepEqual(regen.diagnostics,[]);
  assert(regen.behavior.sites.some(s=>s.operation==="rebuild" && s.detail===":stock-v2"));
  assert(regen.behavior.sites.some(s=>s.operation==="evolve-rebuild"));
  const index = JSON.parse(cli(["inspect",path.join(root,"examples/continuity/main.eva"),"--json"]));
  assert.deepEqual(index.diagnostics,[]);
  const decl = index.symbols.find(s=>s.kind==="evolution" && s.name==="dispatch");
  assert(decl && decl.exported);
  const rows=index.behavior.sites.filter(s=>s.from===decl.id);
  assert.deepEqual(rows.filter(s=>s.operation==="candidate").map(s=>s.detail),[":stack",":fifo"]);
  assert(rows.some(s=>s.operation==="handoff" && s.detail===":service"));
  return cases.length+11;
}

function isolation() {
  // Static checks use resolved bindings, so aliases and imports count,
  // but a function which merely shares a primitive's spelling does not.
  const altered = (fn) => fn + "\n" + counter.replace("s x] {:state","s x] (emit x) {:state");
  for (const [i,v] of [
    altered("(fn emit [x] (print x))"),
    altered("(def emit print)"),
    counter.replace("(= x y)","(do (print x) true)"),
    counter.replace("(evolution counter","(def alias keep)\n(evolution counter").replace(":old move",":old alias"),
    counter.replace("inputs [1 2]", "inputs [1 1]")
  ].entries()) {
    const out = JSON.parse(cli(["check","--json",write("effect"+i+".eva",v)],1));
    assert.equal(out.diagnostics[0].code,"E_EVOLUTION");
  }
  const shadow = write("local.eva",altered("(fn emit [x] (let [print keep] (print x)))"));
  assert.equal(pair(shadow,"local").trim(),":ready");

  // A higher-order call cannot be certified from its name. Its dynamic
  // guard still runs on each backend, including a returning Wasm stop().
  const dynamic = call => "(fn invoke [op data] (op data))\n"+
    counter.replace("s x] {:state","s x] "+call+" {:state");
  const hidden = write("dynamic.eva",dynamic('(invoke print "NOT_SENT")'));
  const output = native(hidden,"dynamic")([],1);
  assert(!output.includes("NOT_SENT"));
  wasm(hidden,"denied",true);
  if(win) {
    const io=write("io.eva",dynamic('(invoke (lambda [v] (write-text "unexpected" v)) "secret")'));
    native(io,"io","--tools")([],1);
    assert(!fs.existsSync(file("unexpected")));
  }

  const binding=write("scope.eva",`(import "std/parallel" :as parallel)
(fn id [s] s)
(fn a [s x] {:state false :reply nil :effects []})
(fn b [s x] {:state (= x 1) :reply nil :effects []})
(evolution left (initial false) (current :old a id) (candidate :v2 id a id)
  (inputs [0 1]) (budget 2) (depth 1) (preserve :any [l r] true))
(evolution right (initial false) (current :old a id) (candidate :v2 id b id)
  (inputs [0 1]) (budget 2) (depth 1) (preserve :any [l r] true))
(fn inspect-left [x] (evolve-check (evolve-observe (evolve-start left) :need [0] false)))
(def from-worker (first (parallel/map 1 inspect-left [0])))
(def s (evolve-start right))
(def r (evolve-observe s :need [0] false))
(def good (evolve-check r))
(def copied (assoc good :binding [(first (get good :binding))]))
(print (get (evolve-accept s r from-worker) :status)
       (get (evolve-accept s r copied) :status)
       (get (evolve-accept s r good) :status))`);
  assert.equal(native(binding,"workers")().trim(),":stale :stale :committed");

  const nested=write("scope-probe.eva",counter.slice(0,counter.indexOf("(print"))
    .replace("budget 6","budget 0")+`
(def prior (evolve-start counter)) (def pending (evolve-check prior))
(fn recognizes [x] (= :unknown (get (evolve-commit prior (assoc pending :binding x)) :status)))
(fn observer [s x] {:state (recognizes x) :reply nil :effects []})
(evolution other (initial false) (current :v1 observer keep)
  (candidate :v2 keep observer keep) (inputs [(get pending :binding)]) (budget 1) (depth 1)
  (preserve :all [a b] true))
(print (evolve-check (evolve-start other)))`);
  native(nested,"scope-probe")([],1);
  wasm(nested,"scope-probe",true);
}

// The traversal keeps only a bounded prefix stack. Check both a fully
// covered binary tree and the exact pair immediately beyond the budget.
function limits() {
  function plan(name, candidates, depth, budget, rules=1, alphabet=2) {
    const lines=(count,fn)=>Array.from({length:count},(_,i)=>fn(i+1)).join("\n");
    return `(evolution ${name}
    (initial 5) (current :initial add id)
    ${lines(candidates,i=>"(candidate :v"+i+" id add id)")}
    (inputs [${Array.from({length:alphabet},(_,i)=>i).join(" ")}])
    (depth ${depth}) (budget ${budget})
    ${lines(rules,i=>"(preserve :r"+i+" [a b] (= a b))")})
    (let [r (evolve-check (evolve-start ${name}))
          probe (get r :witness) w (if probe probe {})]
      (print (json [(get r :status) (get r :examined) (get r :chosen)
                    (get w :candidate) (get w :history)])))`;
  }
  const src=write("limits.eva",`(fn add [s x] {:state (+ s x) :reply s :effects []})
    (fn id [x] x)
    ${plan("wide",32,1,512,64,16)}
    ${plan("tall",1,16,131070)}
    ${plan("bounded",32,16,1000000)}`);
  // A million comparisons cover 31,250 whole histories with 32 survivors.
  // The first 13 levels consume 2^14-2 of those histories.
  const offset=1000000/32-(2**14-2);
  const path=Array.from(offset.toString(2).padStart(14,"0"), Number);
  const rows=pair(src,"limits").trim().split("\n").map(line=>JSON.parse(line));
  assert.deepEqual(rows,[
    ["ambiguous",512,null,null,null],
    ["ready",131070,"v1",null,null],
    ["unknown",1000000,null,"v1",path]
  ]);
  return rows.map(row=>row[1]);
}

// A second EVS1 implementation for framing tests. Recompute checksums for
// malformed bodies so a rejection cannot simply mean the CRC was stale.
const byte = n=>Buffer.from([n]);
function word(n) { const b=Buffer.alloc(4); b.writeUInt32LE(n>>>0); return b; }
const cat=(...xs)=>Buffer.concat(xs);
function crc32(b) {
  let c=-1;
  for (const x of b) {
    c^=x;
    for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);
  }
  return (~c)>>>0;
}
const node = (body,count=1)=>({body,count});
function seq(tag,...values) {
  return node(cat(byte(tag),word(values.length),...values.map(x=>x.body)),
              values.reduce((n,x)=>n+x.count,1));
}
const text = (s,tag=6)=>{const b=Buffer.from(s);return node(cat(byte(tag),word(b.length),b));};
const key = s=>text(s,7);
const int = n=>node(cat(byte(3),word(n)));
const nil = node(byte(0)), yes=node(byte(2)), no=node(byte(1));
const payload=(s=nil,view=s,sent=seq(10),rev=int(2))=>seq(8,key(":gate"),key(":v2"),rev,s,view,sent);
function frame(v){
  return cat(Buffer.from("EVS1"),word(v.body.length),word(v.count),word(crc32(v.body)),v.body);
}
function framing() {
  const recv=`(fn id [v] v)
(fn echo [s x] {:state s :reply s :effects []})
(evolution sink (current :v2 echo id) (handoff :gate [v] true))`;
  const good=frame(payload(nil,nil,seq(10,text("delivered"),yes)));
  const items=[good], reasons=[":resumed"];
  function reject(b,why=":frame"){items.push(b);reasons.push(why);}
  const copy=Buffer.from(good); copy[copy.length-1]^=1;
  reject(copy); reject(good.subarray(0,15)); reject(cat(good,byte(0)));
  const wrongCount=Buffer.from(good);wrongCount.writeUInt32LE(1,8);reject(wrongCount);
  const invalid = [
    node(byte(13)), node(cat(byte(4),Buffer.alloc(8,255))),
    int(536870912),int(-536870913), text(Buffer.from([0xc0,0xaf])),
    key(":"), key("v2"), seq(10,text("k")), seq(10,nil,yes),
    seq(10,text("same"),nil,text("same"),no),
    seq(11,no,yes), seq(12,nil,nil), seq(11,yes),
    node(cat(byte(8),word(0x7fffffff))), node(cat(byte(6),word(-1)))
  ];
  for(const v of invalid)reject(frame(payload(v)));
  let nested=nil;
  for(let i=0;i<64;i++)nested=seq(8,nested);
  reject(frame(payload(nested)));
  reject(frame(payload(nil,nil,seq(10),int(-1))),":revision");
  reject(frame(payload(nil,nil,seq(10,text("id"),no))),":ledger");
  reject(frame(payload(nil,nil,seq(10,text(""),yes))),":ledger");
  reject(frame(payload(seq(10,text("a"),yes,text("b"),nil),
                        seq(10,text("b"),nil,text("a"),yes))),":projection");
  const load=write("frames.eva",recv+"\n"+items.map(b=>
    "(let [out (evolve-resume sink (bytes "+[...b].join(" ")+"))] (print (get out :reason (get out :status))))"
  ).join("\n"));
  assert.deepEqual(pair(load,"frames").trim().split("\n"),reasons);
  return items.length;
}

function crossTarget() {
  const program = "(fn echo [s i] {:state s :reply s :effects []})\n(fn keep [v] v)\n(def payload [nil false true 0 -1 -536870912 536870911 536870912 0.5 -0.001 (bytes 0 255)\n              \"你好🙂\" :Ω [nil] (list :a :b) {:a (Some false) \"ok\" (Ok nil)}\n              (None) (Err (bytes 0))])\n(evolution sink\n  (initial payload) (current :旧 echo keep) (candidate :新 keep echo keep)\n  (inputs [nil]) (depth 2) (budget 2)\n  (preserve :everything [x y] (= x y))\n  (handoff :异构 [s] (= s payload)))\n";
  const sender = write("cross.eva", program+
    "(print (base64 (get (evolve-save (evolve-start sink)) :bytes)))");
  const encoded = pair(sender,"cross").trim();
  const raw = Buffer.from(encoded,"base64");
  assert.equal(raw.toString("ascii",0,4),"EVS1");
  assert.equal(raw.readUInt32LE(4),raw.length-16);
  assert.equal(raw.readUInt32LE(12),crc32(raw.subarray(16)));
  const receiver = write("import.eva",program+
    "(let [wire (bytes "+[...raw].join(" ")+") restored (evolve-resume sink wire) s (get restored :session)] "+
    "(print (get restored :status) (= payload (get (evolve-step s nil) :reply)) "+
    "(= wire (get (evolve-save s) :bytes))))");
  assert.equal(pair(receiver,"restore").trim(),":resumed true true");
  if (win) {
    // Separate builds. In particular, receive.eva does not import dispatch.
    const sample = name=>path.join(root,"examples/continuity",name+".eva");
    const send = native(sample("send"),"send","--tools");
    const get = native(sample("receive"),"receive","--tools");
    const point=file("dispatch Ω.evs");
    assert.match(send([point]),/:saved :fifo :revision 4/);
    const data=fs.readFileSync(point);
    assert.equal(data.readUInt32LE(12),crc32(data.subarray(16)));
    const out=get([point]);
    assert.match(out,/:resumed :fifo :revision 4 :resume-effects \[\]/);
    assert.match(out,/:after 2 .*ticket\/2/);
    assert(!out.includes("ticket/1"));
    assert.deepEqual(fs.readFileSync(point),data);
  }
}
try {
  const diagnostics=frontEnd();
  for(const name of ["evolution","policy","synthesis-expressions","synthesis"])
    assert.match(pair(path.join(root,"tests/aot",name+".eva"),name),/checks passed/);
  for(const name of ["main","decisions","rollout","rebuild"])
    assert.match(pair(path.join(root,"examples/continuity",name+".eva"),name),/:fifo|:committed/);
  isolation();
  const frames=framing(), comparisons=limits();
  crossTarget();
  console.log(JSON.stringify({ok:true,diagnostics:diagnostics+5,frames,comparisons,targets:[win?"windows":"linux","wasm"]}));
} finally {
  const stat=fs.lstatSync(dir,{bigint:true});
  assert(!stat.isSymbolicLink() && stat.isDirectory() && stat.ino===marker.ino &&
         stat.dev===marker.dev && path.dirname(fs.realpathSync.native(dir))===parent);
  for(const leaf of fs.readdirSync(dir)){
    const p=file(leaf);
    assert(fs.lstatSync(p).isFile() && path.dirname(p)===dir);
    fs.unlinkSync(p);
  }
  fs.rmdirSync(dir);
}
