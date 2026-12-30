"use strict";
// node tests/aot/evolution-models.cjs <compiler> [temporary-parent]
// The compiler loads the current SDK sources. Both targets run offline.
const {assert, compiler, fs, path, run} = require("./workspace.cjs");
const parent = fs.realpathSync.native(path.resolve(process.argv[3] || require("node:os").tmpdir()));
const windows = process.platform === "win32";

function identity(file, directory = false) {
  const s = fs.lstatSync(file, {bigint: true});
  assert(!s.isSymbolicLink() && (directory ? s.isDirectory() : s.isFile()));
  return [s.dev, s.ino, s.birthtimeNs].join("/");
}
function scratch(test) {
  const dir = fs.mkdtempSync(path.join(parent, "eva-evolution-models-"));
  const stamp = identity(dir, true), owned = new Map();
  const env = {...process.env, TEMP: dir, TMP: dir, TMPDIR: dir};
  function create(name, produce) {
    const file = path.join(dir, name);
    assert.equal(path.dirname(file), dir);
    assert(!fs.existsSync(file));
    try { produce(file); }
    finally { if (fs.existsSync(file)) owned.set(file, identity(file)); }
    return file;
  }
  function pair(name, source) {
    const input = create(name + ".eva", file => fs.writeFileSync(file, source, {flag: "wx"}));
    const build = (target, ext) => create(name + ext, out =>
      run(compiler, ["build", "--sdk", ".", "--" + target, input, "-o", out], 0, {env}));
    const guest = build("wasm", ".wasm");
    const exe = windows ? build("windows", ".exe") : build("linux", ".elf");
    if (!windows) fs.chmodSync(exe, 0o700);
    const native = run(exe, [], 0, {cwd: dir, env}).replaceAll("\r\n", "\n");
    const portable = wasm(guest).replaceAll("\r\n", "\n");
    assert.equal(native, portable, name + " native/Wasm disagreement");
    return JSON.parse(native);
  }
  try { return test(pair); }
  finally {
    assert.equal(path.dirname(dir), parent);
    assert.equal(fs.realpathSync.native(dir), dir);
    assert.equal(identity(dir, true), stamp);
    for (const [file, original] of owned) {
      assert.equal(identity(file), original);
      fs.unlinkSync(file);
    }
    fs.rmdirSync(dir); // Do not delete any unexpected entry.
  }
}
function wasm(file) {
  const chunks = [];
  const guest = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)), {eva: {
    write(p, n) {
      chunks.push(Buffer.from(new Uint8Array(guest.exports.memory.buffer, p, n)));
      return n;
    },
    stop(code) { throw Error("Wasm exit " + code + " " + Buffer.concat(chunks).toString()); }
  }});
  assert.equal(guest.exports.main(), 0);
  return Buffer.concat(chunks).toString();
}

// Every input is a nonzero base-four digit. A candidate has a first
// forbidden state and a separate, permitted extra observation. The rule
// preserves only the first projection field, so the second can distinguish
// two valid implementations. The budget is a declaration literal.
const label = i => "v" + (i + 1);
function program(budget, rows) {
  const candidates = rows[0].slice(1).map((_, i) => {
    const v = "(get row " + (i + 1) + ")";
    return `(candidate :${label(i)} (migrate ${v}) (step ${v}) (variant-view ${v}))`;
  });
  return `
(fn id [s] s)
(fn advance [s x] (+ (* s 4) x))
(fn old [s x] {:state (advance s x) :reply x :effects []})
(fn view [s] [s nil])
(fn migrate [model] (lambda [s] (if (= (get model 0) 0) -1 s)))
(fn variant-view [model]
  (lambda [s] [s (if (= s (get model 2)) (get model 3) nil)]))
(fn step [model]
  (lambda [s x]
    (let [n (advance s x) mode (if (= n (get model 0)) (get model 1) 0)]
      {:state (if (= mode 1) (+ n 1) n)
       :reply (if (= mode 2) :changed x)
       :effects (if (= mode 3) [{:id "out" :value false}] [])})))
(fn trial [row]
  (let [plan (evolution
               (inputs (get row 0)) (depth 3)
               (preserve :visible [before after] (= (first before) (first after)))
               (initial 0) (current :old old view) (budget ${budget})
               ${candidates.join("\n               ")})
        session (evolve-start plan) report (evolve-check session)
        result (evolve-commit session report)]
    [report (get result :status) (= session (get result :session)) (get result :effects)]))
(print (json (map trial ${JSON.stringify(rows).replaceAll(",", " ")})))
`;
}

