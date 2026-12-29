// Optional Edge + Playwright regression. Synthetic provider, no account or clipboard writes.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");

async function run(browser) {
  const installed = process.argv.includes("--installed");
  const origin = installed ? "http://127.0.0.1:8898" : "http://localhost";
  const output = process.env.CONSOLE_TEST_ARTIFACTS;
  const sample = process.env.CONSOLE_TEST_REPLY;
  const original = sample ? fs.readFileSync(sample, "utf8").replace(/\r\n/g, "\n").split("\n").slice(2).join("\n").trim()
    : 'Landscape\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 650"><circle cx="50" cy="50" r="40"/></svg>';
  let reply = original, png, fail = false, hold = false, resume;
  let usageReads = 0, meter = { startCents: 14700, spentNano: 561689400, unpriced: 4, reviewOn: "2099-01-08" };
  const calls = [], errors = [];
  let progressChecks = 0, indexChecks = 0, historyReads = 0, delaySubmit = false, loseReceipt = false;
  let pauseBatchAt = 0, failBatchAt = 0;
  let delayModel = false, rejectModel = false;
  const modelWrites = [];
  let slowOpen = false, releaseDictation, holdDictation = false, failDictation = false;
  const dictations = [];
  const bridge = spawn(process.env.CONSOLE_TEST_PYTHON || "python",
    ["-B", "-u", path.join(__dirname, "console-ai-test-provider.py")], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  browser.on("disconnected", () => bridge.stdin.end());
  const pending = [];
  createInterface({ input: bridge.stdout }).on("line", line => pending.shift()(JSON.parse(line)));
  const ask = (action, body) => new Promise(resolve => {
    pending.push(resolve);
    bridge.stdin.write(JSON.stringify({ action, body, reply, fail,
      hold: action === "chat-batch" ? !!pauseBatchAt : hold && action === "chat-send",
      holdAt: action === "chat-batch" ? pauseBatchAt : 1,
      failAt: action === "chat-batch" ? failBatchAt : 0 }) + "\n");
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("console.ai.imageTool", "off"); // Old preferences cannot disable automatic tool selection.
    Object.defineProperty(navigator, "clipboard", { value: {
      write: async ([item]) => { window.copied = await item.getType("image/png"); },
      writeText: async text => { window.copiedText = text; }
    } });
  });
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/workflow/ai/")) {
      const action = url.pathname.split("/").pop();
      if (action === "chat-model") {
        modelWrites.push(request.postDataJSON());
        if (rejectModel) return route.fulfill({ status: 503, json: { code: "model_write_failed" } });
        if (delayModel) await new Promise(resolve => setTimeout(resolve, 220));
      }
      if (action === "chat-open" && slowOpen) await new Promise(resolve => setTimeout(resolve, 220));
      if (action === "chat-progress") progressChecks++;
      if (action === "chat-index") indexChecks++;
      if (action === "chat-read") historyReads++;
      if (action === "chat-send" && delaySubmit) await new Promise(resolve => setTimeout(resolve, 160));
      if (action === "dictate") {
        dictations.push(request.postDataJSON().audio);
        if (holdDictation) await new Promise(resolve => { releaseDictation = resolve; });
        if (failDictation) return route.fulfill({ status: 502, json: { code: "provider_unreachable" } });
        return route.fulfill({ json: { text: "Spoken text." } });
      }
      if (action === "voice-call") {
        errors.push("Dictation must not open a live voice call");
        return route.abort();
      }
      if (action === "dictate-live") return route.fulfill({ json: { sdp: "fixture" } });
      if (action === "usage") {
        usageReads++;
        return route.fulfill({ json: { weekly: { usedPercent: 1, checkedAt: Date.now() / 1000, plan: "pro" } } });
      }
      if (action === "balance" && meter) return route.fulfill({ json: meter });
      const { requests, ...response } = await ask(action, request.postDataJSON());
      calls.push(...requests);
      if (loseReceipt && action === "chat-send") {
        loseReceipt = false;
        if (response.held) resume = () => ask("resume");
        return route.abort();
      }
      if (response.held) {
        await new Promise(resolve => { resume = resolve; });
        const { requests: extra, ...final } = await ask("resume");
        calls.push(...extra);
        return route.fulfill(final).catch(e => { if (!/closed|cancel|invalid|No resource/i.test(e.message)) throw e; });
      }
      return route.fulfill(response);
    }
    if (request.method() !== "GET" || url.pathname.startsWith("/api/")) return route.abort();
    if (installed) return route.continue();
    if (url.pathname === "/chatgpt.html") return route.fulfill({ contentType: "text/html", body:
      '<html lang="zh"><meta charset="utf-8"><link rel="stylesheet" href="styles.css"><section id="consoleAiView"></section>' +
      '<script src="console-ai-voice.js"></script><script src="console-ai.js"></script><script>ConsoleAI.activate()</script></html>' });
    if (["/styles.css", "/console-ai.js", "/console-ai-voice.js"].includes(url.pathname)) {
      return route.fulfill({ path: path.join(__dirname, "..", url.pathname.slice(1)) });
    }
    return route.abort();
  });
  await page.goto(origin + "/chatgpt.html");
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  const input = page.locator("#aiPrompt"), send = page.locator("#aiSend");
  const last = page.locator("#aiLog article.assistant").last();
  const ready = () => page.waitForFunction(() => !document.getElementById("aiPrompt").disabled &&
    !document.getElementById("aiMore").disabled && !document.querySelector("#aiLog .ai-thinking"));
  const draftSaved = text => page.waitForResponse(response =>
    response.url().endsWith("/chat-draft") && response.ok() && response.request().postDataJSON().draft === text);
  async function language(zh) {
    if (await page.evaluate(() => document.documentElement.lang.startsWith("zh")) === zh) return;
    if (installed) await page.locator("#languageToggle").click();
    else await page.evaluate(value => {
      document.documentElement.lang = value ? "zh-CN" : "en";
      window.ConsoleAI.translate();
    }, zh);
    await page.waitForFunction(value => document.documentElement.lang.startsWith("zh") === value, zh);
  }
  const labels = () => page.locator("#consoleAiView").evaluate(root => [
    root.textContent, ...Array.from(root.querySelectorAll("*"), el =>
      [el.title, el.placeholder, el.getAttribute("aria-label"), el.alt, el.getAttribute("label")].join(" "))
  ].join("\n"));
  await ready();
  await language(false);
  if (process.argv.includes("--sync-only")) {
    // A second client shares the isolated provider database. Only the UI
    // requests pass through Playwright, so its history reads can be counted.
    const revision = (await ask("status", {})).json.revision;
    const otherClient = async (action, fields = {}) => {
      const response = await ask("chat-" + action, {revision, ...fields});
      assert.equal(response.status, 200, JSON.stringify(response.json)); return response.json;
    };
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const selected = page.locator("#aiThreads [aria-current=true]");
    const id = await selected.getAttribute("data-chat");
    const quick = page.locator("#aiQuickEffort");
    await quick.selectOption("max"); await ready();
    assert.equal(modelWrites.at(-1).effort, "max");
    assert.equal(await page.locator("#aiSettings #aiEffort").count(), 0);
    const actions = page.locator("#aiChatActions");
    await actions.click(); assert.equal(await page.locator("#aiThreadRemove").innerText(), "Archive chat");
    await page.locator("#aiRename").click(); await page.locator("#aiChatName").fill("Shared");
    await page.locator("#aiChatName").press("Enter"); await ready();
    await selected.filter({hasText:"Shared"}).waitFor();
    let chat = (await otherClient("read", {id})).current;
    const submit = async (prompt, response) => {
      reply = response;
      chat = (await otherClient("send", {id, version: chat.version, kind:"auto", prompt})).current;
    };
    await submit("Image from the other client", "fixture-image");
    const picture = page.locator("#aiLog img").first();
    await picture.waitFor(); // No activation or focus event. The foreground timer must notice.
    assert.ok(indexChecks > 0); assert.equal(historyReads, 1);
    await page.evaluate(() => { window.firstImage = document.querySelector("#aiLog img"); });
    await submit("Long reply", "Long text for scrolling.\n".repeat(100));
    await input.dispatchEvent("compositionstart"); await focus();
    assert.equal(historyReads, 1);
    await input.dispatchEvent("compositionend");
    await focus(); await last.filter({hasText: "Long text for scrolling"}).waitFor();
    const body = page.locator("#aiBody");
    await body.evaluate(node => { node.scrollTop = 32; });
    assert.equal(await body.evaluate(node => node.scrollTop), 32);
    hold = true; reply = "Last reply";
    assert.ok((await ask("chat-send", {revision, id, version:chat.version, kind:"auto", prompt:"One more"})).held);
    await focus(); await page.locator("#aiLog .ai-thinking").waitFor();
    assert.equal(await body.evaluate(node => node.scrollTop), 32);
    hold = false; await ask("resume");
    await last.filter({hasText: "Last reply"}).waitFor();
    assert.equal(await page.locator("#aiLog .user").count(), 3);
    assert.equal(await body.evaluate(node => node.scrollTop), 32);
    assert.equal(await picture.evaluate(img => img === window.firstImage), true);
    assert.equal(historyReads, 4);
    await Promise.all([draftSaved("Do not replace this local draft"), input.fill("Do not replace this local draft")]);
    const other = (await otherClient("new")).current;
    await otherClient("rename", {id:other.id, version:other.version, title:"Phone thread"});
    await focus(); await page.locator("#aiThreads button").filter({hasText:"Phone thread"}).waitFor();
    assert.equal(await selected.getAttribute("data-chat"), id);
    assert.equal(await input.inputValue(), "Do not replace this local draft");
    assert.equal(historyReads, 4);
    await page.evaluate(() => { document.getElementById("consoleAiView").hidden = true; });
    const before = indexChecks; await focus();
    await page.waitForTimeout(5200); assert.equal(indexChecks, before, "hidden modules must not refresh");
    await page.evaluate(() => { document.getElementById("consoleAiView").hidden = false; });
    await language(true); await actions.click(); assert.equal(await page.locator("#aiThreadRemove").innerText(), "移入归档");
    await page.locator("#aiThreadRemove").click(); await page.locator("#aiUndo").waitFor();
    await page.locator("#aiUndo").click(); await ready();
    assert.equal(await input.inputValue(), "Do not replace this local draft");
    assert.deepEqual(errors, []);
    console.log("PASS shared chat, preserved image/scroll/draft, index-only refresh, hidden tab, effort, rename, archive, undo");
    return;
  }
  const unit = page.locator("#aiUnit"), arrow = page.locator("#aiBreakdown"), ledger = page.locator("#aiLedger");
  const value = () => page.locator("#aiBudgetValue").textContent();
  assert.equal(usageReads, 0);
  assert.equal(await page.locator(".ai-dashboard").count(), 0);
  assert.equal(await ledger.isVisible(), false);
  await page.waitForFunction(() => document.getElementById("aiBudgetValue").textContent === "99.6%");
  await unit.hover();
  await page.locator("#aiBudgetTip").waitFor();
  assert.match(await page.locator("#aiBudgetSummary").textContent(), /99.6%.*146.44/);
  assert.match(await page.locator("#aiTipWarning").textContent(), /4 unpriced/);
  await unit.click();
  assert.equal(await value(), "$146.44");
  assert.equal(await ledger.isVisible(), false);
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await ready();
  await language(false);
  await page.waitForFunction(() => document.getElementById("aiBudgetValue").textContent === "$146.44");
  await unit.press("Enter");
  assert.equal(await value(), "99.6%");
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.mouse.move(1, 1);
  await unit.evaluate(button => button.blur());
  const capture = async name => {
    if (output) await page.locator("#consoleAiView").screenshot({
      path: path.join(output, name + (installed ? "-installed.png" : "-source.png")) });
  };
  await capture("compact");
  const more = page.locator("#aiMore"), quick = page.locator("#aiQuickEffort");
  async function openPicker(button, imagesOnly = false) {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button.click()]);
    const picker = chooser.element();
    assert.equal(await picker.getAttribute("id"), "aiPicker");
    assert.ok(chooser.isMultiple());
    const accept = await picker.getAttribute("accept");
    if (imagesOnly) assert.deepEqual(accept.split(",").sort(), ["image/gif", "image/jpeg", "image/png", "image/webp"]);
    else assert.equal(accept || "", "");
    return chooser;
  }
  const layout = () => page.evaluate(() => Object.fromEntries(
    ["More", "Prompt", "QuickChoice", "Dictate", "Send", "WriteBox"].map(id => {
      const { x, y, width, height } = document.getElementById("ai" + id).getBoundingClientRect();
      return [id, { x, y, width, height, mid: y + height / 2 }];
    })));
  assert.equal(await page.locator("#aiToolbox,#aiAttach,#aiHelp,#aiHelpText,#aiTemplates,#aiWeb,#aiNotion,#aiImageCount,#aiDraft,#aiFileHint,#aiVoiceCall,#aiVoiceName,#aiLiveShortcut").count(), 0);
  assert.equal(await more.getAttribute("aria-label"), "Add files");
  assert.equal(await more.getAttribute("aria-controls"), "aiPicker");
  assert.ok(await page.locator("#aiDictate").isVisible());
  assert.ok(await send.isHidden());
  const unrelatedWrites = await page.evaluate(() => {
    const observer = new MutationObserver(() => {});
    for (const id of ["aiLedger", "aiState", "aiTitle", "aiActive", "aiThreads", "aiArchive"]) {
      observer.observe(document.getElementById(id), {subtree:true, attributes:true, childList:true});
    }
    const field = document.getElementById("aiPrompt");
    for (let i = 1; i <= 20; i++) {
      field.value = "a".repeat(i);
      field.dispatchEvent(new Event("input", {bubbles:true}));
    }
    const writes = observer.takeRecords().length;
    observer.disconnect();
    return writes;
  });
  assert.equal(unrelatedWrites, 0);
  console.log("PASS typing 20 characters leaves account, chat heading, threads and archive unchanged");
  await input.fill("Hello");
  const line = await layout();
  assert.ok(line.WriteBox.height <= 60 && line.More.x < line.Prompt.x);
  assert.ok(line.Prompt.x + line.Prompt.width <= line.QuickChoice.x && line.QuickChoice.x < line.Dictate.x && line.Dictate.x < line.Send.x);
  assert.ok(Math.abs(line.More.mid - line.Prompt.mid) < 2 && Math.abs(line.Send.mid - line.Prompt.mid) < 2);
  await capture("one-line");
  await page.setViewportSize({ width: 390, height: 844 });
  await input.fill("A line that wraps on a narrow screen");
  await page.waitForFunction(() => document.getElementById("aiWriteBox").classList.contains("multiline"));
  await capture("composer-narrow");
  await page.setViewportSize({ width: 1440, height: 980 });
  await page.waitForFunction(() => !document.getElementById("aiWriteBox").classList.contains("multiline"));
  await input.fill("Hello");
  const initialEffort = await quick.inputValue();
  const nextEffort = initialEffort === "high" ? "low" : "high";
  await quick.selectOption(nextEffort);
  await ready();
  assert.equal(await page.locator("#aiSettings #aiEffort").count(), 0);
  assert.equal(await quick.inputValue(), nextEffort);
  assert.equal(modelWrites.at(-1).effort, nextEffort);
  assert.equal(await input.inputValue(), "Hello");
  await quick.selectOption(initialEffort);
  await ready();
  await input.fill("自动换行".repeat(17));
  const wrapped = await layout();
  assert.ok(wrapped.Prompt.y + wrapped.Prompt.height <= wrapped.More.y);
  assert.equal(wrapped.More.mid, wrapped.Send.mid);
  assert.ok(wrapped.Prompt.width > line.Prompt.width);
  await capture("wrapped");
  await input.fill("line\n".repeat(100));
  assert.ok(await input.evaluate(node => node.scrollHeight > node.clientHeight && node.clientHeight <= 250));
  await input.fill("Short");
  assert.equal((await layout()).WriteBox.height, line.WriteBox.height);
  await input.fill("");
  await page.waitForFunction(() => !window.ConsoleAI.hasDraft());
  await (await openPicker(more)).setFiles([]);
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 0);
  assert.ok(await send.isHidden());
  assert.equal(calls.length, 0);
  console.log("PASS adaptive composer, quick reasoning, dictation, direct plus picker and cancel");
  await unit.hover();
  await capture("hover");
  await unit.click();
  const chatOffset = () => page.locator("#aiBody").evaluate(node => node.offsetTop);
  const chatY = await chatOffset();
  await arrow.click();
  await ledger.waitFor();
  assert.equal(usageReads, 0);
  assert.equal(await page.locator("#aiSpent").textContent(), "$0.56");
  assert.equal(await page.locator("#aiStart").textContent(), "$147.00");
  assert.equal(await chatOffset(), chatY);
  await capture("ledger");
  await page.locator("#aiSubscription summary").click();
  await page.waitForFunction(() => document.getElementById("aiRemaining").textContent === "99%");
  assert.equal(usageReads, 1);
  assert.equal(await value(), "$146.44");
  await page.keyboard.press("Escape");
  assert.equal(await ledger.isVisible(), false);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await unit.click();
  await page.mouse.move(1, 1);
  const settings = page.locator("#aiSettings > summary");
  const credentials = page.locator("#aiCredentials > summary");
  await settings.click();
  assert.doesNotMatch(await labels(), /\p{Script=Han}/u);
  assert.equal(await send.getAttribute("title"), "Send");
  assert.match(await labels(), /Project API key/);
  if (output) await page.locator("#consoleAiView").screenshot({ path: path.join(output, installed ? "english-installed.png" : "english.png") });
  assert.equal(await page.locator("#aiForget").isVisible(), false);
  assert.equal(await page.locator("#aiSave").isVisible(), false);
  assert.equal(await page.locator("#aiSettings p").count(), 0);
  const effort = quick;
  assert.deepEqual(await effort.locator("option:enabled").allTextContents(),
    ["Default", "Low", "Medium", "High", "XHigh", "Max"]);
  const outputLimit = page.locator("#aiLimit");
  const limits = () => outputLimit.locator("option").evaluateAll(nodes => nodes.map(n => n.value));
  const astraCaps = ["1024", "4096", "8192", "16384", "32768", "65536", "128000"];
  assert.equal(await page.locator("#aiLimitToggle").count(), 0);
  assert.deepEqual(await limits(), astraCaps);
  assert.equal(await outputLimit.inputValue(), "4096");
  await outputLimit.selectOption("1024");
  await ready();
  assert.equal(modelWrites.at(-1).limit, 1024);
  await outputLimit.selectOption("8192");
  await ready();
  assert.deepEqual(await limits(), astraCaps);
  assert.equal(await outputLimit.inputValue(), "8192");
  rejectModel = true;
  await outputLimit.selectOption("16384");
  await page.locator("#aiSave").waitFor();
  assert.equal(await page.locator("#aiState").innerText(), "Not saved");
  assert.equal(await page.locator("#aiSave").innerText(), "Retry save");
  assert.equal(await send.isDisabled(), true);
  rejectModel = false;
  await page.locator("#aiSave").click();
  await ready();
  assert.match(await page.locator("#aiActive").textContent(), /16,384/);
  delayModel = true;
  await effort.selectOption("max");
  assert.equal(await outputLimit.locator("option").last().textContent(), "128,000 · Max");
  await outputLimit.selectOption("128000");
  assert.equal(await page.locator("#aiSave").isVisible(), false);
  await ready();
  delayModel = false;
  assert.match(await page.locator("#aiActive").textContent(), /Max.*128,000/);
  assert.equal(await page.locator("#aiState").innerText(), "Saved");
  assert.equal(await page.locator("#aiCancel").isVisible(), false);
  assert.equal(await outputLimit.isVisible(), true);
  assert.equal(modelWrites.at(-1).limit, 128000);
  assert.equal(modelWrites.at(-1).effort, "max");
  assert.equal(calls.length, 0);
  console.log("PASS full output caps, retained selection, failed save and retry, rapid settings autosave");
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await page.setViewportSize({ width: 1210, height: 840 });
  await capture("settings-dark");
  await credentials.click();
  assert.equal(await page.locator("#aiForget").isVisible(), true);
  await page.locator("#aiForget").click();
  await page.locator("#aiDismiss").click();
  await page.locator("#aiQuestion").waitFor({ state: "hidden" });
  await credentials.click();
  await language(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await capture("settings-narrow");
  assert.ok(await page.locator(".ai-sidebar").evaluate(sidebar => sidebar.scrollWidth <= sidebar.clientWidth + 1));
  await page.setViewportSize({ width: 1440, height: 980 });
  await language(false);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await settings.click();
  await arrow.click();
  await page.locator("#aiAdjust").click();
  await page.locator("#aiAmount").fill("abc");
  await page.locator("#aiApply").click();
  assert.match(await page.locator("#aiMoneyError").textContent(), /USD/);
  await language(true);
  assert.match(await page.locator("#aiMoneyError").textContent(), /美元/);
  assert.equal(await page.locator("#aiAmount").inputValue(), "abc");
  await page.locator("#aiBack").click();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 820, height: 750 });
  await arrow.click();
  const area = await ledger.boundingBox();
  assert.ok(area.x >= 0 && area.x + area.width <= 820);
  await capture("narrow");
  // The open balance card overlays the text on narrower windows. Click the
  // exposed left padding of the composer, which also focuses the textarea.
  await page.locator("#aiWriteBox").click({ position: { x: 5, y: 28 } });
  assert.equal(await ledger.isVisible(), false);
  assert.ok(await input.evaluate(node => node === document.activeElement));
  await page.setViewportSize({ width: 1440, height: 980 });
  async function refreshMeter(next, expected) {
    meter = next;
    const refreshed = page.waitForResponse(r => r.url().endsWith("/ai/balance"));
    await arrow.click();
    await refreshed;
    await page.waitForFunction(text => document.getElementById("aiBudgetValue").textContent === text, expected);
    assert.ok(await ledger.isVisible());
    await page.keyboard.press("Escape");
  }
  await refreshMeter({ startCents: 100, spentNano: 1500000000 }, "0%");
  assert.equal(await page.locator("#aiBudget.near-limit").count(), 1);
  await refreshMeter({ startCents: 0, spentNano: 0 }, "$0.00");
  await refreshMeter({ startCents: 5000, spentNano: 12300, reviewOn: "2000-01-01" }, "—");
  assert.match(await page.locator("#aiWarning").textContent(), /已到核对日期/);
  await refreshMeter({ startCents: null, spentNano: 0 }, "—");
  await unit.click();
  assert.equal(await ledger.isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(usageReads, 1);
  meter = null;
  assert.match(await labels(), /项目密钥/);
  assert.equal(await effort.inputValue(), "max");
  assert.match(await page.locator("#aiActive").textContent(), /最高/);
  assert.match(await labels(), /词元/);
  assert.doesNotMatch(await labels(), /API key|tokens/i);
  assert.equal(await send.getAttribute("title"), "发送");
  await input.fill("请用 SVG 画风景");
  await input.press("Shift+Enter");
  assert.equal(await input.inputValue(), "请用 SVG 画风景\n");
  assert.ok((await layout()).Prompt.height >= 50);
  await input.evaluate(el => {
    el.dispatchEvent(new CompositionEvent("compositionstart"));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    el.dispatchEvent(new CompositionEvent("compositionend"));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true }));
  });
  assert.equal(await input.inputValue(), "请用 SVG 画风景\n");
  assert.equal(calls.length, 0);
  delayModel = true;
  await quick.selectOption("high");
  await quick.selectOption("max");
  await input.press("Enter");
  await ready();
  delayModel = false;
  assert.equal(calls[0].payload.tools[0].type, "image_generation");
  assert.equal(calls[0].payload.max_tool_calls, 1);
  assert.equal(calls[0].payload.reasoning.effort, "max");
  assert.equal(calls[0].payload.max_output_tokens, 128000);
  assert.equal(await last.locator("svg").count(), 0);
  await last.locator("img").waitFor();
  await input.fill("Short");
  const shortReply = await layout();
  await input.fill("A longer reply\n".repeat(6));
  const longReply = await layout();
  assert.ok(Math.abs(shortReply.Send.y - longReply.Send.y) <= 1);
  assert.ok(longReply.Prompt.y < shortReply.Prompt.y);
  await input.fill("");
  await language(false);
  assert.equal(await last.locator("[aria-haspopup=dialog]").getAttribute("title"), "Enlarge image");
  assert.equal(await last.locator("[data-label=tokens]").textContent(), "tokens");
  await language(true);
  assert.equal(await last.locator("[aria-haspopup=dialog]").getAttribute("title"), "放大查看");
  assert.equal(await last.locator("[data-label=tokens]").textContent(), "词元");
  assert.deepEqual(await last.locator("img").evaluate(img => [img.naturalWidth, img.naturalHeight]), [2000, 1300]);
  assert.equal(await last.locator("details").evaluate(d => d.open), false);
  await last.locator("[data-label=copyText]").click();
  assert.equal(await page.evaluate(() => window.copiedText), original);
  await last.locator("img").click();
  await page.locator("dialog.ai-lightbox [data-label=copyImage]").click();
  await page.waitForFunction(() => window.copied?.size);
  await page.keyboard.press("Escape");
  const [download] = await Promise.all([page.waitForEvent("download"), last.locator("a[download]").click()]);
  const bytes = fs.readFileSync(await download.path());
  png = bytes.toString("base64");
  assert.equal(bytes.toString("ascii", 1, 4), "PNG");
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [2000, 1300]);
  const copied = () => page.evaluate(async () => {
    const hash = await crypto.subtle.digest("SHA-256", await window.copied.arrayBuffer());
    return Array.from(new Uint8Array(hash)).map(x => x.toString(16).padStart(2, "0")).join("");
  });
  const sha = require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  assert.equal(await copied(), sha);
  if (output) {
    await download.saveAs(path.join(output, "landscape.png"));
    await page.locator(".ai-chat").screenshot({ path: path.join(output, installed ? "installed.png" : "source.png") });
  }
  assert.equal(await page.locator("#aiTool,#aiImage,#aiToolLabel").count(), 0);
  reply = "fixture-image";
  await input.fill("帮我生成一张图");
  await page.evaluate(() => { window.copied = null; document.getElementById("aiSend").click(); document.getElementById("aiSend").click(); });
  await ready();
  assert.equal(calls[1].route, "responses");
  assert.equal(calls[1].payload.tools[0].type, "image_generation");
  assert.equal(calls.length, 2);
  await last.locator("[data-label=copyImage]").click();
  await page.waitForFunction(() => window.copied?.size);
  const imageHash = await copied();
  const [second] = await Promise.all([page.waitForEvent("download"), last.locator("a[download]").click()]);
  assert.equal(require("node:crypto").createHash("sha256").update(fs.readFileSync(await second.path())).digest("hex"), imageHash);
  reply = 'Unsafe <svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>bad()</script></svg>';
  await input.fill("继续");
  await send.click();
  await ready();
  assert.equal(calls[2].payload.input.length, 5);
  assert.equal(calls[2].payload.input[2].content, "帮我生成一张图");
  assert.equal(calls[2].payload.input[4].content[1].type, "input_image");
  assert.equal(calls[2].payload.input[4].content.at(-1).text, "继续");
  assert.equal(calls[2].payload.tools[0].type, "image_generation");
  assert.equal(calls[2].payload.input[1].content, original);
  assert.equal(await last.locator("p").textContent(), reply);
  assert.equal(await last.locator("img,script,svg").count(), 0);
  reply = "Before\n```svg\n" + original.slice(original.indexOf("<svg")) + "\n```\nAfter";
  await input.fill("继续");
  await send.click();
  await ready();
  await last.locator("img").waitFor();
  assert.equal((await last.innerText()).includes("```"), false);
  fail = "timeout";
  await input.fill("保留草稿");
  await send.click();
  await ready();
  assert.equal(await input.inputValue(), "保留草稿");
  assert.equal(calls.length, 5);
  assert.equal(await page.locator("#aiNotice.is-error").count(), 1);
  assert.match(await page.locator("#aiNotice").innerText(), /本机等待 API 回复超时|Console timed out/);
  assert.ok(await page.locator("#aiTimeoutUsage").isVisible());
  assert.ok(await page.locator("#aiReload").isHidden());
  assert.equal(calls[4].payload.stream, true);
  fail = false;
  delayModel = true;
  await quick.selectOption("high");
  await quick.selectOption("max");
  await page.locator("#aiNew").click();
  await ready();
  delayModel = false;
  assert.equal(await page.locator("#aiModel").inputValue(), "gpt-6.3-astra");
  assert.equal(await quick.inputValue(), "max");
  assert.equal(await outputLimit.inputValue(), "128000");
  assert.deepEqual(await limits(), astraCaps);
  assert.equal(await outputLimit.locator("option").last().textContent(), "128,000 · 最高");
  assert.equal(await page.locator("#aiLog img").count(), 0);
  assert.equal(await input.inputValue(), "");
  const actions = page.locator("#aiChatActions");
  assert.equal(await actions.getAttribute("aria-label"), "对话操作");
  assert.equal(await page.locator("#aiRename").isVisible(), false);
  await actions.click();
  await page.locator("#aiRename").click();
  await page.locator("#aiChatName").fill("附件验证");
  assert.equal(await page.locator("#aiAccept").textContent(), "重命名");
  await page.locator("#aiChatName").press("Enter");
  await page.waitForFunction(() => document.getElementById("aiTitle").textContent === "附件验证");
  await ready();
  const nameField = page.locator("#aiChatName");
  await page.locator("#aiThreads [aria-current=true] strong").dblclick();
  await nameField.waitFor();
  assert.deepEqual(await nameField.evaluate(el => [el.value, el.selectionStart, el.selectionEnd]), ["附件验证", 0, 4]);
  await nameField.fill("   ");
  assert.equal(await page.locator("#aiAccept").isDisabled(), true);
  await nameField.press("Escape");
  assert.equal(await page.locator("#aiTitle").innerText(), "附件验证");
  await settings.click();
  await page.locator("#aiFetch").click();
  await effort.selectOption("max");
  await page.locator("#aiModel").selectOption("gpt-5.4-mini");
  assert.deepEqual(await effort.locator('[value="max"]').evaluate(o => [o.hidden, o.disabled]), [true, true]);
  assert.equal(await effort.inputValue(), "");
  await effort.selectOption("xhigh");
  await ready();
  assert.equal(await page.locator("#aiSave").isVisible(), false);
  assert.equal(modelWrites.at(-1).model, "gpt-5.4-mini");
  assert.equal(modelWrites.at(-1).effort, "xhigh");
  await settings.click();
  const draft = "请分析这些附件。";
  await input.fill(draft);
  assert.equal(await more.getAttribute("aria-label"), "添加附件");
  await (await openPicker(more)).setFiles({ name: "说明.txt", mimeType: "text/plain", buffer: Buffer.from("Sample note") });
  await ready();
  await page.evaluate(() => {
    const drop = new DataTransfer();
    drop.items.add(new File(["name,count\nb,1"], "表格.csv", { type: "text/csv" }));
    document.querySelector("#aiPrompt").dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: drop }));
  });
  await ready();
  await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([window.copied], "paste.png", { type: "image/png" }));
    document.querySelector("#aiPrompt").dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData: transfer }));
  });
  await ready();
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 3);
  assert.equal(calls.length, 5);
  await page.locator("#aiFiles .ai-file").first().locator("button").first().click();
  assert.equal(await page.locator(".ai-file-view pre").textContent(), "Sample note");
  await page.keyboard.press("Escape");
  await page.locator("#aiFiles img").click();
  await page.locator(".ai-file-view img").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#aiPicker").setInputFiles([
    { name: "bad.exe", mimeType: "application/octet-stream", buffer: Buffer.from("unsupported") },
    { name: "extra.json", mimeType: "application/json", buffer: Buffer.from("{}") }
  ]);
  await ready();
  assert.match(await page.locator("#aiNotice").textContent(), /bad.exe/);
  await language(false);
  assert.match(await page.locator("#aiNotice").textContent(), /Not added · bad.exe/);
  const chip = page.locator("#aiFiles .ai-file").first().locator("button");
  assert.equal(await chip.first().getAttribute("title"), "说明.txt · Preview file");
  assert.equal(await chip.last().getAttribute("aria-label"), "Remove file 说明.txt");
  assert.equal(await page.locator("#aiReferenceHint").count(), 0);
  assert.equal(await input.inputValue(), draft);
  await language(true);
  assert.equal(await chip.last().getAttribute("aria-label"), "移除附件 说明.txt");
  assert.match(await page.locator("#aiNotice").textContent(), /未添加 · bad.exe/);
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 4);
  await page.locator("#aiFiles .ai-file").last().locator("button").last().click();
  await ready();
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 3);
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await ready();
  assert.equal(await page.locator("#aiTitle").textContent(), "附件验证");
  assert.equal(await input.inputValue(), draft);
  await page.locator("#aiFiles img").waitFor();
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 3);
  assert.match(await page.locator("#aiActive").textContent(), /gpt-5.4-mini/);
  if (output) await page.locator("#consoleAiView").screenshot({ path: path.join(output, installed ? "threads-installed.png" : "threads-source.png") });
  reply = "## Sample\n**Code**\n```js\nconst x = 1;\n```";
  await send.click();
  await ready();
  assert.equal(calls[5].payload.model, "gpt-5.4-mini");
  assert.equal(calls[5].payload.reasoning.effort, "xhigh");
  await last.locator("[data-label=copyCode]").click();
  assert.equal(await page.evaluate(() => window.copiedText), "const x = 1;");
  assert.equal(calls[5].payload.input.length, 1);
  assert.deepEqual(calls[5].payload.input[0].content.map(p => p.type), ["input_text", "input_file", "input_file", "input_image"]);
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 0);
  slowOpen = true;
  await page.locator("#aiThreads button").filter({ hasText: "SVG" }).dblclick();
  await nameField.waitFor();
  slowOpen = false;
  assert.match(await nameField.inputValue(), /SVG/);
  await nameField.fill("SVG 作品");
  await nameField.press("Enter");
  await page.waitForFunction(() => document.getElementById("aiTitle").textContent === "SVG 作品");
  await ready();
  assert.equal(await input.inputValue(), "保留草稿");
  assert.equal(await page.locator("#aiThreads strong").filter({ hasText: "附件验证" }).count(), 1);
  console.log("PASS double-click active and loading chats, blank title, cancel, correct target and draft");
  assert.match(await page.locator("#aiActive").textContent(), /gpt-6.3-astra/);
  assert.equal(await effort.inputValue(), "max");
  const savedImage = page.locator("#aiLog .assistant").nth(1);
  // History images are intentionally read on demand as the user scrolls.
  await savedImage.scrollIntoViewIfNeeded();
  await savedImage.locator("[data-label=reuse]").click();
  await ready();
  reply = "fixture-image";
  await input.fill("帮我生成一张图");
  await send.click();
  await ready();
  assert.equal(calls[6].route, "responses");
  assert.ok(calls[6].payload.input.at(-1).content.some(part => part.type === "input_image"));
  assert.equal(calls[6].payload.tools[0].type, "image_generation");
  await page.locator("#aiThreads button").filter({ hasText: "附件验证" }).dblclick({ delay: 90 });
  await nameField.waitFor();
  assert.equal(await nameField.inputValue(), "附件验证");
  await nameField.press("Escape");
  await ready();
  await language(false);
  const archiveCurrent = async () => { await actions.click(); await page.locator("#aiThreadRemove").click(); };
  await archiveCurrent();
  const undo = page.locator("#aiUndo");
  const archive = page.locator("#aiArchive summary");
  const archived = page.locator("#aiArchiveList .ai-row");
  const dialog = page.locator("#aiQuestion");
  await undo.waitFor();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await undo.textContent(), "Undo");
  assert.equal(await archived.count(), 1);
  assert.equal(await page.locator("#aiThreads button").count(), 1);
  await undo.click();
  await ready();
  assert.equal(await page.locator("#aiTitle").textContent(), "附件验证");
  assert.equal(await page.locator("#aiLog .ai-file").count(), 3);
  assert.equal(await page.locator("#aiThreads button").count(), 2);
  await language(true);
  await archiveCurrent();
  await undo.waitFor();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await undo.textContent(), "撤销");
  await page.waitForFunction(() => document.querySelectorAll("#aiThreads button").length === 1);
  await ready();
  assert.equal(await page.locator("#aiThreads button").count(), 1);
  await page.locator("#aiNew").click();
  await ready();
  assert.equal(await page.locator("#aiModel").inputValue(), "gpt-5.4-mini");
  assert.equal(await quick.inputValue(), "xhigh");
  // A second drop and a paste while the first upload is still in flight.
  await page.evaluate(base64 => {
    const blob = new Blob([Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))], { type: "image/png" });
    for (const name of ["a.png", "b.png", "c.png"]) {
      const dt = new DataTransfer();
      dt.items.add(new File([blob], name, { type: blob.type }));
      document.getElementById("aiPrompt").dispatchEvent(name === "c.png" ?
        new ClipboardEvent("paste", { bubbles: true, clipboardData: dt }) :
        new DragEvent("drop", { bubbles: true, dataTransfer: dt }));
    }
  }, png);
  await ready();
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 3);
  await language(false);
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 3);
  await language(true);
  const web = page.locator("#aiWebChip");
  await input.fill("请联网搜索相似的图片。");
  assert.equal(await web.isVisible(), true);
  assert.equal(await send.isDisabled(), true);
  assert.match(await page.locator("#aiWebHint").innerText(), /移除附件/);
  await web.click();
  assert.equal(await web.isVisible(), false);
  assert.equal(await page.locator("#aiWebHint").isVisible(), false);
  assert.equal(await send.isEnabled(), true);
  await input.fill("请对比这三张图。");
  reply = "All three";
  hold = true;
  await send.click();
  const thinking = page.locator("#aiLog .ai-thinking");
  await thinking.waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(await input.isEnabled(), true);
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 0);
  assert.equal(await page.locator("#aiLog .user .ai-file").count(), 3);
  assert.match(await page.locator("#aiLog .user").innerText(), /请对比这三张图/);
  assert.match(await thinking.innerText(), /正在思考/);
  await capture("thinking");
  const active = page.locator("#aiThreads [aria-current=true]");
  await active.click({ button: "right" });
  assert.equal(await page.locator("#aiThreadRemove").isDisabled(), true);
  await page.keyboard.press("Escape");
  const next = "好的，按刚才讨论的方案画出来吧。";
  const nextSaved = draftSaved(next);
  await input.fill(next);
  await input.press("Control+Enter");
  assert.equal(await send.isDisabled(), true);
  await nextSaved;
  await page.locator("#aiThreads button").filter({ hasText: "SVG" }).click();
  await ready();
  assert.equal(await thinking.count(), 0);
  await page.locator("#aiThreads button").filter({ hasText: "请对比这三张图" }).click();
  await thinking.waitFor();
  assert.equal(await page.locator("#aiLog .user").count(), 1);
  assert.equal(await input.inputValue(), next);
  assert.equal(calls.length, 8);
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await thinking.waitFor();
  await language(true);
  assert.equal(await input.inputValue(), next);
  assert.equal(await page.locator("#aiLog .user").count(), 1);
  assert.equal(await page.locator("#aiLog .user .ai-file").count(), 3);
  hold = false; resume();
  await ready();
  assert.equal(calls[7].payload.input[0].content.filter(p => p.type === "input_image").length, 3);
  assert.equal(await last.locator("p").textContent(), reply);
  assert.equal(await input.inputValue(), next);
  assert.equal(await page.locator("#aiLog .user").count(), 1);
  reply = "fixture-image";
  await input.press("Control+Enter");
  await ready();
  assert.equal(calls.length, 9);
  assert.equal(calls[8].route, "responses");
  assert.equal(calls[8].payload.tools[0].model, "gpt-image-2.6-flare");
  assert.equal(calls[8].payload.input[0].content.length, 4);
  await last.locator("img").waitFor();
  assert.match(await last.innerText(), /A new image/);
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await ready();
  await last.locator("img").waitFor();
  assert.match(await last.innerText(), /A new image/);
  assert.equal(await page.locator("#aiLog .ai-file").count(), 3);
  assert.equal(calls.length, 9);
  const q = "请联网搜索 CodexControlConsole 的 GitHub 发布页";
  await input.fill(q);
  assert.equal(await web.isVisible(), true);
  assert.equal(await page.locator("#aiWebHint").isVisible(), false);
  await web.click();
  assert.equal(await web.isVisible(), false);
  await input.fill(""); await input.fill(q);
  assert.equal(await web.isVisible(), true);
  assert.equal(await send.getAttribute("title"), "搜索");
  await send.click();
  await ready();
  assert.equal(calls.length, 10);
  const search = calls[9].payload;
  assert.deepEqual(search.tools, [{ type: "web_search" }]);
  assert.deepEqual(search.input, [{ role: "user", content: q }]);
  assert.equal(search.tool_choice, "required");
  assert.equal(search.store, false);
  assert.equal(await web.isVisible(), false);
  const links = last.locator(".ai-citation");
  assert.equal(await links.count(), 2);
  assert.equal(await links.first().getAttribute("href"), "https://github.com/tx74666/CodexControlConsole/releases");
  assert.equal(await links.first().getAttribute("rel"), "noopener noreferrer");
  assert.match(await last.innerText(), /🧭 公开仓库.*发布页。1 · github.com/);
  assert.match(await last.innerText(), /也可查看代码。2 · github.com/);
  await last.locator("[data-label=copy]").click();
  assert.match(await page.evaluate(() => window.copiedText), /github.com\/tx74666\/CodexControlConsole/);
  await capture("web-search");
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await ready();
  await language(false);
  assert.equal(await links.count(), 2);
  assert.match(await last.innerText(), /Searched the web/);
  await input.fill("Please search the web for a public release");
  assert.equal(await web.isVisible(), true);
  assert.equal(await web.locator("span").textContent(), "Web search");
  assert.equal(await send.getAttribute("title"), "Search");
  await input.fill("What is web search?");
  assert.equal(await web.isVisible(), false);
  await input.fill("");
  assert.equal(calls.length, 10);
  const other = page.locator("#aiThreads button").filter({ hasText: "SVG" });
  const threadRemove = page.locator("#aiThreadRemove");
  await input.fill("Keep this draft");
  await other.click({ button: "right" });
  assert.equal(await threadRemove.innerText(), "Archive chat");
  await capture("thread-menu");
  await threadRemove.click();
  await other.waitFor({ state: "detached" });
  await undo.waitFor();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await archived.count(), 2);
  assert.equal(await input.inputValue(), "Keep this draft");
  await undo.click();
  await ready();
  assert.equal(await input.inputValue(), "Keep this draft");
  assert.equal(await other.count(), 1);
  await language(true);
  await other.click({ button: "right" });
  assert.equal(await threadRemove.innerText(), "移入归档");
  await threadRemove.click();
  await other.waitFor({ state: "detached" });
  await ready();
  assert.equal(await dialog.isVisible(), false);
  await archive.click();
  await archived.first().waitFor();
  assert.match(await archive.innerText(), /归档/);
  assert.equal(await archived.count(), 2);
  const clearArchive = page.locator("#aiClearArchive");
  assert.equal(await clearArchive.innerText(), "清空全部");
  assert.equal(await archived.first().locator("button svg").count(), 2);
  assert.equal(await archived.first().locator(".ai-restore").getAttribute("title"), "恢复");
  assert.equal(await archived.first().locator(".ai-purge").getAttribute("title"), "永久删除");
  await capture("archive");
  assert.equal(await input.inputValue(), "Keep this draft");
  assert.equal(await links.count(), 2);
  await language(false);
  hold = true; fail = true; resume = null;
  await input.fill("Create a picture");
  await send.click();
  await thinking.waitFor();
  assert.ok(await thinking.isVisible());
  await Promise.all([draftSaved("My next draft"), input.fill("My next draft")]);
  hold = false; resume();
  await ready();
  assert.equal(await input.inputValue(), "My next draft");
  assert.match(await page.locator("#aiLog .user").last().innerText(), /Create a picture/);
  assert.equal(await page.locator("#aiNotice.is-error").count(), 1);
  assert.equal(calls.length, 11);
  fail = false;
  hold = true; resume = null; reply = "A successful reply";
  await send.click();
  await thinking.waitFor();
  for (let i = 0; !resume && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(typeof resume, "function");
  await input.fill("Draft typed just before the reply");
  hold = false; resume();
  await ready();
  assert.equal(await input.inputValue(), "Draft typed just before the reply");
  assert.match(await last.innerText(), /A successful reply/);
  assert.equal(calls.length, 12);
  await active.click({ button: "right" });
  await threadRemove.click();
  await page.waitForFunction(() => !document.getElementById("aiLog").childElementCount);
  await ready();
  assert.equal(await dialog.isVisible(), false);
  assert.equal(await input.inputValue(), "");
  assert.equal(await page.locator("#aiThreads button").count(), 1);
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await ready();
  await language(false);
  await archive.click();
  assert.match(await archive.innerText(), /Archive/);
  assert.equal(await archived.count(), 3);
  assert.equal(await clearArchive.innerText(), "Clear all");
  assert.equal(await archived.first().locator(".ai-restore").getAttribute("title"), "Restore");
  await archived.first().getByRole("button", { name: /^Restore ·/ }).click();
  await ready();
  assert.equal(await input.inputValue(), "Draft typed just before the reply");
  assert.equal(await page.locator("#aiLog .ai-file").count(), 3);
  assert.match(await last.innerText(), /A successful reply/);
  assert.equal(await links.count(), 0);
  assert.equal(await page.locator("#aiLog .ai-citation").count(), 2);
  assert.equal(await archived.count(), 2);
  assert.equal(await page.locator("#aiThreads button").count(), 1);
  await archiveCurrent();
  await undo.waitFor();
  await input.fill("Keep my new chat");
  await undo.click();
  await ready();
  assert.equal(await page.locator("#aiThreads button").count(), 2);
  await page.locator("#aiThreads button").filter({ hasText: "Keep my new chat" }).click();
  await ready();
  assert.equal(await input.inputValue(), "Keep my new chat");
  await page.locator("#aiThreads button").filter({ hasText: "请对比这三张图" }).click();
  await ready();
  assert.equal(calls.length, 12);
  await capture("archive-restored");
  const purge = archived.first().getByRole("button", { name: /^Delete permanently ·/ });
  const currentDraft = await input.inputValue();
  const target = await archived.first().locator("strong").textContent();
  await purge.click();
  assert.equal(await dialog.locator("#aiQuestionDetail").textContent(), target);
  await page.locator("#aiDismiss").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await archived.count(), 2);
  await purge.click();
  await page.locator("#aiAccept").click();
  await archived.nth(1).waitFor({ state: "detached" });
  await page.locator("#aiThreads button").filter({ hasText: "Keep my new chat" }).click({ button: "right" });
  await page.locator("#aiThreadRemove").click();
  await archived.nth(1).waitFor();
  await clearArchive.click();
  assert.match(await dialog.innerText(), /Archive · 2/);
  await page.locator("#aiAccept").click();
  await clearArchive.waitFor({ state: "hidden" });
  assert.equal(await archived.count(), 0);
  assert.equal(await undo.isVisible(), false);
  assert.match(await page.locator("#aiArchiveList").innerText(), /No archived chats/);
  assert.equal(await input.inputValue(), currentDraft);
  assert.equal(await page.locator("#aiLog .ai-file").count(), 3);
  await page.locator("#aiNew").click();
  await ready();
  await input.fill("你能看到我的 RR 仓库吗");
  await input.press("Enter");
  await ready();
  assert.match(await last.innerText(), /demo-org\/Random-Realm/);
  assert.equal(await last.locator("a").getAttribute("href"), "https://github.com/demo-org/Random-Realm");
  await input.fill("当前分支是什么");
  await input.press("Enter");
  await ready();
  assert.match(await last.innerText(), /main/);
  assert.equal(calls.length, 12);
  await capture("repo");
  reply = "Hello";
  await input.fill("Hello");
  await input.press("Enter");
  await ready();
  assert.equal(calls.length, 13);
  assert.deepEqual(calls[12].payload.input, [{ role: "user", content: "Hello" }]);
  await language(false);
  await input.fill("Draft ");
  const mic = page.locator("#aiDictate");
  const recording = page.locator("#aiVoicePanel[data-state=recording]");
  const voiceAttach = recording.locator("#aiVoiceAttach");
  const voiceFiles = page.locator("#aiFiles .ai-file");
  let voiceSends = 0, uploads = 0;
  page.on("request", request => {
    if (request.url().endsWith("/chat-send")) voiceSends++;
    if (request.url().endsWith("/chat-attach")) uploads++;
  });
  const checkRecording = async () => {
    assert.ok(await recording.isVisible());
    assert.equal(await page.evaluate(() => testMic.readyState), "live");
  };
  const pickVoiceImage = async () => {
    const picker = await openPicker(voiceAttach, true);
    await picker.setFiles({ name: "speaking.png", mimeType: "image/png", buffer: bytes });
    await voiceFiles.locator('img[alt="speaking.png"]').waitFor();
    await checkRecording();
  };
  const visibility = hidden => page.evaluate(value => {
    Object.defineProperty(document, "hidden", { configurable: true, value });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: value ? "hidden" : "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const stopForDictation = async button => {
    holdDictation = true;
    const pending = page.waitForRequest(req => req.url().endsWith("/dictate"));
    await page.locator(button).click();
    await pending;
    await visibility(true);
    assert.equal(await page.evaluate(() => testMic.readyState), "ended");
    assert.equal(await page.locator("#aiVoicePanel").getAttribute("data-state"), "transcribing");
    holdDictation = false;
    releaseDictation();
  };
  await page.evaluate(() => {
    // Never request the machine's microphone, connect a real peer or play audio.
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("denied", "NotAllowedError"); };
  });
  await mic.click();
  await page.waitForFunction(() => document.querySelector("#aiVoiceError").textContent.includes("Allow microphone"));
  assert.equal(await input.inputValue(), "Draft ");
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = new AudioContext().createMediaStreamDestination().stream;
      window.testMic = stream.getAudioTracks()[0];
      return stream;
    };
    window.nativeRecorder = window.MediaRecorder;
    window.MediaRecorder = class {
      static isTypeSupported() { return true; }
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.ondataavailable({ data: new Blob([new Uint8Array(256)]) });
        this.onstop();
      }
    };
    window.RTCPeerConnection = class {
      createDataChannel() {
        return window.testChannel = { readyState: "open", send() {}, close() {} };
      }
      addTrack() {}
      createOffer() { return { sdp: "fixture" }; }
      setLocalDescription() {}
      setRemoteDescription() { window.testChannel.onopen(); }
      close() {}
    };
  });
  await mic.click();
  const voiceActions = page.locator("#aiVoicePanel button:visible:not(#aiVoiceAttach)");
  await page.waitForFunction(() => !document.querySelector("#aiVoiceSend").disabled);
  assert.ok(await voiceAttach.isVisible());
  assert.equal(await voiceAttach.getAttribute("aria-label"), "Add images");
  assert.equal(await voiceAttach.getAttribute("aria-controls"), "aiPicker");
  assert.equal(await voiceAttach.locator("svg path").getAttribute("d"), await more.locator("svg path").getAttribute("d"));
  assert.equal(await page.locator("#aiVoiceOriginal").isVisible(), true);
  assert.equal(await page.locator("#aiVoiceOriginal").textContent(), "Draft ");
  assert.deepEqual(await voiceActions.evaluateAll(buttons => buttons.map(b => b.title)),
    ["Cancel dictation", "Stop and keep as draft", "Transcribe and send"]);
  const wave = await page.locator("#aiWave").boundingBox();
  assert.ok((await page.locator("#aiVoiceDraft").boundingBox()).y < wave.y);
  assert.ok((await voiceActions.first().boundingBox()).x < wave.x && wave.x + wave.width <= (await voiceActions.nth(1).boundingBox()).x);
  assert.ok((await voiceActions.nth(1).boundingBox()).x < (await voiceActions.last().boundingBox()).x);
  await capture("dictation-actions");
  // A drop bypasses the image accept filter. It must not attach a document
  // or interrupt recording, and a subsequent image can still be accepted.
  const beforeInvalidDrop = uploads;
  await recording.evaluate(panel => {
    const dt = new DataTransfer();
    dt.items.add(new File(["not an image"], "document.txt", { type: "text/plain" }));
    panel.dispatchEvent(new DragEvent("drop", { bubbles:true, dataTransfer:dt }));
  });
  await checkRecording();
  assert.match(await page.locator("#aiNotice").textContent(), /PNG.*JPEG.*WebP.*GIF/);
  assert.equal(await voiceFiles.count(), 0);
  assert.equal(uploads, beforeInvalidDrop);
  for (const event of ["paste", "drop"]) {
    await recording.evaluate((panel, { event, png }) => {
      const dt = new DataTransfer();
      const image = Uint8Array.from(atob(png), ch => ch.charCodeAt(0));
      dt.items.add(new File([image], event + ".png", { type: "image/png" }));
      const target = event === "paste" ? document.body : panel;
      target.dispatchEvent(event === "paste"
        ? new ClipboardEvent("paste", { bubbles: true, clipboardData: dt })
        : new DragEvent("drop", { bubbles: true, dataTransfer: dt }));
    }, { event, png });
    await voiceFiles.locator(`img[alt="${event}.png"]`).waitFor();
    await checkRecording();
  }
  await voiceFiles.filter({ hasText: "drop.png" }).locator("button").last().click();
  await voiceFiles.filter({ hasText: "drop.png" }).waitFor({ state: "detached" });
  await checkRecording();
  assert.equal(voiceSends, 0);
  await capture("dictation-image");
  await visibility(true);
  assert.equal(await page.evaluate(() => testMic.readyState), "live");
  await visibility(false);
  assert.equal(await page.locator("#aiVoicePanel").getAttribute("data-state"), "recording");
  await page.locator("#aiVoiceCancel").click();
  await ready();
  assert.equal(await input.inputValue(), "Draft ");
  assert.equal(await page.evaluate(() => testMic.readyState), "ended");
  assert.equal(dictations.length, 0);
  assert.equal(await voiceFiles.count(), 1);
  assert.ok(await voiceFiles.locator('img[alt="paste.png"]').isVisible());
  await voiceFiles.locator("button").last().click();
  await ready();
  assert.equal(await voiceFiles.count(), 0);
  assert.equal(voiceSends, 0);
  await mic.click();
  await page.waitForFunction(() => !document.querySelector("#aiVoiceStop").disabled);
  await language(true);
  // A slow draft attachment must not consume the send action or race the
  // transcript's own write to the same chat revision.
  let finishUpload;
  const uploading = new Promise(resolve => {
    finishUpload = resolve;
  });
  await page.route("**/api/workflow/ai/chat-attach", async route => {
    await uploading;
    await route.fallback();
  }, {times: 1});
  const held = page.waitForRequest(req => req.url().endsWith("/chat-attach"));
  assert.equal(await voiceAttach.getAttribute("aria-label"), "添加图片");
  await (await openPicker(voiceAttach, true)).setFiles({ name: "pending.png", mimeType: "image/png", buffer: bytes });
  await held;
  assert.ok(await page.locator("#aiVoiceSend").isDisabled());
  assert.ok(await page.locator("#aiVoiceStop").isEnabled());
  await stopForDictation("#aiVoiceStop");
  await page.waitForSelector('#aiVoicePanel[data-state="saving"]');
  assert.equal(voiceSends, 0);
  finishUpload();
  await page.waitForFunction(() => document.querySelector("#aiPrompt").value === "Draft Spoken text.");
  await visibility(false);
  await voiceFiles.locator('img[alt="pending.png"]').waitFor();
  await voiceFiles.locator("button").last().click();
  await ready();
  await language(false);
  assert.equal(calls.length, 13);
  assert.equal(dictations.length, 1);
  console.log("PASS minimized recording and transcription, language change and no surprise send");
  await (await openPicker(more)).setFiles([]); // Normal plus clears the dictation image filter.
  assert.equal(voiceSends, 0);
  assert.equal(await input.inputValue(), "Draft Spoken text.");
  assert.equal(await page.evaluate(() => testMic.readyState), "ended");
  assert.equal(calls.length, 13);
  await input.fill("Voice draft ");
  await mic.click();
  await page.waitForFunction(() => !document.querySelector("#aiVoiceSend").disabled);
  await pickVoiceImage();
  assert.equal(voiceSends, 0);
  await stopForDictation("#aiVoiceSend");
  await page.evaluate(() => document.querySelector("#aiVoiceSend").click());
  await page.waitForFunction(() => document.querySelector("#aiLog .user:last-of-type") || document.querySelector("#aiLog").textContent.includes("Voice draft Spoken text."));
  await visibility(false);
  await ready();
  assert.equal(calls.length, 14);
  assert.equal(await input.inputValue(), "");
  assert.match(await page.locator("#aiLog .user").last().innerText(), /Voice draft Spoken text\./);
  assert.equal(voiceSends, 1);
  assert.equal(await voiceFiles.count(), 0);
  const spoken = calls.at(-1).payload.input.at(-1).content;
  assert.deepEqual(spoken.map(part => part.type), ["input_text", "input_image"]);
  assert.equal(spoken[0].text, "Voice draft Spoken text.");
  assert.ok(spoken[1].image_url === "data:image/png;base64," + png, "send the exact image picked while speaking");
  assert.equal(calls.at(-1).payload.tools[0].type, "image_generation");
  console.log("PASS voice permissions, image-only plus, cancel, dictation, exact picture and draft preservation");
  await input.fill("Retry ");
  failDictation = true;
  await mic.click();
  await page.locator("#aiVoiceSend").click();
  const retry = page.locator("#aiVoiceError button").first();
  await retry.waitFor();
  assert.equal(await input.inputValue(), "Retry ");
  assert.equal(await page.evaluate(() => testMic.readyState), "ended");
  failDictation = false;
  await retry.click();
  await page.waitForFunction(() => document.querySelector("#aiPrompt").value === "Retry Spoken text.");
  assert.equal(dictations.length, 4);
  assert.equal(dictations[2], dictations[3]);
  assert.equal(calls.length, 14);
  await input.fill("");
  await mic.click();
  await page.waitForFunction(() => !document.querySelector("#aiVoiceStop").disabled);
  await page.evaluate(() => { document.getElementById("consoleAiView").hidden = true; });
  await page.waitForFunction(() => testMic.readyState === "ended");
  await page.evaluate(() => { document.getElementById("consoleAiView").hidden = false; });
  await retry.waitFor();
  assert.equal(dictations.length, 4);
  assert.equal(await page.evaluate(() => ConsoleAI.hasDraft()), true);
  await page.locator("#aiVoiceError button").last().click();
  assert.equal(await retry.count(), 0);
  assert.equal(await input.inputValue(), "");
  console.log("PASS manual retry of the same clip as draft, exit module releases mic and discard stays local");
  // Capture a generated, disconnected audio stream using Edge's actual encoder.
  // No system microphone, audio output or paid transcription is involved.
  await page.evaluate(() => {
    window.MediaRecorder = window.nativeRecorder;
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = window.toneContext = new AudioContext();
      await ctx.resume();
      const tone = ctx.createOscillator(), sink = ctx.createMediaStreamDestination();
      tone.connect(sink);
      tone.start();
      window.testMic = sink.stream.getAudioTracks()[0];
      return sink.stream;
    };
  });
  await mic.click();
  await page.waitForFunction(() => !document.querySelector("#aiVoiceStop").disabled);
  await pickVoiceImage();
  await visibility(true);
  await page.waitForFunction(() => toneContext.currentTime > 1.4);
  await visibility(false);
  await page.locator("#aiVoiceStop").click();
  await page.waitForFunction(() => document.querySelector("#aiPrompt").value === "Spoken text.");
  assert.equal(await page.evaluate(() => testMic.readyState), "ended");
  await page.evaluate(() => toneContext.close());
  assert.ok(Buffer.from(dictations.at(-1), "base64").length > 1000);
  assert.equal(dictations.length, 5);
  assert.equal(calls.length, 14);
  assert.equal(voiceSends, 1);
  assert.ok(await voiceFiles.locator('img[alt="speaking.png"]').isVisible());
  await voiceFiles.locator("button").last().click();
  await ready();
  assert.equal(await voiceFiles.count(), 0);
  console.log("PASS pick, paste, drop and remove during recording, draft on cancel or stop, one explicit send with image");
  await input.fill("");
  console.log("PASS native MediaRecorder with synthetic audio spanning a visibility change");
  // Feed a real AudioWorklet and MediaRecorder from the oscillator. The
  // transcription data channel is local to this page and has no network peer.
  await page.evaluate(() => {
    RTCPeerConnection.prototype.addTransceiver = () => {};
    RTCPeerConnection.prototype.createDataChannel = () => {
      window.liveFrames = 0;
      return window.testChannel = {
        readyState: "open", close() { this.readyState = "closed"; },
        emit(type, values) { this.onmessage({ data: JSON.stringify({ type, item_id: "d", ...values }) }); },
        send(data) {
          const e = JSON.parse(data);
          if (e.type === "input_audio_buffer.append" && atob(e.audio).length === 4800) window.liveFrames++;
          if (e.type === "input_audio_buffer.commit") {
            this.emit("conversation.item.input_audio_transcription.completed", { transcript: "请保留之前的文字。" });
            this.emit("input_audio_buffer.committed");
          }
        }
      };
    };
  });
  await language(true);
  const voiceOriginal = "先把这段话留在输入框里。\n最后再确认。";
  const cursor = voiceOriginal.indexOf("最后");
  const liveStart = async () => {
    await input.fill(voiceOriginal);
    await input.evaluate((field, pos) => field.setSelectionRange(pos, pos), cursor);
    await page.evaluate(() => { window.liveFrames = 0; });
    await mic.click();
    await page.waitForFunction(() => liveFrames > 1);
    await page.evaluate(() => {
      for (const delta of ["请保留", "这一句"]) testChannel.emit("conversation.item.input_audio_transcription.delta", { delta });
    });
    assert.equal(await page.locator("#aiVoiceInterim").innerText(), "请保留这一句");
    assert.equal(await page.locator("#aiVoiceDraft").textContent(), voiceOriginal.slice(0, cursor) + "请保留这一句" + voiceOriginal.slice(cursor));
    assert.equal(await input.inputValue(), voiceOriginal);
  };
  await liveStart();
  if (output) await page.locator("#aiVoicePanel").screenshot({ path: path.join(output, "live-draft" + (installed ? "-installed.png" : "-source.png")) });
  await page.locator("#aiVoiceCancel").click();
  await ready();
  assert.equal(await input.inputValue(), voiceOriginal);
  await page.evaluate(() => toneContext.close());
  await liveStart();
  await page.locator("#aiVoiceStop").click();
  await ready();
  assert.equal(await input.inputValue(), voiceOriginal.slice(0, cursor) + "请保留之前的文字。" + voiceOriginal.slice(cursor));
  await page.evaluate(() => toneContext.close());
  await liveStart();
  await page.evaluate(() => testChannel.onerror());
  await page.locator("#aiVoiceSend").click();
  await retry.waitFor();
  assert.equal(await input.inputValue(), voiceOriginal);
  assert.equal(dictations.length, 5);
  assert.equal(calls.length, 14);
  await page.locator("#aiVoiceError button").last().click();
  await page.evaluate(() => {
    delete RTCPeerConnection.prototype.addTransceiver;
    return toneContext.close();
  });
  await language(false);
  await input.fill("");
  console.log("PASS draft and live partials at caret, cancel, final once, disconnect without resend");
  const notion = page.locator("#aiNotionChip");
  await input.fill("不要查 Notion，直接画 Mira");
  assert.equal(await notion.isVisible(), false);
  await input.fill("请参照 Notion 的设定重画 COSHA、Mira 和黑猫大王");
  assert.equal(await notion.isVisible(), true);
  await notion.click();
  assert.equal(await notion.isVisible(), false);
  await input.fill("");
  await input.fill("请参照 Notion 的设定重画 COSHA、Mira 和黑猫大王");
  assert.equal(await notion.isVisible(), true);
  await capture("notion");
  reply = "fixture-image";
  await send.click(); await ready();
  assert.equal(calls.length, 15);
  assert.equal(calls.at(-1).payload.tools[0].type, "image_generation");
  assert.match(calls.at(-1).payload.input.at(-1).content.at(-1).text, /reference-only-data/);
  assert.equal(await last.locator(".ai-notion-sources a").getAttribute("href"),
    "https://app.notion.com/p/12345678123443218000123456789012");
  assert.doesNotMatch(await last.innerText(), /reference-only-data/);
  assert.equal(await notion.isVisible(), false);
  await input.fill("Read Notion absent");
  await send.click(); await ready();
  assert.equal(calls.length, 15);
  assert.equal(await input.inputValue(), "Read Notion absent");
  assert.match(await page.locator("#aiNotice").innerText(), /No matching Notion/);
  await notion.click();
  reply = "Ordinary turn";
  await input.fill("hello"); await send.click(); await ready();
  assert.equal(calls.length, 16);
  assert.doesNotMatch(JSON.stringify(calls.at(-1).payload), /reference-only-data/);
  console.log("PASS read-only Notion selection, image context, links, one-turn scope and draft on missing source");
  const stop = page.locator("#aiStop"), unqueue = page.locator("#aiUnqueue");
  hold = true; reply = "Too late";
  await input.fill("Hold the next answer");
  await input.press("Enter"); await thinking.waitFor();
  await page.waitForFunction(() => !document.getElementById("aiStop").disabled);
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await thinking.waitFor();
  await language(false);
  await stop.waitFor();
  assert.equal(await stop.getAttribute("aria-label"), "Stop generating");
  await page.locator("#aiLog .ai-picture img").last().waitFor();
  await page.evaluate(() => {
    const body = document.getElementById("aiBody");
    body.scrollTop = Math.max(0, body.scrollHeight - body.clientHeight - 240);
    window.oldImage = Array.from(document.querySelectorAll("#aiLog .ai-picture img")).at(-1);
    window.oldTop = body.scrollTop;
  });
  const before = progressChecks;
  await page.waitForTimeout(5350);
  assert.ok(progressChecks >= before + 2);
  const stable = () => page.evaluate(() => window.oldImage.isConnected && window.oldImage.naturalWidth > 0 &&
    Math.abs(document.getElementById("aiBody").scrollTop - window.oldTop) <= 1);
  assert.ok(await stable(), "polling must keep old image nodes and reader position");
  await capture("stop");
  await input.fill("Keep my draft"); await input.press("Enter");
  await unqueue.waitFor();
  assert.equal(await input.getAttribute("readonly"), "");
  await capture("queue");
  await stop.click(); await ready();
  assert.match(await last.innerText(), /Generation stopped/);
  assert.equal(await input.inputValue(), "Keep my draft");
  assert.ok(await stable(), "stop must not replace existing images or jump to bottom");
  hold = false; resume();
  await page.waitForTimeout(250);
  assert.equal(calls.length, 17);
  assert.doesNotMatch(await page.locator("#aiLog").innerText(), /Too late/);
  hold = true; reply = "First";
  await input.fill("One"); await send.click(); await thinking.waitFor();
  await input.fill("Two"); await send.click(); await unqueue.waitFor();
  await unqueue.click();
  assert.equal(await input.inputValue(), "Two");
  assert.equal(await input.getAttribute("readonly"), null);
  await input.press("Enter"); await unqueue.waitFor();
  hold = false; reply = "Second"; resume();
  await page.waitForFunction(() => document.querySelector("#aiLog article.assistant:last-child")?.textContent.includes("Second"));
  await ready();
  assert.equal(calls.length, 19);
  assert.doesNotMatch(JSON.stringify(calls.at(-1).payload.input), /Hold the next answer/);
  assert.equal(calls.at(-1).payload.input.at(-1).content, "Two");
  assert.equal(await input.inputValue(), "");
  console.log("PASS stable progress, stop after reload, interrupted reply isolation, cancel queue, single follow-up");
  hold = true; delaySubmit = true;
  await input.fill("Stop immediately");
  await page.evaluate(() => {
    document.getElementById("aiSend").click();
    document.getElementById("aiStop").click();
  });
  await ready();
  assert.match(await last.innerText(), /Generation stopped/);
  assert.equal(calls.length, 20);
  hold = false; delaySubmit = false; resume();
  await page.waitForTimeout(250);
  assert.match(await last.innerText(), /Generation stopped/);
  assert.equal(await input.inputValue(), "");
  console.log("PASS immediate stop racing submission without resending");
  await page.locator("#aiNew").click(); await ready();
  await input.fill("我想问一下，你能看到我的 Codex Console 吗？");
  await input.press("Enter"); await ready();
  assert.match(await last.innerText(), /demo-org\/CodexControlConsole/);
  assert.match(await last.innerText(), /1\.2\.27/);
  await input.fill("我有一个 Codex GitHub 文件，Codex Console 的 GitHub 文件你看不到吗？");
  await input.press("Enter"); await ready();
  assert.match(await last.innerText(), /1\.2\.21/);
  assert.equal(await last.locator("a").getAttribute("href"),
    "https://github.com/demo-org/CodexControlConsole/blob/trunk/app-manifest.json");
  await input.fill("那 README 呢？"); await input.press("Enter"); await ready();
  assert.equal(calls.length, 20);
  assert.match(await last.innerText(), /GitHub · Read only/);
  await language(true);
  assert.match(await last.innerText(), /GitHub · 只读查询/);
  await last.locator("summary").click();
  assert.match(await last.locator("pre code").innerText(), /<img .*private-excerpt/);
  assert.equal(await last.locator("img").count(), 0);
  await language(false);
  const excerpt = last.locator("[data-label=repoAttach]");
  assert.equal(await excerpt.innerText(), "Attach to next message");
  await capture("github");
  reply = "Hello";
  await input.fill("Hello"); await input.press("Enter"); await ready();
  assert.equal(calls.length, 21);
  assert.deepEqual(calls.at(-1).payload.input, [{ role: "user", content: "Hello" }]);
  await page.locator("#aiLog [data-label=repoAttach]").last().click(); await ready();
  assert.match(await page.locator("#aiFiles").innerText(), /README.md/);
  assert.equal(calls.length, 21);
  await input.fill("Summarize this excerpt"); await input.press("Enter"); await ready();
  assert.equal(calls.length, 22);
  const attached = calls.at(-1).payload.input.at(-1).content.at(-1);
  assert.equal(attached.type, "input_file");
  assert.match(Buffer.from(attached.file_data.split(",")[1], "base64").toString(), /private-excerpt/);
  console.log("PASS Console aliases, verified GitHub source, text-only preview, private history and explicit attachment");
  const knowledge = page.locator("#aiKnowledge"), editor = page.locator("#aiKnowledgeEditor");
  await knowledge.click();
  await editor.waitFor();
  assert.ok(await page.evaluate(() => window.ConsoleAI.hasDraft()));
  await editor.locator("#aiKnowledgeUse").check();
  await editor.locator("#aiKnowledgeProfile").fill("fixture-profile");
  await editor.locator("#aiKnowledgeAdd").click();
  await editor.locator("#aiKnowledgeTopics input").fill("Orchard, Orchard Project");
  await editor.locator("#aiKnowledgeTopics textarea").fill("fixture-topic");
  await capture("knowledge");
  await editor.locator("#aiKnowledgeSave").click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(calls.length, 22);
  await page.locator("#aiNew").click(); await ready();
  assert.equal(await page.locator("#aiKnowledgeState").innerText(), "On");
  await input.fill("Orchard"); await input.press("Enter"); await ready();
  assert.match(await last.innerText(), /Knowledge included × 2/);
  assert.match(JSON.stringify(calls.at(-1).payload.input), /fixture-topic/);
  await language(true);
  assert.match(await last.innerText(), /已附知识库资料 × 2/);
  await knowledge.click(); await editor.waitFor();
  assert.equal(await editor.locator("#aiKnowledgeProfile").inputValue(), "fixture-profile");
  await editor.locator("summary").click();
  await editor.locator("[data-label=knowledgeRemove]").click();
  await editor.locator("#aiKnowledgeCancel").click();
  await knowledge.click(); await editor.waitFor();
  assert.equal(await editor.locator("summary").count(), 1);
  await editor.locator("#aiKnowledgeUse").uncheck();
  await editor.locator("#aiKnowledgeSave").click();
  await editor.waitFor({ state: "hidden" });
  await input.fill("Orchard"); await input.press("Enter"); await ready();
  assert.doesNotMatch(JSON.stringify(calls.at(-1).payload.input), /fixture-/);
  console.log("PASS private knowledge editor, new chats, localized count, cancel and disable");
  await page.locator("#aiNew").click(); await ready();
  for (const prompt of ["你知道我的RR吗？", "RR 做到哪了", "我的游戏的计划是什么", "Who is Cosha?", "Mira的发色？"]) {
    await input.fill(prompt);
    assert.equal(await notion.isVisible(), true, prompt);
  }
  for (const prompt of ["打开 RR 仓库", "RR README.md", "不用查 Notion，Mira的发色", "这次不用知识库，RR", "a miracle", "联网搜索 Mira", "那她的眼睛呢？"]) {
    await input.fill(prompt);
    assert.equal(await notion.isVisible(), false, prompt);
  }
  await input.fill("Mira的发色？"); await input.press("Enter"); await ready();
  assert.match(calls.at(-1).payload.input.at(-1).content.at(-1).text, /reference-only-data/);
  assert.equal(await last.locator(".ai-notion-sources a").count(), 1);
  await input.fill("那她的眼睛呢？");
  assert.equal(await notion.isVisible(), true);
  await input.press("Enter"); await ready();
  assert.match(calls.at(-1).payload.input.at(-1).content.at(-1).text, /reference-only-data/);
  await input.fill("RR absent"); const beforeMissing = calls.length;
  await input.press("Enter"); await ready();
  assert.equal(calls.length, beforeMissing);
  assert.equal(await input.inputValue(), "RR absent");
  await notion.click(); await input.press("Enter"); await ready();
  assert.doesNotMatch(JSON.stringify(calls.at(-1).payload), /reference-only-data/);
  await input.fill("那她的眼睛呢？");
  assert.equal(await notion.isVisible(), false);
  console.log("PASS automatic Notion project lookup, contextual follow-up, scoped failure, skip, repo and web paths");
  for (const prompt of ["查 Notion 里的 RR 2.2.0", "帮我画 RR 2.2.0 的海报"]) {
    await input.fill(prompt);
    assert.equal(await notion.isVisible(), true, prompt);
  }
  const beforeVersion = calls.length;
  for (const prompt of ["你还知道我要说什么吧？你能看到我的 Random Realm 项目吗？我刚最近推出一个 2.2.0，不知道你能看到吗？", "那 2.2.0 呢？", "Latest RR version?"]) {
    await input.fill(prompt);
    assert.equal(await notion.isVisible(), false, prompt);
    await input.press("Enter"); await ready();
    assert.match(await last.innerText(), /daily.*2\.2\.0/);
    assert.equal(await last.locator("a").getAttribute("href"), "https://github.com/demo-org/Random-Realm/commit/" + "b".repeat(40));
    assert.equal(calls.length, beforeVersion);
  }
  console.log("PASS RR version routing, exact commit links and follow-ups without paid requests");
  await page.locator("#aiNew").click();
  await ready();
  const beforeLoss = calls.length;
  reply = "Already committed";
  loseReceipt = true;
  await input.fill("When the receipt is lost");
  await send.click();
  await page.getByText("Already committed", {exact:true}).first().waitFor();
  await ready();
  assert.equal(await page.locator("#aiNotice.is-error").count(), 0);
  assert.equal(await input.inputValue(), "");
  reply = "Recovered from active request";
  loseReceipt = hold = true;
  resume = null;
  const checked = page.waitForResponse(r => r.url().endsWith("/chat-progress"));
  await input.fill("Stay on this request");
  await send.click();
  await checked;
  assert.equal(await page.locator("#aiNotice.is-error").count(), 0);
  assert.ok(await thinking.isVisible());
  hold = false;
  await resume();
  await page.getByText("Recovered from active request", {exact:true}).first().waitFor();
  assert.equal(calls.length, beforeLoss + 2);
  console.log("PASS lost HTTP receipt during and after generation, one request per message");
  await page.locator("#aiNew").click(); await ready();
  const bar = page.locator("#aiBatchBar");
  const pictures = page.locator("#aiLog .ai-picture img"), jobs = page.locator("#aiLog .ai-batch-index");
  for (const prompt of ["分析这三张图片", "参考三张图生成一张新图", "你可以画多张吗？", "不要画三张",
    "怎么画三张图？", "画一张图，有三个小猫", "请用三张参考图画一个头像", "Can you draw 3 images?", "Compare 3 pictures",
    "Write prompts to generate three images", "Draw three cats in one picture", "I can't generate 3 images", "生成3张表格", "我发现他没法一次画很多张啊", "画三张图需要多久", "Create 3 versions of this email", "Generate 0 images", "画三张图怎么收费", "别画多张", "请不要生成两张图"]) {
    await input.fill(prompt);
    assert.equal(await bar.isVisible(), false, prompt);
  }
  for (const [prompt, n] of [["请画两张图", 2], ["画三张不同风格的图", 3], ["Create four different posters", 4],
    ["这样你觉得合理吗？你觉得这样拍合理吗？还是说有更好的拍法？然后我们要用其他风格吗？你当然可以画多张，可以画多张，不一定非要画一张，你懂我意思吧。", 3], ["生成3张。", 3], ["用参考图画三张独立的图，依次为红、绿、蓝。", 3], ["请画三张不同风格的主菜单，不要文字", 3], ["画八张图", 6]]) {
    await input.fill(prompt);
    assert.ok((await bar.innerText()).includes(String(n)), prompt);
  }
  await capture("batch-preview");
  await page.locator("#aiSingleImage").click();
  assert.equal(await bar.isVisible(), false);
  await input.fill("");
  const startBatch = calls.length;
  reply = "fixture-image";
  await input.fill("Please draw three images of sunrise, noon and sunset separately");
  assert.match(await bar.innerText(), /3/);
  pauseBatchAt = 2;
  await send.click();
  await pictures.first().waitFor();
  assert.equal(await jobs.count(), 1);
  assert.equal(calls.length, startBatch + 2);
  assert.match(await thinking.innerText(), /2 \/ 3/);
  await input.fill("Draft while drawing");
  await page.evaluate(() => { window.firstBatchPicture = document.querySelector("#aiLog .ai-picture img"); });
  await capture("batch-progress");
  pauseBatchAt = 0; resume();
  await pictures.nth(2).waitFor();
  await ready();
  assert.equal(await input.inputValue(), "Draft while drawing");
  assert.equal(await page.evaluate(() => firstBatchPicture.isConnected), true);
  assert.equal(await page.locator("#aiLog .user").count(), 1);
  assert.equal(calls.length, startBatch + 3);
  for (let i = 0; i < 3; i++) {
    assert.ok(calls[startBatch + i].payload.instructions.includes("image " + (i + 1) + " of 3"));
    assert.ok((await jobs.nth(i).innerText()).includes((i + 1) + " / 3"));
    assert.match(await page.locator("#aiLog .ai-picture a[download]").nth(i).getAttribute("download"), new RegExp("-" + (i+1) + "-of-3.png$"));
  }
  await page.locator("#aiNew").click(); await ready();
  await input.fill("再画三张不同风格的界面");
  pauseBatchAt = 2;
  await input.press("Enter");
  await pictures.first().waitFor();
  await page.reload();
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  await thinking.waitFor(); await language(false);
  await pictures.first().waitFor();
  assert.match(await thinking.innerText(), /2 \/ 3/);
  assert.equal(await page.locator("#aiLog .user").count(), 1);
  await input.fill("Keep this");
  await stop.click(); await ready();
  assert.equal(await input.inputValue(), "Keep this");
  assert.match(await last.innerText(), /Generation stopped/);
  pauseBatchAt = 0; resume();
  await page.locator("#aiNew").click(); await ready();
  assert.equal(calls.length, startBatch + 5);
  failBatchAt = 2;
  await input.fill("Generate three images of gardens"); await send.click(); await ready();
  await pictures.first().waitFor();
  failBatchAt = 0;
  assert.equal(await pictures.count(), 1);
  assert.equal(await input.inputValue(), "");
  assert.match(await page.locator("#aiNotice").innerText(), /Completed images have been kept/);
  assert.equal(calls.length, startBatch + 7);
  console.log("PASS image batches: scope, natural counts, single-image override, incremental rendering, draft, reload, stop and partial failure");
  assert.deepEqual(errors, []);
  console.log("PASS", installed ? "installed" : "source", "API balance, units, persistence, on-demand quota, English, Chinese, dialogs, SVG, PNG, clipboard, downloads, thread isolation, drafts, models, upload, drag/drop, paste, preview, edits, code, web search, citations, right-click archive, undo, restore, immediate send, draft during reply, reload", sha);
}
chromium.launch({ channel: "msedge", headless: true }).then(async browser => {
  try { await run(browser); } finally { await browser.close(); }
}).catch(error => { console.error(error); process.exitCode = 1; });
