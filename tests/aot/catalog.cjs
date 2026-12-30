"use strict";
// A committed public surface and real compilation are independent checks.
const {area,assert,read,run,compiler}=require("./workspace.cjs");
const {write,src,clean}=area("catalog");
const contract=read("docs/library-v5.json");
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
  const api=description.evolution.flatMap(unit=>unit.exports.map(row=>row[0]));
  assert.equal(new Set(api).size,api.length);
  assert.deepEqual([...api].sort(),["evolve-accept","evolve-check","evolve-commit","evolve-merge",
    "evolve-observe","evolve-probe","evolve-rebuild","evolve-resume","evolve-save","evolve-start","evolve-step"]);
  write("entry.eva","["+api.join(" ")+"]");
  for (const target of ["windows","linux","wasm"]) check(target,true);
  let symbols=api.length;
  for(const {profile,source,module,exports,macros=[]} of description.modules){
    const names=[...read(source).matchAll(/^\(export ([^)]+)\)/gm)].flatMap(m=>m[1].trim().split(/\s+/));
    assert.deepEqual(exports.map(e=>e[0]),names);
    assert.equal(new Set(names).size,names.length);
    const macroNames=[...read(source).matchAll(/^\(defmacro (\S+) /gm)].map(m=>m[1]);
    assert.deepEqual(macros,names.filter(name=>macroNames.includes(name)));
    const content=module==="std/buffer"?
      "(lib/with b 3 (lib/write! b 0 3) (lib/borrow v b (lib/read v 0) (lib/size v)) (lib/freeze b))":
      exports.map(([name,args])=>args===null?"lib/"+name:
      "(lib/"+name+args.map(()=>" nil").join("")+")").join("\n");
    write("entry.eva",'(import "'+module+'" :as lib)\n'+content+"\n");
    if(profile==="library"){
      write("entry.eva",'(import "'+module+'" :as lib)\n(fn check [op data] '+content+')\ncheck\n');
      check("library",true);
      check("library",true,["--wasm"]);
      for(const target of ["windows","linux","wasm"])check(target,false);
      symbols+=names.length;
      continue;
    }
    const flags=profile==="storage"?["--storage"]:profile==="preview"?["--tools"]:[];
    check("windows",true,flags);
    if(flags.length)check("windows",false);
    check("linux",["portable","ui","native","server","workers"].includes(profile));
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
