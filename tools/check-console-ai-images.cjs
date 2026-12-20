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
  let reply = original, png, fail = false;
  let usageReads = 0, meter = { startCents: 14700, spentNano: 561689400, unpriced: 4, reviewOn: "2099-01-08" };
  const calls = [], errors = [];
  const bridge = spawn(process.env.CONSOLE_TEST_PYTHON || "python",
    ["-B", "-u", path.join(__dirname, "console-ai-test-provider.py")], { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  browser.on("disconnected", () => bridge.stdin.end());
  const pending = [];
  createInterface({ input: bridge.stdout }).on("line", line => pending.shift()(JSON.parse(line)));
  const ask = (action, body) => new Promise(resolve => {
    pending.push(resolve);
    bridge.stdin.write(JSON.stringify({ action, body, reply, fail }) + "\n");
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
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
      if (action === "usage") {
        usageReads++;
        return route.fulfill({ json: { weekly: { usedPercent: 1, checkedAt: Date.now() / 1000, plan: "pro" } } });
      }
      if (action === "balance" && meter) return route.fulfill({ json: meter });
      const { requests, ...response } = await ask(action, request.postDataJSON());
      calls.push(...requests);
      return route.fulfill(response);
    }
    if (request.method() !== "GET" || url.pathname.startsWith("/api/")) return route.abort();
    if (installed) return route.continue();
    if (url.pathname === "/chatgpt.html") return route.fulfill({ contentType: "text/html", body:
      '<html lang="zh"><meta charset="utf-8"><link rel="stylesheet" href="styles.css"><section id="consoleAiView"></section>' +
      '<script src="console-ai.js"></script><script>ConsoleAI.activate()</script></html>' });
    if (["/styles.css", "/console-ai.js"].includes(url.pathname)) {
      return route.fulfill({ path: path.join(__dirname, "..", url.pathname.slice(1)) });
    }
    return route.abort();
  });
  await page.goto(origin + "/chatgpt.html");
  await page.waitForFunction(() => window.ConsoleAI);
  if (installed) await page.evaluate(() => window.ConsoleAI.activate());
  const input = page.locator("#aiPrompt"), send = page.locator("#aiSend"), image = page.locator("#aiImage");
  const last = page.locator("#aiLog article.assistant").last();
  const ready = () => page.waitForFunction(() => !document.getElementById("aiPrompt").disabled);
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
  const unit = page.locator("#aiUnit"), arrow = page.locator("#aiBreakdown"), ledger = page.locator("#aiLedger");
  const value = () => page.locator("#aiBudgetValue").textContent();
  assert.equal(usageReads, 0);
  assert.equal(await page.locator(".ai-dashboard").count(), 0);
  assert.equal(await ledger.isVisible(), false);
  await page.waitForFunction(() => document.getElementById("aiBudgetValue").textContent === "99.6%");
  const chatY = (await page.locator("#aiBody").boundingBox()).y;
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
  const help = page.locator("#aiHelp"), helpText = page.locator("#aiHelpText");
  assert.equal(await helpText.isVisible(), false);
  await help.click();
  assert.match(await helpText.innerText(), /API project/);
  await help.click();
  await unit.hover();
  await capture("hover");
  await unit.click();
  await arrow.click();
  await ledger.waitFor();
  assert.equal(usageReads, 0);
  assert.equal(await page.locator("#aiSpent").textContent(), "$0.56");
  assert.equal(await page.locator("#aiStart").textContent(), "$147.00");
  assert.equal((await page.locator("#aiBody").boundingBox()).y, chatY);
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
  await page.locator("#aiSettings summary").click();
  assert.doesNotMatch(await labels(), /\p{Script=Han}/u);
  assert.equal(await send.textContent(), "Send");
  assert.match(await labels(), /Project API key/);
  if (output) await page.locator("#consoleAiView").screenshot({ path: path.join(output, installed ? "english-installed.png" : "english.png") });
  await page.locator("#aiSettings summary").click();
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
  await input.click({ position: { x: 8, y: 65 } });
  assert.equal(await ledger.isVisible(), false);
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
  await refreshMeter({ startCents: 5000, spentNano: 12300, reviewOn: "2000-01-01" }, "校准");
  assert.match(await page.locator("#aiWarning").textContent(), /已到核对日期/);
  await refreshMeter({ startCents: null, spentNano: 0 }, "校准");
  await unit.click();
  assert.equal(await ledger.isVisible(), true);
  await page.keyboard.press("Escape");
  assert.equal(usageReads, 1);
  meter = null;
  assert.match(await labels(), /项目密钥/);
  assert.match(await labels(), /词元/);
  assert.doesNotMatch(await labels(), /API key|tokens/i);
  assert.equal(await send.textContent(), "发送");
  await input.fill("请用 SVG 画风景");
  await send.click();
  await ready();
  assert.equal(calls[0].payload.tools[0].type, "image_generation");
  assert.equal(calls[0].payload.max_tool_calls, 1);
  assert.equal(await last.locator("svg").count(), 0);
  await last.locator("img").waitFor();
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
  await page.locator("#aiTool").uncheck();
  await input.fill("帮我生成一张图");
  assert.equal(await image.evaluate(el => el.classList.contains("primary-action")), true);
  assert.match(await image.textContent(), /GPT/);
  await input.press("Control+Enter");
  assert.equal(calls.length, 1);
  assert.equal(await image.evaluate(el => el.classList.contains("primary-action")), true);
  await page.evaluate(() => { window.copied = null; document.getElementById("aiImage").click(); document.getElementById("aiImage").click(); });
  await ready();
  assert.equal(calls[1].route, "images/generations");
  assert.equal(calls[1].payload.prompt, "帮我生成一张图");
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
  assert.equal(calls[2].payload.input.length, 3);
  assert.equal(calls[2].payload.tools, undefined);
  assert.equal(calls[2].payload.input[1].content, original);
  assert.equal(await last.locator("p").textContent(), reply);
  assert.equal(await last.locator("img,script,svg").count(), 0);
  reply = "Before\n```svg\n" + original.slice(original.indexOf("<svg")) + "\n```\nAfter";
  await input.fill("继续");
  await send.click();
  await ready();
  await last.locator("img").waitFor();
  assert.equal((await last.innerText()).includes("```"), false);
  fail = true;
  await input.fill("保留草稿");
  await image.click();
  await ready();
  assert.equal(await input.inputValue(), "保留草稿");
  assert.equal(calls.length, 5);
  assert.equal(await page.locator("#aiNotice.is-error").count(), 1);
  fail = false;
  await page.locator("#aiNew").click();
  await ready();
  assert.equal(await page.locator("#aiLog img").count(), 0);
  assert.equal(await input.inputValue(), "");
  await page.locator("#aiRename").click();
  await page.locator("#aiChatName").fill("附件验证");
  assert.equal(await page.locator("#aiAccept").textContent(), "重命名");
  await page.locator("#aiChatName").press("Enter");
  await page.waitForFunction(() => document.getElementById("aiTitle").textContent === "附件验证");
  await ready();
  await page.locator("#aiSettings summary").click();
  await page.locator("#aiFetch").click();
  await page.locator("#aiModel").selectOption("gpt-5.4-mini");
  await page.locator("#aiSave").click();
  await ready();
  await page.locator("#aiTemplates").selectOption("analyze");
  const draft = await input.inputValue();
  assert.ok(draft);
  await page.locator("#aiPicker").setInputFiles({ name: "说明.txt", mimeType: "text/plain", buffer: Buffer.from("Sample note") });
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
  assert.equal(await image.isDisabled(), true);
  assert.match(await page.locator("#aiReferenceHint").innerText(), /Choose Send/);
  assert.equal(await page.locator("#aiReferenceHint").isVisible(), true);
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
  await last.locator("[data-label=copyCode]").click();
  assert.equal(await page.evaluate(() => window.copiedText), "const x = 1;");
  assert.equal(calls[5].payload.input.length, 1);
  assert.deepEqual(calls[5].payload.input[0].content.map(p => p.type), ["input_text", "input_file", "input_file", "input_image"]);
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 0);
  await page.locator("#aiThreads button").filter({ hasText: "SVG" }).click();
  await ready();
  assert.equal(await input.inputValue(), "保留草稿");
  assert.match(await page.locator("#aiActive").textContent(), /gpt-6.3-astra/);
  const savedImage = page.locator("#aiLog .assistant").nth(1);
  // History images are intentionally read on demand as the user scrolls.
  await savedImage.scrollIntoViewIfNeeded();
  await savedImage.locator("[data-label=reuse]").click();
  await ready();
  await input.fill("帮我生成一张图");
  await send.click();
  assert.match(await page.locator("#aiNotice").textContent(), /GPT 改图/);
  await language(false);
  assert.equal(await image.textContent(), "Edit image");
  assert.match(await page.locator("#aiNotice").textContent(), /Choose Edit image/);
  await language(true);
  await image.click();
  await ready();
  assert.equal(calls[6].route, "images/edits");
  assert.equal(calls[6].payload.images.length, 1);
  await page.locator("#aiThreads button").filter({ hasText: "附件验证" }).click();
  await ready();
  await language(false);
  await page.locator("#aiDelete").click();
  assert.equal(await page.locator("#aiAccept").textContent(), "Delete chat");
  assert.equal(await page.locator("#aiDismiss").textContent(), "Cancel");
  await page.keyboard.press("Escape");
  await page.locator("#aiQuestion").waitFor({ state: "hidden" });
  assert.equal(await page.locator("#aiThreads button").count(), 2);
  await language(true);
  await page.locator("#aiDelete").click();
  assert.equal(await page.locator("#aiAccept").textContent(), "删除对话");
  await page.locator("#aiAccept").click();
  await page.waitForFunction(() => document.querySelectorAll("#aiThreads button").length === 1);
  await ready();
  assert.equal(await page.locator("#aiThreads button").count(), 1);
  await page.locator("#aiTool").check();
  await page.locator("#aiNew").click();
  await ready();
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
  assert.match(await page.locator("#aiFileHint").textContent(), /3 张图片/);
  assert.equal(await page.locator("#aiFiles .ai-file").count(), 3);
  await language(false);
  assert.match(await page.locator("#aiFileHint").textContent(), /3 images/);
  await language(true);
  await input.fill("请对比这三张图。");
  const web = page.locator("#aiWeb");
  await web.click();
  assert.equal(await send.isDisabled(), true);
  assert.match(await page.locator("#aiWebHint").innerText(), /移除附件/);
  await web.click();
  reply = "All three";
  await send.click();
  await ready();
  assert.equal(calls[7].payload.input[0].content.filter(p => p.type === "input_image").length, 3);
  assert.equal(await last.locator("p").textContent(), reply);
  await input.fill("好的，按刚才讨论的方案画出来吧。");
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
  assert.equal(await web.getAttribute("aria-pressed"), "true");
  await web.click();
  assert.equal(await web.getAttribute("aria-pressed"), "false");
  await web.click();
  assert.equal(await image.isDisabled(), true);
  assert.equal(await send.textContent(), "搜索");
  await send.click();
  await ready();
  assert.equal(calls.length, 10);
  const search = calls[9].payload;
  assert.deepEqual(search.tools, [{ type: "web_search" }]);
  assert.deepEqual(search.input, [{ role: "user", content: q }]);
  assert.equal(search.tool_choice, "required");
  assert.equal(search.store, false);
  assert.equal(await web.getAttribute("aria-pressed"), "false");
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
  assert.equal(await web.innerText(), "Web search");
  await input.fill("Please search the web for a public release");
  assert.equal(await send.textContent(), "Search");
  await input.fill("What is web search?");
  assert.equal(await web.getAttribute("aria-pressed"), "false");
  await input.fill("");
  assert.equal(calls.length, 10);
  assert.deepEqual(errors, []);
  console.log("PASS", installed ? "installed" : "source", "API balance, units, persistence, on-demand quota, English, Chinese, dialogs, SVG, PNG, clipboard, downloads, thread isolation, drafts, models, upload, drag/drop, paste, preview, edits, code, web search, citations", sha);
}
chromium.launch({ channel: "msedge", headless: true }).then(async browser => {
  try { await run(browser); } finally { await browser.close(); }
}).catch(error => { console.error(error); process.exitCode = 1; });
