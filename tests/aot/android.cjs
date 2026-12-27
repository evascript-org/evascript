"use strict";
// Source emission needs only eva. This independent development test also
// checks the generated C on the build machine, optionally with the NDK.
const {area,assert,root,path,run,compiler,read,fs,copyFixture}=require("./workspace.cjs");
const {compare,errors}=require("./native-scene.cjs");
const {dir,file,project,src,write,clean}=area("android");
const windows=process.platform==="win32";
const portable=process.argv.includes("--portable");
const ndkIndex=process.argv.indexOf("--ndk");
const bytes=p=>fs.readFileSync(p);
const empty=Object.fromEntries(Object.entries(process.env).filter(([k])=>!["PATH","EVASCRIPT_COMPILER"].includes(k.toUpperCase())));
empty.PATH="";
const eva=(args,status=0,cwd=root)=>run(compiler,args,status,{cwd,env:empty});
const tools=path.join(root,"tests/aot");
const projects=[
  ["counter","examples/ui/counter.eva"],
  ["fixture","tests/aot/native-ui.eva"],
  ["calculator","examples/calculator/eva06.eva"],
  ["fluxdrop","examples/fluxdrop/main.eva"],
  ["kernel","tests/aot/native-kernel.eva"]
];
function vsTools(){
  const pf=process.env["ProgramFiles(x86)"];
  const locator=path.join(pf,"Microsoft Visual Studio/Installer/vswhere.exe");
  const vs=run(locator,["-latest","-products","*","-requires",
    "Microsoft.VisualStudio.Component.VC.Tools.x86.x64","-property","installationPath","-utf8"]).trim();
  assert(vs,"Install Visual Studio Build Tools with the x64 C++ workload");
  const vc=path.join(vs,"VC/Tools/MSVC",read(path.join(vs,"VC/Auxiliary/Build/Microsoft.VCToolsVersion.default.txt")).trim());
  const kits=path.join(pf,"Windows Kits/10");
  const version=fs.readdirSync(path.join(kits,"Lib")).filter(x=>/^10\.[\d.]+$/.test(x)
    && fs.existsSync(path.join(kits,"Include",x,"ucrt/stdio.h"))).sort((a,b)=>a.localeCompare(b,"en",{numeric:true})).at(-1);
  const bin=path.join(vc,"bin/Hostx64/x64");
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!["PATH","CL","_CL_","LINK","_LINK_","INCLUDE","LIB"].includes(k.toUpperCase())));
  env.Path=bin+";"+process.env.PATH;
  env.INCLUDE=[path.join(vc,"include"),...["ucrt","shared","um"].map(k=>path.join(kits,"Include",version,k))].join(";");
  env.LIB=[path.join(vc,"lib/x64"),...["ucrt","um"].map(k=>path.join(kits,"Lib",version,k,"x64"))].join(";");
  return {cl:path.join(bin,"cl.exe"),env};
}
function localBuild(folder,name,kernel){
  const srcName=name+".c", receiver=kernel?"native-kernel.c":"native-ui.c";
  fs.copyFileSync(path.join(tools,receiver),path.join(folder,"host.c"));
  if(windows){
    const {cl,env}=vsTools();
    run(cl,["/nologo","/O2","/MT","/utf-8","/std:c11","/fp:precise","/D_CRT_SECURE_NO_WARNINGS","/I.",
      srcName,"host.c","/Fe:exercise.exe","/link","/INCREMENTAL:NO","kernel32.lib"],0,{cwd:folder,env});
    return path.join(folder,"exercise.exe");
  }
  run(process.env.CC||"cc",["-std=c99","-O2","-ffp-contract=off","-Wall","-Wextra","-I.",srcName,"host.c","-o","exercise"],0,{cwd:folder});
  return path.join(folder,"exercise");
}
function crossBuild(folder,name){
  if(ndkIndex<0)return;
  const ndk=path.resolve(process.argv[ndkIndex+1]);
  const clang=path.join(ndk,"toolchains/llvm/prebuilt",windows?"windows-x86_64":"linux-x86_64","bin",windows?"clang.exe":"clang");
  for(const [arch,machine] of [["aarch64",183],["x86_64",62]]){
    const out=path.join(folder,arch+".so");
    run(clang,["--target="+arch+"-linux-android26","-std=c99","-O2","-ffp-contract=off","-Wall","-Wextra","-Werror",
      "-fPIC","-shared","-Wl,-z,max-page-size=16384,-z,relro,-z,now,-z,noexecstack,--no-undefined",name+".c","-o",out],0,{cwd:folder});
    const image=bytes(out);
    assert.equal(image.subarray(0,6).toString("hex"),"7f454c460201");
    assert.equal(image.readUInt16LE(16),3);
    assert.equal(image.readUInt16LE(18),machine);
    const ph=Number(image.readBigUInt64LE(32)),width=image.readUInt16LE(54);
    let loads=0;
    for(let i=0;i<image.readUInt16LE(56);++i){
      const at=ph+i*width;
      if(image.readUInt32LE(at)===1){
        assert(image.readBigUInt64LE(at+48)>=16384n);
        ++loads;
      }
    }
    assert(loads>0);
  }
}
function source(title,input) {
  const kernel=title==="kernel",args=["--android",...(kernel?["--kernel"]:[])];
  const expected={schema:"evascript.check/v1",target:"android",ok:true,diagnostics:[]};
  assert.deepEqual(JSON.parse(eva(["check","--json",...args,input])),expected);
  const out=file(title),replica=file("独立 目录 🚀",title);
  const name=kernel?"eva_kernel":"eva_native";
  const first=["build",...args,input,"-o",out];
  eva(first);
  eva(["build",...args.slice().reverse(),input,"-o",replica],0,project);
  const files=[name+".c",name+".h"];
  assert.deepEqual(fs.readdirSync(out).sort(),files);
  assert.deepEqual(fs.readdirSync(replica).sort(),files);
  for(const f of files)assert(bytes(path.join(out,f)).equals(bytes(path.join(replica,f))),"Non-reproducible output "+title);
  assert(bytes(path.join(root,"runtime",name+".h")).equals(bytes(path.join(out,name+".h"))));
  const generated=read(path.join(out,name+".c"));
  assert(!generated.includes(dir) && !generated.includes(root));
  assert(!/WebAssembly\.|wasm_(?:rt|module)|eval\(|__asm|dlopen\(/.test(generated));
  assert.match(eva(first,1),/new Android output directory/);
  assert.equal(read(path.join(out,name+".c")),generated);
  if(portable)return;
  crossBuild(replica,name);
  const exe=localBuild(replica,name,kernel);
  if(kernel) {
    const report=run(exe,[],0,{cwd:replica});
    assert.match(report,/Native kernel passed/);console.log(report.trim());
  }else{
    const wasm=file(title+".wasm");
    eva(["build","--wasm",input,"-o",wasm]);
    compare(title,exe,wasm);
    if(title==="fixture") errors(exe);
  }
}
function negative(){
  const ui="examples/ui/counter.eva";
  const invalid=file("must not exist");
  let n=0;
  for(const extra of [["--linux"],["--windows"],["--web"],["--wasm"],["--kernel","--ui"],
    ["--storage"],["--tools"],["--host","runtime/ui-start.eva"]]){
    const options=["--android",...extra,ui];
    const result=JSON.parse(eva(["check","--json",...options],1));
    assert.equal(result.diagnostics[0].code,"E_TARGET");
    eva(["build",...options,"-o",invalid],1);++n;
  }
  for(const options of [["--android","examples/hello.eva"],["--android","--ui","examples/hello.eva"],
    ["--android","examples/server/main.eva"],["--android","examples/parallel.eva"]]){
    const d=JSON.parse(eva(["check","--json",...options],1));
    assert.equal(d.target,"android");
    assert.equal(d.diagnostics[0].code,"E_TARGET");++n;
  }
  for(const invalidInput of [
    '(extern x "m" "n" 33)', '(extern x "m" "n" -1)', '(extern x module "n" 0)',
    '(extern x "m" "" 1)', '(extern x "m" "n" 1) (extern y "m" "n" 1)',
    '(extern x "m" "n" 1) (fn f [] (x))', '(fn bad [] (ptr 10))', '(fn bad [] (win-call 0))',
    '(fn bad [] (m64 0))', '(fn bad [] (atomic-add32 128 1))', '(fn bad [] (unknown 1))'
  ]){
    write("bad.eva",invalidInput+"\n(fn main [] 0)\n");
    const opts=["--android","--kernel",src("bad.eva")];
    const diagnostic=JSON.parse(eva(["check","--json",...opts],1)).diagnostics[0];
    assert(["E_TARGET","E_ARITY","E_NAME"].includes(diagnostic.code),invalidInput);
    assert.equal(diagnostic.path,"bad.eva");
    eva(["build",...opts,"-o",invalid],1);++n;
  }
  eva(["run","--android",ui],1);
  eva(["self","--android","-o",invalid],1);
  eva(["sdk","--android","-o",invalid],1);
  eva(["check","--android",ui,"-o",invalid],1);
  assert(!fs.existsSync(invalid));
  write("computed.eva",'(fn app [] {:state 0 :view nil :bind nil :update nil})\n(app)\n');
  eva(["check","--android","--ui",src("computed.eva")]);
  console.log(n+4,"Android CLI rejections with no partial output");
}
try {
  for(const name of ["ui","calculator","fluxdrop"])copyFixture(path.join(root,"examples",name),src("examples/"+name));
  copyFixture(path.join(root,"evaui/ui.eva"),src("evaui/ui.eva"));
  for(const name of ["native-ui.eva","native-kernel.eva","optimizer.eva"])copyFixture(path.join(tools,name),src("tests/aot/"+name));
  negative();
  for(const [title,entry] of projects)source(title,entry);
  for(const file of ["examples/systems/kernel.eva"])eva(["check","--kernel","--android",file]);
  console.log("Android AOT passed,",projects.length,"paired source builds",portable?"(portable)":"and native hosts",ndkIndex<0?"":"and two API 26 architectures");
}finally{clean();}
