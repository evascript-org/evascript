"use strict";
// Independent consumer. Both the recorded decisions and the UI are compared
// with this oracle, never with a second or hand-authored copy of the report.
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const {createHash} = require("node:crypto");
const compiler = path.resolve(process.argv[2] || "eva.exe");
const viewer = path.resolve(process.argv[3] || "EvaView.exe");
const root = path.resolve(__dirname, "../..");
const project = path.join(root, "examples/booking");
const parent = fs.realpathSync(os.tmpdir());
const dir = fs.mkdtempSync(path.join(parent, "eva-booking-"));
const copy = path.join(dir, "copy Ω");
const file = name => path.join(copy, name);
let invocations = 0;
function run(app, args, expected = 0) {
  const r = spawnSync(app, args.map(String), {cwd:root, windowsHide:true,
    encoding:"utf8", timeout:30000, maxBuffer:4<<20});
  if (r.error) throw r.error;
  assert.equal(r.status, expected, args.join(" ") + "\n" + (r.stdout + r.stderr).slice(0,400));
  invocations++;
  return r.stdout;
}
function flags(folder, ...args) { return ["--folder", folder, "--graph", "fields", ...args] }
function model(...args) { return JSON.parse(run(viewer, flags(copy, ...args, "--dump"))) }
function oracle(x) {
  const bad = (field, code, expected) => {
    const actual = !(field in x) ? "missing" : x[field] === null ? "nil" : typeof x[field];
    return {ok:false, error:{field, code, ...(expected && {record:"Booking", expected, actual})}};
  };
  if (!("minutes" in x)) return bad("minutes", "missing", "Int");
  if (x.minutes === null) return bad("minutes", "null", "Int");
  if (!Number.isInteger(x.minutes)) return bad("minutes", "type", "Int");
  if (!["confirmed","cancelled","checked-in"].includes(x.status))
    return bad("status", "enum", "Enum(confirmed|cancelled|checked-in)");
  if (x.note === null) return bad("note", "null", "Option<String>");
  if (x.status === "cancelled") return bad("status", "already-cancelled");
  if (x.status === "checked-in") return bad("status", "already-arrived");
  if (x.minutes < 0) return bad("minutes", "in-past");
  const threshold = x.member ? 720 : 1440;
  return {ok:true,value:{id:x.id, threshold, free:x.minutes>=threshold, note:x.note??""}};
}
try {
  fs.mkdirSync(copy);
  for (const name of fs.readdirSync(project).filter(n=>n.endsWith(".eva")))
    fs.copyFileSync(path.join(project,name),file(name));
  const reportPath = file("fields.json");
  const original = fs.readFileSync(path.join(project,"fields.json"),"utf8");
  const report = JSON.parse(original);
  const generated = path.join(dir, "new.json");
  run(compiler, ["run","--tools","examples/booking/report.eva","--",generated]);
  assert.equal(fs.readFileSync(generated,"utf8"),original,"refresh examples/booking/fields.json");
  assert.equal(report.schema,"evascript.fields/v1");
  assert.equal(report.cases.length,13);
  const lines = {};
  for (const src of report.sources) {
    assert.match(src.path,/^[a-zA-Z-]+\.eva$/);
    const bytes = fs.readFileSync(file(src.path));
    assert.equal(src.sha256,createHash("sha256").update(bytes).digest("hex"));
    lines[src.path] = bytes.toString().split("\n");
  }
  const index = JSON.parse(run(compiler,["inspect",copy,"--json"]));
  assert.equal(index.complete,true);
  assert.equal(index.unresolvedCalls,0);
  assert.deepEqual(index,JSON.parse(run(viewer,["--folder",copy,"--project-json"])));
  assert.deepEqual(index.fields.map(f=>index.symbols[f.owner].name+"."+f.name), [
    "Booking.id","Booking.member","Booking.minutes","Booking.status","Booking.note",
    "Quote.id","Quote.threshold","Quote.free","Quote.note"]);
  for (const f of index.fields) {
    const symbol = index.symbols[f.owner];
    assert.equal(symbol.kind,"record");
    assert.equal(lines[symbol.file][f.line-1].slice(f.column-1, f.column-1+f.byteLength),":"+f.name);
  }
  const staticView=model("--field","Quote.note");
  assert.equal(staticView.name,"note"); assert.equal(staticView.evidence,"missing");
  assert.equal(staticView.cases,0); assert.equal(staticView.fields,9);
  assert.match(run(viewer,flags(copy,"--window-test")),/field window passed/);
  fs.writeFileSync(reportPath, original);
  for (const [i,c] of report.cases.entries()) {
    const expected=oracle(c.input), v=model("--case",i+1);
    assert.deepEqual(c.run.value,expected, "recorded decision " + (i+1));
    assert.equal(c.run.truncated,false);
    assert.equal(v.case,i+1); assert.equal(v.failures,8); assert.equal(v.evidence,"recorded");
    assert.deepEqual(v.events,c.run.events);
    assert.deepEqual(v.result,expected);
    assert.equal(v.phase,expected.ok?"ok":expected.error.record?"decode":"policy");
    if (!expected.ok) assert.equal(v.name,expected.error.field);
    const actions = v.events.map(e=>e[0]);
    assert.equal(actions.filter(op=>op==="declare").length,5);
    assert.equal(actions.filter(op=>op==="construct").length,expected.ok?4:0);
    for (const [action,owner,key,value,detail,[name,line]] of v.events) {
      assert.ok(lines[name]?.[line-1]?.trim(), "unlinked event " + action);
      if (action==="declare") assert.ok(lines[name][line-1].includes(":"+key));
      if (action==="input") assert.deepEqual(value,c.input[key]);
      if (action==="derive") assert.equal(value,expected.value[detail]);
      if (action==="construct") assert.equal(value,expected.value[key]);
    }
    if (v.phase==="decode") {
      assert.equal(actions.includes("read"),false);
      assert.equal(v.events.at(-2)[0],"reject");
      assert.equal(v.events.at(-1)[4],"Err");
    } else assert.equal(v.events.at(-1)[4],expected.ok?"Ok":"Err");
    if (expected.ok) {
      assert.deepEqual(v.events.filter(e=>e[0]==="derive"&&e[4]==="free").map(e=>e[2]),["minutes","member"]);
      assert.ok(v.events.some(e=>e[0]==="branch" && e[4]===(c.input.note?"Some":"None")));
    }
  }
  for (const f of index.fields) {
    const owner=index.symbols[f.owner].name;
    const v=model("--case",2,"--field",owner+"."+f.name);
    assert.equal(v.record,owner); assert.equal(v.name,f.name);
    assert.equal(v.type,f.type);
    assert.equal(v.presence,owner==="Booking"&&f.name==="note"?"absent":"present");
  }
  assert.equal(model("--case",5).presence,"absent");
  assert.equal(model("--case",6).presence,"present");
  assert.equal(model("--case",6).value,null);
  const failure=model("--page","failures","--case",7);
  assert.equal(failure.value,"720"); assert.deepEqual(failure.visible,[5,6,7,8,9,10,11,13]);
  for (const args of [["--case",14],["--page","failures","--case",1],["--field","No.such"]])
    run(viewer,flags(copy,...args,"--dump"),2);
  for (const n of [2,7,10,12]) {
    const png=path.join(dir,n+".png");
    run(viewer,flags(copy,"--case",n,"--snapshot",png));
    assert.equal(fs.readFileSync(png).subarray(1,4).toString(),"PNG");
  }
  assert.match(run(viewer,flags(copy,"--case",2,"--field","Quote.free","--window-test")),/field window passed/);
  assert.match(run(viewer,flags(copy,"--page","failures","--case",7,"--window-test")),/field window passed/);

  function fallback(reason, raw) {
    fs.writeFileSync(reportPath, raw);
    const v=model();
    assert.equal(v.evidence,reason); assert.equal(v.fields,9);
    assert.deepEqual(v.events,[]); assert.equal(v.cases,0);
  }
  function modify(fn) {
    const r=JSON.parse(original); fn(r);
    return JSON.stringify(r);
  }
  fallback("invalid","{");
  fallback("invalid",modify(r=>r.cases[0].run.truncated=true));
  fallback("invalid",modify(r=>r.cases[1].run.events[0][5]=["../other.eva",1]));
  fallback("invalid",modify(r=>r.cases[1].run.events[0][5][1]=32001));
  fallback("invalid",modify(r=>r.cases[1].input.minutes=7));
  fallback("limit"," ".repeat(65537));

  // The button must carry both the nonzero file ID and a row beyond
  // 15 bits. This deliberately exercises the actual native click path.
  const deep=path.join(dir,"deep fields");
  fs.mkdirSync(deep);
  fs.writeFileSync(path.join(deep,"a.eva"),"(def before 1)");
  fs.writeFileSync(path.join(deep,"z.eva"),"\n".repeat(33000)+"(record Far\n {:one Int\n  :last String})");
  assert.match(run(viewer,flags(deep,"--window-test")),/field window passed/);
  // Many indexed source files are stale evidence, not an unreadable view.
  for (let i=0;i<260;i++) fs.writeFileSync(path.join(deep,"lib"+i+".eva"),"(def x 0)");
  fs.writeFileSync(path.join(deep,"fields.json"),original);
  assert.equal(JSON.parse(run(viewer,flags(deep,"--dump"))).evidence,"stale");
  fallback("stale",modify(r=>r.sources[0]=r.sources[1]));
  const policy=fs.readFileSync(file("policy.eva"),"utf8");
  fs.writeFileSync(file("policy.eva"),policy.replace("720","719"));
  fallback("stale",original);
  fs.writeFileSync(file("policy.eva"),policy);
  assert.equal(model().evidence,"recorded");
  fs.writeFileSync(file("extra.eva"),'(fail "viewer must never run this")\n');
  fallback("stale",original);
  assert.match(run(viewer,[file("types.eva"),"--view","visual","--dump"]),/FIELD\s+:minutes/);
  assert.match(run(viewer,[file("policy.eva"),"--view","clean","--dump"]),/let-ok/);
  fs.writeFileSync(file("extra.eva"),"(fn broken [r]\n  (match r (Ok v) v))\n");
  const broken=JSON.parse(run(compiler,["inspect",copy,"--json"],1));
  assert.ok(broken.diagnostics.some(e=>e.code==="E_MATCH"&&e.line===2));
  console.log("Booking passed: 13 decisions, 9 field paths, 8 failures, source checks and native controls ("+invocations+" invocations)");
} finally {
  if (path.dirname(dir)===parent && path.basename(dir).startsWith("eva-booking-"))
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
