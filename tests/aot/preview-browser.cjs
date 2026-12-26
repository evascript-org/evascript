"use strict";
// Optional local test. Use one default Playwright headless-shell process,
// separate contexts, no user profiles and no network routes.
const {chromium}=require(process.env.EVA_PREVIEW_PLAYWRIGHT || "playwright");
const {assert,run,path,fs,hash}=require("./workspace.cjs");
const {pathToFileURL}=require("node:url");
const {native}=require("./scene-host.cjs");
const dir=path.resolve(process.argv[2]||"bin/check");
const url=pathToFileURL(path.join(dir,"Appointments.html")).href;
const exe=path.join(dir,"Appointments.exe");
async function exercise(browser,way) {
  const context=await browser.newContext({viewport:{width:920,height:720},offline:true});
  const page=await context.newPage();
  page.setDefaultTimeout(7000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push("unexpected network")});
  const copy=async()=>page.evaluate(()=>{
    const clipboardData=new DataTransfer();
    dispatchEvent(new ClipboardEvent("copy",{clipboardData}));
    const {events,changes}=document.getElementById("app").dataset;
    return {events:+events,count:+changes,copy:clipboardData.getData("text/plain")};
  });
  try {
    await page.goto(url);
    await page.locator('[data-control="actions.book"]').waitFor({state:"visible"});
    const ids=["actions.book","tools.retry","actions.move","notice.late","actions.cancel","notice.early","actions.cancel"];
    const keys=["1","r","2","Left","3","Right","3"];
    const records=[await copy()];
    for(let i=0;i<ids.length;i++){
      if(way==="click")await page.locator('[data-control="'+ids[i]+'"]').click();
      else await page.keyboard.press(keys[i]==="Left"?"ArrowLeft":keys[i]==="Right"?"ArrowRight":keys[i]);
      records.push(await copy());
    }
    assert.deepEqual(records,native(run(exe,["--inspect",...keys])));
    assert.deepEqual(errors,[]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").getAttribute("data-control"),"actions.book");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").getAttribute("data-control"),"actions.move");
    assert.equal(JSON.parse((await copy()).copy).events,1);
    console.log("Headless Shell",way,records.length,"frames match the native application");
    return records;
  } finally {await context.close()}
}
async function main(){
  const browser=await chromium.launch();
  try {
    const rows=await exercise(browser,"click");
    assert.deepEqual(rows,await exercise(browser,"keyboard"));
    if(process.argv[3]==="--collect")fs.writeFileSync(path.join(dir,"browser-samples.json"),
      JSON.stringify({image:hash(fs.readFileSync(path.join(dir,"Appointments.html"))),rows}),{flag:"wx"});
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
