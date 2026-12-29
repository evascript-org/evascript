"use strict";
// Share the same expected values between native and WebAssembly programs.
const {fs,run,assert,compiler} = require("./workspace.cjs");
function interpret(file, status=0) {
  const pieces=[];
  let exit=0;
  const stop={};
  const module=new WebAssembly.Module(fs.readFileSync(file));
  const instance=new WebAssembly.Instance(module,{eva:{
    write(p,n){pieces.push(Buffer.from(new Uint8Array(instance.exports.memory.buffer,p,n)));return n;},
    stop(n){exit=n;throw stop;}
  }});
  try {exit=instance.exports.main();} catch(e){if(e!==stop)throw e;}
  const text=Buffer.concat(pieces).toString("utf8").replaceAll("\r","");
  assert.equal(exit,status,text.slice(-300));
  return text;
}
function pair(w, name, program, expected, status=0) {
  const src=name+".eva";
  w.write(src,program);
  const stats=[];
  for (const wasm of [false,true]) {
    const path = w.file(name+(wasm?".wasm":".exe"));
    stats.push(run(compiler,["build","--stats",wasm?"--wasm":"--windows",w.src(src),"-o",path]));
    const result=(wasm?interpret(path,status):run(path,[],status)).replaceAll("\r","");
    if (expected instanceof RegExp) assert.match(result,expected);
    else assert.equal(result.trim(),expected,name);
  }
  return stats;
}
module.exports={interpret,pair};
