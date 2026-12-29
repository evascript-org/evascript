"use strict";
// Use one standalone Playwright headless shell and two offline contexts.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const out = process.env.FLUX_OUT ? path.resolve(process.env.FLUX_OUT) : path.resolve(__dirname, "../../bin/v3.6.0-preview.1");
async function check(browser, width, height) {
  const context = await browser.newContext({ viewport:{width,height}, offline:true });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", err=>errors.push(err.message));
    const ui = id => page.locator('[data-control="'+id+'"]');
    const text = id => ui(id).textContent();
    const background = id => ui(id).evaluate(node=>getComputedStyle(node).backgroundColor);
    await page.goto(pathToFileURL(path.join(out,"FluxDrop.html")).href);
    await ui("score").waitFor({timeout:10000});
    assert.equal(await text("score"), "0");
    const start = await text("phase");
    const bottom = await ui("toggle").boundingBox();
    assert(bottom.x+bottom.width <= width+1 && bottom.y+bottom.height <= height+1);
    for(const control of ["brand","tip","engine"]) {
      const rect = await ui(control).boundingBox();
      assert(rect.x>=-1 && rect.y>=-1 && rect.x+rect.width<=width+1 && rect.y+rect.height<=height+1,
             control+" must fit inside the viewport");
    }
    if (process.env.FLUX_NATIVE_WASM || !process.env.FLUX_OUT) {
      const bounds = await page.locator("#app").boundingBox();
      assert(bounds.x>=-1 && bounds.y>=-1 && bounds.x+bounds.width<=width+1 && bounds.y+bounds.height<=height+1);
      if(width<600) await page.screenshot({path:path.join(out,"FluxDrop-mobile.png")});
    }
    if (width>600) await page.screenshot({path:path.join(out,"FluxDrop-web.png")});
    if (width>600) await page.keyboard.press("Space");
    else await ui("drop").click();
    assert.equal(await text("lines"), "1");
    assert.equal(await text("score"), "128");
    assert.equal(await text("charge"), "1 / 3");
    const playing = await text("phase");
    assert.notEqual(playing,start);
    await ui("store").click();
    assert(await ui("store").isDisabled());
    const first = await background("b3-0");
    for(let n=0;n<6;n++) {
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(155);
    }
    assert.notEqual(first,await background("b3-0"),"gravity must keep running while moving");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("p");
    const paused = await text("phase");
    assert.notEqual(paused,playing);
    const n = await page.locator("#app").getAttribute("data-events");
    await page.waitForTimeout(820);
    assert.equal(await page.locator("#app").getAttribute("data-events"),n);
    await page.keyboard.press("Enter");
    await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
    assert.equal(await text("phase"), paused);
    await ui("toggle").click();
    for(let i=0;i<25 && !(await ui("drop").isDisabled());i++) await page.keyboard.press("Space");
    assert(await ui("drop").isDisabled(),"top-out must stop play");
    await ui("toggle").click();
    assert.equal(await text("score"),"0");
    assert(Number(await text("best"))>=128);
    await ui("reset").click();
    assert.equal(await text("phase"),start);
    assert(!(await page.locator("#error").isVisible()));
    assert.deepEqual(errors,[]);
    console.log(width+"x"+height,"offline gameplay passed");
  } finally { await context.close(); }
}
async function calculator(browser) {
  const context=await browser.newContext({viewport:{width:1120,height:850},offline:true});
  try {
    const page=await context.newPage(), errors=[];
    page.on("pageerror",err=>errors.push(err.message));
    const ui=id=>page.locator('[data-control="'+id+'"]');
    await page.goto(pathToFileURL(path.join(out,"EvaCalc.html")).href);
    await ui("result").waitFor({timeout:10000});
    for(const key of ["2","0","0","+","1","0","%","Enter"])await page.keyboard.press(key);
    assert.equal(await ui("result").textContent(),"220");
    assert(await page.locator(".changed").count()>0);
    await ui("mark").click();
    assert.equal(await page.locator(".changed").count(),0);
    await ui("mark").click();
    await ui("arch").click();
    assert.match(await ui("line3").textContent(),/220/);
    assert.deepEqual(errors,[]);
    console.log("Calculator, update marks and architecture passed");
  } finally {await context.close()}
}
(async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    await check(browser,1080,850);
    await check(browser,390,844);
    if(process.env.EVA_TEST_CALCULATOR) await calculator(browser);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
