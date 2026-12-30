"use strict";
// node tests/aot/policy-models.cjs <compiler> [temporary-parent]
// Exercise the compiler's embedded SDK. The same offline program runs on
// the native host and in a Wasm instance with just write and stop imports.
const {assert, compiler, fs, path, run} = require("./workspace.cjs");
const parent = fs.realpathSync.native(path.resolve(process.argv[3] || require("node:os").tmpdir()));
const target = process.platform === "win32" ? "windows" : "linux";

function wasm(file) {
  const output = [];
  const instance = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file)), {eva: {
    write(p, n) {
      output.push(Buffer.from(new Uint8Array(instance.exports.memory.buffer, p, n)));
      return n;
    },
    stop(code) { throw Error("Wasm exit " + code + " " + Buffer.concat(output).toString()); }
  }});
  assert.equal(instance.exports.main(), 0);
  return JSON.parse(Buffer.concat(output).toString());
}

function execute(source) {
  const dir = fs.mkdtempSync(path.join(parent, "eva-policy-models-"));
  const options = {cwd: dir, env: {...process.env, TEMP: dir, TMP: dir, TMPDIR: dir}};
  const input = path.join(dir, "models.eva"), guest = path.join(dir, "models.wasm");
  const native = path.join(dir, target === "windows" ? "models.exe" : "models.elf");
  const stamp = fs.lstatSync(dir, {bigint: true});
  try {
    fs.writeFileSync(input, source, {flag: "wx"});
    run(compiler, ["build", "--" + target, input, "-o", native], 0, options);
    run(compiler, ["build", "--wasm", input, "-o", guest], 0, options);
    if (target === "linux") fs.chmodSync(native, 0o700);
    return {[target]: JSON.parse(run(native, [], 0, options)), wasm: wasm(guest)};
  } finally {
    assert.equal(path.dirname(dir), parent);
    assert.equal(fs.realpathSync.native(dir), dir);
    const now = fs.lstatSync(dir, {bigint: true});
    assert(now.isDirectory() && now.dev === stamp.dev && now.ino === stamp.ino);
    for (const file of [input, native, guest]) {
      if (!fs.existsSync(file)) continue;
      assert(fs.lstatSync(file).isFile());
      fs.unlinkSync(file);
    }
    fs.rmdirSync(dir); // Leave unexpected entries untouched.
  }
}

// All fixture names are ASCII. Each point includes the exact set of tokens
// spent on the path, even when a failed action returns to the same state.
const point = (state, used) => JSON.stringify([state, used]);
const after = row => row.once ? [...row.used, row.once].sort() : row.used;
function choices(model, state, used) {
  const rules = (model.rules || []).filter(r => !r.at || r.at.includes(state));
  const moves = [];
  for (const {id, from, on, once = null} of model.actions) {
    if (!from.includes(state) || used.includes(once)) continue;
    if (rules.some(r => (r.allow && !r.allow.includes(id)) || r.forbid?.includes(id) ||
        Object.entries(r.ensure || {}).some(([event, to]) => on[event] !== to))) continue;
    const priority = Math.max(0, ...rules.filter(r => r.prefer?.includes(id)).map(r => r.priority));
    moves.push({state, used, action: id, on, once, priority});
  }
  return moves;
}

// Enumerate complete deterministic controllers in breadth-first point order.
// Inspect each controller separately by following every possible outcome.
// One cycle or dead end suffices to discard the entire controller.
function winners(model) {
  const start = point(model.initial, [...(model.used || [])].sort());
  const routes = [], rows = new Map();
  function height(key, ancestors) {
    if (ancestors.has(key)) return Infinity;
    const row = rows.get(key);
    if (!row.action) return 0;
    const path = new Set(ancestors).add(key);
    const lengths = Object.values(row.on).map(to => height(point(to, after(row)), path));
    return 1 + Math.max(...lengths);
  }
  function visit(queue, i) {
    if (i === queue.length) {
      if (!Number.isFinite(height(start, new Set()))) return;
      routes.push(queue.map(key => ({...rows.get(key), rank: height(key, new Set())})));
      return;
    }
    const key = queue[i], [state, used] = JSON.parse(key);
    if (model.mustReach.includes(state)) {
      rows.set(key, {state, used});
      visit(queue, i + 1);
    } else {
      for (const move of choices(model, state, used)) {
        rows.set(key, move);
        const next = new Set(queue);
        for (const event of Object.keys(move.on).sort()) next.add(point(move.on[event], after(move)));
        visit([...next], i + 1);
      }
    }
    rows.delete(key);
  }
  visit([start], 0);
  return routes;
}

