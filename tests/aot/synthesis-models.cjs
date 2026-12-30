"use strict";
// node tests/aot/synthesis-models.cjs <compiler>
// Each temporary module contains only a legacy implementation. Its private
// state is a map. The projected scalar or tuple omits the revision counter.
// JavaScript retains the reference transitions and enumerates the test paths.
const {area,assert,compiler,fs,path,run} = require("./workspace.cjs");
const windows = process.platform === "win32";
const target = windows ? "windows" : "linux";
const literal = x => Array.isArray(x) ? "["+x.map(literal).join(" ")+"]" : JSON.stringify(x);
const edge = (value, reply, effects=[]) => ({value,reply,effects});

const isolated = {
  name:"isolated", mode:"machine", origins:[["A",0],["B",7]], inputs:["tick"], depth:1,
  next:"x", reply:"x", move:x => edge(x,x), budget:3, examined:3, searched:6,
  first:["uncovered-state",1,["tick"]]
};
const shift = {
  mode:"actions", origins:[[2,0],[31,11]], inputs:["shift"], depth:1, peek:[31,"shift"], offset:true,
  next:"(+ x 7)", reply:"x", move:x => edge(x+7,x)
};
const boundary = {
  mode:"numeric", origins:Array.from({length:17},(_,j) => [j*7-12,j]),
  inputs:[1,-1], depth:2, next:"x", reply:"x", move:x => edge(x,x)
};
const swap = {
  mode:"machine", origins:[[false,7]], inputs:[1], depth:2,
  next:"(not x)", reply:"x", move:x => edge(!x,x)
};
const models = [
  isolated,
  {name:"sum",mode:"numeric",origins:[[10,7],[-12,2],[47,30]],inputs:[-2,3],depth:3,
   next:"(+ x i)",reply:"x",move:(x,i) => edge(x+i,x)},
  {name:"affine",mode:"numeric",origins:[[4,11],[17,2],[-3,0]],inputs:[-1,3],depth:2,offset:true,
   next:"(+ (* 2 x) i 3)",reply:"y",move:(x,i) => edge(2*x+i+3,2*x+i+3)},
  {name:"bounded",mode:"numeric",origins:[[4,2],[0,9],[8,1]],inputs:[-2,3],depth:2,
   next:"(let [v (+ x i)] (cond (< v 0) 0 (> v 9) 9 :else v))",reply:"nil",
   move:(x,i) => edge(Math.max(0,Math.min(9,x+i)),null)},
  {...boundary,name:"sixteen",budget:102,examined:102},
  {...boundary,name:"last-world",budget:101,examined:101,status:"unknown",reason:"budget",
   missing:[16,[-1,-1]]},
  {...shift,name:"one-cut",origins:shift.origins.slice(0,1),examined:1},
  {...shift,name:"two-cuts",budget:4,examined:4,first:["projection",1,["shift"]]},
  {...shift,name:"shared-budget",budget:3,examined:3,status:"unknown",reason:"budget",
   first:["projection",1,["shift"]],missing:[1,["shift"]]},
  {name:"switch",mode:"actions",origins:[[1,31],[6,4],[-3,8]],inputs:[true,false],depth:2,
   next:"(if i (+ x 5) (- x 2))",reply:"i",move:(x,i) => edge(i?x+5:x-2,i)},
  // A real step spends an ID. Independent worlds may spend that same ID
  // again. Their other deliveries must not block the next real transition.
  {name:"journal",mode:"numeric",origins:[[13,4],[13,6],[14,7],[28,1]],inputs:[1,3],depth:2,warm:true,offset:true,
   next:"(+ x i)",reply:"x",events:'[{:id (str "row-" x) :value i}]',
   move:(x,i) => edge(x+i,x,[{id:"row-"+x,value:i}])},
  {name:"parcel",mode:"actions",origins:[[[5,8],4],[[5,8],9],[[20,9],0]],inputs:["go","wait"],depth:2,warm:true,
   next:'[(+ (first x) (if (= i "go") 2 -3)) (+ (get x 1) 1)]',reply:"true",
   events:'(if (= i "go") [{:value x :id (str "item-" (get x 1))}] [])',
   move:([a,b],i) => edge([a+(i==="go"?2:-3),b+1],true,i==="go"?[{value:[a,b],id:"item-"+b}]:[])},
  // Neither the projection nor the reply exposes the bad first fit.
  {name:"payload",mode:"actions",origins:[[3,0],[9,7],[15,4]],inputs:["ping"],depth:1,offset:true,
   next:"x",reply:"true",events:'[{:id "send" :value (+ x 2)}]',
   move:x => edge(x,true,[{id:"send",value:x+2}]),first:["effects",1,["ping"]],budget:5,examined:5},
  {name:"cycle",mode:"machine",origins:[[0,1],[2,8],[1,4]],inputs:["left","right"],depth:3,
   next:'(% (+ x (if (= i "left") 2 1)) 3)',reply:"x",
   move:(x,i) => edge((x+(i==="left"?2:1))%3,x)},
  {...swap,name:"exact-search",limit:6,searched:6,examined:4},
  {...swap,name:"short-search",limit:5,searched:5,examined:2,status:"unknown",reason:"search-budget"},

  // An old hidden field can distinguish identical projected inputs. Even
  // with a permissive preserve clause, none of these may be switched.
  {name:"hidden-reply",mode:"numeric",origins:[[7,0],[7,1]],inputs:[1],depth:1,
   next:"x",reply:"(+ x h)",move:(x,i,h) => edge(x,x+h),status:"conflict",reason:"inconsistent",
   first:["reply",1,[1]]},
  {name:"hidden-state",mode:"actions",origins:[[6,0],[6,2]],inputs:["move"],depth:1,
   next:"(+ x h)",reply:"false",move:(x,i,h) => edge(x+h,false),status:"conflict",reason:"inconsistent",
   first:["projection",1,["move"]]},
  {name:"hidden-outbox",mode:"machine",origins:[["on",1]],inputs:["send"],depth:2,
   next:"x",reply:"true",events:'[{:id (str "msg-" h) :value true}]',
   move:(x,i,h) => edge(x,true,[{id:"msg-"+h,value:true}]),status:"conflict",reason:"inconsistent",
   first:["duplicate-effect",0,["send","send"]]},
  {name:"broken-origin",mode:"actions",origins:[[2,3],[0,7]],inputs:["double"],depth:2,
   next:"(* 2 x)",reply:"true",events:'[{:id (str "out-" x) :value nil}]',
   move:x => edge(x*2,true,[{id:"out-"+x,value:null}]),status:"invalid",reason:"duplicate-effect",
   missing:[1,["double","double"]]}
];

