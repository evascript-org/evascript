"use strict";
// Node 22+, no npm dependencies. A fixed wire fixture and independently
// assembled checkpoints check semantics as well as backend agreement.
const {crc32}=require("node:zlib");
const {assert,fs,path,run,root,compiler,area,hash}=require("./workspace.cjs");
const {exercise}=require("./pocket-stream.cjs");

function wireBody(body){
  const crc=Buffer.alloc(4);
  crc.writeUInt32LE(crc32(Buffer.from(body)));
  return "P1:"+crc.toString("base64")+"\n"+body;
}
function wire(...lines){return lines.length?wireBody(lines.join("\n")):"";}
function scenarios(a,b){
  const milk="买牛奶🥛",other="delete1",changed="买牛奶和面包🥖";
  const special='  [:restore "x"] \\ | {} 🧑‍🍳 e\u0301\t ';
  const disabled=n=>!!(n.flags&8);
  const active=n=>!(n.flags&24);
  function add(app,s){app.edit(s);app.click("add");assert.equal(app.get("draft").text,"");}
  const entry=a.get("draft");
  assert.equal(entry.kind,4);assert.equal(entry.action,"写下一件小事");
  assert.equal(entry.text,"");assert(disabled(a.get("add")));
  assert.equal([...a.nodes.values()].filter(n=>n.kind===4).length,1);
  for(let i=1;i<=5;++i)for(const id of ["task","check","delete"])assert(!active(a.get(id+i)));
  a.screen("empty");
  a.click("add",0);a.click("delete1",0);a.click("undo",0);
  a.call(2,-1,"skip",0);a.call(2,a.get("add").index,"skip",0);
  a.edit("  \t　");assert(disabled(a.get("add")));a.click("add",0);
  a.edit("");a.edit(milk);a.screen("typing");
  a.start();assert.equal(a.get("draft").text,"");
  add(a,milk);add(a,other);a.click("check1");
  const pair="P1:Iix/cQ==\n1买牛奶🥛\n0delete1";
  assert.equal(a.saved,pair);
  assert.equal(a.get("summary").text,"已完成 1 / 2");
  a.click("check1");assert.equal(a.saved,wire("0"+milk,"0"+other));
  a.click("check1");assert.equal(a.saved,pair);
  a.edit("只存在这里");
  b.restore(pair);assert.equal(b.saved,pair);
  assert.equal(b.get("draft").text,"");assert.equal(b.get("task2").text,other);
  b.screen("restored");
  b.click("task1");b.click("delete1",0);b.click("check2",0);
  assert.equal(b.get("draft").text,milk);b.edit(changed);b.screen("editing");b.click("add");
  assert.equal(b.saved,wire("1"+changed,"0"+other));
  b.click("task1");b.edit("");b.click("add",0);b.click("cancel");
  assert.equal(b.get("task1").text,changed);assert.equal(a.get("draft").text,"只存在这里");
  b.click("delete1");assert.equal(b.get("task1").text,other);b.screen("deleted");
  b.click("undo");b.click("undo",0);assert.equal(b.saved,wire("1"+changed,"0"+other));
  a.click("cancel");a.click("delete1");a.click("delete1");assert.equal(a.saved,"");
  a.start();a.click("undo",0);add(a,special);
  assert.equal(a.saved,wire("0"+special));a.click("task1");assert.equal(a.get("draft").text,special);
  a.click("cancel");a.click("delete1");
  for(const s of ["取快递","带上钥匙","跑步 20 分钟","寄明信片","给花浇水"])add(a,s);
  a.click("check2");a.click("check4");
  for(let i=1;i<=5;++i)for(const id of ["task","check","delete"])assert(active(a.get(id+i)));
  const targets=[...a.nodes.values()].filter(n=>n.kind===2||n.kind===4);
  for(const p of targets)for(const q of targets)if(p.index<q.index){
    assert(p.x+p.w<=q.x||q.x+q.w<=p.x||p.y+p.h<=q.y||q.y+q.h<=p.y,p.id+" overlaps "+q.id);
  }
  const full=a.saved;
  assert.equal(a.get("status").text,"已满 5 项，点文字可修改");
  a.screen("full");a.edit("第六项");a.click("add",0);
  assert.equal(a.saved,full);assert.match(a.get("status").text,/已满/);
  a.click("delete3");a.click("add");assert.equal(a.get("task5").text,"第六项");
  a.click("undo",0);assert.equal(a.get("summary").text,"已完成 2 / 5");

  a.start();a.edit("中".repeat(341));assert.match(a.get("status").text,/空间不足/);
  a.click("add",0);assert.equal(a.saved,"");a.screen("limit");
  const exact="a".repeat(1006)+"🌏";
  add(a,exact);assert.equal(Buffer.byteLength(a.saved),1023);
  assert.equal(a.get("status").text,"空间已满，请缩短或删除");
  assert.equal(a.saved,wire("0"+exact));
  a.click("check1");assert.equal(a.saved,wire("1"+exact));
  b.start();b.restore(a.saved);b.click("task1");assert.equal(b.get("draft").text,exact);
  b.edit(exact+"a");b.click("add",0);b.click("cancel");assert.equal(b.saved,a.saved);
  b.click("task1");b.edit("x");b.click("add");assert.equal(b.saved,wire("1x"));
  for(const bad of ["a\nb","a\rb","a\0b","x".repeat(1024),Buffer.from([0xed,0xa0,0x80]),
      Buffer.from([0xf0,0x9f]),Buffer.from([0xc0,0xaf]),Buffer.from([0xf4,0x90,0x80,0x80])]){
    b.edit(bad,-1);
    if(bad!=="a\nb" && bad!=="a\rb")b.restore(bad,-1);
  }
  const broken=[pair.replace("P1","P2"),pair.slice(0,-1),pair+"\n",pair.replace("1买","0买"),
    "","P1:","{}",wire(""),wire("0"),wire("2X"),wire("1　 "),wire("0a\rb"),wire("0A","0B","0C","0D","0E","0F")];
  for(const bad of broken){
    b.restore(bad);
    assert.equal(b.saved,wire("1x"));assert.match(b.get("status").text,/存档异常/);
  }
  b.start();b.restore(broken[0]);assert.equal(b.saved,null);b.screen("corrupt");
  b.edit("草稿");assert.equal(b.saved,null);assert.match(b.get("status").text,/替换异常存档/);
  b.click("cancel");assert.match(b.get("status").text,/存档异常/);
  b.edit("草稿");b.restore(pair,0);b.click("add");
  assert.equal(b.saved,wire("0草稿"));b.restore(pair);assert.equal(b.saved,pair);
  assert.equal(a.saved,wire("1"+exact));

  // Keep both a committed item and a pending undo alive across a collection.
  const longEdits=640;
  b.click("delete1");
  for(let i=0;i<longEdits;++i){
    b.edit("测".repeat(330)+i);
    assert.equal(b.saved,wire("0"+other));
  }
  b.click("cancel");b.click("undo");assert.equal(b.saved,pair);

  // Alternate sessions, including recreating one while the other holds a draft.
  const rounds=320;
  a.start();b.start();
  for(let i=0;i<rounds;++i){
    const s="到站 "+i+" · 🚲",t="第 "+i+" 次";
    a.edit(s);b.edit(t);a.click("add");b.click("add");a.click("check1");
    assert.equal(a.saved,wire("1"+s));assert.equal(b.saved,wire("0"+t));
    if(i%64===0){
      const snapshot=b.saved;
      a.edit("未提交");b.start();b.restore(snapshot);
      assert.equal(a.get("draft").text,"未提交");a.click("cancel");
    }
    b.click("delete1");b.click("undo");assert.equal(b.saved,wire("0"+t));
    a.click("delete1");b.click("delete1");assert.equal(a.saved,"");assert.equal(b.saved,"");
  }
  return {rounds,longEdits,brokenRecords:broken.length,maxEdit:1023};
}

