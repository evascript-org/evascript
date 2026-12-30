"use strict";
// node tests/aot/synthesis-parity.cjs <compiler>
// Learn from a subset only. Neither Eva runner sees the JavaScript reference
// functions or the expected replies to the withheld inputs.
const {area, assert, compiler, fs, path, read, run} = require("./workspace.cjs");
const {isDeepStrictEqual: equal} = require("node:util");
const windows = process.platform === "win32";
const native = windows ? "windows" : "linux";
const lo = -536870912, hi = 536870911, budget = 5000;
const small = x => Number.isInteger(x) && x >= lo && x <= hi;
const tuple = n => x => Array.isArray(x) && x.length === n && x.every(small);
const step = (state, reply, effects = []) => ({state, reply, effects});
const event = (id, value) => ({id, value});
const valueFirst = (id, value) => ({value, id});

function sum(s, x) {
  if (!small(s) || !small(x) || !small(s+x) || !small(s-x)) return null;
  return step(s+x, s-x);
}
function product(s, x) {
  if (!small(s) || !small(x) || !small(s*x)) return null;
  return step(s*x || 0, [Math.min(s,x), Math.max(s,x)]);
}
function motion(s, input) {
  if (!tuple(3)(s) || !tuple(2)(input)) return null;
  const [a,b,c] = s, [x,y] = input;
  if (![a+x, 5*b, 5*b+y, 5*b+y-11, c+x, x-y].every(small)) return null;
  return step([a+x, 5*b+y-11, Math.max(-3, Math.min(8, c+x))], [x-y, c],
              [valueFirst("delta", [x,y])]);
}

// Distinguish a quoted string, a keyword with identical JSON, and boolean
// false. Source-looking punctuation in an action must stay inside its literal.
const quoted = '票 "α" \\🦊 ) ; (print "data")', prefix = '列\\工"单-';
const edgePrefix = "🧭".repeat(31) + "abc";
const keyword = Symbol("ok");
assert.equal(Buffer.byteLength(edgePrefix), 127);
function actions(s, input) {
  if (!tuple(2)(s)) return null;
  const [a,b] = s;
  if (input === quoted) {
    // The two varying IDs can coincide with each other or the fixed third ID.
    if (!small(a+9) || !small(b+1) || a < 0 || b < 0 || a === b || a === 12 || b === 12) return null;
    return step([a+9,b+1], quoted, [
      valueFirst(prefix+a,[a,b]), event(prefix+b,false), valueFirst(prefix+"12",null)
    ]);
  }
  if (input === false) {
    if (a < 0 || Buffer.byteLength(edgePrefix+a) > 128) return null;
    return step(s, false, [event(edgePrefix+a, "read\\only")]);
  }
  if (input === "ok") return step(s, true);
  if (input === keyword) return step(s, null);
  return null;
}
const eight = Array.from({length:8}, (_, k) => (k%2 ? event : valueFirst)('e"\\雪'+k, [k,k+1]));
const transitions = [
  ["idle", quoted, step("工作中", false, eight)],
  ["工作中", true, step([7,2], quoted)],
  [[7,2], "ok", step(false, null)],
  [false, [3,1], step("idle", [1,2])],
  ["idle", 1, step("end", true)],
  ["idle", "1", step("other", "1")]
];
const known = s => transitions.some(([a,,out]) => equal(s,a) || equal(s,out.state));
function machine(s, i) {
  return transitions.find(([a,b]) => equal(s,a) && equal(i,b))?.[2] ?? null;
}

// Deterministic input generator. Keep every held-out pair disjoint from
// the training pairs, and include both extrapolation and domain failures.
let seed = 71293;
function draw() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return (seed % 91) - 45;
}
const pairs = [[1,7],[-5,3],[0,0],[8,-6],[9,2],[-7,-3],[5,0],[0,6]];
const edges = [[lo,0],[hi,0],[hi,1],[lo,1],[lo,-1],[hi,-1],[1,lo],
  [23170,23170],[23171,23171],[hi,hi],[lo-1,0],[hi+1,0],[1.5,2],[1,false],
  [[1],2],[1,[2]],[null,1],[1,"2"]];
