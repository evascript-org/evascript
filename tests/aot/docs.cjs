"use strict";
// Check local links offline, including in a fresh extraction without Git.
const {assert,fs,path,run,compiler,root,read,area,copyFixture}=require("./workspace.cjs");
const manifest=path.join(root,"MANIFEST.json");
const kit=fs.existsSync(manifest);
const documents=[],broken=[];
const walk=(dir="")=>{
  for(const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
    const key=dir?dir+"/"+entry.name:entry.name;
    if(entry.isDirectory()&&(dir||["docs","examples"].includes(key)))walk(key);
    else if(entry.isFile()&&key.endsWith(".md"))documents.push(key);
  }
};
if(kit)documents.push(...JSON.parse(read(manifest)).files.map(r=>r[0]).filter(x=>x.endsWith(".md")&&!x.startsWith("tools/portable.")));
else walk();
const slug=s=>s.trim().toLowerCase().replace(/<[^>]+>/g,"").replace(/[^\p{L}\p{M}\p{N}_ -]/gu,"").replace(/ /g,"-");
const text=file=>read(path.join(root,file));
let links=0;
for(const file of documents){
  const source=text(file).replace(/^\x60\x60\x60[^]*?^\x60\x60\x60\s*$/gm,"");
  for(const [,link] of source.matchAll(/\[[^\]\r\n]*\]\(([^)\s]+)\)/g)){
    if(/^(?:https?:|mailto:)/.test(link))continue;
    const [href,hash]=decodeURIComponent(link).split("#");
    const to=href?path.posix.join(path.posix.dirname(file),href):file;
    links++;
    if(to.startsWith("..")||path.isAbsolute(href)||!fs.existsSync(path.join(root,to))){
      broken.push([file,link]); continue;
    }
    if(!hash)continue;
    const content=text(to);
    if(to.endsWith(".md")){
      const ids=[...content.matchAll(/^#+\s+(.+)$/gm)].map(m=>slug(m[1]));
      if(!ids.includes(hash))broken.push([file,link]);
    }else if(/^L\d+$/.test(hash)&&Number(hash.slice(1))>content.split("\n").length)broken.push([file,link]);
  }
}
assert.deepEqual(broken,[],"Broken documentation links "+JSON.stringify(broken));
// Compile fenced examples without executing them or binding a listener.
// The HTTP guide also shows two single-expression replacements.
let programs=0;
const {write,src,clean}=area("guide");
try {
  copyFixture(path.join(root,"examples/calculator"),src("examples/calculator"));
  const arithmetic="examples/calculator/arithmetic.eva";
  assert.equal(read(src(arithmetic)),text(arithmetic),"Copied module must match its source");
  for(const file of documents.filter(p=>p.startsWith("docs/"))){
    const samples=Array.from(text(file).matchAll(/^\x60\x60\x60eva\r?\n([\s\S]+?)^\x60\x60\x60/gm),m=>m[1]);
    for(const [i,sample] of samples.entries()){
      let source=sample;
      if(file==="docs/http.md"&&source.startsWith("(http/serve "))
        source=samples[0].slice(0,samples[0].lastIndexOf("(http/serve "))+source;
      if(file==="docs/http.md"&&source.startsWith("(client/request "))
        source='(import "std/http/client" :as client)\n'+source;
      const entry=file.slice(0,-3)+"-"+i+".eva";
      write(entry,source);
      const flags=file==="docs/storage.md"?["--storage"]:[];
      run(compiler,["check",...flags,src(entry)]);
      programs++;
    }
  }
  assert(programs>=20);
}finally{clean()}
// This small checker implements the subset used by the checked-in schemas.
// Fail on new keywords until this independent test can exercise them.
const supported=new Set(["$schema","title","description","required","type","properties","const","enum","pattern",
  "minimum","maximum","minLength","maxLength","minItems","maxItems","items","prefixItems","if","then","else",
  "$ref","$defs","allOf","anyOf","additionalProperties"]);
function matches(schema,v,root=schema){
  if(typeof schema==="boolean")return schema;
  for(const k of Object.keys(schema))assert(supported.has(k),"Unhandled schema field "+k);
  if(schema.$ref){
    assert.match(schema.$ref,/^#\/\$defs\/\w+$/);
    return matches(root.$defs[schema.$ref.split("/").at(-1)],v,root);
  }
  if(schema.anyOf&&!schema.anyOf.some(s=>matches(s,v,root)))return false;
  if(schema.allOf&&!schema.allOf.every(s=>matches(s,v,root)))return false;
  const kind=Array.isArray(v)?"array":v===null?"null":Number.isInteger(v)?"integer":typeof v;
  if(schema.type&&![].concat(schema.type).includes(kind))return false;
  if("const" in schema&&schema.const!==v)return false;
  if(schema.enum&&!schema.enum.includes(v))return false;
  if(kind==="integer"&&(v<schema.minimum||v>schema.maximum))return false;
  if(kind==="string"&&([...v].length<schema.minLength||[...v].length>schema.maxLength||
     (schema.pattern&&!new RegExp(schema.pattern,"u").test(v))))return false;
  if(kind==="object"){
    if(schema.required?.some(k=>!Object.hasOwn(v,k)))return false;
    if(schema.additionalProperties===false&&Object.keys(v).some(k=>!Object.hasOwn(schema.properties,k)))return false;
    for(const [k,s] of Object.entries(schema.properties||{}))
      if(Object.hasOwn(v,k)&&!matches(s,v[k],root))return false;
  }
  if(kind==="array"&&(v.length<schema.minItems||v.length>schema.maxItems||
    v.some((x,i)=>!matches(schema.prefixItems?.[i]??schema.items??true,x,root))))return false;
  return !schema.if||matches((matches(schema.if,v,root)?schema.then:schema.else)??true,v,root);
}
const check=JSON.parse(text("docs/schemas/check-v1.json"));
const trace=JSON.parse(text("docs/schemas/trace-v1.json"));
const synthesis=JSON.parse(text("docs/schemas/synthesis-v1.json"));
const sample=JSON.parse(text("examples/continuity/reservations.json"));
assert(matches(synthesis,sample));
const composition=JSON.parse(text("docs/schemas/composition-v1.json"));
const grouped={...sample,schema:"evascript.composition/v1"};
assert(matches(composition,grouped));
const school=JSON.parse(text("examples/continuity/school.json"));
assert(matches(composition,school));
assert(!matches(composition,{...school,mode:"actions"}));
assert(!matches(composition,{...school,components:[school.components[0]]}));
assert(matches(composition,{...grouped,mode:"actions",cases:[[[1],"add",[3],2,[]]]}));
for (const bad of [sample,{...grouped,mode:"machine"},{...grouped,cases:[[1,1,2,2,[]]]},
    {...grouped,cases:[[[0],"add",[1],0,[]]]},{...grouped,extra:1}])
  assert(!matches(composition,bad),JSON.stringify(bad));
assert(matches(synthesis,JSON.parse(text("tests/aot/synthesis-android/contract.json"))));
assert(matches(synthesis,{...sample,mode:"machine",cases:[["idle","start","running",null,[]]]}));
for (const bad of [{mode:"code"},{extra:1},{budget:1000001},{cases:[]},
    {cases:[[0,1,2]]},{cases:[[0,1,2,3,[{id:"a"}]]]},{cases:[[0,1,2,3,[{id:"",value:4}]]]},
    {cases:[[0,1,2,3,[{id:"a",value:4,other:true}]]]},{cases:[[0,"act",0,null,[]]]},
    {cases:[[false,1,2,3,[]]]},{cases:[[0,1,536870912,0,[]]]}])
  assert(!matches(synthesis,{...sample,...bad}),JSON.stringify(bad));
for(const [target,ok] of [["windows",true],["wasm",false],["web",false],["linux",false],["android",false]]){
  const actual=JSON.parse(run(compiler,["check","--json","--"+target,"examples/appointments/desktop.eva"],ok?0:1));
  assert(matches(check,actual),JSON.stringify(actual));
  assert(!matches(check,{...actual,ok:!ok}));
  assert(!matches(check,{...actual,schema:"unknown"}));
}
for(const project of ["appointments","loans"]){
  const actual=JSON.parse(text("examples/"+project+"/trace.json"));
  assert(matches(trace,actual),project+" trace");
  actual.steps[0].push("extra");
  assert(!matches(trace,actual));
}
console.log(documents.length+" guides, "+links+" local links, "+programs+" programs, diagnostic, trace, synthesis and composition examples checked.");
