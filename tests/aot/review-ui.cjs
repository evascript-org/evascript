"use strict";
// Run the EvaUI module directly. Check the real control tree against CLI
// evidence and compare native and WebAssembly partial update counts.
const fs = require("node:fs"), path = require("node:path");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const root = path.resolve(__dirname, "../..");
const out = path.resolve(process.argv[2] || "bin/v3.6.0-preview.1");
function run(name, args, code) {
  const dir = name==="eva" && !fs.existsSync(path.join(out,"eva.exe")) ? root : out;
  const child = spawnSync(path.join(dir, name+".exe"), args, {
    cwd:root, windowsHide:true, encoding:"utf8", timeout:20000, maxBuffer:2<<20
  });
  if (child.error) throw child.error;
  assert.equal(child.status, code, child.stdout.slice(0,240));
  return child.stdout.trim().replaceAll("\r","");
}
const reports = ["api-regression", "api"].map((name, i) =>
  JSON.parse(run("eva", ["review", "examples/shipping-review/"+name+".eva", "--json", "--all"], 1-i)));
const nodes = new Map(), frames = [];
let bytes, output = "";
const text = p => Buffer.from(bytes.buffer, p, bytes.indexOf(0,p)-p).toString();
const moduleBytes = fs.readFileSync(path.join(out, "EvaReview.wasm"));
const {exports:app} = new WebAssembly.Instance(new WebAssembly.Module(moduleBytes), {eva:{
  write(p,n) { output+=Buffer.from(bytes.buffer,p,n).toString(); return n; },
  stop(code) { throw Error("Unexpected exit "+code+" "+output); },
  open() { return 0; },
  paint(p) {
    const a = new Int32Array(bytes.buffer,p,15);
    if (a[6]) nodes.set(text(a[6]), {id:a[0],value:text(a[7]),disabled:Boolean(a[12]&8)});
    return 0;
  },
  frame(events,changed,delay,keep,copy) {
    frames.push("events="+events+" changed="+changed+" delay="+delay+" keep="+keep+" copy="+text(copy));
    return 0;
  }
}});
bytes = new Uint8Array(app.memory.buffer);
const click = id => app["eva-click"](nodes.get(id).id);
const value = id => nodes.get(id).value;
function key(s) {
  const raw = Buffer.from(s);
  bytes.set(raw,app["eva-input"]());
  app["eva-key"](raw.length,0);
}
assert.equal(app.main(),0);
assert.equal(value("amount").split(" ")[0],"40");
const keys = ["Right","Space","Left","Space","n","n"];
for (const k of keys) key(k);
assert.equal(frames.join("\n"),run("EvaReview",["--inspect",...keys],0));
assert.equal(value("amount").split(" ")[0],"42");
click("49");
click("next");
assert.equal(value("amount").split(" ")[0],"40");
let checked=0;
for (const [version,report] of reports.entries()) {
  click(version?"fixed":"candidate");
  assert.equal(value("checked"),report.checked+" / "+report.planned);
  assert.equal(value("violations"),String(report.violations));
  for (const id of ["unexpected","missed","intended"]) assert.equal(value(id),String(report.counts[id]));
  assert.equal(nodes.get("next").disabled,Boolean(version));
  for (const [methodIndex,method] of ["GET","POST"].entries()) {
    click(method);
    for (let i=0;i<101;i++) click("minus");
    assert(nodes.get("minus").disabled);
    for (let amount=0;amount<=100;amount++) {
      assert.equal(Number(value("amount").split(" ")[0]),amount);
      const rows = [0,2].map(offset=>report.rows[4*amount+offset+methodIndex]);
      for (const [i,id] of ["regular","member"].entries()) {
        const row=rows[i];
        assert.deepEqual(row.input,[method,amount,Boolean(i)]);
        for (const k of ["before","actual","expected"])
          assert.equal(Number(value(id+"-"+k).split(" ")[0]),row[k].body.shipping);
        checked++;
      }
      const bad=rows.filter(row=>["missed","unexpected","wrong"].includes(row.kind));
      const evidence=value("evidence");
      assert(evidence.startsWith(method+"  /shipping"));
      assert.deepEqual(evidence.match(/#\d+/g),(bad.length?bad:rows).map(r=>"#"+r.index));
      click("plus");
    }
    assert(nodes.get("plus").disabled);
  }
}
assert.equal(checked,808);
console.log("Shipping demo matched 808 CLI rows and the native event replay");
