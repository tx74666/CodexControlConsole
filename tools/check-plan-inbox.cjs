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
async function run(browser, url) {
  const page = await browser.newPage({viewport: {width: 1210, height: 850}});
  const errors = [], requests = [];
  let loseReceipt = false;
  let connected = false, failAudio = false, releaseAudio;
  const audio = [], otherAI = [];
  await page.addInitScript(() => {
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
    assert.equal(await page.evaluate(() => testMic.readyState), "ended");
    assert.equal(audio.length, 0);
    await record();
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
    assert.equal(await rows.first().locator(".plan-gallery img").count(), 2);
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
    await page.locator('[data-work-view="ideas"]').click();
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
  try { await run(browser, url); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; }).finally(() => server.stdin.end());
