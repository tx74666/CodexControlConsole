// Serve desktop assets on an isolated loopback handler with disposable workflow storage.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const assets = path.resolve(process.argv[2] || root);
const server = spawn(process.env.CONSOLE_TEST_PYTHON || "python", ["-B", "-u", "-c", String.raw`
import runpy, sys, threading
from pathlib import Path
check = runpy.run_path("tools/check-workflow-desktop.py")["DesktopWorkflowChecks"]
check.setUpClass()
try:
    desktop = check.desktop
    desktop.APP_DIR = Path(sys.argv[1])
    desktop.ConsoleHandler.log_message = lambda *args: None
    with desktop.ConsoleHTTPServer(("127.0.0.1", 0), desktop.ConsoleHandler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        print("ORIGIN http://127.0.0.1:" + str(server.server_port))
        sys.stdin.readline()
        server.shutdown()
    with check.imported_workflow._db() as db:
        for table in ("jobs", "idea_dispatches"):
            assert db.execute("SELECT count(*) FROM " + table).fetchone()[0] == 0
finally:
    check.tearDownClass()
`, assets], { cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
const origin = new Promise((resolve, reject) => {
  createInterface({input: server.stdout}).on("line", value => {
    if (value.startsWith("ORIGIN ")) resolve(value.slice(7));
  });
  server.once("exit", () => reject(Error("Fixture closed")));
});
server.on("exit", code => { if (code) process.exitCode = 1; });
async function checkPlanNavigation(page, url) {
  const pairing = url + "/api/phone-companion/state";
  const mockState = route => route.fulfill({json:{
    enabled:false, availableInterfaces:[{name:"Fixture", address:"192.0.2.23"}]
  }});
  await page.route(pairing, mockState);
  try {
    const more = page.locator(".work-view-more summary");
    await more.press("Enter");
    await page.locator('[data-work-view="workflow"]').press("Escape");
    assert.ok(await page.locator(".work-view-more:not([open]) summary:focus").count());
    await page.locator("#consoleWorkTab").focus();
    for (const [key, view] of [["ArrowLeft", "document"], ["ArrowRight", "work"], ["ArrowRight", "document"]]) {
      await page.keyboard.press(key);
      assert.equal(await page.locator('[data-console-view-target][aria-selected="true"]:focus').getAttribute("data-console-view-target"), view);
      assert.equal(await page.locator("[data-console-view]:visible").getAttribute("data-console-view"), view);
    }
    assert.equal(await page.locator("[data-console-view-target]").count(), 2);
    assert.equal(await page.locator("#desktopTransferPanel").count(), 0);
    await page.locator("#phoneCompanionOpen").click();
    await page.locator("#phoneCompanionDialog[open]").waitFor();
    await page.waitForFunction(() => document.getElementById("phoneCompanionInterface").value === "192.0.2.23");
    await page.keyboard.press("Escape");
    await page.locator("#phoneCompanionDialog").waitFor({state:"hidden"});
    await page.locator("#consoleManagementOpen").click();
    await page.locator("#consoleManagementBack:focus").waitFor();
    assert.ok(await page.locator("#consoleDocumentMain").isHidden());
    assert.ok(await page.locator("#githubDownloadsPanel").isVisible());
    await page.locator("#consoleManagementBack").click();
    await page.locator("#consoleManagementOpen:focus").waitFor();
    await page.locator("#consoleWorkTab").click();
    await page.locator("#planText").waitFor();
  } finally {
    await page.unroute(pairing, mockState);
  }
  console.log("PASS Plan menu focus, tab wraparound, Devices pairing dialog with simulated status, settings and back, return to Plan");
}
async function checkPhoneSave(browser, url) {
  const page = await browser.newPage({viewport: {width: 375, height: 812}});
  const attempts = [];
  await page.route("**/*", async route => {
    const req = route.request(), target = new URL(req.url());
    if (target.origin !== url) return route.abort();
    if (target.pathname === "/plan-test") return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: '<html lang="zh-CN"><meta name="referrer" content="no-referrer"><body><div id="phonePlanInbox"></div>' +
        '<script src="/console-ai-voice.js"></script><script src="/plan-inbox.js"></script></body></html>'
    });
    if (["/console-ai-voice.js", "/plan-inbox.js"].includes(target.pathname)) return route.continue();
    if (target.pathname === "/api/phone/workflow/mobile/ideas") return route.fulfill({json:{ideas:[]}});
    if (target.pathname !== "/api/phone/workflow/plan/capture") return route.abort();
    const headers = await req.allHeaders();
    attempts.push([headers.origin, headers["x-codex-phone"]]);
    if (attempts.length === 1) return route.fulfill({status:403, json:{error:"denied"}});
    if (attempts.length === 2) return route.fulfill({status:429, json:{error:"busy"}});
    return route.abort();
  });
  try {
    await page.goto(url + "/plan-test");
    await page.evaluate(() => {
      const original = window.fetch.bind(window);
      window.payloads = [];
      window.fetch = (path, options) => {
        if (options.body instanceof FormData) window.payloads.push({
          id:options.body.get("requestId"), text:options.body.get("text"),
          names:options.body.getAll("files").map(file => file.name)
        });
        return original(path, options);
      };
      window.inbox = window.ConsolePlan.create(document.getElementById("phonePlanInbox"), null, {phone:true});
      window.inbox.setActive(true, true);
    });
    const save = page.locator("#planSave"), field = page.locator("#planText");
    await field.fill("手机想法");
    await page.locator("#planFiles").setInputFiles(["clipboard", "Screenshot.HEIC"].map(
      name => ({name, mimeType:"image/png", buffer:Buffer.from("test image")})));
    for (const expected of ["拒绝","正忙","连接中断"]) {
      await save.click();
      await page.waitForFunction(message => document.getElementById("planError").textContent.includes(message), expected);
      assert.equal(await save.textContent(), "重试保存");
      assert.equal(await field.inputValue(), "手机想法");
      assert.equal(await page.locator("#planPreviews img").count(), 2);
      await field.dispatchEvent("input");
    }
    const payloads = await page.evaluate(() => window.payloads);
    assert.equal(attempts.length, 3);
    assert.ok(attempts.every(([origin, flag]) => origin === url && flag === "1"));
    assert.ok(payloads[0].id);
    assert.deepEqual(payloads[0].names, ["clipboard.png", "Screenshot.png"]);
    assert.deepEqual(payloads, Array(3).fill(payloads[0]));
    await field.fill("新内容");
    await save.click();
    await page.waitForFunction(() => !document.getElementById("planSave").disabled);
    assert.notEqual(await page.evaluate(() => window.payloads.at(-1).id), payloads[0].id);
    await page.evaluate(() => window.inbox.clear());
    assert.equal(await field.inputValue(), "");
    assert.equal(await page.locator("#planPreviews img").count(), 0);
    console.log("PASS phone Plan origin, image suffixes, retained drafts, identical retry IDs and privacy reset");
  } finally { await page.close(); }
}
async function run(browser, url) {
  const page = await browser.newPage({viewport: {width: 1210, height: 850}});
  const errors = [], requests = [], changes = [];
  let loseReceipt = false;
  let connected = false, failAudio = false, releaseAudio;
  const audio = [], otherAI = [];
  await page.addInitScript(() => {
    // Never overwrite the desktop clipboard, even in a headless test.
    Object.defineProperty(navigator, "clipboard", {value: {
      async writeText(text) { window.copiedText = text; },
      async write([item]) {
        const png = await item.getType("image/png");
        const image = await createImageBitmap(png);
        window.copiedImage = [png.type, image.width, image.height];
        image.close();
      }
    }});
    navigator.mediaDevices.getUserMedia = async () => {
      if (window.denyMic) throw new DOMException("denied", "NotAllowedError");
      const ctx = window.toneContext ||= new AudioContext();
      await ctx.resume();
      const tone = ctx.createOscillator(), sink = ctx.createMediaStreamDestination();
      tone.connect(sink);
      tone.start();
      tone.stop(ctx.currentTime + 4);
      window.testMic = sink.stream.getAudioTracks()[0];
      window.started = ctx.currentTime;
      return sink.stream;
    };
  });
  page.setDefaultTimeout(9500);
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const req = route.request(), target = new URL(req.url());
    if (target.origin !== url) return route.abort();
    const action = target.pathname;
    if (action === "/api/workflow/ai/status") return route.fulfill({json:{connected, revision:"plan-test"}});
    if (action === "/api/workflow/ai/dictate") {
      audio.push(req.postDataJSON());
      if (failAudio) return route.fulfill({status:502, json:{code:"network"}});
      if (releaseAudio) await releaseAudio;
      return route.fulfill({json:{text:audio.length === 5 ? "Um, Unity, uh, RR." : "嗯，呃，口述想法。"}});
    }
    if (action.startsWith("/api/workflow/ai/")) otherAI.push(action);
    if (action === "/api/workflow/plan/capture") {
      requests.push(req.method());
      if (loseReceipt) {
        loseReceipt = false;
        await route.fetch();
        return route.abort();
      }
    } else if (req.method() === "POST" && /^\/api\/workflow\/mobile\/idea\/(archive|update)$/.test(action)) {
      changes.push(req.postDataJSON());
    } else if (action.startsWith("/api/") && (req.method() !== "GET" ||
      !/^\/api\/(workflow\/(incubator|mobile\/ideas|attachment|config|records?|detail)|workspace-plan|console\/config|release-defaults)/.test(action))) {
      return route.abort();
    }
    return route.continue();
  });
  const capture = async name => {
    if (process.env.CONSOLE_TEST_ARTIFACTS) await page.screenshot({path:path.join(process.env.CONSOLE_TEST_ARTIFACTS,name+".png")});
  };
  try {
    const pagePath = process.argv[2] ? "/workspace.html?edition=public&" : "/index.html?";
    await page.goto(url + pagePath + "consoleView=work&workView=plan", {waitUntil:"domcontentloaded"});
    const field = page.locator("#planText"), save = page.locator("#planSave");
    const rows = page.locator("#planList details");
    await field.waitFor();
    await page.evaluate(() => refreshForNewConsoleVersion("99.0.0"));
    await page.waitForURL(/workspace\.html\?consoleView=work&workView=plan&edition=/);
    await page.locator("#planDictate").waitFor();
    assert.ok(await page.locator("#planLatest").isHidden());
    await checkPlanNavigation(page, url);
    await field.evaluate(el => {
      const data = new DataTransfer();
      data.items.add(new File(["# Planning\n拖入笔记"], "notes.md", {type:"text/markdown"}));
      el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data}));
    });
    await page.waitForFunction(() => document.querySelector("#planText").value.includes("拖入笔记"));
    assert.equal(await field.inputValue(), "# Planning\n拖入笔记");
    await field.fill("");
    const receive = (event, text, count) => field.evaluate((el, [event, text, count]) => {
      const data = new DataTransfer();
      if (text) data.setData("text/plain", text);
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      for (let i = 0; i < count; i++) {
        ctx.fillStyle = ["#416bc2", "#0f8765", "#f3b95f"][i % 3]; ctx.fillRect(0, 0, 300, 150);
        ctx.fillStyle = "#fff"; ctx.font = "bold 80px sans-serif"; ctx.fillText(i + 1, 120, 105);
        const bytes = Uint8Array.from(atob(canvas.toDataURL().split(",")[1]), c => c.charCodeAt(0));
        data.items.add(new File([bytes], "sample-" + i + ".png", {type:"image/png"}));
      }
      if (event === "paste") document.body.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:data}));
      else el.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data}));
    }, [event, text, count]);
    await receive("drop", "整理下一版游戏的角色头像", 2);
    await receive("paste", "", 1);
    assert.equal(await page.locator("#planPreviews img").count(), 3);
    await receive("paste", "", 2);
    assert.ok(await page.locator("#planError").innerText());
    await page.locator("#planPreviews button").last().click();
    assert.equal(requests.length, 0);
    await save.click();
    await page.locator("#planToast").waitFor();
    await rows.first().waitFor();
    assert.equal(await field.inputValue(), "");
    assert.equal(await page.locator("#planPreviews img").count(), 0);
    await receive("paste", "Compare these three references", 3);
    await capture("plan-capture");
    loseReceipt = true;
    await field.press("Control+Enter");
    await page.locator("#planError").waitFor();
    assert.equal(await page.locator("#planPreviews img").count(), 3);
    assert.match(await field.inputValue(), /three references/);
    await save.click();
    await rows.nth(1).waitFor();
    assert.equal(await rows.count(), 2);
    await receive("paste", "", 1);
    await save.click();
    await rows.nth(2).waitFor();
    await receive("drop", "First line\n<script>never()</script>", 0);
    await save.click();
    await rows.nth(3).waitFor();
    assert.equal(requests.length, 5);
    await page.reload({waitUntil:"domcontentloaded"});
    await rows.nth(3).waitFor();
    await page.locator("#planSearch").fill("references");
    assert.equal(await rows.count(), 1);
    await rows.locator("summary").click();
    await page.waitForFunction(() => [...document.querySelectorAll(".plan-gallery img")].filter(i=>i.naturalWidth).length === 3);
    await page.locator("#languageToggle").click();
    await page.locator("#themeToggle").click();
    await page.waitForFunction(() => document.getAnimations().every(anim => anim.effect.getTiming().iterations === Infinity || anim.playState !== "running"));
    await capture("plan-saved");
    await rows.locator("button").last().click();
    await page.locator('#desktopWorkIdeas .incubator-idea[aria-pressed=true]').waitFor();
    assert.match(await page.locator("#desktopWorkIdeas .incubator-idea[aria-pressed=true]").innerText(), /three references/);
    await page.locator('[data-work-view="plan"]').click();
    const mic = page.locator("#planDictate"), stop = page.locator("#planVoiceStop");
    const arrow = page.locator("#planVoiceSend"), cancel = page.locator("#planVoiceCancel");
    const errorBox = page.locator("#planVoiceError");
    const visibility = hidden => page.evaluate(hidden => {
      Object.defineProperty(document, "hidden", {configurable:true,value:hidden});
      Object.defineProperty(document, "visibilityState", {configurable:true,value:hidden?"hidden":"visible"});
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    const record = async () => {
      await mic.click();
      await page.waitForFunction(() => !document.querySelector("#planVoiceStop").disabled && window.toneContext?.currentTime - window.started > .32);
    };
    await mic.click();
    await errorBox.waitFor();
    assert.match(await errorBox.innerText(), /API/);
    assert.ok(await page.evaluate(() => !window.testMic));
    connected = true;
    await page.evaluate(() => window.denyMic = true);
    await mic.click();
    await errorBox.waitFor();
    assert.match(await errorBox.innerText(), /麦克风|microphone/);
    await page.evaluate(() => window.denyMic = false);
    await page.locator("#planSearch").fill("");
    await receive("drop", "草稿", 2);
    assert.ok(await mic.isVisible());
    assert.match(await mic.innerText(), /Dictate|语音输入/);
    assert.ok(await page.locator("#planLatest").isHidden());
    await record();
    const attach = page.locator("#planAttach"), picker = page.locator("#planFiles");
    const previews = page.locator("#planPreviews img");
    assert.ok(await attach.isVisible() && await picker.isEnabled());
    assert.ok(!await field.isEditable() && await save.isDisabled());
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), attach.click()]);
    const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
    await chooser.setFiles({name:"picked.png", mimeType:"image/png", buffer:Buffer.from(png, "base64")});
    assert.equal(await previews.count(), 3);
    await page.locator("#planPreviews button").first().click();
    assert.equal(await previews.count(), 2);
    await page.evaluate(() => refreshForNewConsoleVersion("99.0.0"));
    const latest = page.locator("#planLatest");
    assert.ok(await latest.isVisible());
    assert.equal(await latest.getAttribute("target"), "_blank");
    const fresh = new URL(await latest.evaluate(el => el.href));
    assert.equal(fresh.origin, url);
    assert.equal(fresh.searchParams.get("workView"), "plan");
    assert.equal(await page.evaluate(() => testMic.readyState), "live");
    await cancel.click();
    assert.equal(await field.inputValue(), "草稿");
    assert.equal(await previews.last().getAttribute("alt"), "picked.png");
    assert.equal(await page.evaluate(() => testMic.readyState), "ended");
    assert.equal(audio.length, 0);
    await record();
    await receive("paste", "Ignore plain text", 0);
    await receive("paste", "Ignore the image caption", 1);
    await receive("drop", "", 1);
    assert.equal(await previews.count(), 4);
    assert.ok(await attach.isDisabled());
    await page.locator("#planPreviews button").first().click();
    assert.ok(await attach.isEnabled());
    assert.equal(await field.inputValue(), "草稿");
    assert.equal(requests.length, 5);
    assert.equal(audio.length, 0);
    await visibility(true);
    await page.waitForFunction(() => toneContext.currentTime - started > 1.25);
    await visibility(false);
    assert.equal(await page.evaluate(() => testMic.readyState), "live");
    await capture("plan-voice");
    const before = await arrow.getAttribute("aria-label");
    await page.locator("#languageToggle").click();
    await page.waitForFunction(label => document.querySelector("#planVoiceSend").getAttribute("aria-label") !== label, before);
    let resume;
    releaseAudio = new Promise(resolve => { resume = resolve; });
    await arrow.click();
    await page.waitForSelector('#planVoicePanel[data-state="transcribing"]');
    assert.ok(await picker.isDisabled());
    await receive("paste", "", 1);
    assert.equal(await previews.count(), 3);
    await visibility(true);
    resume();
    await rows.nth(4).waitFor();
    await visibility(false);
    assert.equal(audio.length, 1);
    assert.deepEqual(Object.keys(audio[0]).sort(), ["audio","mime","revision"]);
    assert.equal(audio[0].revision, "plan-test");
    assert.ok(Buffer.from(audio[0].audio, "base64").length > 1000);
    assert.equal(requests.length, 6);
    assert.equal(await field.inputValue(), "");
    assert.equal(await rows.first().locator("p").textContent(), "草稿\n口述想法。");
    assert.equal(await rows.first().locator(".plan-gallery img").count(), 3);
    console.log("PASS recording image picker, paste, drop, removal, cancel, transcription lock and explicit save");
    await record();
    await stop.click();
    await page.waitForFunction(() => document.querySelector("#planText").value === "口述想法。");
    assert.ok(await field.isEditable());
    assert.equal(requests.length, 6);
    await field.fill("Edited");
    failAudio = true;
    await record();
    await arrow.click();
    const retry = errorBox.locator("button").first();
    await retry.waitFor();
    assert.equal(await field.inputValue(), "Edited");
    failAudio = false;
    await retry.click();
    await page.waitForFunction(() => document.querySelector("#planText").value.includes("口述"));
    assert.equal(audio[2].audio, audio[3].audio);
    assert.equal(requests.length, 6);
    await record();
    await page.locator(".work-view-more summary").click();
    await page.locator('[data-work-view="ideas"]').click();
    assert.equal(await page.locator(".work-view-more[open]").count(), 0);
    await page.waitForFunction(() => testMic.readyState === "ended");
    await page.locator('[data-work-view="plan"]').click();
    await retry.waitFor();
    await errorBox.locator("button").last().click();
    assert.equal(audio.length, 4);
    await field.fill("");
    await record();
    await arrow.click();
    await rows.nth(5).waitFor();
    assert.equal(await rows.first().locator("p").textContent(), "Unity, uh, RR.");
    assert.equal(requests.length, 7);
    assert.deepEqual(otherAI, []);
    await page.evaluate(() => toneContext.close());
    await page.reload({waitUntil:"domcontentloaded"});
    await page.locator("#planDictate").waitFor();
    await rows.nth(5).waitFor();
    await capture("plan-ready");
    await page.locator("#languageToggle").click();
    await capture("plan-actions");

    const textRow = rows.filter({hasText:"First line"});
    const imageRow = rows.filter({hasText:"sample-0.png"});
    for (const row of [textRow, imageRow]) {
      const icon = row.locator("summary .plan-copy");
      assert.ok(await icon.locator("svg").isVisible());
      assert.ok(await icon.getAttribute("aria-label"));
      assert.equal(await row.locator(".plan-delete").count(), 0);
      await icon.click();
      assert.equal(await row.getAttribute("open"), null);
    }
    assert.equal(await page.evaluate(() => window.copiedText), "First line\n<script>never()</script>");
    await page.waitForFunction(() => window.copiedImage);
    assert.deepEqual(await page.evaluate(() => window.copiedImage), ["image/png", 300, 150]);

    const menu = page.locator('#planMenu[role="menu"]');
    const command = action => menu.locator(`button[role="menuitem"][data-action="${action}"]`);
    const rightClick = (row, x = 420) => row.locator("summary").click({button:"right", position:{x, y:18}});
    async function checkSharedMenu(target) {
      const allowedNative = await target.evaluate(el =>
        el.dispatchEvent(new MouseEvent("contextmenu", {bubbles:true, cancelable:true})));
      assert.equal(allowedNative, false);
      assert.ok(await menu.isHidden());
      await page.keyboard.press("Escape");
    }
    const mixedRow = rows.filter({hasText:"three references"});
    await rightClick(textRow, 20);
    await command("edit").waitFor();
    const kept = await page.evaluate(async () => {
      const list = document.querySelector("#planList");
      const entries = [...list.querySelectorAll("details")];
      const focus = document.activeElement;
      const observer = new MutationObserver(records => { changed += records.length; });
      let changed = 0;
      observer.observe(list, {childList: true});
      await desktopPlanInbox.refresh();
      changed += observer.takeRecords().length;
      observer.disconnect();
      return {changed, rows: entries.length, same: entries.filter((el, i) => list.children[i] === el).length,
        focus: document.activeElement === focus, menu: document.querySelector("#planMenu").matches(":popover-open")};
    });
    assert.ok(kept.rows >= 6);
    assert.deepEqual(kept, {changed:0, rows:kept.rows, same:kept.rows, focus:true, menu:true});
    console.log("PASS unchanged Plan refresh retained", kept.rows, "rows, focus and open menu without list mutations");
    await rightClick(mixedRow);
    await command("image").waitFor();
    assert.ok(await command("open").isVisible());
    assert.ok(await menu.evaluate(el => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
    }));
    await capture("plan-menu");
    await command("copy").click();
    assert.equal(await page.evaluate(() => window.copiedText), "Compare these three references");
    assert.equal(await mixedRow.getAttribute("open"), null);
    await page.evaluate(() => { window.copiedImage = null; });
    await rightClick(mixedRow);
    await page.evaluate(() => document.dispatchEvent(new Event("scroll")));
    await command("image").click();
    await page.waitForFunction(() => window.copiedImage);
    assert.deepEqual(await page.evaluate(() => window.copiedImage), ["image/png", 300, 150]);
    await textRow.locator("summary").press("Shift+F10");
    await command("copy").waitFor();
    await page.keyboard.press("ArrowDown");
    assert.ok(await command("edit").evaluate(el => el === document.activeElement));
    await page.keyboard.press("Escape");
    assert.ok(await menu.isHidden());
    await rightClick(mixedRow);
    await command("expand").click();
    await checkSharedMenu(mixedRow.locator(".plan-gallery img").first());
    await rightClick(mixedRow);
    await command("collapse").click();
    await rightClick(textRow);
    await field.click();
    assert.ok(await menu.isHidden());
    await rightClick(textRow);
    await command("edit").click();
    assert.equal(await page.locator("#planEditTitle").inputValue(), "First line");
    await page.locator("#planCancel").click();
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new DOMException("denied", "NotAllowedError"); };
    });
    await textRow.locator(".plan-copy").press("Enter");
    assert.equal(await page.evaluate(() => getSelection().toString()), "First line\n<script>never()</script>");
    await checkSharedMenu(textRow.locator("p"));
    await textRow.locator("summary").click();
    assert.equal(await textRow.getAttribute("open"), null);

    const search = page.locator("#planSearch"), archive = page.locator("#planArchive");
    const dialog = page.locator("#planConfirm"), accept = page.locator("#planAccept");
    const original = await mixedRow.elementHandle();
    await search.fill("references");
    assert.equal(await rows.evaluate((el, before) => el === before, original), true);
    await original.dispose();
    await receive("drop", "Unsaved draft", 1);
    const target = await rows.getAttribute("data-id");
    await rightClick(rows);
    await command("delete").waitFor();
    await capture("plan-delete");
    await page.keyboard.press("Escape");
    assert.equal(await rows.getAttribute("open"), null);
    assert.equal(changes.length, 0);
    await rightClick(rows);
    await command("delete").click();
    assert.ok(await dialog.isHidden());
    await rows.waitFor({state:"detached"});
    assert.equal(changes.length, 1);
    assert.equal(changes[0].id, target);
    assert.ok(changes[0].requestId && changes[0].expectedRevision > 0);
    assert.equal(changes[0].archived, true);
    assert.equal(await search.inputValue(), "references");
    assert.equal(await field.inputValue(), "Unsaved draft");
    assert.equal(await page.locator("#planPreviews img").count(), 1);
    await page.reload({waitUntil:"domcontentloaded"});
    await rows.nth(4).waitFor();
    assert.equal(await rows.count(), 5);
    await archive.click();
    await rows.locator(".plan-restore").waitFor();
    assert.equal(await rows.getAttribute("data-id"), target);
    await rows.locator(".plan-restore").click();
    await rows.locator(".plan-restore").waitFor({state:"detached"});
    assert.equal(changes.length, 2);
    assert.equal(changes[1].id, target);
    assert.equal(changes[1].archived, false);
    assert.ok(changes[1].expectedRevision > changes[0].expectedRevision);
    await page.reload({waitUntil:"domcontentloaded"});
    await rows.nth(5).waitFor();
    const restored = rows.filter({hasText:"three references"});
    assert.equal(await restored.getAttribute("data-id"), target);
    assert.equal(await restored.locator(".plan-gallery img").count(), 3);
    console.log("PASS collapsed copy, image clipboard, instant menu delete, draft and search preservation, persisted removal and recovery");

    // A busy task and a competing writer must both leave the saved item intact.
    await rightClick(restored);
    await page.route(url + "/api/workflow/incubator", route => route.fulfill({
      json:{refinements:[{ideaId:target, state:"active"}]}
    }), {times:1});
    await command("delete").click();
    await page.locator("#planToast").filter({hasText:/正在完善|being refined/}).waitFor();
    assert.ok(await dialog.isHidden());
    assert.equal(changes.length, 2);
    await rightClick(restored);
    await page.route(url + "/api/workflow/mobile/idea/archive", route =>
      route.fulfill({status:409, json:{code:"revision_conflict"}}), {times:1});
    await command("delete").click();
    await page.locator("#planToast").filter({hasText:/已有更新|has changed/}).waitFor();
    assert.ok(await dialog.isHidden());
    assert.equal(await restored.getAttribute("data-id"), target);

    const textId = await textRow.getAttribute("data-id");
    await textRow.locator("summary").click();
    await textRow.locator(".plan-edit").click();
    await page.locator("#planEditTitle").fill("Edited title");
    await page.locator("#planEditBody").fill("Edited body\n第二行");
    await capture("plan-edit");
    await accept.click();
    await dialog.waitFor({state:"hidden"});
    assert.equal(changes.length, 3);
    assert.equal(changes[2].id, textId);
    assert.equal(requests.length, 7);
    await page.reload({waitUntil:"domcontentloaded"});
    const edited = rows.filter({hasText:"Edited title"});
    assert.equal(await edited.getAttribute("data-id"), textId);
    assert.equal(await edited.locator("p").textContent(), "Edited body\n第二行");
    assert.equal(await restored.getAttribute("data-id"), target);
    await rightClick(edited);
    await command("delete").click();
    await edited.waitFor({state:"detached"});
    assert.ok(await dialog.isHidden());
    await archive.click();
    await rightClick(edited);
    assert.ok(await command("delete").isHidden() && await command("edit").isHidden());
    await command("restore").click();
    await edited.waitFor({state:"detached"});
    assert.deepEqual(changes.slice(3).map(c => [c.id, c.archived]), [[textId, true], [textId, false]]);
    assert.equal(requests.length, 7);
    console.log("PASS Plan context menu retarget, clipboard, keyboard, shared menus, expand, edit, delete and restore");
    console.log("PASS active-task guard, revision conflict and in-place edit after reload");
    console.log("PASS blocked update keeps recording, idle update returns to Plan with mic and saved ideas");
    console.log("PASS synthetic microphone, missing API key, permission, cancel, minimize, language, audio-only request, mixed save, edit, retry, navigation, voice-only save");
    assert.deepEqual(errors, []);
    console.log("PASS text, image-only, mixed drag/paste, preview removal, limits, toast, lost receipt, reload, search, tasks");
  } catch (error) {
    console.error(errors); await capture("plan-failure"); throw error;
  }
}
(async () => {
  const url = await origin;
  const browser = await chromium.launch({channel:"msedge",headless:true});
  try { await checkPhoneSave(browser, url); await run(browser, url); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; }).finally(() => server.stdin.end());
