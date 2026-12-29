// Serve the real desktop shell entirely from fixtures, including direct /music.html visits.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const version = JSON.parse(fs.readFileSync(path.join(root, "app-manifest.json"), "utf8")).version;
const origin = "https://music-check.invalid";
const catalog = "codexControl.musicCatalog.v1";
const order = [
  "Outrun", "Redline", "Liquid Roller", "Get Lucky", "Around the World", "Airborne",
  "Ma rose éternelle", "Fire Inside", "Toxic", "Luminescence", "Never Be Alone",
  "Stasis", "Final Step", "Dancin", "House of Memories", "Never Slow Me Down"
].map(name => name + ".mp3");
const tiers = Object.fromEntries(order.slice(0, 8).map((file, i) => [file, i < 3 ? "first" : "second"]));
const selected = order[6];
const saved = {
  "codexControl.selectedTrack.v1": selected,
  "codexControl.musicTiers.v1": JSON.stringify(tiers),
  "codexControl.musicOrder.v1": JSON.stringify(order)
};

function response(files) {
  return { json: {
    // Server scan order must not replace the saved display order.
    tracks: [...files].reverse().map(file => ({
      path: file, name: file.slice(0, -4), url: "/music/" + encodeURIComponent(file),
      type: "mp3", size: 4200000, modified: "2026-01-01T00:00:00"
    })),
    state: { tiers, order: files, selectedTrackPath: selected, layoutVersion: 1 },
    cookies: { available: true, path: "fixture-secret-cookie" },
    libraries: [{ id: "example", name: "Example", tracks: [], status: "ready",
      url: "https://source.invalid/private-list", sourceUrl: "https://source.invalid/private-list" }]
  }};
}

async function run(browser) {
  const ctx = await browser.newContext({
    locale: "zh-CN", viewport: { width: 1280, height: 960 }, serviceWorkers: "block",
    storageState: { cookies: [], origins: [{ origin,
      localStorage: Object.entries(saved).map(([name, value]) => ({ name, value }))
    }] }
  });
  const errors = [], writes = [];
  let calls = 0, gate = Promise.withResolvers();
  await ctx.route("**/*", route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || request.resourceType() === "media") return route.abort();
    const file = url.pathname;
    if (file === "/api/music") {
      calls++;
      return gate.promise.then(reply => route.fulfill(reply));
    }
    if (file === "/api/music/state") writes.push(request.postData());
    if (file.startsWith("/api/")) {
      if (file.endsWith(".js")) return route.fulfill({ contentType: "application/javascript", body: "" });
      return route.fulfill({ json: { ok: true, version, edition: "public", items: [], entries: [],
        tasks: [], records: [], projects: [], ideas: [], messages: [] } });
    }
    const name = ["/music.html", "/workspace.html"].includes(file) ? "index.html" : file.slice(1);
    if (/^[\w.-]+\.(?:html|css|js|svg|png|ico|webmanifest|woff2?|jpg)$/.test(name) && fs.existsSync(path.join(root, name))) {
      return route.fulfill({ path: path.join(root, name) });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = () => { throw new Error("Unexpected playback during catalog load"); };
  });
  const music = page.locator('[data-module-panel="music"]');
  const cards = page.locator("#musicDock .track-card");
  const moduleLink = id => page.locator(`.module-link[data-module-id="${id}"]`);
  const openMusic = async navigate => {
    await Promise.all([page.waitForRequest(origin + "/api/music"), navigate()]);
    await music.waitFor();
  };
  const checkTracks = async expected => {
    await music.waitFor();
    assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(n => n.dataset.trackPath)), expected);
    assert.deepEqual(await page.locator("#musicDock .music-tier-section").evaluateAll(nodes =>
      nodes.map(n => [n.dataset.tier, n.querySelectorAll(".track-card").length])),
      [["first", 3], ["second", 5], ["third", 8]]);
    assert.equal(await page.locator("#musicDock .track-card.active").getAttribute("data-track-path"), selected);
    assert.equal(await page.locator("#currentTrackName").innerText(), selected.slice(0, -4));
    const cache = await page.evaluate(key => localStorage.getItem(key), catalog);
    assert.ok(cache, "Local catalog is missing");
    assert.doesNotMatch(cache, /"cookies"|fixture-secret-cookie|source\.invalid|private-list/i);
  };

  try {
    await openMusic(() => page.goto(origin + "/music.html?edition=public", { waitUntil: "domcontentloaded" }));
    assert.equal(calls, 1);
    assert.deepEqual(await page.evaluate(keys => Object.fromEntries(keys.map(k => [k, localStorage.getItem(k)])),
      Object.keys(saved)), saved, "Cold start erased the saved selection or layout");
    assert.deepEqual(writes, [], "Saved a music snapshot before receiving the catalog");
    gate.resolve(response(order));
    await cards.nth(15).waitFor();
    await page.waitForFunction(key => localStorage.getItem(key) !== null, catalog);
    await checkTracks(order);

    const nodes = await page.evaluateHandle(() => [document.querySelector("#musicDock .track-card"),
      document.querySelector("#audioPlayer")]);
    await moduleLink("workspace").click();
    await music.waitFor({ state: "hidden" });
    await moduleLink("music").click();
    await checkTracks(order);
    assert.equal(calls, 1, "Same-window return requested the catalog again");
    assert.ok(await nodes.evaluate(([card, audio]) => card && card === document.querySelector("#musicDock .track-card")
      && audio && audio === document.querySelector("#audioPlayer")), "Returning replaced the card or audio element");
    await nodes.dispose();

    gate = Promise.withResolvers();
    await openMusic(() => page.reload({ waitUntil: "domcontentloaded" }));
    await cards.nth(15).waitFor();
    const cachedMs = Math.round(await page.evaluate(() => performance.now()));
    await checkTracks(order);
    assert.equal(calls, 2, "Reload must validate the cached catalog");
    if (process.env.CONSOLE_TEST_ARTIFACTS) {
      await page.screenshot({ path: path.join(process.env.CONSOLE_TEST_ARTIFACTS, "music-pending.png"),
        fullPage: true, animations: "disabled" });
    }

    gate.resolve({ status: 503, json: { error: "Fixture unavailable" } });
    await page.waitForFunction(() => !loadingModuleData.has("music"));
    await checkTracks(order);
    const updated = [...order.slice(0, -1), "New Arrival.mp3"];
    gate = { promise: Promise.resolve(response(updated)) };
    assert.equal(await page.evaluate(() => loadMusic()), true, "Failed catalog refresh could not be retried");
    await checkTracks(updated);
    assert.equal(calls, 3);
    const cache = await page.evaluate(key => localStorage.getItem(key), catalog);
    assert.ok(cache.includes(updated.at(-1)) && !cache.includes(order.at(-1)), "Updated catalog was not persisted");
    assert.deepEqual(errors, []);
    console.log(`PASS Music ${version}, 16 cards (3/5/8) visible at ${cachedMs} ms before refresh response, return, retry and replacement`);
  } finally {
    await ctx.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-background-networking", "--mute-audio"] });
  try { await run(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
