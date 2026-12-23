const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const [bundle, out] = process.argv.slice(2);

async function run() {
  const browser = await chromium.launch({channel:"msedge",headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => console.error(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url()), name = url.pathname.slice(1) || "index.html";
      if (url.origin !== "http://localhost" || !/^(vendor\/)?[\w.-]+$/.test(name)) return route.abort();
      return route.fulfill({path:path.join(bundle,name)});
    });
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        start() { window.rec = this; }
        abort() { this.stopped = true; }
        stop() { this.onresult({results:[{isFinal:true,0:{transcript:"测试语音"}}]}); }
      };
    });
    await page.goto("http://localhost/");
    const input = page.locator(".dialogue-compose-actions textarea");
    const shot = async name => page.screenshot({path:path.join(out,"phone-"+name+".png")});
    await shot("first");
    await input.waitFor();
    await input.fill("你好");
    const box = page.locator(".dialogue-composer-shell"), send = page.locator(".dialogue-send");
    const short = (await box.boundingBox()).height;
    await shot("line");
    assert.ok(short < 70, short);
    await input.fill("这段话应该自然换行".repeat(5));
    assert.ok((await box.boundingBox()).height > short);
    await shot("multi");
    await input.fill("你好");
    assert.equal((await box.boundingBox()).height,short);
    await page.locator(".dialogue-plus").click();
    await shot("plus");
    await page.locator(".dialogue-input-tools").getByText("添加图片").waitFor();
    await page.locator(".dialogue-mic").click();
    await page.locator(".dialogue-speech").getByText("中文").click();
    assert.ok(await send.isDisabled());
    await page.evaluate(() => rec.onresult({results:[{isFinal:true,0:{transcript:"测试"}}]}));
    assert.equal(await input.inputValue(),"你好测试");
    await page.locator(".dialogue-mic").click();
    await page.locator(".dialogue-speech").getByText("English").click();
    await page.locator(".dialogue-speech").getByLabel("取消听写").click();
    await page.evaluate(() => rec.onresult({results:[{isFinal:true,0:{transcript:"late"}}]}));
    assert.equal(await input.inputValue(),"你好测试");
    await page.reload();
    await page.waitForFunction(() => document.querySelector(".dialogue-compose-actions textarea")?.value === "你好测试");
    await page.setViewportSize({width:320,height:475});
    await input.fill("中文\n".repeat(30));
    assert.ok(await input.evaluate(node => node.clientHeight < node.scrollHeight));
    await shot("narrow");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    await page.evaluate(() => {
      const root = document.createElement("section");
      document.body.replaceChildren(root);
      window.sent = [];
      const session = {id:"test",recordId:"record",revision:1,draft:{text:"",attachmentIds:[]},isCurrent:true};
      const panel = window.CodexMobileDialogue.create(root, {
        storageKey:"connected-fixture",
        endpoint: async (action, payload) => {
          if (action === "mobile/dialogue/send") window.sent.push(payload.text);
          return {session,detail:{messages:[],jobs:[],attachments:[]},preferences:{requestedProfile:"high"}};
        }
      });
      panel.setActive(true);
    });
    await input.fill("草稿");
    await page.locator(".dialogue-mic").click();
    await page.locator(".dialogue-speech").getByText("中文").click();
    await page.locator(".dialogue-speech").getByLabel("停止并转为草稿").click();
    assert.equal(await input.inputValue(),"草稿测试语音");
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    await page.locator(".dialogue-mic").click();
    await page.locator(".dialogue-speech").getByText("中文").click();
    await shot("speech");
    await page.locator(".dialogue-speech").getByLabel("转写并发送").click();
    await page.waitForFunction(()=>sent.length === 1);
    assert.deepEqual(await page.evaluate(()=>sent),["草稿测试语音测试语音"]);
    console.log("PASS phone composer, tools, dictation, cancellation, drafts, narrow viewport");
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