function oracle(model) {
  let live = winners(model);
  if (!live.length) return {status: "conflict", code: "NO_WINNING_POLICY"};
  // Compare only controllers agreeing on all previous choices. A longer
  // terminating route may win. Ties remain visible regardless of ID order.
  for (let i = 0; i < live[0].length; ++i) {
    if (!live[0][i].action) continue;
    const high = Math.max(...live.map(route => route[i].priority));
    live = live.filter(route => route[i].priority === high);
    const first = live[0][i];
    if (live.some(route => route[i].action !== first.action)) {
      return {status: "ambiguous", code: "EQUAL_PRIORITY", state: first.state, used: first.used};
    }
  }
  assert.equal(live.length, 1);
  const rows = live[0], histories = [], replies = [];
  function follow(row, history) {
    histories.push(history);
    const {rank, state, used, action, once, on} = row;
    if (!rank) return replies.push({status: "terminal", state, used});
    const usedAfter = after(row);
    replies.push({status: "action", state, used, action, once, on, rank, usedAfter});
    for (const [event, to] of Object.entries(row.on)) {
      const child = rows.find(r => point(r.state, r.used) === point(to, usedAfter));
      follow(child, [...history, [row.action, event]]);
    }
  }
  follow(rows[0], []);
  return {status: "ready", decisions: rows.filter(r => r.action), terminals: rows.filter(r => !r.action),
    histories, replies};
}

const action = (id, state, on, once) => ({id, from: [state], on, once});
const prefer = (id, priority) => ({id: "favor-" + id, prefer: [id], priority});
const model = (actions, rules = []) => ({schema: "evascript.policy/v1",
  states: ["s", "t", "g"], initial: "s", mustReach: ["g"], actions, rules});

