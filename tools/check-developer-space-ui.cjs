// Exercise the game reader in a disposable Edge context against the local Console.
// By default serve the changed UI from source. --installed uses the installed UI too.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function run() {
  const installed = process.argv.includes("--installed");
  const origin = "http://127.0.0.1:8898";
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1245, height: 998 } });
    const failures = [];
    let requests = 0;
    page.on("pageerror", error => failures.push(error.message));
    await page.route("**/*", route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin || request.method() !== "GET") return route.abort();
      if (url.pathname.startsWith("/api/dev-room/")) {
        if (url.pathname === "/api/dev-room/game-image") requests++;
        else if (url.pathname !== "/api/dev-room/game") failures.push(url.pathname);
      }
      const file = new Map([["/randomrealm.html", "index.html"], ["/app.js", "app.js"], ["/styles.css", "styles.css"]]).get(url.pathname);
      if (!installed && file) return route.fulfill({ path: path.join(__dirname, "..", file) });
      return route.continue();
    });
    await page.addInitScript(() => {
      if (!localStorage.getItem("codexControl.language.v1")) localStorage.setItem("codexControl.language.v1", "en");
      localStorage.setItem("codexControl.theme.v1", "dark");
      localStorage.setItem("codex-console-dev-room-view-v1", "text");
    });
    const capture = async (name, target = page) => {
      if (process.env.CONSOLE_TEST_ARTIFACTS) await target.screenshot({
        path: path.join(process.env.CONSOLE_TEST_ARTIFACTS, name + (installed ? "-installed" : "-source") + ".png")
      });
    };
    const images = page.locator("#spaceImages");
    const checkImageToggle = async (on, label, hint) => {
      assert.equal(await images.innerText(), label);
      assert.equal(await images.getAttribute("aria-pressed"), String(on));
      assert.equal(await images.getAttribute("title"), hint);
      assert.equal(await images.locator(".space-image-on").isVisible(), on);
      assert.equal(await images.locator(".space-image-off").isVisible(), !on);
    };
    const title = page.locator("#spaceReader h3");
    const ready = () => page.waitForFunction(() => document.querySelector("#spaceReader .space-cover img")?.naturalWidth > 0);
    await page.goto(origin + "/randomrealm.html", { waitUntil: "domcontentloaded" });
    await ready();
    await page.waitForFunction(() => [...document.querySelectorAll(".space-strip img")].every(img => img.naturalWidth > 0));
    console.log(await page.locator("#spaceStatus").innerText());
    assert.equal(await page.locator("#spaceGame,#spaceLocal,#spaceLibrary,#devRoomList,#spaceToggleImages").count(), 0);
    assert.equal(await page.locator("#devRoomHeading").innerText(), "Developer Space");
    assert.equal(await page.locator("#spaceView,#spaceText").count(), 0);
    await checkImageToggle(true, "Image", "Hide images");
    assert.ok((await page.locator("#spaceRefresh").boundingBox()).x > (await images.boundingBox()).x);
    const groups = page.locator("#spaceBoards details");
    const headings = page.locator("#spaceBoards summary");
    const expanded = () => groups.evaluateAll(nodes => nodes.filter(n => n.open).map(n => n.dataset.section));
    const entries = () => groups.evaluateAll(nodes => nodes.map(n => [...n.querySelectorAll("button")].map(b => b.firstChild.textContent)));
    assert.deepEqual(await headings.allTextContents(), ["Introduction", "Quests", "Member Area", "Extras"]);
    assert.deepEqual(await expanded(), ["Introduction"]);
    const names = await entries();
    assert.deepEqual(names[0], ["Welcome", "Progress", "Plan", "Guidelines"]);
    assert.deepEqual(names[1], ["Setup", "Create Quest", "Join Quest", "Quest List"]);
    assert.deepEqual(names[2], ["Members Overview", "Member Details"]);
    assert.deepEqual(names[3].slice(0, 3), ["Ask Randy", "Randy / Right Now", "Resident Evil"]);
    assert.equal(names.flat().length, Number.parseInt(await page.locator("#spaceStatus").innerText()));
    assert.equal(await page.locator("#spaceBoards > button").count(), 1);
    await capture("welcome");
    await page.locator(".space-cover").click();
    await page.waitForFunction(() => document.querySelector("#spaceFull").naturalWidth > 0);
    await page.locator("#spaceZoom").click();
    assert.ok(await page.locator("#spaceFull").evaluate(el => el.clientWidth === el.naturalWidth));
    await page.keyboard.press("Escape");
    await headings.nth(2).press("Enter");
    assert.deepEqual(await expanded(), ["Introduction", "Member Area"]);
    await groups.nth(2).getByRole("button", { name: /Member Details/ }).click();
    await ready();
    assert.equal(await title.innerText(), "Member Details");
    await page.locator(".space-strip button").nth(1).click();
    await ready();
    const reader = page.locator("#spaceReader");
    const top = await reader.evaluate(el => { el.scrollTop = 115; return el.scrollTop; });
    const cover = await page.locator(".space-cover img").elementHandle();
    const priorRequests = requests;
    await headings.nth(2).click();
    assert.deepEqual(await expanded(), ["Introduction"]);
    assert.equal(await title.innerText(), "Member Details");
    await headings.nth(2).press("Space");
    assert.deepEqual(await expanded(), ["Introduction", "Member Area"]);
    assert.ok(await cover.evaluate(img => img.isConnected));
    assert.equal(await reader.evaluate(el => el.scrollTop), top);
    assert.equal(requests, priorRequests);
    assert.equal(await page.locator('#spaceBoards [aria-current="true"]').count(), 1);
    assert.match(await groups.nth(2).locator('[aria-current="true"]').innerText(), /Member Details/);
    await headings.first().click();
    await page.waitForFunction(() => {
      const group = document.querySelector("#spaceBoards details");
      return !group.open && group.offsetHeight <= group.querySelector("summary").offsetHeight + 10;
    });
    await capture("members");
    await capture("directory", page.locator("#spaceBoards"));
    await headings.first().click();
    await page.locator("#spaceBoards button").filter({ hasText: "Plan" }).click();
    await page.locator(".space-strip button").nth(1).click();
    const body = await page.locator(".space-text").innerText();
    assert.ok(body.length);
    await page.locator("#spaceGallery").click();
    assert.equal(await page.locator('#spaceBoards [aria-current="true"]').count(), 1);
    const thumbs = page.locator(".space-grid img"), count = await thumbs.count();
    assert.ok(count > 0);
    await thumbs.evaluateAll(nodes => nodes.forEach(img => { img.loading = "eager"; }));
    await page.waitForFunction(() => [...document.querySelectorAll(".space-grid img")].every(img => img.naturalWidth > 0), null, { timeout: 90000 });
    console.log(count, "gallery images decoded");
    await images.click();
    await checkImageToggle(false, "Image", "Show images");
    assert.equal(await title.innerText(), "Plan");
    assert.deepEqual(await expanded(), ["Introduction", "Member Area"]);
    assert.equal(await page.locator(".space-text").innerText(), body);
    assert.equal(await page.locator("#spaceReader img,#spaceGallery").count(), 0);
    await images.press("Space");
    await ready();
    await checkImageToggle(true, "Image", "Hide images");
    assert.equal(await page.locator(".space-strip button").nth(1).getAttribute("aria-current"), "true");
    await images.press("Enter");
    requests = 0;
    await page.reload({ waitUntil: "domcontentloaded" });
    await title.waitFor();
    await checkImageToggle(false, "Image", "Show images");
    await headings.nth(1).click();
    await page.locator("#languageToggle").click();
    await page.waitForFunction(() => document.querySelector("#spaceReader h3").textContent === "欢迎");
    assert.deepEqual(await headings.allTextContents(), ["介绍", "任务", "成员区", "其他"]);
    assert.deepEqual((await entries())[1], ["准备工作", "创建任务", "加入任务", "任务列表"]);
    assert.deepEqual(await expanded(), ["Introduction", "Quests"]);
    await checkImageToggle(false, "图片", "显示图片");
    await page.locator("#spaceRefresh").click();
    await page.waitForFunction(() => !document.querySelector("#spaceRefresh").disabled);
    assert.deepEqual(await expanded(), ["Introduction", "Quests"]);
    assert.equal(await page.locator("#spaceReader img,#spaceGallery").count(), 0);
    assert.equal(Number(await page.locator('#spaceBoards [aria-current="true"] small').textContent()),
      await page.locator("#spaceReader h4").count());
    assert.equal(requests, 0);
    await capture("text");
    await capture("directory-zh", page.locator("#spaceBoards"));
    await headings.nth(1).click();
    await images.click();
    await ready();
    await checkImageToggle(true, "图片", "隐藏图片");
    await page.setViewportSize({ width: 490, height: 840 });
    await capture("narrow");
    assert.ok(await page.locator("#devRoomPanel").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.route("**/api/dev-room/game", route => route.fulfill({ json: { connected: false } }));
    await page.locator("#spaceRefresh").click();
    await page.waitForFunction(() => document.querySelector("#spaceStatus").textContent.includes("刷新失败"));
    assert.equal(await title.innerText(), "欢迎");
    await page.route("**/api/dev-room/game", route => route.fulfill({ json: {
      connected: true, revision: "unmapped", gallery: [], boards: [
        { key: "first", name: "Welcome", pictures: [], texts: [], art: [] },
        { key: "second", name: "New game board", pictures: [], texts: [], art: [] }
      ]
    } }));
    await page.locator("#spaceRefresh").click();
    await page.waitForFunction(() => document.querySelectorAll("#spaceBoards details").length === 2);
    assert.deepEqual(await headings.allTextContents(), ["介绍", "其他"]);
    await headings.last().click();
    await groups.last().getByRole("button", { name: "New game board" }).click();
    assert.equal(await title.innerText(), "New game board");
    console.log("PASS four nested categories, keyboard toggle, unchanged reader, view/locale refresh and new boards");
    assert.deepEqual(failures, []);
    console.log("PASS", installed ? "installed" : "source", "game-only reader, gallery, text, persistence, refresh, translation and narrow layout");
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
