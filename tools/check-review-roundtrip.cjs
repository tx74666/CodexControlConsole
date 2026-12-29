// node tools/check-review-roundtrip.cjs [--fixture-only] [directory of packaged assets]
// Two loopback servers, one disposable review library. No installed service or user microphone.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { createInterface } = require("node:readline");

const root = path.resolve(__dirname, "..");
const args = process.argv.slice(2), fixtureOnly = args.includes("--fixture-only");
const assets = path.resolve(args.find(arg => arg !== "--fixture-only") || root);
const desktopApi = "/api/randomrealm/model-review", phoneApi = "/api/phone/model-review";
const desktopHeaders = {"X-Model-Review":"1"}, phoneHeaders = {"X-Codex-Phone":"1"};
const note = "保留蓝色轮廓，右上角再亮一点。";

const fixture = String.raw`
import json, runpy, sys, threading
from contextlib import ExitStack
from pathlib import Path

desktop_checks = runpy.run_path("tools/check-workflow-desktop.py")["DesktopWorkflowChecks"]
phone_checks = runpy.run_path("tools/check-phone-devices.py")["PhoneDeviceChecks"]
with ExitStack() as cleanup:
    desktop_checks.setUpClass()
    cleanup.callback(desktop_checks.tearDownClass)
    desktop = desktop_checks.desktop
    desktop.APP_DIR = Path(sys.argv[1]).resolve()
    desktop.ConsoleHandler.log_message = lambda *args: None
    assert desktop.MODEL_REVIEW.root.resolve().is_relative_to(Path(desktop_checks.runtime.name).resolve())
    assert not desktop.MODEL_REVIEW.catalog()["models"]
    server = cleanup.enter_context(desktop.ConsoleHTTPServer(("127.0.0.1", 0), desktop.ConsoleHandler))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    cleanup.callback(server.shutdown)
    check = phone_checks()
    check.setUp()
    cleanup.callback(check.tearDown)
    check.service.app_dir = desktop.APP_DIR
    check.service.version = desktop.APP_VERSION
    check.service.device_getter = lambda: {}
    check.service.model_review = desktop.MODEL_REVIEW
    print("FIXTURE " + json.dumps(dict(desktop="http://127.0.0.1:" + str(server.server_port),
          phone="http://127.0.0.1:" + str(check.port), code=check.service.state(False)["pairingCode"])))
    sys.stdin.readline()
    with desktop_checks.imported_workflow._db() as db:
        for table in ("jobs", "idea_dispatches"):
            assert db.execute("SELECT count(*) FROM " + table).fetchone()[0] == 0
`;

async function withServers(run) {
  const child = spawn(process.env.CONSOLE_TEST_PYTHON || "python", ["-B","-u","-c",fixture,assets],
    {cwd:root, windowsHide:true, stdio:["pipe","pipe","inherit"]});
  const closed = once(child, "close");
  const lines = createInterface({input:child.stdout});
  try {
    const info = await Promise.race([
      new Promise(resolve => lines.on("line", line => {
        if (line.startsWith("FIXTURE ")) resolve(JSON.parse(line.slice(8)));
      })),
      closed.then(() => { throw Error("Review fixture failed to start"); })
    ]);
    await run(info);
  } finally {
    lines.close();
    child.stdin.end();
    const [status] = await closed;
    assert.equal(status, 0, "Review fixture did not shut down cleanly");
  }
}

async function request(url, headers, options = {}, status = 200) {
  const response = await fetch(url, {headers, redirect:"error", signal:AbortSignal.timeout(10000), ...options});
  assert.equal(response.status, status, new URL(url).pathname + " returned " + response.status);
  return response;
}

// Import like a desktop agent. Use the IDs returned by the service, never list order.
async function importWork(desktop, source, filename) {
  const body = new FormData();
  body.set("file", new Blob([readFileSync(path.join(assets, source))]), filename);
  body.set("source", "Desktop fixture only");
  const response = await request(desktop + desktopApi + "/import", desktopHeaders, {method:"POST", body});
  const {model, duplicate} = await response.json();
  assert.equal(duplicate, false);
  assert.equal(model.filename, filename);
  return model.id;
}

function wav() {
  // A quarter second of mono PCM at 8 kHz. Play back muted in the test browser.
  const data = Buffer.alloc(44 + 4000);
  data.write("RIFF"); data.writeUInt32LE(data.length - 8, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24); data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write("data", 36); data.writeUInt32LE(data.length - 44, 40);
  for (let i=0; i<2000; i++) data.writeInt16LE(Math.round(1000*Math.sin(i*Math.PI/10)), 44+i*2);
  return data;
}

