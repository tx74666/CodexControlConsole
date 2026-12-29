// Isolated desktop checks. All requests, including feedback and pairing, stay in the fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const origin = "http://127.0.0.1:17491";
const version = JSON.parse(fs.readFileSync(path.join(root, "app-manifest.json"), "utf8")).version;
const artifacts = process.env.CONSOLE_TEST_ARTIFACTS;
const map = "/api/workspace/download-map", feedback = "/api/feedback/config";

async function check(browser, locale, width) {
  const ctx = await browser.newContext({
    locale, viewport: { width, height: 900 }, serviceWorkers: "block"
  });
  const calls = [], errors = [];
  const count = name => calls.filter(x => x === name).length;
  await ctx.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    const file = url.pathname;
    if (file.startsWith("/api/")) {
      calls.push(file);
      if (file.endsWith(".js")) return route.fulfill({contentType:"application/javascript",body:""});
      const json = {version, edition:"public", entries:[], ideas:[], tasks:[], items:[], records:[], messages:[], projects:[]};
      if (file === feedback) Object.assign(json, {configured:true, adminEnabled:false, adminSetupAvailable:false});
      if (file === map) Object.assign(json, {plugins:[{id:"character-designer", name:"Character Designer", entries:[]}]});
      if (file === "/api/phone-companion/state") Object.assign(json, {enabled:false, availableInterfaces:[{name:"Fixture",address:"192.0.2.1"}]});
      return route.fulfill({json});
    }
    const name = file === "/workspace.html" ? "index.html" : file.slice(1);
    if (/^[\w.-]+\.(?:html|css|js|svg|png|ico|webmanifest|woff2?|jpg)$/.test(name) && fs.existsSync(path.join(root,name))) {
      return route.fulfill({path:path.join(root,name)});
    }
    return route.fulfill({status:404,body:""});
  });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  const el = id => page.locator("#" + id);
  const click = id => el(id).click();
  const zh = locale.startsWith("zh");
  const shot = async name => {
    if (artifacts) await page.screenshot({path:path.join(artifacts, name + "-" + locale + ".png"),animations:"disabled"});
  };
  try {
    await page.goto(origin + "/workspace.html?edition=public&consoleView=transfer");
    await el("consoleManagementOpen").waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), zh ? "zh-CN" : "en");
    assert.deepEqual(await page.locator("[data-console-view-target]").evaluateAll(nodes => nodes.map(n => n.dataset.consoleViewTarget)), ["work","document"]);
    assert.equal(await page.locator("#blenderGithubSharePanel,#consolePluginTools,#desktopTransferPanel").count(), 0);
    await click("phoneCompanionOpen");
    await page.waitForFunction(() => document.getElementById("phoneCompanionInterface").value === "192.0.2.1");
    assert.equal(await el("phoneCompanionStart").innerText(), zh ? "开启手机入口" : "Enable phone access");
    if (!zh) assert.doesNotMatch(await el("phoneCompanionDialog").innerText(), /[一-龥]/);
    await click("phoneCompanionClose");
    await click("consoleManagementOpen");
    await el("consoleManagementBack").focus();
    assert.equal(await el("consoleManagementTitle").innerText(), zh ? "工具与更新" : "Tools & Updates");
    assert.equal(count(feedback) + count(map), 0);
    assert.equal(await page.locator("#consoleCollaborationView [aria-expanded=false][data-collaboration-collapse]:visible").count(), 3);
    await shot("tools");
    await click("downloadMapCollapse");
    await page.waitForFunction(() => !document.getElementById("downloadMapPlugin").disabled);
    assert.equal(count(map), 1);
    assert.equal(count(feedback), 0);
    await click("downloadMapCollapse");
    await click("feedbackPanelCollapse");
    await page.waitForFunction(() => !document.getElementById("feedbackSubmit").disabled);
    assert.equal(count(feedback), 1);
    const draft = "草稿 draft";
    await el("feedbackDescription").fill(draft);
    await click("feedbackSubmit"); // Too short, must stay local.
    const before = await el("feedbackStatus").innerText();
    await click("languageToggle");
    assert.notEqual(await el("feedbackStatus").innerText(), before);
    assert.equal(await el("feedbackDescription").inputValue(), draft);
    assert.equal(await el("downloadMapTitle").innerText(), zh ? "Plugin Map" : "插件地图");
    await click("feedbackPanelCollapse");
    await click("consoleManagementBack");
    assert.equal(await page.evaluate(() => document.activeElement.id), "consoleManagementOpen");
    await click("consoleManagementOpen");
    await click("feedbackPanelCollapse");
    assert.equal(await el("feedbackDescription").inputValue(), draft);
    assert.equal(count(feedback), 1);
    assert.equal(count(map), 1);
    assert.deepEqual(calls.filter(k => k.includes("github-share") || k.includes("/transfer/") || (k.startsWith("/api/feedback/") && k !== feedback)), []);
    await page.goto(origin + "/workspace.html?edition=public&consoleView=collaboration");
    await el("consoleManagementTitle").waitFor();
    assert.equal(await page.locator("html").getAttribute("lang"), zh ? "en" : "zh-CN");
    assert.deepEqual(errors, []);
    console.log("PASS", locale, width, "two tabs, legacy routes, pairing, lazy tools, feedback draft, language persistence");
  } catch (error) {
    await shot("failure");
    console.error(errors);
    throw error;
  } finally { await ctx.close(); }
}

(async () => {
  const browser = await chromium.launch({channel:"msedge",headless:true,args:["--disable-background-networking"]});
  try {
    await check(browser, "zh-CN", 1152);
    await check(browser, "en-US", 820);
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
