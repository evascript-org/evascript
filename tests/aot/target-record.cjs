"use strict";
// Assemble a local observation file only after the three actual host tests.
// This script accepts synthetic appointment inputs only.
const {path,read,fs,hash,assert}=require("./workspace.cjs");
const dir=path.resolve(process.argv[2]);
const text=f=>read(path.join(dir,f)).trim();
const data=f=>JSON.parse(text(f));
const raw=data("target-samples.json"), web=data("browser-samples.json");
const result={schema:"evascript.target-tests/v1",lock:raw.lock,runs:[]};
function add(entry,target,values) {
  const line=text("target-builds.txt").split("\n").find(l=>l.startsWith(target+" "+entry+" "));
  result.runs.push([entry,target,line.split(" ")[3],values]);
}
function http(file,linux) {
  return text(file).split(/\r?\n/).map(line=>{
    const [body,a,b]=line.split("|");
    return [body,Number(linux?b:a),JSON.parse(linux?a:b)];
  });
}
function ui(values){
  return values.map(({events,count,copy})=>[events,count,JSON.parse(copy)]);
}
assert.equal(web.image,hash(fs.readFileSync(path.join(dir,"Appointments.html"))));
add("quote.eva","windows",raw.logic);
add("quote.eva","linux",data("linux-quote.txt"));
add("quote.eva","wasm",raw.wasm);
add("main.eva","windows",http("target-http.txt",false));
add("main.eva","linux",http("linux-http.txt",true));
add("preview.eva","windows",ui(raw.ui));
add("preview.eva","wasm",ui(raw.webUI));
add("preview.eva","web",ui(web.rows));
assert.equal(result.runs.at(-1)[2],web.image);
fs.writeFileSync(path.join(dir,"targets.tests.json"),JSON.stringify(result)+"\n",{flag:"wx"});
console.log(result.runs.map(([entry,target,,xs])=>[entry,target,xs.length]));