// Independent oracle: materialize every word. After deciding eligibility,
// rescan observations of the *final* survivors from the empty word onward.
// This deliberately shares no prefix stack or partition logic with the SDK.
function histories(inputs) {
  const result = [[]];
  let level = [[]];
  for (let n = 1; n <= 3; ++n) {
    level = level.flatMap(h => inputs.map(x => h.concat(x)));
    result.push(...level);
  }
  return result.map(history => ({history, state: history.reduce((n, x) => 4 * n + x, 0)}));
}
function separate(live, words) {
  const left = live[0];
  for (const {history, state} of words) {
    const extra = v => state === v.at ? v.value : null;
    const right = live.find(v => extra(v) !== extra(left));
    if (right) return {distinguishable: true, history, left: left.name, right: right.name,
      leftValue: [state, extra(left)], rightValue: [state, extra(right)]};
  }
  return {distinguishable: false, history: null, left: null, right: null,
    leftValue: null, rightValue: null};
}
function oracle([inputs, ...models], budget) {
  const words = histories(inputs);
  const all = models.map(([fail, mode, at, value], i) => ({name: label(i), fail, mode, at, value}));
  let examined = 0, first, pending;
  outer: for (const {history, state} of words) {
    for (const v of all) {
      if (v.loss) continue;
      if (history.length) {
        if (examined === budget) {
          pending = {kind: "budget", history, candidate: v.name};
          break outer;
        }
        ++examined;
      }
      if (state !== v.fail) continue;
      const kind = state === 0 ? "preserve" : ["", "preserve", "reply", "effects"][v.mode];
      const changed = state === 0 ? -1 : state + 1;
      const diff = kind === "reply" ? {before: history.at(-1), after: "changed"} :
        kind === "effects" ? {before: [], after: [{id: "out", value: false}]} :
        {before: [state, null], after: [changed, changed === v.at ? v.value : null]};
      v.loss = {kind, history, candidate: v.name, ...diff};
      first ||= v.loss;
    }
  }
  const live = all.filter(v => !v.loss);
  const eligible = pending ? [] : live.map(v => v.name);
  const status = pending ? "unknown" : !live.length ? "conflict" : live.length === 1 ? "ready" : "ambiguous";
  const chosen = status === "ready" ? eligible[0] : null;
  const witness = pending || (status === "conflict" ? first : status === "ambiguous"
    ? {kind: "ambiguous", candidates: eligible, ...separate(live, words)} : null);
  const candidates = all.map(v => ({
    name: v.name, status: v.loss ? "conflict" : pending ? "unknown" : "ready",
    witness: v.loss || (pending?.candidate === v.name ? pending : null)
  }));
  return {status, chosen, witness, candidates, examined, eligible};
}
function checkWitness(actual, expected) {
  if (!expected) return assert.equal(actual, null);
  for (const [k, v] of Object.entries(expected)) assert.deepEqual(actual[k], v, k);
  if (expected.kind === "preserve") assert.equal(actual.rule, "visible");
}
function check([report, decision, retained, effects], expected) {
  for (const key of ["status", "chosen", "examined", "eligible"]) {
    assert.deepEqual(report[key], expected[key], key);
  }
  checkWitness(report.witness, expected.witness);
  assert.equal(report.candidates.length, expected.candidates.length);
  for (const [i, candidate] of expected.candidates.entries()) {
    const actual = report.candidates[i];
    assert.equal(actual.name, candidate.name);
    assert.equal(actual.status, candidate.status);
    checkWitness(actual.witness, candidate.witness);
  }
  const ready = expected.status === "ready";
  assert.equal(decision, ready ? "committed" : expected.status);
  assert.equal(retained, !ready);
  assert.deepEqual(effects, []);
}