function histories(m) {
  const all = [];
  let level = [[]];
  for (let n=0; n<m.depth; ++n) {
    level = level.flatMap(h => m.inputs.map(i => [...h,i]));
    all.push(...level);
  }
  return all;
}
function legacy(m) {
  // Some handlers encode the public number relative to a private counter.
  // There is then no stored field equal to the projected number in general.
  const origins = m.origins.map(([x,h]) => `{:k ${literal(m.offset?x+h:x)} :h ${h}}`);
  const extra = m===isolated ? "["+origins.slice(1).join(" ")+"]" : "(slice origins 1)";
  return `(fn project [s] ${m.offset?"(- (get s :k) (get s :h))":"(get s :k)"})
(fn old [s i]
  (let [x (project s) h (get s :h) y ${m.next}]
    {:state {:k ${m.offset?"(+ y h 1)":"y"} :h (+ h 1)} :reply ${m.reply} :effects ${m.events||"[]"}}))
(def origins [${origins.join(" ")}])
(evolution Change (initial (first origins)) (current :legacy old project)
  (rebuild :new :${m.mode} [] ${m.limit??50000})
  ${m.origins.length > 1 ? "(scenarios "+extra+")" : ""}
  (inputs ${literal(m.inputs)}) (depth ${m.depth}) (budget ${m.budget??10000})
  (preserve :permissive [before after] true))
(export Change origins old project)
`;
}

