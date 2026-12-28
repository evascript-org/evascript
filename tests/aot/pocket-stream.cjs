"use strict";
// Capture all 15 EvaPaint fields. The native receiver knows only this
// test's event framing, not the screen or the application state machine.
const {assert,fs,path,run}=require("./workspace.cjs");
const {localBuild}=require("./native-host.cjs");

class Stream {
  data=Buffer.alloc(65536);
  length=0;
  reserve(n){
    const i=this.length;
    this.length+=n;
    if(this.length>this.data.length){
      const next=Buffer.alloc(Math.max(this.length,this.data.length*2));
      this.data.copy(next);this.data=next;
    }
    return i;
  }
  words(...ns){
    for(const n of ns){const i=this.reserve(4);this.data.writeInt32LE(n,i);}
  }
  put(b){const i=this.reserve(b.length);b.copy(this.data,i);}
  text(s){this.put(Buffer.from(s+"\0"));}
  bytes(){return this.data.subarray(0,this.length);}
}

function exercise(wasm,folder,portable,scenarios){
  const module=new WebAssembly.Module(fs.readFileSync(wasm));
  const input=new Stream(),out=new Stream(),ends=[],screens={};
  const stats={starts:0,clicks:0,edits:0,restores:0,ignored:0,rejected:0,frames:0,paints:0,
    checkpoints:0,held:0,maxCheckpoint:0,heapDrops:0};
  class App {
    constructor(id){this.id=id;this.start();}
    start(){
      this.nodes=new Map();this.ids=new Map();this.events=-1;this.heap=0;
      const z=p=>{
        const end=this.mem.indexOf(0,p);
        assert(end>=p);
        const b=this.mem.subarray(p,end),s=b.toString("utf8");
        assert(b.equals(Buffer.from(s)),"Invalid callback UTF-8");
        return s;
      };
      this.api=new WebAssembly.Instance(module,{eva:{
        open:(title,w,h)=>{
          assert.deepEqual([z(title),w,h],["随手清单",320,550]);
          out.words(1,w,h);out.text(z(title));return 0;
        },
        paint:p=>{
          const v=Array.from(new Int32Array(this.mem.buffer,p,15));
          out.words(2);
          for(let i=0;i<15;++i){
            if([6,7,8,9,13].includes(i)){v[i]=z(v[i]);out.text(v[i]);}
            else out.words(v[i]);
          }
          const [index,kind,x,y,w,h,id,text,fg,bg,size,radius,flags,action,inset]=v;
          assert(x>=0 && y>=0 && w>0 && h>0 && x+w<=320 && y+h<=550,"Outside layout "+id);
          if(kind===2||kind===4)assert(w>=44 && h>=44,"Small touch target "+id);
          if(id){
            if(this.ids.has(id))assert.equal(this.ids.get(id),index);
            this.ids.set(id,index);
          }
          this.nodes.set(index,{index,kind,x,y,w,h,id,text,fg,bg,size,radius,flags,action,inset});
          ++stats.paints;return 0;
        },
        frame:(n,changes,delay,keep,copy)=>{
          assert.deepEqual([n,delay,keep,z(copy)],[++this.events,0,0,""]);
          out.words(3,n,changes,delay,keep);out.text("");++stats.frames;return 0;
        },
        write:(p,n)=>{throw Error(this.mem.toString("utf8",p,p+n));},
        stop:code=>{throw Error("App stopped "+code);}
      }}).exports;
      this.mem=Buffer.from(this.api.memory.buffer);
      this.call(0,0,"",0);
      assert.equal(this.saved,"");
    }
    get(id){assert(this.ids.has(id),id);return this.nodes.get(this.ids.get(id));}
    screen(name){screens[name]=[...this.nodes.values()];}
    call(op,index,raw,expected){
      const b=Buffer.from(raw),api=this.api,p=api["eva-input"]();
      assert(b.length<=1024);
      input.words(this.id,op,index,b.length);input.put(b);
      ++stats[["starts","clicks","edits","restores"][op]];
      const count=stats.frames,previous=this.saved;
      if(op>1)b.copy(this.mem,p);
      const rc=op===0?api.main():op===1?api["eva-click"](index):
        op===2?api["eva-edit"](index,b.length):api["eva-restore"](b.length);
      assert.equal(rc,expected,"call "+ends.length+" op "+op+" index "+index);
      assert.equal(stats.frames-count,op===0||rc===1?1:0);
      if(rc<0)++stats.rejected;
      if(rc===0 && op!==0)++stats.ignored;
      const heap=api["eva-heap"](),n=api["eva-checkpoint"]();
      assert(n>=-1 && n<=1023);
      out.words(4,this.id,rc,heap,n);
      this.saved=null;
      if(n>=0){
        assert.equal(this.mem[p+n],0);
        this.saved=this.mem.toString("utf8",p,p+n);
        assert(Buffer.from(this.saved).equals(this.mem.subarray(p,p+n)));
        out.text(this.saved);stats.maxCheckpoint=Math.max(stats.maxCheckpoint,n);
        ++stats.checkpoints;
      }else ++stats.held;
      if(op===2 || (op!==0 && rc!==1))assert.equal(this.saved,previous);
      if(this.heap>heap)++stats.heapDrops;
      this.heap=heap;
      ends.push(out.length);
    }
    click(id,expected=1){this.call(1,this.get(id).index,"",expected);}
    edit(text,expected=1){
      const before=this.get("draft").text;
      this.call(2,this.get("draft").index,text,expected);
      assert.equal(this.get("draft").text,expected===1?text:before);
    }
    restore(raw,expected=1){this.call(3,0,raw,expected);}
  }
  const extra=scenarios(new App(0),new App(1));
  const calls=input.bytes(),expected=out.bytes();
  fs.writeFileSync(path.join(folder,"calls.bin"),calls);
  fs.writeFileSync(path.join(folder,"wasm.bin"),expected);
  fs.writeFileSync(path.join(folder,"screens.json"),JSON.stringify(screens,null,2)+"\n");
  if(!portable){
    run(localBuild(folder,"eva_native","pocket-host.c"),[],0,{cwd:folder});
    const actual=fs.readFileSync(path.join(folder,"native.bin"));
    if(!expected.equals(actual)){
      let i=0;while(i<actual.length && actual[i]===expected[i])++i;
      assert.fail("Native stream differs at byte "+i+", call "+(1+ends.findIndex(end=>end>i)));
    }
  }
  return {...stats,...extra,calls:ends.length,streamBytes:expected.length,nativeCompared:!portable};
}
module.exports={exercise};