const random = Array.from({length:18}, () => [draw(),draw()]);
const vectorTrain = Array.from({length:12}, (_, j) => {
  const x = draw(), t = [-12,-3,-2,0,3,7,8,22][j%8];
  return [[draw(),draw(),t-x],[x,draw()]];
});
const actionStates = [[0,4],[2,7],[5,1],[1,8],[3,6],[8,3],[7,0]];
const actionRows = [quoted, false, "ok"].flatMap(i => actionStates.map(s => [s,i]));
const suites = [
  ["sum","numeric",sum,small,pairs,[...edges,...random]],
  ["product","numeric",product,small,pairs,[...edges,...random]],
  ["motion","numeric",motion,tuple(3),vectorTrain,[
    ...Array.from({length:16}, () => [[draw(),draw(),draw()],[draw(),draw()]]),
    [[3,4,hi],[1,1]], [[1,hi,2],[-1,-2]], [[hi,0,1],[2,1]],
    [[0,0,1],[hi-1,-10]], [[0,0,0],[0,0]], [[1,2],[3,4]], [[1,2,3],4],
    [[1,false,3],[2,3]], [[2,3,4],[1,null]], [[3,9,5],[1,2,3]]
  ]],
  ["actions","actions",actions,tuple(2),actionRows,[
    [[6,6],quoted], [[55,4],quoted], [[0,0],quoted], [[4,-1],quoted],
    [[12,7],quoted], [[1,12],quoted], [[11,13],quoted],
    [[hi,1],quoted], [[9,6],false], [[10,6],false], [[-1,5],false],
    [[-2,0],"ok"], [[5,2],"missing"], [[3,4],true], [[3,4],null], [7,quoted]
  ]],
  ["machine","machine",machine,known,transitions.map(([s,i]) => [s,i]),[
    ["idle",false], ["idle",true], ["工作中","ok"], ["end",1], ["other","1"],
    [false,[3,2]], [[2,7],"ok"], [null,1], ["missing",quoted]
  ]],
  // JSON contracts have no keywords. Exercise typed calls through the SDK.
  ["typed","actions",actions,tuple(2),["ok",keyword].flatMap(k =>
    actionStates.map(s => [s,k])), [[[99,4],"ok"],[[99,4],keyword],[[99,4],false]]]
];

function fixture([name,mode,reference,stateOK,train,held]) {
  const rows = train.map(([s,i]) => {
    const r = reference(s,i);
    assert(r, name+" invalid training example");
    return [s,i,r.state,r.reply,r.effects];
  });
  for (const pair of held) assert(!train.some(p => equal(pair,p)), name+" sample leakage");
  const mixed = [...rows.slice(2).reverse(),rows[0],rows[1],rows[0],rows.at(-1)];
  const probes = [...train,...held];
  const expected = probes.map(([s,i]) => {
    const r = reference(s,i), ok = stateOK(s);
    return [r, ok ? s : null, ok, r, !!r, false, null];
  });
  return {name,mode,rows,mixed,probes,expected,held:held.length};
}

// Turn only the above synthetic data into Eva literals. No learned AST
// is interpreted in JS, and no golden source text is stored here.
function literal(x) {
  if (x === null) return "nil";
  if (x === keyword) return ":ok";
  if (Array.isArray(x)) return "[" + x.map(literal).join(" ") + "]";
  if (typeof x === "object")
    return "{"+Object.entries(x).map(([k,v]) => ":"+k+" "+literal(v)).join(" ")+"}";
  return JSON.stringify(x);
}