function suite(items, write) {
  const imports = [], trials = [];
  for (const [j,m] of items.entries()) {
    const key = "legacy"+j, mod = key+".eva";
    write(mod,legacy(m));
    imports.push(`(import "./${mod}" :as ${key})`);
    trials.push(`(trial ${key}/Change ${key}/old ${key}/project ${key}/origins ${m.warm||false} ${literal(histories(m))} ${m.peek ? literal(m.peek) : "nil"})`);
  }
  const machine = "legacy"+items.indexOf(isolated);
  return `(import "std/synthesis" :as sy)
(import "std/collections" :as seq)
${imports.join("\n")}
; Use the same A/B implementation with a dynamic vector, so an oversized
; input reaches session validation rather than a compile-time diagnostic.
(fn diagnose [extra]
  (let [plan (evolution (initial (first ${machine}/origins))
               (current :legacy ${machine}/old ${machine}/project)
               (rebuild :new :machine [] 50000) (scenarios extra)
               (inputs ["tick"]) (depth 1) (budget 1) (preserve :same [a b] (= a b)))
        s (evolve-start plan) r (evolve-rebuild s)
        d (get r :decision) w (get d :witness)]
    [(get r :status) (get d :status) (get w :kind) (get w :scenario)
     (get w :history) (get d :examined) (= s (get r :session)) (get r :effects) (get r :program)]))
(fn trace [step view state path]
  (let [r (reduce (lambda [out i] (step (get out :state) i)) {:state state} path)]
    [(view (get r :state)) (get r :reply) (json (get r :effects))]))
(fn compare [p old project s path]
  [(trace old project s path)
   (trace (lambda [v i] (sy/step p v i)) (lambda [v] v) (project s) path)])
(fn live-info [p session]
  (let [snap (get (evolve-check session) :snapshot) w (get snap :state)]
    [(get snap :version) (get snap :revision) (get snap :sent) (sy/view w) (sy/accepts? p w)]))
(fn live-run [p session path]
  (let [r (reduce (lambda [out i] (evolve-step (get out :session) i)) {:session session} path)]
    [(live-info p (get r :session)) (get r :reply) (json (get r :effects))]))
(fn trial [plan old project origins warm paths probe]
  (let [session (evolve-start plan)
        initial (if warm (evolve-step session (first (first paths))) {:session session :effects []})
        live (get initial :session) changed (evolve-rebuild live)
        after (get changed :session) d (get changed :decision) p (get changed :program)
        snap (get d :snapshot) active (get snap :state)
        worlds (cons active (rest origins))
        retained (if p nil (evolve-step after (first (first paths))))]
    {:status (get changed :status) :decision (get d :status) :chosen (get d :chosen)
     :start [active (get snap :revision) (get snap :sent) (get initial :reply) (json (get initial :effects))]
     :scenarios (get d :scenarios) :rounds (get d :rounds) :examples (get d :examples)
     :searched (get d :searched) :examined (get d :examined)
     :refinements (get d :refinements) :witness (get d :witness)
     :unchanged (= live after) :effects (get changed :effects)
     :mode (if p (get p 1) nil) :present (not (= p nil)) :published (= p (get d :program))
     :cut (if p (live-info p after) nil)
     :audit (if p (map (lambda [s] (map (lambda [path] (compare p old project s path)) paths)) worlds) [])
     :runs (if p (map (lambda [path] (live-run p after path)) paths) [])
     :retained (if retained [(get retained :reply) (json (get retained :effects))] nil)
     :peek (if (and p probe) (sy/step p (first probe) (get probe 1)) nil)}))
(print (json [[${trials.join("\n")}]
              (diagnose (map (lambda [h] {:k "B" :h h}) (seq/indices 17)))
              (diagnose (slice ${machine}/origins 1))]))
`;
}

