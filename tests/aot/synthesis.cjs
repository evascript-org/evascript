"use strict";
// The offline compiler ingests data only. A new program compiled from its
// output must resume the actual live cut without access to the old source.
const {area, assert, compiler, fs, path, read, root, run} = require("./workspace.cjs");
const host = process.platform === "win32" ? "windows" : "linux";
const work = area("synth");
const {write,src,project,clean} = work;
const original = fs.lstatSync(work.dir,{bigint:true});
const cli = (args,status=0) => run(compiler,args,status,{cwd:project});
const file = name => fs.readFileSync(src(name));
function synth(args,status=0) {
  const r = JSON.parse(cli(["synth",...args],status));
  assert.equal(r.schema,"evascript.synthesis-result/v1");
  return r;
}
const spec = JSON.parse(read(path.join(root,"examples/continuity/reservations.json")));
const out = "新模块 Ω.eva", input = "在库.json";
let denied = 0;
function failCase(doc,status,why) {
  const dest = "拒绝"+(++denied)+".eva";
  if (Buffer.isBuffer(doc)) fs.writeFileSync(src(input),doc);
  else write(input,doc);
  const reason = synth([input,"-o",dest],3);
  assert.equal(reason.status,status);
  if (why) assert.equal(reason.reason,why);
  assert(!fs.existsSync(src(dest)));
  return reason;
}
function controller() {
  write("stdlib/synthesis-cli.eva",'(fail "external controller")');
  write("stdlib/synthesis.eva",'(fail "external library")');
  write("std/synthesis.eva",'(fail "external module")');
  write(input,spec);
  const report = synth([input,"-o",out]);
  assert.equal(report.status,"ready");
  assert.equal(report.cases,5);
  assert.equal(report.branches,1);
  const bytes = file(out);
  assert.equal(bytes.length,report.bytes);
  assert(!/\(import\b|\(evolution\b|std\/synthesis|\.json\b/.test(bytes.toString()));
  assert.match(bytes.toString(),/\(lower /);
  assert.match(bytes.toString(),/\(upper /);
  const other = "permuted.eva";
  write(input,{...spec,cases:[...spec.cases,spec.cases[0]].reverse()});
  assert.equal(synth([input,"-o",other]).examined,report.examined);
  assert.deepEqual(bytes,file(other));
  assert.equal(synth([input,"-o",out],3).reason,"new_file_required");
  assert.deepEqual(bytes,file(out));
  assert.equal(synth([],3).reason,"usage");
  assert.equal(synth([input,"-o","other.bin"],3).reason,"usage");
  assert(!fs.existsSync(src("other.bin")));
  assert.equal(synth(["absent.json","-o","missing.eva"],3).reason,"input");
  assert(!fs.existsSync(src("missing.eva")));
  for(const doc of ["null","{}", "[]", {...spec,mode:"dynamic"},{...spec,cases:[]},
      {...spec,schema:"evascript.synthesis/v2"},{...spec,unexpected:true},
      {...spec,cases:[null]}, {...spec,cases:[[[0,1],0,[0,1],null,[null]]]},
      {...spec,cases:[[[0,1],0,[0,1],null,[{id:"x",cost:2}]]]},
      {...spec,cases:Array(129).fill(spec.cases[0])}, {...spec,budget:1.25}])
    failCase(doc,"invalid");
  failCase('{"mode":"actions","mode":"numeric"}',"invalid","json");
  failCase(Buffer.from([123,0xf7,125]),"invalid","input");
  failCase(Buffer.alloc(1048577,32),"invalid","input");
  failCase({...spec,budget:1},"unknown","budget");
  const conflict=failCase({...spec,cases:[...spec.cases,[[8,41],1,[8,42],0,[]]]},"conflict","inconsistent");
  assert.deepEqual([conflict.witness.first,conflict.witness.second],[0,5]);
  write("proof.eva",`(import "./新模块 Ω.eva" :as g)
(print (json (g/step [22 50] 14)))
(print (g/step [22 536870911] 2) (g/wrap [1]) (g/advance [true 1] 1))`);
  const output = cli(["run","proof.eva"]).trim().split(/\r?\n/);
  assert.deepEqual(JSON.parse(output[0]),{state:[8,51],reply:14,effects:[{id:"reservation-51",value:14}]});
  assert.equal(output[1],"nil nil nil");
  return bytes;
}
function liveReceiver(bytes) {
  write("send.eva",`(import "std/synthesis" :as sy)
(import "./reservations.eva" :as stock)
(let [result (stock/rebuild) p (get result :program) saved (evolve-save (get result :session))]
  (print (json [[(get result :status) (get saved :version) (get saved :revision) (get result :effects)]
                (sy/source p) (base64 (get saved :bytes))])))`);
  write("reservations.eva",read(path.join(root,"examples/continuity/reservations.eva")));
  const [status,source,encoded] = JSON.parse(cli(["run","send.eva"]));
  assert.deepEqual(status,["committed","stock-v2",2,[]]);
  assert.deepEqual(Buffer.from(source),bytes);
  const frame=Buffer.from(encoded,"base64");
  assert.equal(frame.subarray(0,4).toString(),"EVS1");
  // Pass a constant byte string so even a receiver with no file privileges
  // can resume the cut. Only these two sources enter the new compilation.
  const cold = src("cold");
  write("cold/receiver.eva",`(import "./generated.eva" :as g)
(evolution receiver (current :stock-v2 g/advance g/view)
  (handoff :depot [s] (g/accepts? s)))
(let [r (evolve-resume receiver (bytes ${[...frame].join(" ")}))
      a (evolve-step (get r :session) 5)
      b (evolve-step (get a :session) 5)]
  (print (json [(get r :status) (get r :effects) (get a :reply) (get b :reply) (get b :effects)])))`);
  fs.writeFileSync(src("cold/generated.eva"),bytes,{flag:"wx"});
  const result=JSON.parse(run(compiler,["run","receiver.eva"],0,{cwd:cold}));
  assert.deepEqual(result,["resumed",[],5,3,[{id:"reservation-43",value:3}]]);
  return frame.length;
}
function contractLimits() {
  // Keep numeric tokens intact until the controller reads them. Parsing in
  // Node first would round each of these fractions to an allowed integer.
  const contract = (budget,row) =>
    '{"schema":"evascript.synthesis/v1","mode":"machine","budget":'+budget+',"cases":['+row+']}';
  for (const raw of [
    contract("1.999999999999999999","[0,1,2,3,[]]"),
    contract("2","[0,1,536870911.00000001,3,[]]"),
    contract("2","[0,1,2,1e-324,[]]"),
    contract("4",'[0,1,2,3,[{"id":"a","value":[-1.00000000000000001]}]]')
  ]) failCase(raw,"invalid","domain");
  const text = 'literal "1.999999999999999999" \\ 1e-324', reply = JSON.stringify(text);
  write(input,contract("2.0","[1e2,20e-1,0e-100,"+reply+",[]]"));
  assert.equal(synth([input,"-o","decimal.eva"]).status,"ready");
  write(input,contract("2","[100,2,0,"+reply+",[]]"));
  assert.equal(synth([input,"-o","integer.eva"]).status,"ready");
  assert.deepEqual(file("decimal.eva"),file("integer.eva"));
  write("decimal-proof.eva",'(import "./decimal.eva" :as g)\n(print (json (g/step 100 2)))');
  assert.deepEqual(JSON.parse(cli(["run","decimal-proof.eva"])),{state:0,reply:text,effects:[]});

  // Long escaped strings and distinct old/new states used to exhaust the
  // controller at 125 rows after creating the file, or before it at 128.
  const q = '"'.repeat(128), prefix = "\\".repeat(127);
  const events = Array.from({length:8},(_,j) => ({value:q,id:prefix+j}));
  const rows = Array.from({length:128},(_,i) =>
    [("a"+i).padEnd(128,'"'),q,("b"+i).padEnd(128,'"'),q,events]);
  for (const n of [125,128]) {
    const dest = "escaped"+n+".eva";
    write(input,{schema:spec.schema,mode:"machine",budget:50000,cases:rows.slice(0,n)});
    const r = synth([input,"-o",dest]);
    const bytes = file(dest);
    assert.deepEqual([r.status,r.cases,r.branches,r.bytes],["ready",n,n,bytes.length]);
    cli(["check",dest]);
    assert.equal(synth([input,"-o",dest],3).reason,"new_file_required");
    assert.deepEqual(file(dest),bytes);
  }
}
try {
  const bytes=controller();
  const frameBytes=liveReceiver(bytes);
  contractLimits();
  console.log(JSON.stringify({ok:true,denied,standalone:bytes.length,host,liveReceiver:true,frameBytes}));
} finally {
  const last=fs.lstatSync(work.dir,{bigint:true});
  assert(!last.isSymbolicLink() && last.ino===original.ino && last.dev===original.dev);
  clean();
}
