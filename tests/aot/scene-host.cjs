"use strict";
// Test the public WASM host boundary and all draw commands, without a DOM.
const assert=require("node:assert/strict");
function host(bytes) {
  const frames=[], nodes=[], changed=[];
  const value=p=>Buffer.from(mem.buffer,p,mem.indexOf(0,p)-p).toString();
  const module=new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module).map(i=>i.name).sort(),["frame","open","paint","stop","write"]);
  const instance=new WebAssembly.Instance(module,{eva:{
    open(title,w,h){assert(w>0&&h>0);return 0},
    paint(pointer){
      const [i,kind,x,y,w,h,id,title,fg,bg,size,radius,flags,action,inset]=new Int32Array(mem.buffer,pointer,15);
      nodes[i]=[value(id)||null,kind,null,x,y,w,h,value(title),value(fg),value(bg),size,radius,flags,value(action),inset];
      changed.push(i);
      return 0;
    },
    frame(events,count,delay,keep,copy){
      frames.push({events,count,copy:value(copy),dirty:changed.splice(0),tree:nodes.slice()});
      return 0;
    },
    write(p,n){return n},stop(n){throw Error("WASM stopped "+n)}
  }});
  const api=instance.exports,mem=new Uint8Array(api.memory.buffer);
  const start=()=>{nodes.length=0;changed.length=0;frames.length=0;api.main();return frames[0]};
  const click=i=>{assert.equal(api["eva-click"](i),1);return frames.at(-1)};
  const key=name=>{
    const text=Buffer.from(name);
    mem.set(text,api["eva-input"]());
    assert.equal(api["eva-key"](text.length,0),1,name);
    return frames.at(-1);
  };
  return {api,frames,start,key,click};
}
function native(log) {
  return log.trim().split(/\r?\n/).filter(l=>l.startsWith("events=")).map(l=>{
    const m=l.match(/^events=(\d+) changed=(\d+) delay=\d+ keep=\d+ copy=(.*)$/);
    assert(m,l);
    return {events:+m[1],count:+m[2],copy:m[3]};
  });
}
function replay(bytes,keys){
  const wasm=host(bytes);
  wasm.start();
  for(const k of keys)wasm.key(k);
  return wasm.frames.map(({events,count,copy})=>({events,count,copy}));
}
module.exports={host,native,replay};