async function checkFixture({phone, code}, image) {
  const pair = await request(phone + "/api/phone/pair", {...phoneHeaders, Origin:phone, "Content-Type":"application/json"},
    {method:"POST", body:JSON.stringify({code, remember:true})});
  const cookie = pair.headers.getSetCookie().map(header => header.split(";")[0]).join("; ");
  const result = await (await request(phone + phoneApi, {...phoneHeaders, Cookie:cookie})).json();
  assert.equal(result.models.length, 2);
  assert.ok(result.models.some(item => item.id === image));
  assert.ok(result.models.every(item => ["source","license","appliedRef"].every(k => !(k in item))));
  const headers = {...phoneHeaders, Cookie:cookie, Origin:phone, "Content-Type":"application/json"};
  const {revision} = result.models.find(item => item.id === image);
  const post = (path, body, code) => request(phone + phoneApi + path, headers,
    {method:"POST", body:JSON.stringify(body)}, code);
  await request(phone + phoneApi, {Cookie:cookie}, {}, 403);
  await post("/import", {}, 404);
  await post("/receipt", {}, 404);
  await post("/review", {id:image,revision,changes:{source:"change"}}, 400);
  await post("/review", {id:image,revision,changes:{status:"applied"}}, 400);
  const saved = (await (await post("/review", {id:image,revision,changes:{rating:4}}, 200)).json()).model;
  assert.equal(saved.rating, 4);
  assert.ok(!("source" in saved));
  await post("/review", {id:image,revision,changes:{notes:"stale"}}, 409);
  console.log("PASS disposable HTTP servers, pairing, shared catalog and private metadata filtering (no browser)");
}

async function reviewPage(browser, origin, mobile, errors) {
  const page = await browser.newPage({isMobile:mobile, hasTouch:mobile, serviceWorkers:"block",
    viewport:mobile ? {width:390,height:844} : {width:1250,height:960}});
  page.setDefaultTimeout(16000);
  page.on("pageerror", error => errors.push(error.message));
  // Loopback is treated as secure. Simulate a LAN browser without microphone access.
  if (mobile) await page.addInitScript(() => Object.defineProperty(navigator, "mediaDevices", {value:undefined}));
  else await page.addInitScript(() => {
    // Route a synthesized tone to the recorder without opening any real input or speaker.
    Object.defineProperty(navigator, "mediaDevices", {value:{async getUserMedia() {
      const ctx = new AudioContext(), tone = ctx.createOscillator(), destination = ctx.createMediaStreamDestination();
      tone.connect(destination);
      await ctx.resume();
      tone.start();
      window.testTrack = destination.stream.getAudioTracks()[0];
      return destination.stream;
    }}});
  });
  await page.route("**/*", route => {
    const target = new URL(route.request().url());
    if (target.origin !== origin) return route.abort();
    if (!mobile && target.pathname.startsWith("/api/") && !target.pathname.startsWith(desktopApi)) return route.abort();
    return route.continue();
  });
  const panel = page.locator("#modelReview");
  const field = key => panel.locator('[data-id="' + key + '"]');
  const voice = key => field("voices").locator('[data-voice="' + key + '"]');
  async function select(id, image) {
    const card = panel.locator('[data-key="' + id + '"]');
    await card.click();
    await panel.locator('[data-key="' + id + '"][aria-current="true"]').waitFor();
    if (image) {
      const photo = field("photos").locator("img");
      await photo.waitFor();
      assert.ok(await photo.evaluate(img => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0));
    } else {
      await field("canvas").waitFor();
      await field("stats").filter({hasText:/triangles|三角面/}).waitFor();
    }
    await field("loading").waitFor({state:"hidden"});
    if (mobile) {
      const width = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
      assert.deepEqual(width, [390,390], "Review page must fit the phone screen");
    }
  }
  return {page, panel, field, voice, select};
}

