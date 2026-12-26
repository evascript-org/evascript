"use strict";
// A committed public surface and real compilation are independent checks.
const {area,assert,read,run,compiler}=require("./workspace.cjs");
const {write,src,clean}=area("catalog");
const contract=read("docs/library-v3.json");
const description=JSON.parse(contract);
const check=(target,ok,flags=[])=>{
  const report=JSON.parse(run(compiler,["check","--json","--"+target,...flags,src("entry.eva")],ok?0:1));
  assert.equal(report.ok,ok);
  if(!ok)assert.equal(report.diagnostics[0].code,"E_TARGET");
};
try{
  assert.equal(run(compiler,["run","--tools","tools/library.eva"]).trim(),contract.trim());
  const expected=[...read("compiler/src/modules.eva").matchAll(/\(same name \(z "(std\/[^"]+)"\)\)/g)].map(m=>m[1]);
  assert.deepEqual(description.modules.map(m=>m.module),expected);
  let symbols=0;
  for(const {profile,source,module,exports} of description.modules){
    const names=[...read(source).matchAll(/^\(export ([^)]+)\)/gm)].flatMap(m=>m[1].trim().split(/\s+/));
    assert.deepEqual(exports.map(e=>e[0]),names);
    assert.equal(new Set(names).size,names.length);
    const content=exports.map(([name,args])=>args===null?"lib/"+name:
      "(lib/"+name+args.map(()=>" nil").join("")+")").join("\n");
    write("entry.eva",'(import "'+module+'" :as lib)\n'+content+"\n");
    const flags=profile==="storage"?["--storage"]:profile==="preview"?["--tools"]:[];
    check("windows",true,flags);
    if(flags.length)check("windows",false);
    check("linux",["portable","ui","native","server"].includes(profile));
    check("wasm",["portable","ui"].includes(profile));
    symbols+=names.length;
  }
  for(const group of ["core","binary","tools"]){
    const rows=description[group];
    assert(rows.every(([k,min,max])=>k.length>0 && min>=0 && (max===-1||max>=min)));
    assert.equal(new Set(rows.map(r=>r[0])).size,rows.length);
  }
  write("entry.eva",'(print (compiler-step ["self" "-o" "ignored.exe"]))');
  check("windows",false);
  for (const args of ['"other" "ignored"','"audit" "seal" "x" "-o" "ignored"',
    '"audit" "check" "x"','"run" "untrusted.eva"', '']) {
    write("entry.eva","(print (compiler-step ["+args+"]))");
    assert.match(run(compiler,["run","--tools",src("entry.eva")],1),/Expected a compiler build step/);
  }
  console.log("Verified",symbols,"public exports,",expected.length,"modules and three target profiles");
} finally { clean() }
