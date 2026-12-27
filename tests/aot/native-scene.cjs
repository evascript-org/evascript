"use strict";
// The reference runs only in this test process. The C receiver has no
// reference data, application logic, or knowledge of any control ID.
const {assert,fs,path,run,hash}=require("./workspace.cjs");

class Bytes {
  constructor(){this.b=Buffer.allocUnsafe(4096);this.p=0;}
  take(n){
    const start=this.p;
    this.p+=n;
    if(this.p>this.b.length){
      const next=Buffer.allocUnsafe(Math.max(this.p,this.b.length*2));
      this.b.copy(next,0,0,start);
      this.b=next;
    }
    return start;
  }
  word(value){const i=this.take(4);this.b.writeInt32LE(value|0,i);}
  bytes(value){const i=this.take(value.length);value.copy(this.b,i);}
  string(value){this.word(value.length);this.bytes(value);}
  data(){return this.b.subarray(0,this.p);}
}
function reference(module,stream,info) {
  const word=n=>stream.word(n),ids=new Map();
  let mem,copy="",previous=0,collections=0;
  const text=p=>{
    const end=mem.indexOf(0,p);
    assert(end>=p);
    const value=mem.subarray(p,end);
    stream.string(value);
    return value.toString();
  };
  const api=new WebAssembly.Instance(module,{eva:{
    open(title,w,h){word(1);text(title);word(w);word(h);return 0;},
    paint(p){
      word(2);
      const index=mem.readInt32LE(p);
      for(let field=0;field<15;++field){
        const v=mem.readInt32LE(p+field*4);
        if(field===6){const id=text(v);if(id)ids.set(id,index);}
        else if(field===7||field===8||field===9||field===13)text(v);
        else word(v);
      }
      ++info.paints;
      return 0;
    },
    frame(event,changes,delay,keep,value){
      word(3);word(event);word(changes);word(delay);word(keep);
      copy=text(value);++info.frames;
      if(keep)++info.kept;
      return 0;
    },
    write(p,n){word(4);stream.string(mem.subarray(p,p+n));return n;},
    stop(code){throw Error("Unexpected reference stop "+code);}
  }}).exports;
  mem=Buffer.from(api.memory.buffer);
  return {
    index(id){assert(ids.has(id),"No mounted button "+id);return ids.get(id);},
    get copy(){return copy;},
    get collections(){return collections;},
    dispatch(id,op,arg,key){
      let rc;
      if(!op)rc=api.main();
      else if(op===1)rc=api["eva-click"](arg);
      else if(op===2)rc=api["eva-tick"]();
      else {
        key.copy(mem,api["eva-input"]());
        rc=api["eva-key"](key.length,arg);
      }
      const heap=api["eva-heap"]();
      if(previous>heap)++collections;
      previous=heap;
      word(5);word(id);word(rc);word(heap);
      return rc;
    }
  };
}
function event(stream,id,op,arg,key){
  stream.word(id);stream.word(op);stream.word(arg);stream.string(key);
}
function compare(name,exe,wasm) {
  const cwd=path.dirname(exe), input=new Bytes(),expected=new Bytes();
  const info={calls:0,frames:0,paints:0,kept:0};
  const module=new WebAssembly.Module(fs.readFileSync(wasm));
  const app=[reference(module,expected,info),reference(module,expected,info)];
  input.word(0);
  function send(id,op,arg=0,s=""){
    const data=Buffer.from(s);
    event(input,id,op,arg,data);++info.calls;
    return app[id].dispatch(id,op,arg,data);
  }
  const key=(id,s,repeat=0)=>send(id,3,repeat,s);
  const click=(id,name)=>send(id,1,app[id].index(name));
  send(0,0);send(1,0);
  const initial=app[1].copy;
  assert.equal(send(0,1,-1),0);assert.equal(send(1,1,0x7fffffff),0);
  assert.equal(key(0,"x".repeat(1023)),0);
  assert.equal(key(0,"🙂"),0);
  if(name==="counter"){
    assert.equal(click(0,"more"),1);assert.equal(app[0].copy,"1");
    key(0,"+");assert.equal(app[0].copy,"2");
    click(1,"less");assert.equal(app[1].copy,"-1");
    click(0,"clear");key(1,"Escape");
    // Cross two semispace switches, checking every result and heap size.
    for(let i=0;i<120000;++i)send(0,1,app[0].index("more"));
    assert(app[0].collections>=2);
    assert.equal(app[0].copy,"120000");assert.equal(send(0,2),0);
  }else if(name==="calculator"){
    for(const k of ["7","+","5","="])assert.equal(click(0,"key-"+k),1);
    assert.equal(app[0].copy,"12");
    for(const k of ["/","0","="])click(0,"key-"+k);
    click(0,"play");send(0,2);
  }else if(name==="fluxdrop"){
    assert.equal(click(0,"pulse"),0);
    click(0,"toggle");
    for(const name of ["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"])key(0,name);
    for(let i=0;i<8;++i)send(0,2);
    key(0,"Space");key(0,"p");assert.equal(send(0,2),0);
    assert(info.kept>0);
  }else{
    assert.equal(key(0,"界🐬"),1);
    assert.equal(key(0,"界🐬",1),1);
    assert.equal(send(0,2),1);
    assert.equal(app[0].copy,"4/A🐬B/1.25");
    assert(info.kept>0);
  }
  assert.equal(app[1].copy,initial);
  input.data().writeUInt32LE(info.calls);
  fs.writeFileSync(path.join(cwd,"input.bin"),input.data());
  run(exe,[],0,{cwd});
  const got=fs.readFileSync(path.join(cwd,"frames.bin")),want=expected.data();
  if(!got.equals(want)){
    let i=0;
    while(i<got.length && got[i]===want[i])++i;
    assert.fail(name+" native divergence at byte "+i+" expected "+want.subarray(i,i+20).toString("hex")+
      " actual "+got.subarray(i,i+20).toString("hex"));
  }
  console.log(name,info.calls,"native calls,",info.frames,"frames,",info.paints,
    "paint commands,",app[0].collections,"collections,",hash(got));
}
function errors(exe){
  const cwd=path.dirname(exe);
  for(const [key,expected] of [["fault",/fault 🐬/],["bad-node",/Unknown control ID/],
    ["stack",/call depth exceeded/],["memory",/Value arena exhausted/]]){
    const input=new Bytes();
    input.word(4);
    for(const [id,op,s] of [[0,0,""],[1,0,""],[0,4,key],[1,3,"界🐬"]])
      event(input,id,op,0,Buffer.from(s));
    fs.writeFileSync(path.join(cwd,"input.bin"),input.data());
    assert.match(run(exe,[],0,{cwd}),expected);
    const result=fs.readFileSync(path.join(cwd,"frames.bin"));
    assert(result.includes(Buffer.from("2/A🐬B/1.25")),"Other session did not advance");
  }
  console.log("Native UI exceptions contained: user failure, invalid patch, recursion, allocation");
}
module.exports={compare,errors};
