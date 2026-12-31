"use strict";
// Optional black-box tests. The compiler and generated native programs
// run with an empty PATH. Node only provides the independent WASM host.
const fs=require("node:fs"), path=require("node:path"), child=require("node:child_process");
const os=require("node:os"), assert=require("node:assert/strict"), crypto=require("node:crypto");
const exe=path.resolve(process.argv[2]||"eva.exe");
const tempRoot=fs.realpathSync(os.tmpdir());
const tmp=fs.mkdtempSync(path.join(tempRoot,"eva-suite-"));
const file=name=>path.join(tmp,name);
const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!["PATH","EVASCRIPT_COMPILER"].includes(key.toUpperCase())));
env.Path="";
function run(program,args,ok=true) {
  const r=child.spawnSync(program,args,{env,windowsHide:true,encoding:"utf8",timeout:20000,maxBuffer:1<<22});
  if(r.error) throw r.error;
  const text=(r.stdout+r.stderr).replaceAll("\r","");
  assert.equal(r.status,ok?0:1,program+" "+args.join(" ")+"\n"+text);
  return text;
}
// Windows can still hold the previous executable briefly after process exit.
let buildNumber=0;
function compile(name,target,flags=[]){
  const dest=file("app-"+(++buildNumber)+(target==="--wasm"?".wasm":".exe"));
  run(exe,["build",...flags,target,name,"-o",dest]);
  return dest;
}
function wasm(path){
  const m=new WebAssembly.Module(fs.readFileSync(path));
  let output="";
  const instance=new WebAssembly.Instance(m,{eva:{
    write(p,n){output+=Buffer.from(instance.exports.memory.buffer,p,n).toString();return n},
    stop(code){throw Error("Unexpected exit "+code+" "+output)}
  }});
  assert.equal(instance.exports.main(),0);
  return output;
}
function compare(name,expect){
  const n=run(compile(name,"--windows"),[]);
  const w=wasm(compile(name,"--wasm"));
  assert.equal(w,n,name);
  if(expect instanceof RegExp)assert.match(n,expect);
  else if(expect!==undefined)assert.equal(n,expect);
  console.log(name,"matched");
  return n;
}
function reject(code,message,opts=[],mode="check"){
  fs.writeFileSync(file("bad.eva"),code);
  const out=run(exe,[mode,...opts,file("bad.eva")],false);
  assert.match(out,message);return out;
}
try{
  const version=run(exe,["--version"]);
  assert.match(version,/EvaScript (?:1\.(?:3\.[012]|[4-9]\.0)|2\.[0-9]\.0|3\.(?:[0-4]\.0|5\.[01]|6\.0(?:-preview\.\d+)?|[7-9]\.0)|4\.0\.0|5\.0\.0(?:-preview\.\d+)?)(?=\s|$)/);
  const [major,minor]=version.split(" ")[1].split(".").map(Number);
  if(major>=2){
    reject('(tool-env "SAMPLE")',/--tools/);
    reject('(sha256 "sample")',/--tools/);
    reject('(release-id)',/Unknown name/);
    reject('(with-service "sample.exe" "hash" [] (lambda [p] p))',/Unknown name/);
  }
  if(major>=2||minor>=8){
    compare("tests/aot/repair-core.eva",/Repair patch and scope checks passed/);
    reject('(__guard-directory "work")',/Unknown name/);
  }
  if(major>=2||minor>=7){
    compare("tests/aot/guard-protocol.eva",/Guard protocol checks passed/);
    reject('(review-file ["review" "fake.eva"] "output.json")',/--tools/);
    reject('(__guard-hash "abc")',/Unknown name/);
  }
  if(major>=2||minor>=6){
    compare("tests/aot/review.eva",/Review semantics passed/);
    compare("tests/aot/review-api.eva",/Shipping review passed/);
  }
  if(major>=2||minor>=5){
    assert.match(run(compile("tests/aot/parallel.eva","--windows"),[]),/Parallel checks passed/);
    reject('(import "std/parallel" :as p) (__parallel-index)',/Unknown name/);
    reject('(import "std/parallel" :as p)',/requires a Windows or Linux console application/,["--wasm"]);
    reject('(import "std/parallel" :as p) {:view 1 :bind 2 :update 3}',/requires a Windows or Linux console application/);
    reject('(import "std/parallel" :as p) (p/map -1 (lambda [n] n) [])',/Expected 0..32 workers/,[],"run");
    reject('(import "std/parallel" :as p) (p/map 2 (lambda [] 1) [42])',/Wrong argument count/,[],"run");
    reject('(import "std/parallel" :as p) (p/map 33 (lambda [n] n) [1])',/Expected 0..32 workers/,[],"run");
    reject('(import "std/parallel" :as p) (p/map 1 (lambda [n] (/ 4 n)) [1 0])',/Division by zero/i,[],"run");
  }
  if(major>=2||minor>=4){
    compare("tests/aot/json.eva",/JSON checks passed/);
    compare("tests/aot/router.eva",/Router checks passed/);
    compare("examples/server/check.eva",/202 GET and 202 POST orders and route checks passed/);
    reject('(import "std/json" :as j) (__json-parse "{}")',/Unknown name/);
    reject('(import "std/router" :as web) (__url-parse "/")',/Unknown name/);
    reject('(import "std/http" :as web) (__http-options 0)',/Unknown name/);
    reject('(import "std/http/client" :as c) (__client-request {})',/Unknown name/);
    reject('(import "std/invalid" :as web)',/Unknown standard module/);
    reject('(import "std/http" :as web)',/requires a Windows(?: or Linux)? console application/,["--wasm"]);
    reject('(import "std/http/client" :as web)',/requires a Windows (?:console )?application/,["--wasm"]);
    if(major>=3){
      reject('(import "std/cli" :as cli) (__cli-arguments)',/Unknown name/);
      const cliApp=major>3||minor>=3?/std\/cli requires a Windows or Linux application/:/std\/cli requires a native application/;
      reject('(import "std/cli" :as cli) (cli/options)',cliApp,["--wasm"]);
      if(major>3||minor>=3)reject('(import "std/cli" :as cli) (cli/options)',cliApp,["--android"]);
    }
    reject('(import "std/json" :as j) (j/decode "[1,]")',/Invalid JSON at byte 3/,[],"run");
    reject('(import "std/router" :as w) (w/routes [["GET" "/x" print] ["GET" "/x" print]])',/Duplicate route/,[],"run");
    reject('(import "std/router" :as w) (w/routes [["GET" "/:id" print] ["GET" "/:name" print]])',/Ambiguous route/,[],"run");
    reject('(import "std/router" :as w) (w/routes [["GET" "/:id/:id" print]])',/repeated route parameter/,[],"run");
  }
  compare("examples/hello.eva","Hello, Eva!\n6 × 7 = 42\n");
  compare("examples/quote.eva","13\n(+ 6 7)\n+\n(6 7)\n(* 6 7)\n42\n");
  compare("examples/closures.eva","6\n15\n16\n");
  compare("examples/orders.eva","Paid 56 CNY\n");
  compare("examples/callbacks.eva","Regular paid 3 net 4800 saved 0\nPromo paid 3 net 4300 saved 500\n");
  compare("examples/tail_sum.eva","5000050000\n");
  // A single signed-integer conversion should round exactly once.
  const signed=[2n**60n,-(2n**60n),-(2n**63n),2n**63n-1n,2n**53n+1n,2n**53n+3n];
  fs.writeFileSync(file("signed.eva"),signed.map(n=>"(print (base64 (f64le "+n+")))").join("\n"));
  compare(file("signed.eva"),signed.map(n=>{
    const bytes=Buffer.alloc(8);bytes.writeDoubleLE(Number(n));return bytes.toString("base64")+"\n";
  }).join(""));
  const fractions=["4503599627370495.5","-4503599627370495.5","1125899906842623.25",
                   "999999999999999.125","-999999999999999.875","9007199254740993.5"];
  fs.writeFileSync(file("fractions.eva"),fractions.map(n=>"(print (base64 (f64le "+n+")))").join("\n"));
  compare(file("fractions.eva"),fractions.map(n=>{
    const bytes=Buffer.alloc(8);bytes.writeDoubleLE(Number(n));return bytes.toString("base64")+"\n";
  }).join(""));
  compare("examples/modules/main.eva",/total 56 CNY/);
  compare("examples/intent.eva",/Selected \[40 50\] verified true/);
  compare("examples/photo_plan.eva",/Selected rule :old-screenshot/);
  compare("examples/triage.eva","");
  for(const name of ["binary","serialization","intents","fluxdrop","optimizer"])
    compare("tests/aot/"+name+".eva",/checks passed/i);
  const seq=compare("tests/aot/sequence.eva");
  // Recorded from the v0.8 reference evaluator, normalized to LF.
  assert.equal(crypto.createHash("sha256").update(seq).digest("hex"),
    "22bbf8e4732e7f78e9460199fd88da654fdaeef11a65794a16d40f81fb4328a7");
  const args=["", "a b", "q\"q", "C:\\Folder with space\\", "\\\\", "Ω🌐", "--flag"];
  fs.writeFileSync(file("args.eva"),"(print (json (args)))");
  assert.deepEqual(JSON.parse(run(exe,["run","--tools",file("args.eva"),"--",...args])),args);
  assert.match(run(exe,["run","--tools","tests/aot/files.eva","--",file("space Ω 🌐")]),/File checks passed/);
  fs.writeFileSync(file("gzip.eva"),"(write-bytes (get (args) 1) (gzip (read-bytes (first (args)))))");
  const raw=Buffer.alloc(160000);
  for(let i=0;i<raw.length;i++) raw[i]=i&255;
  fs.writeFileSync(file("raw.bin"),raw);
  run(exe,["run","--tools",file("gzip.eva"),"--",file("raw.bin"),file("raw.gz")]);
  assert.deepEqual(require("node:zlib").gunzipSync(fs.readFileSync(file("raw.gz"))),raw);
  fs.writeFileSync(file("math.eva"),'(print "once") (def n 21) (def secret 5) (export n)');
  fs.writeFileSync(file("aliases.eva"),'(import "./math.eva" :as a) (import "./sub/../math.eva" :as b) (print (+ a/n b/n))');
  compare(file("aliases.eva"),"once\n42\n");
  reject('(import "./math.eva" :as a) (if false a/secret nil)',/not exported/);
  reject('(import "./bad.eva" :as bad)',/Circular import/);
  reject('(print 12x)',/Invalid number/);
  reject('(match 10 1 "a" +10e-1 "b")',/Duplicate match pattern/);
  reject('{:id 1 :id 2}',/Duplicate map key/);
  reject('(fn bad [a a] a)',/Duplicate parameter/);
  reject('(fn if [] 1)',/Invalid name/);
  reject('(read-text "no")',/--tools/);
  reject('(args)',/require --windows/,["--tools","--wasm"]);
  reject('(print (read-u32le (bytes 1 2 3) 0))',/outside byte sequence/,[],"run");
  reject('(decode-utf8 (bytes 192 128))',/Invalid UTF-8/,[],"run");
  reject('(u32le 4294967296)',/Invalid u32/,[],"run");
  reject('(read-f64le (bytes 0 0 0 0 0 0 240 127) 0)',/Non-finite/,[],"run");
  reject('(json {:a 1 "a" 2})',/Duplicate JSON/,[],"run");
  reject('(intent p (candidates x [1]) (input [i] [[0]]) (predict (print i))) (solve p)',/Effects are disabled/,[],"run");
  reject('(intent p (candidates x [1]) (input [i] [[0]]) (predict (read-text "missing"))) (solve p)',
    /Effects are disabled/,["--tools"],"run");
  reject(Buffer.from([255,254]),/UTF-8/);
  reject(Buffer.from("1\0(print 3)"),/NUL bytes/);
  fs.writeFileSync(file("bad.eva"),"(if true");
  fs.writeFileSync(file("keep.exe"),"previous");
  run(exe,["build",file("bad.eva"),"-o",file("keep.exe")],false);
  assert.equal(fs.readFileSync(file("keep.exe"),"utf8"),"previous");
  console.log("File I/O, command arguments, compression, diagnostics and effect guards passed");
} finally {
  const actual=fs.realpathSync(tmp);
  if(path.dirname(actual)===tempRoot && path.basename(actual).startsWith("eva-suite-"))fs.rmSync(actual,{recursive:true,maxRetries:5});
}