// A separate seed for extra observations keeps the original 768 eligibility
// cases stable. A negative state is unreachable and denotes no trigger.
function random(seed) {
  return n => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n);
}
function generate(pick, marker) {
  const inputs = [[1], [1, 2], [2, 1], [3, 1, 2], [1, 3, 2]][pick(5)];
  const words = histories(inputs);
  function candidate() {
    const choice = pick(12);
    const loss = choice < 3 ? -1 : choice === 3 ? 0 : words[pick(words.length)].state;
    return [loss, 1 + pick(3), words[marker(words.length)].state, [false, 0, 1, true][marker(4)]];
  }
  return [inputs, candidate(), candidate(), candidate()];
}
function regressions() {
  const safe = [-1, 1, -1, false], marked = (at, value) => [-1, 1, at, value];
  // The first candidate loses at [2,1]. It cannot supply the final witness.
  const loses = [7, 2, 0, 42];
  return [
    [[1, 2], loses, safe, safe],
    [[1, 2], loses, safe, marked(5, false)],       // surviving split at [1,2]
    [[1, 2], loses, marked(0, 0), marked(0, false)], // different at the cut
    [[1, 2], safe, safe, marked(42, true)],       // final word at exact budget
    [[2, 1], safe, marked(4, true), marked(8, true)], // [2,2] precedes [1,1]
    [[1, 2], [0, 1, 0, true], safe, safe],       // eliminate at the cut
    [[1, 2], marked(0, false), safe, [5, 3, 0, true]],
    [[1, 2], marked(1, false), marked(1, false), marked(1, false)]
  ];
}
// Split off one candidate at a time, then lose the first thirty on the
// final input. Only candidates 31 and 32 can explain the ambiguity.
function wide() {
  const inputs = [1, 2, 3], words = histories(inputs);
  const models = Array.from({length: 32}, (_, i) =>
    [i < 30 ? words.at(-1).state : -1, 2, i < 31 ? words[i + 1].state : -1, false]);
  return {row: [inputs, ...models], budget: models.length * (words.length - 1)};
}
function suite(pair) {
  const pick = random(0x10acfd16), marker = random(0x51a710de);
  const counts = {ready: 0, conflict: 0, ambiguous: 0, unknown: 0};
  let models = 0, examined = 0, distinguished = 0;
  function batch(name, budget, rows) {
    const results = pair(name, program(budget, rows));
    assert.equal(results.length, rows.length);
    for (const [i, row] of rows.entries()) {
      const result = oracle(row, budget);
      try { check(results[i], result); }
      catch (e) { throw new Error(name + " case " + i + " " + JSON.stringify(row), {cause: e}); }
      ++models;
      ++counts[result.status];
      examined += result.examined;
      if (result.witness?.distinguishable) ++distinguished;
    }
  }
  for (const budget of [0, 1, 2, 3, 8, 14, 17, 39, 42, 116, 117, 160]) {
    batch("models-" + budget, budget, Array.from({length: 64}, () => generate(pick, marker)));
  }
  const original = {...counts}, base = models;
  const focused = regressions();
  batch("separation", 42, focused);
  batch("one-short", 41, [focused[3]]);
  const maximum = wide();
  batch("wide", maximum.budget, [maximum.row]);
  const indistinguishable = counts.ambiguous - distinguished;
  assert(distinguished > 0 && indistinguishable > 0);
  return {ok: true, models, original, extra: models - base, counts, distinguished, indistinguishable, examined,
    targets: [windows ? "windows" : "linux", "wasm"]};
}
console.log(JSON.stringify(scratch(suite)));
