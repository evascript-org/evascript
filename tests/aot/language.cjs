"use strict";
// Black-box contract. Invoke the installed compiler outside the source tree.
const {area,assert,run,compiler,read,fs}=require("./workspace.cjs");
const {file,src,write,dir,clean}=area("language");
const normalize=x=>x.trim().replaceAll("\r\n","\n");
const expected=normalize(read("tests/aot/language.expected"));
const entry="tests/aot/language.eva";
function check(path, target, ok, flags=[]) {
  const out=run(compiler,["check","--json","--"+target,...flags,path],ok?0:1);
  const {diagnostics,...header}=JSON.parse(out);
  assert.deepEqual(header,{schema:"evascript.check/v1",target,ok});
  assert(!out.includes("eva-language-"),"absolute source path in diagnostic");
  assert.equal(diagnostics.length,ok?0:1);
  if(ok) return;
  const d=diagnostics[0];
  assert.equal(d.severity,"error");
  assert.equal(typeof d.message,"string");
  assert(d.item===null || typeof d.item==="string");
  assert(!d.path || !d.path.includes("\\"));
  assert(d.line>=0 && d.column>=0 && d.byteLength>=0);
  return d;
}
function error(text,code,location, name="bad Ω.eva", target="windows") {
  write(name,text);
  const d=check(src(name),target,false);
  assert.equal(d.code,code,JSON.stringify(d));
  assert.equal(d.path,name);
  assert.deepEqual([d.line,d.column,d.byteLength],location,d.message);
  return d;
}
try {
  for(const target of ["windows","linux","wasm"]) check(entry,target,true);
  assert.equal(normalize(run(compiler,["run",entry])),expected);
  run(compiler,["build","--wasm",entry,"-o",file("contract.wasm")]);
  const chunks=[];
  const instance=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(file("contract.wasm"))),{
    eva:{write(p,n){chunks.push(Buffer.from(new Uint8Array(instance.exports.memory.buffer,p,n)));return n},
         stop(code){throw Error("unexpected WASM exit "+code+" "+Buffer.concat(chunks))}}
  });
  assert.equal(instance.exports.main(),0);
  assert.equal(normalize(Buffer.concat(chunks).toString()),expected);
  write("cli.eva",'(import "std/cli" :as cli)\n(print (json [(cli/arguments) (cli/options)]))');
  const argv=["Ω app","--","--port","8202"];
  assert.deepEqual(JSON.parse(run(compiler,["run",src("cli.eva"),"--",...argv],0,{cwd:dir})),[argv,argv.slice(2)]);
  check(src("cli.eva"),"linux",true);
  assert.equal(check(src("cli.eva"),"wasm",false).code,"E_TARGET");
  assert.equal(check(src("cli.eva"),"windows",false,["--stats"]).code,"E_CHECK");
  assert.equal(check(src("cli.eva"),"linux",false,["--storage"]).code,"E_TARGET");
  assert.equal(check(src("absent.eva"),"windows",false).code,"E_SOURCE");
  for(const nl of ["\n","\r","\r\n"]){
    const d=error('\uFEFF(print "Ω")'+nl+'(print "😃" missing)',"E_NAME",[2,15,7]);
    assert.equal(d.item,"missing");
    error('(print "multi'+nl+'line" unknown)',"E_NAME",[2,7,7]);
    error('[1'+nl+'  )',"E_PARSE",[2,3,1]);
    error("("+nl,"E_PARSE",[2,1,0]);
    error('"multi'+nl+'line\\q"',"E_PARSE",[2,5,1]);
  }
  error('\uFEFF(Ωx 1)',"E_NAME",[1,2,3]);
  error('"\\uD800"',"E_PARSE",[1,2,1]);
  error('"\\uZ123"',"E_PARSE",[1,4,1]);
  error('(print "a"\u0000)',"E_SOURCE",[0,0,0]);
  error('(first 1 2)',"E_ARITY",[1,1,11]);
  error('(record T {:n Int})\n(T {:n "no"})',"E_TYPE",[2,8,4]);
  error('(match (Some 1) (Some n) n)',"E_MATCH",[1,1,27]);
  error('(import "std/missing" :as missing)',"E_IMPORT",[1,1,34]);
  write("nested/dep.eva",'(fn f []\n  (+ 3 forgotten))\n(export f)');
  write("index.eva",'(import "./nested/dep.eva" :as local)\n(local/f)');
  const dep=check(src("index.eva"),"linux",false);
  assert.deepEqual([dep.path,dep.line,dep.column,dep.byteLength],["nested/dep.eva",2,8,9]);
  write("nested/dep.eva","(fn f [] 4)\n(export f)");
  check(src("index.eva"),"linux",true);
  write("index.eva",'(fail "a check must not run this")');
  check(src("index.eva"),"windows",true);
  assert.match(run(compiler,["check",src("index.eva")]),/^Checked /);
  assert.match(run(compiler,["build","--json",src("index.eva"),"-o",file("never.exe")],1),/Unknown option/);
  assert(!fs.existsSync(file("never.exe")));
  console.log("Language contract, evaluation order, CLI and structured diagnostics passed");
} finally { clean(); }
