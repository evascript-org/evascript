"use strict";
// Explicit device-only entry point. Never accept an existing serial or AVD.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const {check, actions, native, wasm, logical, sequence} = require("./run.cjs");
const {verify, hash} = require("./build.cjs");
assert.equal(process.platform, "win32", "This isolated launcher requires PowerShell 7 on Windows");
const [compiler, work, ndk, sdk, consolePort, adbPort] = process.argv.slice(2);
assert.equal(process.argv.length, 8, "android.cjs <eva> <scratch parent> <ndk> <sdk> <console port> <adb port>");
assert(/^\d+$/.test(consolePort) && /^\d+$/.test(adbPort));
const targetsList = [["linear","ring"],["ring","linear"]];

function androidRun({dir, targets, trace, results, android}) {
  assert(android.compiled && !android.executed);
  const fixtures = [];
  const all = actions(trace).map(row => row.op);
  for (const [src,dst] of targetsList) {
    const baseline = wasm(targets[src],null,all);
    for (const cut of [10,12,20,22]) {
      const input = baseline[cut].hex;
      const ops = all.slice(cut);
      const expected = native(targets[dst],input,ops);
      assert.equal(input,expected[0].hex);
      assert.deepEqual(expected.slice(1).map(logical),baseline.slice(cut+1).map(logical));
      const text = [input,...ops.map(op => op.join(" "))].join("\n")+"\n";
      fs.writeFileSync(path.join(dir,dst,"case-"+cut+".txt"), text, {flag:"wx"});
      fixtures.push({src,dst,cut,input,ops,expected,inputHash:hash(text)});
    }
  }
  // The PowerShell child owns the AVD lifetime. A missing stop receipt blocks
  // cleanup so a live disk cannot be deleted, even after an unexpected exit.
  const launch = spawnSync("pwsh.exe", ["-NonInteractive","-File",path.join(__dirname,"isolated.ps1"),
    "-Workspace",dir,"-Sdk",path.resolve(sdk),"-ConsolePort",consolePort,"-AdbPort",adbPort],
    {cwd:dir, windowsHide:true, encoding:"utf8", stdio:["ignore","inherit","inherit"]});
  if (launch.error) throw launch.error;
  assert.equal(launch.status,0,"Isolated Android run failed");
  const guest = path.join(dir,"guest");
  const session = JSON.parse(fs.readFileSync(path.join(guest,"result.json")));
  assert(session.closed && session.isolated && session.api === "36" && session.abi === "x86_64");
  assert(session.headless && session.flight === "enabled" && session.adbPort === Number(adbPort));
  assert.equal(session.serial,"emulator-"+consolePort);
  assert.deepEqual(session.openPorts,[]);
  const checks = [];
  for (const {src,dst,cut,input,ops,expected,inputHash} of fixtures) {
    const built = android.builds.find(b => b.layout === dst && b.abi === session.abi);
    const deployed = session.artifacts[dst];
    assert.equal(deployed.library,built.library.sha256);
    assert.equal(deployed.receiver,built.receiver.sha256);
    assert.equal(deployed.inputs[cut],inputHash);
    const text = fs.readFileSync(path.join(guest,dst+"-"+cut+".jsonl"),"utf8");
    const rows = text.trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.deepEqual(rows,expected);
    assert.deepEqual(rows[0].events,[]);
    assert.equal(rows[0].hex,input);
    const proof = results.transfers.find(r => r.from === "wasm" && r.src === src && r.cut === cut);
    const digest = hash(JSON.stringify(rows.slice(1).map(logical)));
    assert.equal(digest,proof.traceSha256);
    assert.deepEqual(sequence(rows),proof.continued);
    const item = {src,dst,cut,sha256:proof.sha256,steps:ops.length,traceSha256:digest,
      deliveries:sequence(rows),end:rows.at(-1).tick,inputHash,ops,rows};
    if (cut === 10) {
      // Return bytes emitted by Android after the second call to a new Wasm VM.
      const back = wasm(targets[src],rows[2].hex,ops.slice(2));
      assert.equal(back[0].accepted,1);
      assert.deepEqual(back[0].events,[]);
      assert.equal(back[0].hex,rows[2].hex);
      assert.deepEqual(back.slice(1).map(logical),rows.slice(3).map(logical));
      item.backToWasm = {at:back[0].tick,steps:back.length-1,sha256:hash(Buffer.from(back[0].hex,"hex"))};
    }
    checks.push(item);
  }
  android.executed = true;
  android.executedAbis = [session.abi];
  android.device = {session, checks, transfers:checks.length, suffixCalls:checks.reduce((n,c) => n+c.steps,0),
    returnCalls:checks.reduce((n,c) => n+(c.backToWasm?.steps || 0),0)};
  console.error("Verified %d transfers, %d Android calls and %d Wasm return calls. Cleaning scratch.",
    checks.length,android.device.suffixCalls,android.device.returnCalls);
}
const report = verify(check, androidRun, [compiler, work, "--ndk",ndk]);
report.android.device.cleaned = true; // verify returned only after its finally block
console.log(JSON.stringify(report));
