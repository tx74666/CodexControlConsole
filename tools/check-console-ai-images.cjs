// Optional Edge + Playwright regression. Synthetic provider, no account or clipboard writes.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function run(browser) {
  const installed = process.argv.includes("--installed");
  const origin = installed ? "http://127.0.0.1:8898" : "http://localhost";
  const output = process.env.CONSOLE_TEST_ARTIFACTS;
  const sample = process.env.CONSOLE_TEST_REPLY;
  const original = sample ? fs.readFileSync(sample, "utf8").replace(/\r\n/g, "\n").split("\n").slice(2).join("\n").trim()
    : 'Landscape\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 650"><circle cx="50" cy="50" r="40"/></svg>';
  let reply = original, png, fail = false;
  const calls = [], errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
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
      if (action === "status") return route.fulfill({ json: { model: "gpt-6.3-astra", imageModel: "gpt-image-2.6-flare",
        connected: true, limit: 4096, effort: "", revision: "fixture" } });
      if (action === "balance" || action === "usage") return route.fulfill({ json: {} });
      calls.push({ action, body: request.postDataJSON() });
      if (fail) return route.fulfill({ status: 502, json: { code: "ai_image_invalid" } });
      const data = action === "image" ? { model: "gpt-image-2.6-flare", png } : { model: "gpt-6.3-astra", text: reply };
      return route.fulfill({ json: { ...data, usage: {}, recorded: true } });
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
  await input.fill("请用 SVG 画风景");
  await send.click();
  await ready();
  assert.equal(await last.locator("svg").count(), 0);
  await last.locator("img").waitFor();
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
  await input.fill("帮我生成一张图");
  assert.equal(await image.evaluate(el => el.classList.contains("primary-action")), true);
  assert.match(await image.textContent(), /GPT/);
  await input.press("Control+Enter");
  assert.equal(calls.length, 1);
  assert.equal(await image.evaluate(el => el.classList.contains("primary-action")), true);
  await page.evaluate(() => { window.copied = null; document.getElementById("aiImage").click(); document.getElementById("aiImage").click(); });
  await ready();
  assert.deepEqual(calls[1], { action: "image", body: { prompt: "帮我生成一张图", revision: "fixture" } });
  assert.equal(calls.length, 2);
  await last.locator("[data-label=copyImage]").click();
  await page.waitForFunction(() => window.copied?.size);
  assert.equal(await copied(), sha);
  const [second] = await Promise.all([page.waitForEvent("download"), last.locator("a[download]").click()]);
  assert.ok(fs.readFileSync(await second.path()).equals(bytes));
  reply = 'Unsafe <svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>bad()</script></svg>';
  await input.fill("继续");
  await send.click();
  await ready();
  assert.equal(calls[2].body.messages.length, 3);
  assert.equal(calls[2].body.messages[1].content, original);
  assert.equal(await last.locator("p").textContent(), reply);
  assert.equal(await last.locator("img,script,svg").count(), 0);
  reply = "Before\n```svg\n" + original.slice(original.indexOf("<svg")) + "\n```\nAfter";
  await input.fill("继续");
  await send.click();
  await ready();
  assert.equal(await last.locator("img").count(), 1);
  assert.equal((await last.innerText()).includes("```"), false);
  fail = true;
  await input.fill("保留草稿");
  await image.click();
  await ready();
  assert.equal(await input.inputValue(), "保留草稿");
  assert.equal(calls.length, 5);
  assert.equal(await page.locator("#aiNotice.is-error").count(), 1);
  await page.locator("#aiNew").click();
  assert.equal(await page.locator("#aiLog img").count(), 0);
  assert.equal(await input.inputValue(), "保留草稿");
  assert.deepEqual(errors, []);
  console.log("PASS", installed ? "installed" : "source", "SVG, PNG, zoom, clipboard payload, download, isolation, retry protection", sha);
}
chromium.launch({ channel: "msedge", headless: true }).then(async browser => {
  try { await run(browser); } finally { await browser.close(); }
}).catch(error => { console.error(error); process.exitCode = 1; });