function origin([x,h]) {
  return {x,h,sent:{},reply:null,effects:[]};
}
// Reconstruct the legacy state and ledger independently for each history.
// IDs are reserved only on that path, never across scenarios or siblings.
function replay(m,start,path) {
  let {x,h,reply,effects} = start;
  const sent = {...start.sent};
  for (const i of path) {
    const move = m.move(x,i,h);
    for (const e of move.effects) {
      if (sent[e.id]) return {duplicate:e.id};
      sent[e.id] = true;
    }
    x = move.value;
    ++h;
    ({reply,effects} = move);
  }
  return {x,h,sent,reply,effects};
}
function check(m,r) {
  const paths = histories(m), worlds = m.origins.map(origin);
  const warm = m.warm ? 1 : 0;
  if (warm) worlds[0] = replay(m,worlds[0],[m.inputs[0]]);
  const live = worlds[0], status = m.status || "committed", ok = status === "committed";
  assert.equal(r.status,status);
  assert.equal(r.decision,ok?"ready":status);
  assert.equal(r.chosen,ok?"new":null);
  assert.equal(r.mode,ok?m.mode:null);
  assert.equal(r.present,ok);
  assert.equal(r.published,true);
  assert.equal(r.unchanged,!ok);
  assert.deepEqual(r.effects,[]);
  const original = {k:m.offset?live.x+live.h:live.x,h:live.h};
  assert.deepEqual(r.start,[original,warm,live.sent,live.reply,JSON.stringify(live.effects)]);
  assert.equal(r.scenarios,worlds.length-1);
  assert.equal(r.rounds,r.refinements.length+1);
  assert.equal(r.examples,r.rounds); // No candidate and no supplied training rows.
  assert(r.searched>0 && r.searched<=(m.limit??50000));
  if (m.searched !== undefined) assert.equal(r.searched,m.searched);
  if (m.examined !== undefined) assert.equal(r.examined,m.examined);

  // A failing attempt visits all earlier worlds, then histories in length
  // and input order. A missing machine state fails at the cut (zero edges).
  // Budget witnesses point to the FIRST UNEXAMINED edge.
  function charge(w) {
    const {scenario,history,kind} = w;
    assert(Number.isInteger(scenario) && scenario>=0 && scenario<worlds.length);
    const index = paths.findIndex(h => literal(h)===literal(history));
    assert(index>=0);
    return scenario*paths.length + (kind==="uncovered-state" ? 0 : index+Number(kind!=="budget"));
  }
  let total = 0;
  for (const w of r.refinements) {
    assert.equal(w.side,"candidate");
    assert.equal(w.candidate,"new");
    total += charge(w);
    const start = worlds[w.scenario];
    const observed = replay(m,start,w.history);
    assert(!observed.duplicate);
    switch (w.kind) {
      case "projection": assert.deepEqual(w.before,observed.x); break;
      case "reply": assert.deepEqual(w.before,observed.reply); break;
      case "effects": assert.equal(JSON.stringify(w.before),JSON.stringify(observed.effects)); break;
      case "uncovered-state":
        assert.deepEqual(w.before,start.x);
        assert.deepEqual(w.history,[m.inputs[0]]);
        assert.equal(w.after,null);
        break;
      case "duplicate-effect":
        assert(replay(m,start,w.history.slice(0,-1)).sent[w.id]);
        break;
      default: assert.equal(w.kind,"invalid-step");
    }
  }
  if (m.first) {
    const w = r.refinements[0];
    assert.deepEqual([w.kind,w.scenario,w.history],m.first);
  }
  if (ok) total += paths.length*worlds.length;
  else {
    const w = r.witness;
    assert.equal(w.kind,m.reason);
    if (m.missing) {
      assert.deepEqual([w.scenario,w.history],m.missing);
      total += charge(w);
    }
    if (status==="invalid") {
      assert.equal(w.side,"current");
      assert.equal(replay(m,worlds[w.scenario],w.history).duplicate,w.id);
    }
    if (status==="conflict") {
      assert.equal(w.detail.kind,"conflicting-rows");
      assert.deepEqual(w.detail.input,[live.x,m.inputs[0]]);
    }
  }
  assert.equal(r.examined,total,"cumulative review budget");
  assert(r.examined <= (m.budget??10000));

  if (!ok) {
    assert.deepEqual([r.cut,r.audit,r.runs],[null,[],[]]);
    const retry = replay(m,live,[m.inputs[0]]);
    assert.deepEqual(r.retained,[retry.reply,JSON.stringify(retry.effects)]);
    return 0;
  }
  assert.equal(r.witness,null);
  assert.equal(r.retained,null);
  assert.deepEqual(r.cut,["new",warm+1,live.sent,live.x,true]);
  assert.equal(r.audit.length,worlds.length);
  assert.equal(r.runs.length,paths.length);
  for (const [j,start] of worlds.entries()) {
    assert.equal(r.audit[j].length,paths.length);
    for (const [k,path] of paths.entries()) {
      const q = replay(m,start,path);
      assert(!q.duplicate);
      const effects = JSON.stringify(q.effects), out = [q.x,q.reply,effects];
      assert.deepEqual(r.audit[j][k],[out,out],"scenario "+j+" "+literal(path));
      if (j===0) {
        const stamp = ["new",warm+1+path.length,q.sent,q.x,true];
        assert.deepEqual(r.runs[k],[stamp,q.reply,effects],"live "+literal(path));
      }
    }
  }
  return paths.length*worlds.length;
}

