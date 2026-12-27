"use strict";
// Independent Windows process tests. No application tooling is used to
// derive the expected results or hashes below.
const {area, assert, compiler, fs, hash, read, run} = require("./workspace.cjs");
const {file, reset, src, write, clean} = area("timeline");
const exec = (args, code = 0) => JSON.parse(run(compiler, ["timeline", ...args], code));
const load = path => JSON.parse(read(path));
const sha = value => hash(JSON.stringify(value));
const digest = path => hash(fs.readFileSync(path));
const business = ({source, ...rest}) => rest;
const journal = {};
let ordinal = 0;
const fresh = () => file("out-" + (++ordinal) + ".json");
function store(value) {
  const path = fresh();
  fs.writeFileSync(path, JSON.stringify(value));
  return path;
}
function reject(args, code) {
  const result = exec(args, 3);
  assert.equal(result.error, code, JSON.stringify(result));
  assert.equal(result.driverCalls, 0);
  return result;
}
function execute(plan) {
  const path = fresh(), info = exec(["run", plan, "-o", path]);
  const doc = load(path), pin = digest(path);
  assert.equal(doc.schema, "evascript.timeline/v1");
  assert.equal(info.status, "executed");
  assert.equal(info.driverCalls, doc.count * 2);
  assert.equal(info.sha256, pin);
  const v = exec(["verify", path, "--pin", pin.toUpperCase()]);
  assert.equal(v.status, "verified");
  assert.equal(v.mode, "recorded");
  assert.equal(v.driverCalls, 0);
  return {plan, doc, path, pin};
}
function resume(ref, side, step, point, error, plan = ref.plan) {
  const dst = fresh();
  const args = ["resume", plan, "--record", ref.path, "--pin", ref.pin, "--side", side,
    "--step", step, "--snapshot", store(point), "-o", dst];
  if (error) {
    const failure = reject(args, error);
    assert(!fs.existsSync(dst));
    return failure;
  }
  const result = exec(args), out = load(dst);
  assert.equal(result.sha256, digest(dst));
  assert.equal(result.driverCalls, ref.doc.count - step);
  assert.equal(out.mode, step === ref.doc.count ? "verified-end" : "resumed");
  assert.equal(out.record, ref.pin);
  assert.equal(out.driverCalls, result.driverCalls);
  assert.deepEqual(out.points, ref.doc[side].slice(step));
  return out;
}
function checkSide(ref, side) {
  const {doc, plan} = ref;
  const d = load(plan)[side], p = doc.programs[side];
  assert.equal(p.compiler, digest(compiler));
  assert.equal(p.id, d.id);
  assert.deepEqual(p.files, d.files.map(name => [name, digest(src(name))]));
  assert.equal(p.program, sha(["eva-step/1", d.entry, p.files]));
  assert.match(p.build, /^[a-f0-9]{64}$/);
  assert.equal(doc[side].length, 15);
  let prefix = sha([]);
  for (const [i, r] of doc[side].entries()) {
    const item = doc.inputs[i-1];
    if (i) prefix = sha([prefix, item]);
    assert.equal(r.step, i);
    assert.deepEqual(r.request, i ? item.request : null);
    assert.deepEqual(r.source, {side, version:p.id, program:p.program, compiler:p.compiler, build:p.build,
      initial:sha(doc.initial), inputs:sha(doc.inputs), step:i, prefix, snapshot:sha([i,r.request,r.response,r.state])});
  }
  const rows = doc[side];
  assert.deepEqual(rows[0].state, doc.initial);
  assert.equal(rows[14].response.status, "replayed");
  assert.deepEqual(rows[14].response.reply.record, rows[1].response.reply.record);
  const free = doc.inputs[3].request.minutes >= (side === "A" ? 720 : 719);
  assert.equal(rows[4].response.reason ?? rows[4].response.status, free ? "committed" : "fee-required");
  assert.equal(rows[6].response.reason ?? rows[6].response.status, free ? "committed" : "full");
  assert.equal(rows[14].state.events, free ? 7 : 5);
  assert.equal(rows[14].state.records[free ? "P3" : "P1"].status, "confirmed");
}
function bookings() {
  reset("timeline/booking");
  for (const m of [718, 719, 720]) {
    const ref = execute(src(m + ".json")), {doc} = ref;
    journal[m] = ref;
    for (const side of ["A", "B"]) checkSide(ref, side);
    const expected = m === 719 ? 4 : null;
    assert.equal(doc.diff.firstState, expected);
    assert.equal(doc.diff.firstResponse, expected);
    const steps = key => doc.diff.rows.filter(r => r[key]).map(r => r.step);
    assert.deepEqual(steps("responseChanged"), expected ? [4,5,6,7] : []);
    assert.deepEqual(steps("stateChanged"), expected ? [4,5,6,7,8,9,10,11,12,13,14] : []);
    for (const side of ["A", "B"]) {
      assert.equal(doc.programs[side].build, journal[718].doc.programs[side].build);
    }
  }
  const plan = load(journal[719].plan);
  write("same.json", {...plan, B:plan.A});
  const same = execute(src("same.json")).doc;
  assert.deepEqual(same.A.map(business), same.B.map(business));
  assert(same.diff.rows.every(r => !r.stateChanged && !r.responseChanged));
  assert.equal(same.programs.A.build, same.programs.B.build);
}
function restores() {
  let attempts = 0, points = 0, transitions = 0;
  for (const ref of Object.values(journal)) {
    for (const side of ["A", "B"]) {
      for (const [step, point] of ref.doc[side].entries()) {
        const r = resume(ref, side, step, point);
        attempts++;
        points += r.points.length;
        transitions += r.driverCalls;
      }
    }
  }
  assert.deepEqual([attempts, points, transitions], [90,720,630]);
  console.log("Timeline: 90 valid restores, 720 matching points, 630 suffix transitions");
}
function crossed() {
  const cases = [
    [719,"A",719,"B","VERSION_MISMATCH",false], [719,"B",719,"A","VERSION_MISMATCH",false],
    [718,"A",718,"B","VERSION_MISMATCH",true], [718,"A",719,"A","INPUT_MISMATCH",true],
    [719,"A",720,"A","INPUT_MISMATCH",false], [719,"B",720,"B","INPUT_MISMATCH",false]
  ];
  for (const [m,a,n,b,code,equal] of cases) {
    const from = journal[m].doc[a][6], to = journal[n].doc[b][6];
    assert.equal(sha(business(from)) === sha(business(to)), equal);
    const error = resume(journal[n], b, 6, from, code);
    assert.equal(error.position, 6);
    if (a !== b) assert.deepEqual([error.field,error.expected,error.actual], ["side", b, a]);
  }
  console.log("Timeline: 6 crossed origins rejected before dispatch, including 2 identical business points");
}
function failures() {
  const ref = journal[719], point = ref.doc.A[6], zero = "0".repeat(64);
  const badPlan = (fn, error, expected) => {
    const plan = load(ref.plan);
    fn(plan);
    write("bad.json", plan);
    const issue = resume(ref, "A", 6, point, error, src("bad.json"));
    if (expected) assert.deepEqual([issue.position,issue.expected,issue.actual], expected);
  };
  badPlan(p => p.inputs.splice(6,1), "INPUT_COUNT_MISMATCH", [7,7,8]);
  badPlan(p => p.inputs.pop(), "INPUT_COUNT_MISMATCH", [14,14,null]);
  badPlan(p => p.inputs.push({step:15, request:null}), "INPUT_COUNT_MISMATCH", [15,null,15]);
  badPlan(p => p.inputs[7].step = 7, "INPUT_ORDER_MISMATCH", [8,8,7]);
  badPlan(p => [p.inputs[7], p.inputs[6]] = [p.inputs[6], p.inputs[7]], "INPUT_ORDER_MISMATCH", [7,7,8]);
  badPlan(p => p.inputs[12].request.minutes--, "INPUT_MISMATCH");
  badPlan(p => p.initial.events++, "INITIAL_MISMATCH");
  badPlan(p => p.A.id = "different", "VERSION_MISMATCH");
  badPlan(p => p.A.files.push("../outside.eva"), "INVALID_PROGRAM");
  badPlan(p => p.A.files.push(p.A.entry), "INVALID_PROGRAM");
  badPlan(p => delete p.inputs[6].request, "INPUT_ORDER_MISMATCH");
  for (const [k,err] of Object.entries({compiler:"BUILD_MISMATCH", build:"BUILD_MISMATCH",
      prefix:"INPUT_MISMATCH", initial:"INITIAL_MISMATCH", snapshot:"SNAPSHOT_MISMATCH"})) {
    resume(ref, "A", 6, {...point, source:{...point.source,[k]:zero}}, err);
  }
  const wrong = resume(ref, "A", 5, point, "STEP_MISMATCH");
  assert.deepEqual([wrong.position,wrong.expected,wrong.actual], [5,5,6]);
  resume(ref, "A", 15, point, "STEP_MISMATCH");
  resume(ref, "A", 6, point.state, "INVALID_SNAPSHOT");
  resume(ref, "A", 6, {...point, response:null}, "SNAPSHOT_MISMATCH");
  const forged = structuredClone(point);
  forged.state.events++;
  forged.source.snapshot = sha([6,forged.request,forged.response,forged.state]);
  resume(ref, "A", 6, forged, "SNAPSHOT_MISMATCH");
  resume({...ref,pin:zero}, "A", 6, point, "PIN_MISMATCH");
  reject(["verify",ref.path], "INVALID_ARGUMENTS");
  reject(["run",ref.plan,"-o",ref.path], "OUTPUT_EXISTS");
  const modified = structuredClone(ref.doc);
  modified.A[6].state.events++;
  const corrupt = store(modified);
  reject(["verify",corrupt,"--pin",ref.pin], "PIN_MISMATCH");
  reject(["verify",corrupt,"--pin",digest(corrupt)], "RECORD_POINT_MISMATCH");
  const diff = store({...ref.doc, diff:{}});
  reject(["verify",diff,"--pin",digest(diff)], "DIFF_MISMATCH");
  const observations = store({schema:"evascript.timeline-observations/v1", readOnly:true,rows:[]});
  reject(["verify",observations,"--pin",digest(observations)], "INVALID_RECORD");
  resume({...ref,path:observations,pin:digest(observations)}, "A", 6, point, "INVALID_RECORD");
  // Even with a newly pinned, internally consistent manifest, the real
  // binary must match before execution. Simulate a mismatched local build.
  const tampered = structuredClone(ref.doc);
  tampered.programs.A.build = zero;
  for (const row of tampered.A) row.source.build = zero;
  const path = store(tampered);
  resume({...ref,path,pin:digest(path)}, "A", 6, tampered.A[6], "BUILD_MISMATCH");
  // A broken program would fail compilation if run. Reading a pinned record
  // still succeeds. A changed closure fails before any compilation.
  write("A/adapter.eva", "(no-such-function)");
  assert.equal(exec(["verify",ref.path,"--pin",ref.pin]).driverCalls, 0);
  resume(ref, "A", 6, point, "VERSION_MISMATCH");
  reject(["run",ref.plan,"-o",fresh()], "DRIVER_FAILED");
}
function counter() {
  reset("timeline/counter");
  const ref = execute(src("plan.json"));
  assert.deepEqual(ref.doc.diff, {firstResponse:2, firstState:1, rows:[
    {step:0,responseChanged:false,stateChanged:false},
    {step:1,responseChanged:false,stateChanged:true},
    {step:2,responseChanged:true,stateChanged:false}
  ]});
  resume(ref, "B", 1, ref.doc.B[1]);
  const plan = load(ref.plan);
  const label = "预约规则 · 先到先得 / 甲";
  write("label.json", {...plan, A:{...plan.A, id:label}});
  const localized = execute(src("label.json"));
  assert.equal(localized.doc.programs.A.id, label);
  resume(localized, "A", 1, localized.doc.A[1]);
  for (const id of ["", "    ", "bad\nid", "x\u202Ey", "x".repeat(81), 12]) {
    write("label.json", {...plan, B:{...plan.B,id}});
    reject(["run",src("label.json"),"-o",fresh()], "INVALID_VERSION_ID");
  }
  write("empty.json", {...plan, count:0, inputs:[]});
  const empty = execute(src("empty.json"));
  resume(empty, "A", 0, empty.doc.A[0]);
  write("a.eva", "(fn step [state request] (print state) [state request])\n(export step)\n");
  const err = exec(["run",ref.plan,"-o",fresh()], 3);
  assert.equal(err.error, "STEP_FAILED");
  assert.equal(err.driverCalls, 1);
  for (const name of ["std/http","std/http/client","std/parallel","std/sqlite","std/cli"]) {
    write("a.eva",'(import "'+name+'" :as blocked)\n(fn step [s r] [s r])\n(export step)\n');
    const issue = reject(["run",ref.plan,"-o",fresh()],"DRIVER_FAILED");
    assert.equal(issue.reason, "invalid_program");
  }
}
function mixedValues() {
  reset("timeline/counter");
  write("a.eva","(fn step [s r] [r s])\n(export step)\n");
  const side = {id:"轮换",entry:"a.eva",files:["a.eva"]};
  const values = [null, false, true, 0, 1.25, "", [], {}, ["a","b"], "🌱",
    "\u0000a\n\\\"", {"...":null, "nil":false, "[x]":"null", "a.b":"空", a:{b:1}}];
  const inputs = values.map((request,i)=>({step:i+1,request}));
  write("mixed.json",{schema:"evascript.timeline-plan/v1",count:inputs.length,initial:"start",inputs,A:side,B:side});
  const ref = execute(src("mixed.json"));
  for (const name of ["A","B"]) {
    assert.deepEqual(ref.doc[name].slice(1).map(x=>x.state),values);
    assert.deepEqual(ref.doc[name].slice(1).map(x=>x.response),["start",...values.slice(0,-1)]);
    resume(ref,name,1,ref.doc[name][1]);
  }
}
try {
  bookings();
  crossed();
  failures();
  counter();
  mixedValues();
  reset("timeline/booking");
  restores();
  console.log("Timeline: A=A, independent state/response, rehashed snapshot, pin and build checks passed");
} finally { clean(); }
