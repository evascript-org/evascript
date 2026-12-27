"use strict";
const {area,assert,fs,run,compiler,viewer,hash,read,path}=require("./workspace.cjs");
const {host,native,replay}=require("./scene-host.cjs");
const {reset,project,file,src,write,view,clean}=area("components");
const keys=["1","r","2","Left","3","Right","3"];
function checkViewport(html) {
  // A previously wider scene must not enlarge the layout viewport on shrink.
  // Only its root is viewport-relative. Controls keep local scene coordinates.
  const css=html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const scene=css.match(/#app\s*\{([^}]*)\}/)[1];
  const controls=css.match(/#app\s*>\s*\*\s*\{([^}]*)\}/)[1];
  assert.match(scene,/\bposition:\s*fixed\b/);
  assert.match(scene,/\bleft:\s*50%/);
  assert.match(scene,/\btop:\s*50%/);
  assert.match(controls,/\bposition:\s*absolute\b/);
  const viewport=html.match(/<meta name="viewport" content="([^"]+)"/)[1];
  assert.match(viewport,/\bwidth=device-width\b/);
  assert.doesNotMatch(viewport,/\b(?:user-scalable|minimum-scale|maximum-scale)\s*=/i);
  assert.match(scene,/\btouch-action:\s*manipulation\b/);
}
function checkFrame(frame,row) {
  assert.deepEqual(JSON.parse(frame.copy),row.observation);
  assert.deepEqual(frame.tree,row.tree.map(n=>n.with(2,null)));
  assert.equal(frame.tree.find(n=>n[12]&256)?.[0]??null,row.focus);
}
function visit(graph,bytes){
  const h=host(bytes), rows=graph.records;
  const start=rows.findIndex(r=>r.observation.reply==="ready"&&!r.focus);
  assert(start>=0);
  const paths=new Map([[start,[]]]);
  let edges=0;
  for(const [id,steps] of paths){
    for(const [i,next,dirty] of rows[id].edges){
      let frame=h.start();
      for(const n of steps)frame=h.click(n);
      checkFrame(frame,rows[id]);
      frame=h.click(i);
      checkFrame(frame,rows[next]);
      assert.deepEqual(frame.dirty,dirty);
      const a=rows[id].observation,b=rows[next].observation;
      if(b.reply==="fee-required"){
        assert.equal(a.minutes,719);
        assert.deepEqual({...b,reply:a.reply},a);
      }
      if(b.reply==="closed"){
        assert.equal(a.minutes,720);
        assert.equal(b.status,"cancelled");
        assert.equal(b[a.slot],1);
      }
      if(!paths.has(next))paths.set(next,[...steps,i]);
      edges++;
    }
  }
  assert.equal(paths.size,rows.length);
  assert.equal(edges,graph.metrics[1][1]);
  return [paths.size,edges];
}
function verify(){
  reset();
  const out=file("components.json");
  run(compiler,["run","--tools","tools/component-log.eva","--",out]);
  assert.equal(read(out),read(src("components.json")));
  const doc=JSON.parse(read(out));
  const results=view("components","--case",0,"--step","actions.cancel");
  assert.equal(results.state,1);
  assert.equal(results.interaction.control,"actions.cancel");
  assert.equal(results.interaction.event,"cancel");
  assert.equal(results.interaction.before[1][1],0);
  assert.equal(results.interaction.after[1][1],1);
  assert(results.interaction.redrawn.includes("slot.B.remaining"));
  const fail=view("components","--case",1,"--step","actions.cancel","--page","dirty");
  assert.deepEqual(fail.interaction.before,fail.interaction.after);
  assert(!fail.interaction.redrawn.includes("slot.B.remaining"));
  assert.equal(results.authority,false);
  const flags=["--folder",project,"--graph","components"];
  assert.match(run(viewer,[...flags,"--window-test"]),/workbench window passed/);
  run(viewer,[...flags,"--case",2,"--step","actions.cancel","--dump"],2);
  const win=file("booking.exe"), wasm=file("booking.wasm"), web=file("booking.html");
  for(const [target,bin] of [["windows",win],["wasm",wasm],["web",web]])
    run(compiler,["build","--"+target,src("preview.eva"),"-o",bin]);
  const bytes=fs.readFileSync(wasm);
  const html=read(web);
  checkViewport(html);
  assert.deepEqual(bytes,Buffer.from(html.match(/atob\("([^"]+)"\)/)[1],"base64"));
  assert(!/winsqlite3\.dll|winhttp\.dll|ws2_32\.dll/i.test(fs.readFileSync(win).toString("latin1")));
  const [states,edges]=visit(doc.body,bytes);
  const evts=replay(bytes,keys);
  assert.deepEqual(native(run(win,["--inspect",...keys])),evts);
  assert.deepEqual(native(run(win,["--window-test",49,82,50,37,51,39,51])),evts);
  const tab=["Tab","Enter","Tab","Enter","Shift+Tab","Tab","Space"];
  assert.deepEqual(native(run(win,["--inspect",...tab])),replay(bytes,tab));
  const calc=file("calc.exe");
  run(compiler,["build","examples/calculator/eva06.eva","-o",calc]);
  const split=run(calc,["--draw","2"]).trim().split(/events=0.*\r?\n/);
  assert.match(split[0],/draw=key-2/);assert.match(split[1],/draw=result/);
  assert.doesNotMatch(split[1],/draw=key-|draw=brand|draw=version/);
  assert.match(split[1],/copy=2/);
  const path0="components.json";
  for(const alter of [
    o=>o.records[0].tree[2][9]="#nope",
    o=>o.records[0].tree[1][2]=1,
    o=>o.records[0].edges[0][1]=999,
    o=>o.records[0].edges[0][2]=[-1],
    o=>o.records[0].edges.push(o.records[0].edges[0])
  ]){
    const copy=structuredClone(doc);
    alter(copy.body);
    copy.digest=hash(JSON.stringify(copy.body));
    write(path0,copy);
    assert.equal(view("components").state,2);
  }
  write(path0,doc);
  write("page.eva",read(src("page.eva"))+"; pending edit\n");
  assert.equal(view("components").state,3);
  const sample=file("bad.eva");
  const program='(import "std/ui/preview" :as p) (import "std/ui" :as ui)\n';
  fs.writeFileSync(sample,program+'(print "not allowed")');
  assert.match(run(compiler,["run",sample],1),/explicit --tools/);
  for(const [body,expected] of [
    ['(ui/row [0 0] 0 [(ui/button "a" "A" "a") (ui/button "a" "B" "b")])',/Duplicate control ID/],
    ['(ui/limit (ui/button "a" "A" "a") 200 30 0 0)',/unsatisfied layout/],
    ['(do (read-text "never") (ui/button "a" "A" "a"))',/disabled during a UI preview/]
  ]){
    fs.writeFileSync(sample,program+'(fn v [s] {:width 120 :height 90 :body '+body+'})\n'+
      '(p/replay (ui/application "v1" {} v (lambda [s a] s) (lambda [s] {})) [])');
    assert.match(run(compiler,["run","--tools",sample],1),expected);
  }
  console.log("EvaUI passed",states,"states",edges,"transitions, Win32 + WASM, actual clipped calculator draws");
}
try{verify()}finally{clean()}
