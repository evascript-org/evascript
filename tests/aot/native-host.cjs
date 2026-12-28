"use strict";
// Both ABI tests and application replays compile their own C receiver.
const {assert,fs,path,run,read}=require("./workspace.cjs");
const windows=process.platform==="win32";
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
function localBuild(folder,name,receiver){
  const srcName=name+".c";
  fs.copyFileSync(path.join(__dirname,receiver),path.join(folder,"host.c"));
  if(windows){
    const {cl,env}=vsTools();
    run(cl,["/nologo","/O2","/MT","/utf-8","/std:c11","/fp:precise","/D_CRT_SECURE_NO_WARNINGS","/I.",
      srcName,"host.c","/Fe:exercise.exe","/link","/INCREMENTAL:NO","kernel32.lib"],0,{cwd:folder,env});
    return path.join(folder,"exercise.exe");
  }
  run(process.env.CC||"cc",["-std=c99","-O2","-ffp-contract=off","-Wall","-Wextra","-I.",srcName,"host.c","-lm","-o","exercise"],0,{cwd:folder});
  return path.join(folder,"exercise");
}
module.exports={localBuild};
