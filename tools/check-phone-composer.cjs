const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const [bundle, out] = process.argv.slice(2);

async function run() {
  const browser = await chromium.launch({channel:"msedge",headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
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
    assert.equal(await page.locator('meta[name="apple-mobile-web-app-status-bar-style"]').getAttribute("content"), "black");
    // Exercise the notch inset as well as the zero-inset browser layout.
    const top = await page.evaluate(() => {
      document.documentElement.style.setProperty("--phone-safe-top", "44px");
      const content = document.querySelector("#phoneDialogue .dialogue-content");
      content.style.minHeight = "1800px";
      window.scrollTo(0, 320);
      const header = document.querySelector(".dialogue-top"), css = getComputedStyle(header);
      const edge = getComputedStyle(document.body, "::before");
      return {scroll:scrollY, top:header.getBoundingClientRect().top, color:css.backgroundColor,
        title:document.querySelector(".dialogue-title").getBoundingClientRect().top,
        filter:css.backdropFilter, height:edge.height, edge:edge.backgroundColor, position:edge.position};
    });
    assert.ok(top.scroll > 0 && top.top === 0 && top.title >= 44, JSON.stringify(top));
    assert.equal(top.filter, "none");
    assert.equal(top.color, "rgb(17, 23, 36)");
    assert.equal(top.edge, top.color);
    assert.equal(top.height, "44px");
    assert.equal(top.position, "fixed");
    await shot("top-after-scroll");
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.querySelector("#phoneDialogue .dialogue-content").style.removeProperty("min-height");
      document.documentElement.style.removeProperty("--phone-safe-top");
    });
    const nav = page.locator("#bottomNav");
    const go = async (name, panel) => {
      await nav.locator('[data-tab="' + name + '"]').click();
      await page.locator(panel).waitFor();
      assert.deepEqual(await nav.locator('[aria-pressed="true"]').evaluateAll(items => items.map(item => item.dataset.tab)), [name]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
      assert.ok(await nav.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1));
    };
    assert.deepEqual(await nav.locator("button").allTextContents(), ["ChatGPT","Plan","音乐","互传","更多"]);
    await input.fill("你好");
    await go("plan", "#phoneDialogue[data-view=ideas]");
    assert.equal(await page.locator(".dialogue-title").innerText(), "Plan");
    assert.equal(await page.locator(".dialogue-reply-tabs").isVisible(), false);
    assert.ok(await page.locator("#phoneDialogue .dialogue-list-view #openComputerPlan").isVisible());
    assert.equal(await page.locator("#phoneLegacyWork,#offlinePlanTools,#phoneIncubator").count(),0);
    assert.doesNotMatch(await page.locator("#phoneDialogue").textContent(), /思维导图|任务工作区|电脑讨论|电脑会话|工作记录|Work Agents/);
    await shot("offline-plan");
    await go("music", "#musicPanel");
    await page.locator("#musicTierTabs button").first().waitFor();
    await shot("offline-music");
    await go("transfer", "#transferPanel");
    await go("more", "#morePanel");
    assert.equal(await page.locator("#morePanel #openComputerPlan, #morePanel #phoneLegacyWork").count(), 0);
    await shot("offline-more");
    await page.locator("#openMaterials").click();
    await page.locator("#materialsPanel").waitFor();
    assert.ok(await page.locator("#materialsPanel .saved-plans summary").first().isVisible());
    assert.ok(await page.evaluate(() => Number(getComputedStyle(document.getElementById("readerScreen")).zIndex) >
      Number(getComputedStyle(document.getElementById("bottomNav")).zIndex)), "Full-screen reader must cover the inactive bar");
    await go("api", "#phoneDialogue[data-view=chat]");
    assert.equal(await input.inputValue(), "你好");
    assert.ok(await page.evaluate(() => document.querySelector(".dialogue-composer-shell").getBoundingClientRect().bottom <= document.querySelector("#bottomNav").getBoundingClientRect().top));
    await go("plan", "#phoneDialogue[data-view=ideas]");
    await page.locator(".dialogue-plan-new").click();
    await page.locator(".dialogue-input-tools").getByText("只保存").waitFor();
    assert.equal(await input.inputValue(), "你好");
    await page.locator(".dialogue-plus").click();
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
    assert.deepEqual(errors, []);
    console.log("PASS offline five tabs, phone composer, tools, dictation, cancellation, drafts, narrow viewport");
  } finally { await browser.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