const idx=process.argv.indexOf("--out"),portable=process.argv.includes("--portable");
const temp=idx<0?area("pocket"):null;
if(!temp)assert(process.argv[idx+1],"--out needs a new directory");
const folder=temp?temp.dir:path.resolve(process.argv[idx+1]);
if(!temp)fs.mkdirSync(folder);
const file=(...p)=>path.join(folder,...p);
const win=process.platform==="win32";
try{
  const entry="examples/pocket/page.eva",model=file(win?"model.exe":"model.elf"),wasm=file("page.wasm");
  const eva=args=>run(compiler,args);
  eva(["build",...(win?[]:["--linux"]),"tests/aot/pocket.eva","-o",model]);
  const pure=JSON.parse(run(model,[],0,{cwd:folder}));
  assert(pure.passed && pure.count>=31);
  assert(JSON.parse(eva(["check","--android","--json",entry])).ok);
  eva(["build","--android",entry,"-o",file("generated")]);
  eva(["build","--wasm",entry,"-o",wasm]);
  const stats=exercise(wasm,file("generated"),portable,scenarios);
  const inputs=[entry,"examples/pocket/model.eva","evaui/ui.eva","tests/aot/pocket.eva","tests/aot/workspace.cjs",
    "tests/aot/pocket.cjs","tests/aot/pocket-host.c","tests/aot/pocket-stream.cjs","tests/aot/native-host.cjs"];
  const outputs=["page.wasm","generated/eva_native.c","generated/eva_native.h","generated/calls.bin",
    "generated/wasm.bin","generated/screens.json",...(portable?[]:["generated/native.bin"])];
  const digest=p=>hash(fs.readFileSync(p));
  const report={passed:true,compiler:eva(["--version"]).trim(),sha256:digest(compiler),pure,stats,
    inputs:Object.fromEntries(inputs.map(p=>[p,digest(path.join(root,p))])),
    outputs:Object.fromEntries(outputs.map(p=>[p,digest(file(p))]))};
  fs.writeFileSync(file("report.json"),JSON.stringify(report,null,2)+"\n");
  console.log(JSON.stringify({pure,stats}));
}finally{if(temp)temp.clean();}