function fixtures() {
  const cases = [];
  function add(spec, expected = oracle(spec)) { cases.push({spec, expected}); }
  // Vary every destination of three actions, including a lost acknowledgement.
  // In the second pass two actions share a token, and one has priority.
  for (const a of "stg") for (const b of "stg") for (const c of "stg") for (const d of "stg") {
    for (const token of [undefined, "permit"]) {
      add(model([action("try", "s", {ok: a, lost: b}, token),
                 action("fallback", "s", {ok: c}), action("relay", "t", {ok: d}, token)],
                token ? [prefer("try", 5)] : []));
    }
  }
  // The higher priority return edge would loop under the chosen detour.
  add(model([action("direct", "s", {ok: "g"}), action("detour", "s", {ok: "t"}),
             action("unsafe", "t", {ok: "g", fail: "s"}), action("finish", "t", {ok: "g"})],
            [prefer("detour", 9), prefer("unsafe", 9)]));
  // A downstream tie must identify the point *after* spending the token.
  // The highest applicable preference wins, even over several lower scores.
  const handoff = [action("start", "s", {ok: "t", refused: "g"}, "entry"),
                   action("zeta", "t", {ok: "g"}), action("alpha", "t", {ok: "g"})];
  add(model(handoff, [prefer("zeta", 9), prefer("alpha", 9)]));
  const priorities = [prefer("alpha", 6), {id: "local", at: ["t"], prefer: ["alpha"], priority: 5},
                      prefer("zeta", 9)];
  add(model(handoff, priorities));
  add(model([...handoff].reverse(), [...priorities].reverse()));
  add({...model([]), initial: "g"});
  add(model([]));
  const radio = {...model([action("radio", "s", {ok: "g", lost: "s"}, "transmission"),
                           action("paper", "s", {ok: "t"}, "document")], [prefer("radio", 5)]),
                 mustReach: ["g", "t"]};
  for (const used of [["document"], ["transmission"], ["transmission", "document"]]) add({...radio, used});
  add({...radio, rules: [prefer("paper", 5), prefer("radio", 5)]});
  add({...radio, rules: [{id: "fail-safe", at: ["s"], ensure: {ok: "t"}}]});
  add({...radio, rules: [{id: "none", allow: ["radio"], forbid: ["radio"]}]});
  // Five points cost 15 units to expand, then 5 to solve, 10 to choose
  // and 10 to certify. Incomplete work must never produce a proof.
  for (const [budget, phase] of [[0, "expand"], [14, "expand"], [19, "solve"],
                                  [29, "choose"], [39, "certify"]]) {
    add({...radio, budget}, {status: "unknown", code: "BUDGET", phase});
  }
  const exact = oracle(radio);
  for (const [history, code, index] of [
    [[["radio", "lost"], ["radio", "ok"]], "UNEXPECTED_ACTION", 1],
    [[["radio", "unknown"]], "UNEXPECTED_OUTCOME", 0],
    [[["radio", "ok"], ["paper", "ok"]], "AFTER_TERMINAL", 1]
  ]) {
    exact.histories.push(history);
    exact.replies.push({status: "invalid", witness: {code, index}});
  }
  add({...radio, budget: 40}, exact);
  add({...radio, used: ["missing"]}, {status: "invalid", code: "INVALID_USED"});
  add({...radio, initial: "absent"}, {status: "invalid", code: "UNKNOWN_INITIAL"});
  add({...radio, rules: [prefer("paper", 0)]}, {status: "invalid", code: "EXPECTED_POSITIVE_PRIORITY"});
  add(model([action("exit", "g", {ok: "s"})]), {status: "invalid", code: "TERMINAL_SOURCE"});
  return cases;
}

function program(cases) {
  const data = cases.map(({spec, expected}) => [spec, expected.histories || []]);
  return `
(import "std/policy" :as p)
(import "std/json" :as wire)
(fn trial [entry]
  (let [m (first entry) result (p/solve m) proof (get result :proof)]
    (if (= :ready (get result :status))
      {:status :ready :verified (get (p/verify m proof) :verified)
       :decisions (get proof "decisions") :terminals (get proof "terminals")
       :replies (map (lambda [h] (p/next m proof h)) (get entry 1))}
      {:status (get result :status) :proof proof :witness (get result :witness)})))
(print (wire/encode (map trial (wire/decode ${JSON.stringify(JSON.stringify(data))}))))
`;
}

function check(actual, expected) {
  assert.equal(actual.status, expected.status);
  if (expected.status === "ready") {
    assert.equal(actual.verified, true);
    for (const key of ["decisions", "terminals", "replies"]) assert.deepEqual(actual[key], expected[key], key);
  } else {
    assert.equal(actual.proof, null);
    for (const key of ["code", "state", "used", "phase"]) {
      if (key in expected) assert.deepEqual(actual.witness[key], expected[key], key);
    }
  }
}

const cases = fixtures(), outputs = execute(program(cases));
const counts = {ready: 0, conflict: 0, ambiguous: 0, unknown: 0, invalid: 0};
let histories = 0;
for (const [name, results] of Object.entries(outputs)) {
  assert.equal(results.length, cases.length);
  for (const [i, {spec, expected}] of cases.entries()) {
    try { check(results[i], expected); }
    catch (e) { throw new Error(name + " model " + i + " " + JSON.stringify(spec), {cause: e}); }
  }
}
for (const {expected} of cases) {
  ++counts[expected.status];
  histories += expected.histories?.length || 0;
}
assert(Object.values(counts).every(n => n > 0));
console.log(JSON.stringify({ok: true, models: cases.length, counts, histories, targets: Object.keys(outputs)}));