const inspect = `
(fn exercise [stepper wrap view accepts advance probes]
  (map (lambda [q]
    (let [s (first q) i (get q 1) w (wrap s) next (advance w i) wrong [:other s]
          r (stepper s i)]
      [r (view w) (accepts w)
       (if next (assoc next :state (view (get next :state))) nil)
       (if next (accepts (get next :state)) false)
       (accepts wrong) (advance wrong i)
       (json (if r (get r :effects) nil)) (json (if next (get next :effects) nil))])) probes))
`;
// Include plausible but invalid programs, not just missing values. None
// may expose even a partially bound API.
const invalidPrograms = [
  "nil", "false", "{}", "[]", "[:synthesis-v1 :numeric 0 0 []]",
  "[:synthesis-v1 :numeric 0 0 [[nil [[:var 2] [:lit 0]] []]]]",
  "[:synthesis-v1 :numeric 0 0 [[nil [[:call [:var 0] [:var 1]] [:lit 0]] []]]]",
  "[:synthesis-v1 :actions 0 -1 [[1 [[:var 0] [:lit 0]] []] [1 [[:var 0] [:lit 1]] []]]]",
  "[:synthesis-v1 :actions 0 -1 [[1 [[:var 0] [:lit 0] [:fixed \"evt\"] [:lit 1]] []]]]",
  "[:synthesis-v1 :machine -1 -1 [[[0 1] [[:fixed 0] [:fixed true]] [false]]]]"
];
function training(fixtures, denied) {
  const samples = fixtures.map(f =>
    `(trial :${f.mode} ${literal(f.rows)} ${literal(f.mixed)} ${literal(f.probes)})`);
  const bad = denied.map(([mode,rows,cap]) => `(decline :${mode} ${literal(rows)} ${cap})`);
  return `(import "std/synthesis" :as sy)
${inspect}
(fn decline [mode rows cap]
  (let [r (sy/fit mode rows cap)] [(get r :status) (get r :reason) (get r :program)]))
(fn stamp-test [events other]
  (let [p (get (sy/fit :machine [[0 1 2 3 events]] ${budget}) :program)
        q (get (sy/fit :machine [[0 1 2 3 other]] ${budget}) :program)
        a (sy/bind p) b (sy/bind q) w (sy/wrap p 0) bound ((get a :wrap) 0)]
    {:own [(sy/accepts? p w) (sy/accepts? q (sy/wrap q 0))]
     :interchange [(= bound w) ((get a :accepts?) w) (sy/accepts? p bound)
                   (= ((get a :advance) w 1) (sy/advance p bound 1))]
     :foreign [(sy/accepts? q w) (sy/advance q w 1)]
     :foreignBound [((get b :accepts?) bound) ((get b :advance) bound 1)]}))
(fn trial [mode rows mixed probes]
  (let [fit (sy/fit mode rows ${budget}) p (get fit :program)
        n (get fit :examined) again (sy/fit mode mixed ${budget}) api (sy/bind p)]
    (if (not p) (fail (json fit))
      [(get fit :status) n (= fit again) (= fit (sy/fit mode rows n))
       (decline mode rows (- n 1)) (sy/source p)
       (exercise (lambda [s i] (sy/step p s i)) (lambda [s] (sy/wrap p s)) sy/view
                 (lambda [w] (sy/accepts? p w)) (lambda [w i] (sy/advance p w i)) probes)
       (exercise (lambda [s i] ((get api :step) s i)) (get api :wrap) (get api :view)
                 (get api :accepts?) (get api :advance) probes)])))
(print (json [[${samples.join("\n")}] [${bad.join("\n")}]
              (stamp-test ${literal(ordered)} ${literal(reversed)})
              (map (lambda [p] (= (sy/bind p) nil)) [${invalidPrograms.join("\n")}])]))
`;
}
function receiver(fixtures) {
  const imports = fixtures.map(({name}) => `(import "./${name}.eva" :as ${name})`);
  const checks = fixtures.map(({name,probes}) =>
    `(exercise ${name}/step ${name}/wrap ${name}/view ${name}/accepts? ${name}/advance ${literal(probes)})`);
  return `${imports.join("\n")}\n${inspect}\n(print (json [${checks.join("\n")}]))\n`;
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

const repeated = [event("one",1),event("one",2)];
const ordered = [event("first",0),event("second",17)];
const reversed = [event("first",0),valueFirst("second",17)];
const denied = [
  ["numeric",[[1,2,3,0,[]],[1,2,4,0,[]]],budget,"conflict","inconsistent"],
  // The same stimulus cannot have two different serializations. Across
  // different inputs in one branch, variable key order is unsupported.
  ["machine",[[0,1,2,3,ordered],[0,1,2,3,reversed]],budget,"conflict","inconsistent"],
  ["actions",[[1,"go",2,1,ordered],[2,"go",3,2,reversed]],budget,"unknown","event-order"],
  ["numeric",[[1,1,2,1,reversed],[2,2,4,2,ordered]],budget,"unknown","event-order"],
  ["numeric",[[1,2,3,null,[]]],0,"unknown","budget"],
  ["numeric",[[1,2,3,null,[]],[1,3,4,null,[event("a",0)]]],budget,"unknown","effect-count"],
  ["actions",[[1,1,1,true,[event("r01",1)]],[2,1,2,true,[event("r02",2)]]],budget,"unknown","event-id"],
  ["actions",[[1,1,1,true,repeated]],budget,"invalid","domain"],
  ["actions",[[1,1,1,true,[event("",1)]]],budget,"invalid","domain"],
  ["machine",[[1,1,1,edgePrefix+"ab",[]]],budget,"invalid","domain"],
  ["machine",[[1,1,1,1,[...eight,event("ninth",1)]]],budget,"invalid","domain"],
  ["machine",[[1,1,1,"bad\nline",[]]],budget,"invalid","domain"],
  ["numeric",[[hi+1,0,0,0,[]]],budget,"invalid","domain"],
  ["numeric",[[[1,2],0,[1],0,[]]],budget,"invalid","domain"],
  ["numeric",[[Array(16).fill(0),1,Array(16).fill(0),1,[]]],budget,"invalid","domain"]
];

function verify(rows, f, label) {
  assert.equal(rows.length,f.probes.length);
  for (const [j,row] of rows.entries()) {
    const where = label+" "+f.name+" "+literal(f.probes[j]);
    assert.deepEqual(row.slice(0,7),f.expected[j],where);
    // Structural map equality does not check iteration order. Compare the
    // unparsed JSON strings from both entry points with the original wire.
    const wire = JSON.stringify(f.expected[j][0]?.effects ?? null);
    assert.equal(row[7],wire,where+" effect bytes");
    assert.equal(row[8],wire,where+" advance effect bytes");
  }
}
function main(w) {
  const opts = {cwd:w.dir, env:{...process.env,TEMP:w.dir,TMP:w.dir,TMPDIR:w.dir}};
  const cli = (args,status=0) => run(compiler,args,status,opts);
  function write(name,content) {
    const p = w.file(name);
    fs.writeFileSync(p,content,{flag:"wx"});
    return p;
  }
  function pair(name,source) {
    const input = write(name+".eva",source);
    const exe = w.file(name+(windows ? ".exe" : ".elf")), guest = w.file(name+".wasm");
    cli(["build","--"+native,input,"-o",exe]);
    cli(["build","--wasm",input,"-o",guest]);
    if (!windows) fs.chmodSync(exe,0o700);
    const a = JSON.parse(run(exe,[],0,opts)), b = JSON.parse(wasm(guest));
    assert.deepEqual(a,b,name+" disagrees on native and Wasm");
    return a;
  }
  let contracts = 0;
  function synth(name,mode,cases,cap,source,status,reason) {
    const spec = {schema:"evascript.synthesis/v1",mode,cases,budget:cap};
    const input = write(name+" Ω.json",JSON.stringify(spec)), out = w.file(name+" Ω.eva");
    const detail = JSON.parse(cli(["synth",input,"-o",out],source ? 0 : 3));
    ++contracts;
    assert.equal(detail.schema,"evascript.synthesis-result/v1");
    assert.equal(detail.status,status);
    if (source) {
      assert.equal(detail.mode,mode);
      assert.equal(detail.cases,cases.length);
      assert.equal(detail.examined,cap);
      assert.equal(detail.bytes,Buffer.byteLength(source));
      assert.equal(read(out),source);
      if (name === "sum") {
        const keep = write("existing.eva","; Existing user text\n");
        const second = JSON.parse(cli(["synth",input,"-o",keep],3));
        assert.equal(second.reason,"new_file_required");
        assert.equal(read(keep),"; Existing user text\n");
      }
    } else {
      assert.equal(detail.reason,reason);
      assert(!fs.existsSync(out));
    }
  }
  const fixtures = suites.map(fixture);
  const [results,refusals,stamp,rejected] = pair("trainer",training(fixtures,denied));
  assert.deepEqual(rejected,invalidPrograms.map(() => true),"bind must return nil for invalid programs");
  assert.equal(results.length,fixtures.length);
  assert.equal(refusals.length,denied.length);
  let probes = 0, withheld = 0;
  for (const [j,f] of fixtures.entries()) {
    const [status,n,stable,exact,short,source,rows,bound] = results[j];
    assert.equal(status,"ready");
    assert(Number.isInteger(n) && n > 0 && n <= budget);
    assert(stable && exact,f.name+" reorder, duplicate or budget mismatch");
    assert.deepEqual(short,["unknown","budget",null]);
    verify(rows,f,"sy/step");
    verify(bound,f,"sy/bind");
    assert.deepEqual(bound,rows,f.name+" bound and direct execution disagree");
    assert(!source.includes("std/synthesis"));
    write(f.name+".eva",source);
    if (f.name !== "typed") synth(f.name,f.mode,f.mixed,n,source,status);
    probes += rows.length;
    withheld += f.held;
  }
  assert.deepEqual(stamp,{
    own:[true,true], interchange:[true,true,true,true],
    foreign:[false,null], foreignBound:[false,null]
  },"wrapped states must interoperate only for matching event layouts");
  for (const [j,[mode,rows,cap,status,reason]] of denied.entries()) {
    assert.deepEqual(refusals[j],[status,reason,null],mode+" refusal "+j);
    synth("deny"+j,mode,rows,cap,null,status,reason);
  }
  const runs = pair("receiver",receiver(fixtures));
  assert.equal(runs.length,fixtures.length);
  for (const [j,f] of fixtures.entries()) verify(runs[j],f,"generated step");
  return {ok:true,models:fixtures.length,probes,withheld,denied:denied.length,contracts,
          invalidBindings:invalidPrograms.length,
          targets:[native,"wasm"]};
}

const work = area("synthesis-parity");
const mark = fs.lstatSync(work.dir,{bigint:true});
let summary;
try { summary = main(work); }
finally {
  assert.equal(path.dirname(work.dir),fs.realpathSync.native(require("node:os").tmpdir()));
  assert.equal(fs.realpathSync.native(work.dir),work.dir);
  const entry = fs.lstatSync(work.dir,{bigint:true});
  assert(entry.isDirectory() && entry.dev === mark.dev && entry.ino === mark.ino);
  work.clean();
}
console.log(JSON.stringify(summary));