function wasm(file) {
  const chunks = [];
  const vm = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)), {eva:{
    write(p,n) {
      chunks.push(Buffer.from(new Uint8Array(vm.exports.memory.buffer,p,n)));
      return n;
    },
    stop(code) { throw Error("Wasm exit "+code+" "+Buffer.concat(chunks).toString()); }
  }});
  assert.equal(vm.exports.main(),0);
  return Buffer.concat(chunks).toString();
}
function runSuite(work) {
  const opts = {cwd:work.dir,env:{...process.env,TEMP:work.dir,TMP:work.dir,TMPDIR:work.dir}};
  function write(name,source) {
    const file = work.file(name);
    fs.writeFileSync(file,source,{flag:"wx"});
    return file;
  }
  const input = write("models.eva",suite(models,write));
  const native = work.file(windows?"models.exe":"models.elf"), guest = work.file("models.wasm");
  run(compiler,["build","--"+target,input,"-o",native],0,opts);
  run(compiler,["build","--wasm",input,"-o",guest],0,opts);
  if (!windows) fs.chmodSync(native,0o700);
  const result = JSON.parse(run(native,[],0,opts));
  assert.deepEqual(result,JSON.parse(wasm(guest)),"native and Wasm disagree");
  const [a,tooMany,short] = result;
  assert.deepEqual(tooMany,["invalid","invalid","scenarios",null,[],0,true,[],null],
                   "rebuild must retain the original invalid-session reason");
  assert.deepEqual(short,["unknown","unknown","budget",1,["tick"],1,true,[],null],
                   "the exhausted budget must identify the failing extra scenario");
  assert.equal(a.length,models.length);
  const counts = {committed:0,conflict:0,invalid:0,unknown:0};
  let histories = 0, liveHistories = 0, examined = 0, refinements = 0;
  for (const [j,m] of models.entries()) {
    try { histories += check(m,a[j]); }
    catch (cause) { throw new Error("Rebuild model "+m.name,{cause}); }
    ++counts[a[j].status];
    liveHistories += a[j].runs.length;
    examined += a[j].examined;
    refinements += a[j].refinements.length;
  }
  // The single-cut candidate is legal on its domain but wrong at the
  // second start. After learning from that witness both cuts must agree.
  const find = name => a[models.findIndex(m => m.name===name)];
  const before = find("one-cut"), after = find("two-cuts");
  const wanted = shift.move(...shift.peek);
  assert.notEqual(before.peek.state,wanted.value);
  assert.equal(after.refinements[0].after,before.peek.state);
  assert.deepEqual(after.peek,{state:wanted.value,reply:wanted.reply,effects:wanted.effects});
  return {ok:true,models:models.length,counts,histories,liveHistories,examined,refinements,
          diagnostics:2,targets:[target,"wasm"]};
}

const work = area("synthesis-models");
const stamp = fs.lstatSync(work.dir,{bigint:true});
let result;
try { result = runSuite(work); }
finally {
  assert.equal(path.dirname(work.dir),fs.realpathSync.native(require("node:os").tmpdir()));
  assert.equal(fs.realpathSync.native(work.dir),work.dir);
  const current = fs.lstatSync(work.dir,{bigint:true});
  assert(current.isDirectory() && stamp.dev === current.dev && stamp.ino === current.ino);
  work.clean();
}
console.log(JSON.stringify(result));
