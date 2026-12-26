// Paired, isolated HTTP fixture. No external provider, real project, clipboard or model.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const server = spawn(process.env.CONSOLE_TEST_PYTHON || "python", ["-B", "-u", "-c", String.raw`
from pathlib import Path
import sys, runpy, json
check = runpy.run_path("tools/check-phone-repository-chat.py")["PhoneRepositoryChat"]()
check.setUp()
try:
    host = check.host
    host.app_dir = Path(sys.argv[1]).resolve()
    host.version = json.loads((host.app_dir/"app-manifest.json").read_text(encoding="utf-8"))["version"]
    check.file.return_value = ("daily", "<b>README</b> " + "x"*250)
    print(json.dumps([check.http.origin, host.state(False)["pairingCode"]]))
    sys.stdin.readline()
    assert not check.requests, "unexpected model request"
finally:
    check.doCleanups()
`, path.resolve(process.argv[2] || root)], {cwd:root, windowsHide:true, stdio:["pipe","pipe","inherit"]});
server.once("exit", code => { if (code) process.exitCode = 1; });

async function run() {
  const [origin, code] = await new Promise((resolve, reject) => {
    createInterface({input:server.stdout}).once("line", line => resolve(JSON.parse(line)));
    server.once("exit", () => reject(Error("Fixture stopped")));
  });
  const browser = await chromium.launch({channel:"msedge", headless:true});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
    page.setDefaultTimeout(10000);
    const errors = [], sends = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/assistant/chat-send")) sends.push(url.pathname);
      return url.origin === origin ? route.continue() : route.abort();
    });
    await page.goto(origin + "/mobile.html?workView=api");
    await page.locator("#pairRemember").uncheck();
    await page.locator("#pairCode").fill(code);
    await page.locator("#pairSubmit").click();
    const input = page.locator("#phoneApiPrompt"), send = page.locator("#phoneApiSend");
    const results = page.locator("#phoneApiLog .phone-api-repo");
    await input.waitFor();
    await input.fill("Random Rope 2.2.0 能读到吗？"); await send.click();
    await results.first().waitFor();
    assert.match(await results.first().innerText(), /GitHub · 电脑只读查询[\s\S]*2\.2\.0/);
    assert.equal(await results.first().locator("a").getAttribute("href"),
      "https://github.com/demo/RandomRealm2/commit/" + "b".repeat(40));
    const capture = async name => {
      if (process.env.CONSOLE_TEST_ARTIFACTS) await page.screenshot({path:path.join(process.env.CONSOLE_TEST_ARTIFACTS, name+".png")});
    };
    await capture("phone-version");
    await input.fill("那 GitHub 上的 README.md 呢？"); await send.click();
    const file = results.nth(1);
    await page.setViewportSize({width:320,height:640});
    await file.locator("summary").click();
    assert.match(await file.locator("pre").innerText(), /^<b>README<\/b>/);
    assert.equal(await file.locator("pre b").count(), 0);
    await page.waitForFunction(() => {
      const start = document.querySelector(".phone-api-repo pre").getBoundingClientRect().top;
      const log = document.querySelector("#phoneApiLog").getBoundingClientRect();
      return start >= log.top && start < log.bottom;
    });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture("phone-file");
    await input.fill("未发送的草稿");
    await page.locator("#phoneApiHistory").click();
    await page.locator("#phoneApiRefresh").click();
    await page.waitForFunction(() => !document.querySelector("#phoneApiRefresh").disabled);
    assert.equal(await input.inputValue(), "未发送的草稿");
    assert.equal(await results.count(), 2);
    assert.equal(sends.length, 2);
    assert.deepEqual(errors, []);
    console.log("PASS paired 390/320px version link, safe excerpt, follow-up, refresh and unsent draft");
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.stdin.end());