async function runBrowser(browser, {desktop, phone, code}, image, model) {
  const errors = [], audio = wav();
  const mobile = await reviewPage(browser, phone, true, errors);
  const {page, field, voice} = mobile;
  const catalog = async () => (await (await request(desktop + desktopApi, desktopHeaders)).json()).models;
  const readImage = async () => (await catalog()).find(item => item.id === image);
  const login = phone + "/?tab=review";
  await page.goto(login, {waitUntil:"load"});
  await page.locator("#pairSubmit:enabled").waitFor();
  await page.locator("#pairCode").fill(code);
  await page.locator("#pairSubmit").click();
  await mobile.panel.waitFor();
  assert.equal(await page.locator("body").getAttribute("data-phone-tab"), "review");
  await page.locator('#bottomNav [data-tab="more"]').click();
  await page.locator("#openReview").click();
  await mobile.select(image, true);
  const output = process.env.CONSOLE_TEST_ARTIFACTS;
  if (output) await page.screenshot({path:path.join(output,"phone-picture.png"), fullPage:true});
  await field("zoomIn").click();
  assert.equal(await field("zoomLevel").textContent(), "150%");
  await mobile.select(model, false);
  if (output) await page.screenshot({path:path.join(output,"phone-model.png"), fullPage:true});
  if (process.env.CONSOLE_TEST_GLB_DIR) {
    const dir = process.env.CONSOLE_TEST_GLB_DIR;
    const files = require("node:fs").readdirSync(dir).filter(name => /^[a-f0-9]{64}\.glb$/.test(name));
    const ids = [];
    for (const name of files) {
      const body = new FormData();
      body.set("file", new Blob([readFileSync(path.join(dir,name))]), "example" + ids.length + ".glb");
      const response = await request(desktop + desktopApi + "/import", desktopHeaders, {method:"POST",body});
      const added = (await response.json()).model;
      assert.equal(added.id + ".glb", name);
      ids.push(added.id);
    }
    await field("refresh").click();
    for (const key of ids) {
      await mobile.select(key, false);
      assert.ok(await field("warnings").isHidden());
    }
    console.log("PASS additional local GLB previews", ids.length);
  }
  await mobile.select(image, true);
  console.log("PASS paired 390px review link, photo zoom, rendered GLB and selection");

  await voice("record").click();
  assert.ok(await field("notes").evaluate(el => el === document.activeElement), "Keyboard dictation fallback");
  await field("notes").fill(note);
  await field("stars").locator("button").nth(3).click();
  await field("stars").locator('button[aria-pressed="true"]').waitFor();
  await page.waitForFunction(() => !window.ReviewPanel.busy());
  const saved = await readImage();
  assert.equal(saved.notes, note);
  assert.equal(saved.rating, 4);
  await field("voices").locator('input[type="file"]').setInputFiles({name:"review.wav",mimeType:"audio/wav",buffer:audio});
  await voice("save").waitFor();
  assert.ok(await page.evaluate(() => window.ReviewPanel.busy()));
  assert.deepEqual((await readImage()).voices, [], "Preview must stay local until Save");
  await voice("save").click();
  await voice("play").waitFor();
  const result = await readImage();
  assert.equal(result.voices.length, 1);
  const voicePath = "/voice/" + image + "/" + result.voices[0].id;
  await request(phone + phoneApi + voicePath, phoneHeaders, {}, 401);
  await page.reload({waitUntil:"domcontentloaded"});
  await mobile.select(image, true);
  await voice("play").waitFor();
  assert.equal(await field("notes").inputValue(), note);
  await page.close();
  console.log("PASS keyboard fallback, note and rating, explicit voice save, protected audio and paired reload");

  const pc = await reviewPage(browser, desktop, false, errors);
  await pc.page.goto(desktop + "/randomrealm.html?panel=models", {waitUntil:"domcontentloaded"});
  await pc.select(image, true);
  assert.equal(await pc.field("notes").inputValue(), note);
  assert.equal(await pc.field("stars").locator(".filled").count(), 4);
  const [clip] = await Promise.all([pc.page.waitForResponse(desktop + desktopApi + voicePath), pc.voice("play").click()]);
  assert.equal(clip.status(), 200);
  assert.ok((await clip.body()).equals(audio), "Desktop received the exact saved audio bytes");
  await pc.page.waitForFunction(() => {
    const player = document.querySelector("#modelReview [data-id=voices] audio");
    return !!player && !player.hidden && player.readyState >= 1 && player.duration > 0;
  });
  const untouched = (await catalog()).find(item => item.id === model);
  assert.equal(untouched.rating, 0);
  assert.equal(untouched.notes, "");
  assert.deepEqual(untouched.voices, []);
  await pc.voice("record").click();
  await pc.voice("stop").waitFor();
  await pc.page.waitForTimeout(650);
  await pc.voice("stop").click();
  await pc.voice("save").waitFor();
  assert.equal(await pc.page.evaluate(()=>window.testTrack.readyState), "ended");
  await pc.voice("save").click();
  await pc.voice("play").nth(1).waitFor();
  assert.equal((await readImage()).voices.length, 2);
  console.log("PASS synthetic microphone, MediaRecorder, stream release and second saved clip");
  await pc.page.close();
  assert.deepEqual(errors, []);
  console.log("PASS desktop note, stars, byte-identical playable WAV and no edits on the other work");
}

withServers(async info => {
  const model = await importWork(info.desktop, "model-review/demos/tide.glb", "tide.glb");
  const image = await importWork(info.desktop, "codex-resource-icon-256.png", "logo.png");
  for (const suffix of ["", "/file/" + image]) await request(info.phone + phoneApi + suffix, phoneHeaders, {}, 401);
  if (fixtureOnly) return checkFixture(info, image);
  const {chromium} = require("playwright");
  const browser = await chromium.launch({channel:"msedge", headless:true, args:["--enable-unsafe-swiftshader","--mute-audio"]});
  try { await runBrowser(browser, info, image, model); }
  finally { await browser.close(); }
}).catch(error => { console.error(error); process.exitCode = 1; });
