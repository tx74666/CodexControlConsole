#!/usr/bin/env node
// Exercise the phone UI against isolated in-memory responses; no real plan or inbox writes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const normalizeScript = value => value.replace(/\r\n?/g, "\n");
const source = normalizeScript(readFileSync(new URL("../mobile.js", import.meta.url), "utf8"));
const html = readFileSync(new URL("../mobile.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../mobile.css", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../mobile.webmanifest", import.meta.url), "utf8"));
const defer = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const result = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, async json() { return body; }, async text() { return body; } });
const plan = () => ({ plan: { version: 1, revision: "fixture-1", groups: Array.from({ length: 4 }, (_, index) => ({ id: `group-${index}`, title: ["示例计划一", "示例计划二", "示例计划三", "示例计划四"][index], summary: `摘要 ${index}`, items: [{ id: `task-${index}`, text: "<script>保留为文字</script>", done: index === 1 }] })) }, label: "计划清单（电脑浏览器中的勾选进度暂未同步）", error: "" });
const inbox = () => ({ entries: [
  { id: "to-read", path: "reports/one.md", title: "待阅读文件", summary: "一份报告", status: "inbox", createdAt: "2026-10-01T10:00:00+08:00" },
  { id: "later", path: "reports/later.md", title: "Later 文件", status: "later" },
  { id: "archived", path: "reports/archive.md", title: "归档文件", status: "archive", read: true }
] });
const dashboard = () => ({ version: "1.0.14", plan: plan(), device: { currentMemory: { status: "available", usedPercent: 91, availableBytes: 1024 ** 3, totalBytes: 16 * 1024 ** 3, readAt: "2026-10-01T11:00:00+08:00" }, model: "Dell fixture", cpuModel: "CPU", gpuModels: ["GPU"], sampledAt: "2026-09-27T11:00:00+08:00", installedMemoryBytes: 16 * 1024 ** 3 }, documents: { inbox: inbox(), guide: { items: [{ title: "阅读重点", path: "human.md", highlights: ["重点"] }] }, references: { items: [{ id: "nodes", defaultLanguage: "zh-CN", variants: [{ language: "zh-CN", label: "中文", title: "节点参考", path: "nodes.zh.md", available: true }, { language: "en", label: "English", title: "Nodes", path: "nodes.en.md", available: true }] }] } } });
const playlist = () => ({ playback: "phone", tracks: [{ name: "<script>One</script>", path: "local/one.mp3", type: "mp3", size: 100 }, { name: "Two", path: "album/two.m4a", type: "m4a", size: 200 }, { name: "三首", path: "album/three.mp3", type: "mp3", lyrics: true, lyricsLanguage: "zh", lyricsLanguages: [{ code: "zh", label: "Chinese" }, { code: "en", label: "English" }] }], truncated: false });
const phoneScripts = ["mobile.js", "mobile-dialogue.js", "mobile-handoff.js", "mobile-api.js", "plan-inbox.js",
  "console-ai-voice.js", "workflow-panel.js", "codex-work-panel.js", "incubator-panel.js", "conversations-panel.js", "model-review/voice.js", "model-review/review.js"];
const retired = {
  "mobile-dialogue.js": "CodexMobileDialogue", "workflow-panel.js": "CodexWorkflowPanel",
  "codex-work-panel.js": "CodexWorkPanel", "incubator-panel.js": "CodexIncubatorPanel",
  "conversations-panel.js": "CodexConversationsPanel"
};
function harness(script = source, initialUrl = "http://192.0.2.1:8899/mobile.html", { loadedVersion = "1.0.14", session = new Map() } = {}) {
  class Element {
    constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.listeners = new Map(); this.listenerOptions = new Map(); this.dataset = {}; this.attributes = {}; this._text = ""; this.hidden = false; this.value = ""; this.style = { setProperty(key, value) { this[key] = value; } }; }
    append(...items) { for (const item of items) { if (item.parentElement) item.parentElement.children = item.parentElement.children.filter(value => value !== item); this.children.push(item); item.parentElement = this; } }
    prepend(...items) { this.children.unshift(...items); }
    appendChild(item) { this.append(item); return item; }
    replaceChildren(...items) { this.children = items; this._text = ""; }
    set textContent(value) { this.replaceChildren(); this._text = String(value); }
    get textContent() { return this._text + this.children.map(item => item.textContent).join(""); }
    set innerHTML(_) { throw new Error("Raw HTML must never be used."); }
    setAttribute(key, value) { this.attributes[key] = String(value); }
    getAttribute(key) { return this.attributes[key]; }
    removeAttribute(key) { delete this.attributes[key]; if (key === "src") this.src = ""; }
    addEventListener(key, fn, options) { this.listeners.set(key, fn); this.listenerOptions.set(key, options); }
    focus() { this.focused = true; }
    scrollIntoView() { this.scrolled = true; }
    click() { this.clicked = true; }
    remove() { this.removed = true; }
  }
  const nodes = new Map(), calls = [], answers = [], saved = new Map(), timers = new Map(); let nextTimer = 1;
  const get = id => { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); };
  get("phonePlanTools").append(get("tasksPanel"));
  get("phonePlanInbox").querySelector = selector => selector === ".plan-heading" ? get("planHeading") : null;
  get("appScreen").append(...["work", "transfer", "music", "documents", "more"].map(tab => get(`${tab}Panel`)));
  get("pairRemember").checked = true;
  const audio = get("musicAudio"); audio.paused = true; audio.currentTime = 0; audio.duration = NaN; audio.src = ""; audio.playCalls = 0; audio.pauseCalls = 0; audio.loadCalls = 0; const mediaEvents = [];
  audio.pause = () => { audio.paused = true; audio.pauseCalls++; mediaEvents.push("pause"); };
  audio.load = () => { audio.loadCalls++; audio.duration = NaN; audio.currentTime = 0; mediaEvents.push("load"); };
  audio.play = () => { audio.playCalls++; mediaEvents.push("play"); if (audio.playError) return Promise.reject(audio.playError); audio.paused = false; return Promise.resolve(); };
  const tabs = Array.from(html.matchAll(/<button\b[^>]*data-tab="([^"]+)"/g), ([, tab]) => { const button = new Element("button"); button.dataset.tab = tab; return button; });
  get("bottomNav").append(...tabs);
  get("morePanel").append(get("openDocuments"));
  const listTabs = ["inbox", "later", "archive"].map(tab => { const button = new Element("button"); button.dataset.inbox = tab; return button; });
  const tierTabs = ["", "first", "second", "third"].map(tier => { const button = new Element("button"); button.dataset.musicTier = tier; return button; });
  const documentEvents = new Map(), windowEvents = new Map();
  const scripts = phoneScripts.map(name => ({ src: `http://192.0.2.1:8899/${name}?v=console-app-scripts-${loadedVersion}-20261004` })), frames = [], otherMedia = [];
  const document = { body: new Element("body"), documentElement: new Element("html"), hidden: false, getElementById: get, createElement: tag => new Element(tag), createTextNode: value => { const text = new Element("#text"); text.textContent = value; return text; }, querySelectorAll: selector => selector === "script[src]" ? scripts : selector === "iframe" ? frames : selector === "audio,video" ? [audio, ...otherMedia] : selector === "[data-tab]" ? tabs : selector === "[data-inbox]" ? listTabs : selector === "button[data-music-tier]" ? tierTabs : [], addEventListener(name, callback) { documentEvents.set(name, callback); } };
  const replacedUrls = [];
  const history = { state: null, replaceState(value, unused, url) { this.state = value; replacedUrls.push(url); runtime.window.location.href = url; }, pushState(value) { this.state = value; }, back() { this.state = null; } };
  const reloads = [];
  const runtime = { URL, URLSearchParams, AbortController, TypeError, Blob, structuredClone, document, history, navigator: {}, DOMParser: class { parseFromString(text) { const entries = [...text.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(match => ({ getAttribute: () => match[1] })); return { querySelectorAll: () => entries }; } }, sessionStorage: { getItem: key => session.get(key) || null, setItem: (key, value) => session.set(key, value), removeItem: key => session.delete(key) }, localStorage: { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) }, window: { innerWidth: 390, innerHeight: 844, visualViewport: { height: 844, scale: 1 }, getComputedStyle: node => node.style, getSelection: () => ({ isCollapsed: true }), setTimeout(fn, delay) { const id = nextTimer++; timers.set(id, { fn, delay }); return id; }, clearTimeout(id) { timers.delete(id); }, location: { href: initialUrl, replace(url) { reloads.push(url); } }, addEventListener(name, callback) { windowEvents.set(name, callback); } }, async fetch(url, options) { mediaEvents.push(`fetch:${url}`); calls.push({ url, options }); const response = answers.shift(); assert.ok(response, `Unexpected fetch ${url}`); return typeof response === "function" ? response() : await response; } };
  runtime.window.scrollTo = ({ top }) => { runtime.window.scrollY = top; };
  const panels = {};
  // Even a stale asset cache that still exposes the old factories must not mount them.
  for (const name of Object.values(retired)) {
    runtime.window[name] = { create() { assert.fail("Unexpected legacy panel: " + name); } };
  }
  for (const [name, apiName] of [["api", "ConsoleMobileApi"], ["plan", "ConsolePlan"], ["transfer", "CodexTransferPanel"]]) {
    runtime.window[apiName] = { create(root, callback, options) {
      assert.ok(!panels[name], "only one instance of " + name);
      const panel = {
        root, options: name === "plan" ? options : callback, openTask: name === "plan" ? callback : undefined,
        active: false, clears: 0, draft: false, refreshes: 0, refresh() { this.refreshes++; },
        hasDraft() { return Boolean(this.draft); },
        setActive(value, selected) { this.active = Boolean(value); this.selected = selected; },
        clear() { this.active = false; this.selected = false; this.draft = false; this.clears++; }
      };
      panels[name] = panel;
      return panel;
    } };
  }
  const handoff = { busy: false, isBusy() { return this.busy; }, activate() {} };
  runtime.window.CodexMobileHandoff = {
    createReceiver(options) { handoff.options = options; return handoff; },
    async decodePack() { assert.fail("Unexpected idea file read"); },
    async importExported() { assert.fail("Unexpected idea import"); }
  };
  const names = "state,livePlan,validateLivePlan,pollLivePlan,savePlanSnapshot,api,bootstrap,refreshDashboard,renderPlan,renderDevice,renderDocuments,renderInbox,openDocument,moveReader,closeReader,showPair,showOffline,pathValue,appendLink,renderMarkdown,setFont,selectTab,selectWorkView,syncWorkPanelActivity,loadMusic,musicTrackList,selectMusicTrack,playMusic,advanceMusic,parseMusicLyrics,syncMusicLyrics,stopMusicPlayback,clearMusic,musicAudioError,loadMusicLyrics,renderMusicTracks,uiUpdate,versionNotice,renderVersion,scriptVersion,loadedUiVersion,maybeReloadConnectedUi,checkConnectedVersion";
  const normalized = normalizeScript(script), footer = "  void bootstrap();\n})();";
  assert.equal(normalized.split(footer).length, 2, "test export insertion must match only bootstrap footer");
  runInNewContext(normalized.replace(footer, `  globalThis.PHONE_TEST = {${names}};\n})();`), runtime);
  const api = runtime.PHONE_TEST;
  return { api, runtime, get, document, calls, answers, saved, session, scripts, frames, otherMedia, reloads, history, replacedUrls, tabs, handoff, panels, listTabs, tierTabs, audio, mediaEvents, timers, documentEvents, windowEvents, respond(body, status = 200) { answers.push(result(body, status)); }, ready() { api.state.paired = true; api.uiUpdate.trusted = true; api.state.dashboard = dashboard(); get("pairScreen").hidden = true; get("appScreen").hidden = false; api.renderDocuments(); }, all(root, tag) { const found = []; const visit = item => { if (item.tagName === tag.toUpperCase()) found.push(item); for (const child of item.children) visit(child); }; visit(root); return found; } };
}
let count = 0;
async function test(name, run) { await run(); console.log(`PASS ${name}`); count += 1; }
function tapTab(h, name) {
  const button = h.tabs.find(item => item.dataset.tab === name);
  button.listeners.get("click")();
  assert.deepEqual(h.tabs.filter(item => item.attributes["aria-pressed"] === "true").map(item => item.dataset.tab), [name]);
}
function tabStroke(h, { target = h.get(`${h.api.state.tab}Panel`), dx = 90, dy = 4, x = 140, afterStart = null, moveTouches = null, cancel = false, duration = 180 } = {}) {
  const host = h.get("appScreen"), first = { identifier: 7, clientX: x, clientY: 260 };
  host.listeners.get("touchstart")({ target, touches: [first], timeStamp: 100 });
  afterStart?.(); let prevented = false;
  const last = { identifier: 7, clientX: x + dx, clientY: 260 + dy };
  host.listeners.get("touchmove")({ target, touches: moveTouches || [last], timeStamp: 100 + duration / 2,
    cancelable: true, preventDefault() { prevented = true; } });
  if (cancel) host.listeners.get("touchcancel")({});
  host.listeners.get("touchend")({ target, touches: [], changedTouches: [last], timeStamp: 100 + duration });
  return prevented;
}

await test("transfer connection label follows actual host receipts and pairing state", () => {
  const h = harness(), connection = h.panels.transfer.options.onConnectionState;
  connection(true);
  assert.notEqual(h.get("connectionLabel").dataset.connected, "true", "unpaired pages cannot claim a connection");
  h.ready(); connection(true);
  assert.equal(h.get("connectionLabel").textContent, "已连接");
  assert.equal(h.get("connectionLabel").dataset.connected, "true");
  connection(false);
  assert.equal(h.get("connectionLabel").textContent, "连接中断");
  assert.equal(h.get("connectionLabel").dataset.connected, "false");
  h.api.showPair();
  assert.equal(h.get("connectionLabel").textContent, "未连接");
  assert.equal(h.get("connectionLabel").dataset.connected, "false");
  assert.equal(h.calls.length, 0, "receiving connection status cannot send or run a task");
});
await test("Plan keeps its read-only checklist and the API history has no legacy navigation", () => {
  assert.doesNotMatch(html, /data-(?:open-work|work-view)=|id="phone(?:DialoguePanel|WorkIdeas|IncubatorPanel|CodexWorkPanel|ConversationsPanel|WorkflowDetails|WorkflowPanel|TaskList)"/);
  assert.doesNotMatch(html.split('id="morePanel"')[1].split('</section>')[0], /tasksPanel/);
  assert.match(html, /<details id="phonePlanTools"[^>]*>\s*<summary>[^<]*清单[^<]*<\/summary>[\s\S]*id="tasksPanel"[\s\S]*id="planNotice"[^>]*>[^<]*只读[\s\S]*<\/details>\s*<section id="phonePlanInbox"/);
  assert.match(html, /id="morePanel"/); assert.match(html, /id="openDocuments"/);
  assert.match(html, /id="phoneApiDrawer"[\s\S]*id="phoneApiChats"/);
  const h = harness();
  assert.equal(h.get("phonePlanTools").parentElement, h.get("planHeading"));
  assert.equal(h.panels.plan.options.phone, true);
  assert.equal(h.panels.plan.openTask, null);
  assert.deepEqual(Object.keys(h.panels).sort(), ["api", "plan", "transfer"]);
});
await test("legacy scripts are version markers only and the component tags still agree", () => {
  const scripts = Array.from(html.matchAll(/<script\b[^>]*\bsrc="\/([^"?]+)\?v=([^"]+)"[^>]*>/g));
  const h = harness();
  for (const name of phoneScripts) {
    const tags = scripts.filter(([, file]) => file === name);
    assert.equal(tags.length, 1, name);
    assert.equal(/\bnomodule\b/.test(tags[0][0]), Object.hasOwn(retired, name), name);
  }
  h.scripts.splice(0, h.scripts.length, ...scripts.map(([, file, version]) => ({ src: "/" + file + "?v=" + version })));
  assert.match(h.api.loadedUiVersion(), /^\d+\.\d+\.\d+$/);
});
await test("plain launch opens ChatGPT API and Plan switches in place without losing either draft", () => {
  const h = harness(source, "http://192.0.2.1:8899/mobile.html"); h.ready(); h.api.selectTab("work");
  const check = view => {
    assert.equal(h.api.state.tab, "work");
    assert.equal(h.document.body.dataset.workView, view);
    assert.equal(h.get("workPanel").hidden, false);
    assert.equal(h.get("phoneApiPanel").hidden, view !== "api");
    assert.equal(h.get("phonePlanInbox").hidden, view !== "plan");
    assert.equal(h.panels.api.active, view === "api");
    assert.equal(h.panels.plan.active, view === "plan");
    assert.equal(h.tabs.find(tab => tab.dataset.tab === view).attributes["aria-pressed"], "true");
    assert.equal(h.get("phonePlanTools").hidden, view !== "plan");
    assert.equal(h.get("tasksPanel").parentElement, h.get("phonePlanTools"));
    if (view === "plan") assert.equal(h.get("tasksPanel").hidden, false);
  };
  check("api"); h.panels.api.draft = true;
  tapTab(h, "plan"); check("plan"); h.panels.plan.draft = true;
  tapTab(h, "more"); assert.equal(h.get("morePanel").hidden, false);
  assert.equal(h.panels.api.active, false); assert.equal(h.panels.plan.active, false);
  h.get("openDocuments").listeners.get("click")();
  assert.equal(h.api.state.tab, "documents"); assert.equal(h.get("documentsPanel").hidden, false); assert.equal(h.get("morePanel").hidden, true);
  tapTab(h, "api"); check("api"); tapTab(h, "plan"); check("plan");
  for (const panel of [h.panels.api, h.panels.plan]) { assert.equal(panel.clears, 0); assert.ok(panel.hasDraft()); }
  assert.equal(h.calls.length, 0);
});
await test("Plan and API links wait for pairing and cannot keep an active panel after revocation", () => {
  for (const view of ["plan", "api"]) {
    for (const query of [`?tab=${view}`, `?workView=${view}`, `?tab=work&workView=${view}`]) {
      const h = harness(source, "http://192.0.2.1:8899/mobile.html" + query);
      assert.equal(h.document.body.dataset.workView, view); assert.equal(h.panels[view].active, false);
      h.ready(); h.api.selectTab(h.api.state.tab);
      assert.equal(h.panels[view].active, true);
      h.document.hidden = true; h.api.syncWorkPanelActivity(); assert.equal(h.panels[view].active, false);
      h.document.hidden = false; h.api.syncWorkPanelActivity(); assert.equal(h.panels[view].active, true);
      h.api.showPair("配对撤销");
      assert.equal(h.panels[view].active, false); assert.equal(h.panels[view].clears, 1); assert.equal(h.calls.length, 0);
    }
  }
});
await test("old Work bookmarks open only Plan or API, without task dispatch or stale panel activation", () => {
  for (const [legacy, view] of Object.entries({ ideas: "plan", agents: "plan", workflow: "plan", dialogue: "api", conversations: "api" })) {
    for (const prefix of ["?", "?tab=work&"]) {
      const h = harness(source, "http://192.0.2.1:8899/mobile.html" + prefix + "workView=" + legacy);
      const panel = h.panels[view];
      assert.equal(h.document.body.dataset.workView, view, legacy);
      assert.equal(panel.active, false);
      h.ready(); h.api.selectTab("work");
      assert.equal(panel.active, true);
      assert.equal(h.panels[view === "api" ? "plan" : "api"].active, false);
      assert.equal(h.tabs.find(tab => tab.dataset.tab === view).attributes["aria-pressed"], "true");
      h.document.hidden = true; h.api.syncWorkPanelActivity(); assert.equal(panel.active, false);
      if (view === "plan") assert.equal(panel.selected, true, "backgrounding must not discard a recording");
      h.document.hidden = false; h.api.syncWorkPanelActivity(); assert.equal(panel.active, true);
      h.api.selectTab("documents"); assert.equal(panel.active, false);
      h.api.selectTab("work"); assert.equal(panel.active, true);
      h.api.showPair("配对撤销"); h.api.syncWorkPanelActivity();
      assert.equal(panel.active, false); assert.equal(panel.clears, 1);
      assert.equal(h.saved.size, 0); assert.equal(h.calls.length, 0);
    }
  }
});
await test("legacy task bookmarks expand the Plan checklist and leaving Plan closes it", () => {
  for (const key of ["tab", "view"]) {
    const h = harness(source, "http://192.0.2.1:8899/mobile.html?" + key + "=tasks");
    assert.equal(h.document.body.dataset.workView, "plan");
    assert.equal(h.panels.plan.active, false);
    h.ready(); h.api.selectTab(h.api.state.tab);
    assert.ok(h.panels.plan.active); assert.equal(h.get("tasksPanel").hidden, false);
    assert.equal(h.get("phonePlanTools").open, true);
    tapTab(h, "api"); assert.equal(h.get("phonePlanTools").open, false);
    assert.equal(h.calls.length, 0);
  }
});
await test("unknown work view falls back safely without persisting a new navigation preference", () => {
  const h = harness(source, "http://192.0.2.1:8899/mobile.html?tab=work&workView=%3Cscript%3E");
  h.ready(); h.api.selectTab("work");
  assert.equal(h.document.body.dataset.workView, "api");
  assert.ok(h.panels.api.active && !h.panels.plan.active);
  assert.equal(h.saved.size, 0); assert.equal(h.calls.length, 0);
});

await test("visible version follows the connected computer and rejects malformed values", async () => {
  const h = harness(); h.respond(dashboard()); await h.api.refreshDashboard();
  assert.equal(h.get("versionLabel").textContent, "v1.0.14 · 已更新"); assert.equal(h.get("versionLabel").attributes["aria-label"], "电脑版与当前界面均为 v1.0.14");
  const changed = dashboard(); changed.version = "1.0.30";
  h.respond(changed); await h.api.refreshDashboard();
  assert.equal(h.get("versionLabel").textContent, "电脑版 v1.0.30 · 界面 v1.0.14");
  const malformed = dashboard(); malformed.version = "<script>30</script>";
  h.respond(malformed); await h.api.refreshDashboard();
  assert.equal(h.get("versionLabel").textContent, "电脑版 · 版本暂不可读");
});

await test("iPhone install entry, safe areas, touch sizes and five primary tabs", () => {
  assert.equal(manifest.start_url, "/mobile.html"); assert.equal(manifest.scope, "/"); assert.equal(manifest.display, "standalone");
  assert.match(html, /apple-mobile-web-app-capable/); assert.match(html, /apple-touch-icon[^>]+phone-icon-180/); assert.match(html, /viewport-fit=cover/);
  assert.deepEqual([...html.matchAll(/data-tab="([^"]+)"/g)].map(match => match[1]), ["api", "plan", "music", "transfer", "more"]);
  assert.match(html, /id="phonePlanInbox"/); assert.match(html, /id="phoneApiPanel"/);
  assert.match(css, /env\(safe-area-inset-bottom\)/); assert.match(css, /min-height:44px/); assert.match(css, /font-size:24px/); assert.match(css, /reader-table-scroll\{overflow-x:auto/);
  assert.doesNotMatch(source, /serviceWorker\??\.(?:register|unregister)|\.innerHTML|document\.cookie/); assert.doesNotMatch(html, /onclick=|<script[^>]*>\s*[^<\s]/);
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]));
  for (const match of source.matchAll(/\bel\("([^"]+)"\)/g)) assert.ok(ids.has(match[1]), `Missing phone element ${match[1]}`);
});
await test("swiping across all five areas keeps both drafts and the active pairing", () => {
  const h = harness(); h.ready(); h.api.state.music.loaded = true; h.api.selectTab("work");
  const dashboard = h.api.state.dashboard, generation = h.api.state.generation;
  const apiDraft = "中文草稿，不发送", planDraft = { text: "想法", files: [{ id: "image-one" }] };
  h.panels.api.draft = apiDraft; h.panels.plan.draft = planDraft;
  assert.ok(h.panels.api.active);
  assert.equal(tabStroke(h), true); assert.equal(h.api.state.tab, "work"); assert.equal(h.document.body.dataset.workView, "plan"); assert.equal(h.panels.plan.active, true);
  assert.equal(tabStroke(h), true); assert.equal(h.api.state.tab, "music"); assert.equal(h.panels.plan.active, false);
  assert.equal(tabStroke(h), true); assert.equal(h.api.state.tab, "transfer");
  assert.equal(h.panels.transfer.active, true); assert.equal(h.panels.api.active, false);
  tabStroke(h); assert.equal(h.api.state.tab, "more"); assert.equal(h.panels.transfer.active, false);
  assert.equal(tabStroke(h), false); assert.equal(h.api.state.tab, "more", "last area does not wrap");
  tabStroke(h, { dx: -90 }); assert.equal(h.api.state.tab, "transfer");
  tabStroke(h, { dx: -90 }); assert.equal(h.api.state.tab, "music");
  tabStroke(h, { dx: -90 }); assert.equal(h.api.state.tab, "work"); assert.equal(h.document.body.dataset.workView, "plan");
  tabStroke(h, { dx: -90 }); assert.equal(h.document.body.dataset.workView, "api"); assert.equal(h.panels.api.active, true);
  assert.equal(tabStroke(h, { dx: -90 }), false); assert.equal(h.document.body.dataset.workView, "api", "first area does not wrap");
  assert.equal(h.tabs.find(item => item.dataset.tab === "api").attributes["aria-pressed"], "true");
  assert.equal(h.api.state.tab, "work"); assert.equal(h.get("morePanel").hidden, true);
  assert.equal(h.panels.api.draft, apiDraft); assert.equal(h.panels.plan.draft, planDraft);
  assert.equal(h.panels.api.clears, 0); assert.equal(h.panels.plan.clears, 0);
  assert.equal(h.api.state.dashboard, dashboard); assert.equal(h.api.state.generation, generation); assert.equal(h.api.state.paired, true);
  assert.equal(h.calls.length, 0); assert.equal(h.audio.pauseCalls, 0); assert.equal(h.audio.playCalls, 0);
});
await test("inputs, controls, horizontal attachments, browser edges and open keyboard keep their own gestures", () => {
  for (const kind of ["textarea", "input", "select", "button", "link", "summary", "slider", "attachment", "keyboard", "focused_input", "selected_text", "edge"]) {
    const h = harness(); h.ready(); tapTab(h, "api");
    const target = h.document.createElement(({ link: "a", attachment: "div", keyboard: "div", focused_input: "div", selected_text: "div", edge: "div", slider: "div" })[kind] || kind);
    h.get("workPanel").append(target);
    if (kind === "slider") target.setAttribute("role", "slider");
    if (kind === "attachment") { target.style.overflowX = "auto"; target.scrollWidth = 480; target.clientWidth = 300; }
    if (kind === "keyboard") h.runtime.window.visualViewport.height = 520;
    if (kind === "focused_input") h.document.activeElement = h.document.createElement("textarea");
    if (kind === "selected_text") h.runtime.window.getSelection = () => ({ isCollapsed: false });
    assert.equal(tabStroke(h, { target, x: kind === "edge" ? 10 : 140 }), false, kind);
    assert.equal(h.api.state.tab, "work", kind); assert.equal(h.document.body.dataset.workView, "api", kind); assert.equal(h.calls.length, 0);
  }
});
await test("vertical scrolling, short/slow strokes, multiple fingers and cancelled touches do not switch areas", () => {
  for (const options of [{ dx: 10, dy: 110 }, { dx: 45, dy: 4 }, { dx: 90, duration: 1100 },
    { moveTouches: [{ identifier: 7, clientX: 230, clientY: 264 }, { identifier: 8, clientX: 300, clientY: 280 }] }, { cancel: true }]) {
    const h = harness(); h.ready(); tapTab(h, "api");
    const scroller = h.document.createElement("div"); scroller.style.overflowY = "auto"; scroller.scrollHeight = 1500; scroller.clientHeight = 400;
    h.get("workPanel").append(scroller); tabStroke(h, { target: scroller, ...options });
    assert.equal(h.api.state.tab, "work"); assert.equal(h.document.body.dataset.workView, "api"); assert.equal(h.calls.length, 0);
  }
  const h = harness(); h.ready(); tapTab(h, "api");
  const vertical = h.document.createElement("div"); vertical.style.overflowY = "auto"; vertical.scrollHeight = 1500; vertical.clientHeight = 400;
  h.get("workPanel").append(vertical); assert.equal(tabStroke(h, { target: vertical, dx: 10, dy: 110 }), false);
  assert.equal(tabStroke(h, { target: vertical }), true); assert.equal(h.document.body.dataset.workView, "plan", "clear horizontal intent in the chat scroller still navigates");
});
await test("IME, new keyboard, pairing/view changes and reader opening invalidate an unfinished swipe", () => {
  for (const change of [h => { h.documentEvents.get("compositionstart")(); h.documentEvents.get("compositionend")(); },
    h => { h.runtime.window.visualViewport.height = 500; }, h => { h.api.state.generation++; }, h => { h.api.state.paired = false; },
    h => { h.document.hidden = true; }, h => { h.api.state.reader = { path: "reports/one.md" }; },
    h => { h.api.uiUpdate.preparing = true; }]) {
    const h = harness(); h.ready(); tapTab(h, "api");
    assert.equal(tabStroke(h, { afterStart: () => change(h) }), false); assert.equal(h.api.state.tab, "work"); assert.notEqual(h.document.body.dataset.workView, "plan"); assert.equal(h.calls.length, 0);
  }
  const switched = harness(); switched.ready(); tapTab(switched, "api");
  assert.equal(tabStroke(switched, { afterStart: () => tapTab(switched, "plan") }), false);
  assert.equal(switched.document.body.dataset.workView, "plan"); assert.equal(switched.calls.length, 0);
  const h = harness(); h.ready(); h.api.selectTab("work");
  tabStroke(h, { afterStart: () => h.api.selectTab("documents") }); assert.equal(h.api.state.tab, "documents");
  assert.equal(h.get("appScreen").listenerOptions.get("touchstart").passive, true);
  assert.equal(h.get("appScreen").listenerOptions.get("touchmove").passive, false);
});
await test("LAN home-screen icons reuse only the canonical phone PWA assets with padding", () => {
  const canonicalHtml = readFileSync(new URL("../phone/index.html", import.meta.url), "utf8");
  const canonicalManifest = JSON.parse(readFileSync(new URL("../phone/manifest.webmanifest", import.meta.url), "utf8"));
  assert.match(html, /rel="apple-touch-icon" href="\/phone\/phone-icon-180\.png\?v=phone-white-72" sizes="180x180"/);
  assert.match(html, /rel="icon" href="\/phone\/phone-icon-192\.png\?v=phone-white-72"/);
  assert.match(canonicalHtml, /rel="apple-touch-icon" href="\.\/phone-icon-180\.png/);
  assert.deepEqual(manifest.icons, [192, 512].map(size => ({ src: `/phone/phone-icon-${size}.png?v=phone-white-72`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" })));
  assert.deepEqual(manifest.icons.map(item => item.src.split("/").at(-1).split("?")[0]), canonicalManifest.icons.map(item => item.src.replace("./", "").split("?")[0]));
  assert.doesNotMatch(html.match(/<head>[\s\S]*?<\/head>/)[0], /codex-resource-icon/);
  for (const size of [180, 192, 512]) {
    const bytes = readFileSync(new URL(`../phone/phone-icon-${size}.png`, import.meta.url));
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(bytes.readUInt32BE(16), size); assert.equal(bytes.readUInt32BE(20), size);
  }
  const build = readFileSync(new URL("./build-windows.ps1", import.meta.url), "utf8");
  const entries = [...build.matchAll(/Source = "([^"]+)"; Destination = "([^"]+)"/g)].map(match => ({ source: match[1], destination: match[2] })).filter(item => /^phone(?:[\\/]|$)/.test(item.source));
  assert.deepEqual(entries, [180, 192, 512].map(size => ({ source: `phone\\phone-icon-${size}.png`, destination: "phone" })));
});
await test("LF and Windows CRLF sources inject one test footer without starting the application", async () => {
  for (const script of [source, source.replace(/\n/g, "\r\n")]) {
    const h = harness(script);
    assert.equal(h.calls.length, 0, "test loading must not start real bootstrap requests");
    h.respond({ paired: false }); await h.api.bootstrap();
    assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, "/api/phone/status");
    assert.equal(h.get("appScreen").hidden, true); assert.equal(h.api.state.paired, false);
  }
  const footer = "  void bootstrap();\n})();";
  assert.throws(() => harness(source.replace(footer, "})();")), /must match only bootstrap footer/);
  assert.throws(() => harness(source + "\n" + footer), /must match only bootstrap footer/);
});
await test("unpaired bootstrap never requests or displays private content", async () => {
  const h = harness(); h.ready(); h.respond({ paired: false }); await h.api.bootstrap();
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, "/api/phone/status"); assert.equal(h.get("appScreen").hidden, true); assert.equal(h.get("pairScreen").hidden, false); assert.equal(h.api.state.dashboard, null); assert.equal(h.get("inboxList").textContent, "");
});
await test("authenticated requests use no-store, same-origin cookies, CSRF header and no redirect", async () => {
  const h = harness(); h.respond({ paired: true }); await h.api.api("status"); h.respond({ paired: true }); await h.api.api("pair", { code: "123456" });
  for (const call of h.calls) { assert.equal(call.options.cache, "no-store"); assert.equal(call.options.credentials, "same-origin"); assert.equal(call.options.mode, "same-origin"); assert.equal(call.options.referrerPolicy, "same-origin"); assert.equal(call.options.redirect, "error"); assert.equal(call.options.headers["X-Codex-Phone"], "1"); }
  assert.equal(h.calls[1].options.method, "POST"); assert.equal(h.calls[1].options.headers["Content-Type"], "application/json"); assert.deepEqual(JSON.parse(h.calls[1].options.body), { code: "123456" }); assert.equal(h.saved.size, 0);
});
await test("four readonly plan groups preserve literal content and explain saved status", () => {
  const h = harness(); h.api.renderPlan(plan());
  assert.equal(h.get("taskGroups").children.length, 4); assert.equal(h.all(h.get("taskGroups"), "input").length, 0); assert.equal(h.all(h.get("taskGroups"), "script").length, 0);
  assert.match(h.get("taskGroups").textContent, /<script>保留为文字<\/script>/); assert.match(h.get("planNotice").textContent, /暂未同步/);
  h.api.renderPlan({ plan: { groups: [] }, error: "计划文件无效" }); assert.match(h.get("taskGroups").textContent, /计划文件无效/);
});
await test("memory comes only from currentMemory and saved hardware has its own date", () => {
  const h = harness(); const device = dashboard().device; h.api.renderDevice(device);
  assert.match(h.get("memoryCard").textContent, /91% 已用/); assert.match(h.get("memoryCard").textContent, /可用 1.0 GiB/); assert.match(h.get("hardwareCard").textContent, /保存的硬件采样/);
  h.api.renderDevice({ ...device, currentMemory: { status: "unavailable" }, availableBytes: 14 * 1024 ** 3 });
  assert.match(h.get("memoryCard").textContent, /暂时无法读取/); assert.doesNotMatch(h.get("memoryCard").textContent, /14.0 GiB|91/);
});
await test("To read Later Archive remain separate and opening never marks read", async () => {
  const h = harness(); h.ready(); assert.match(h.get("inboxList").textContent, /待阅读文件/); assert.doesNotMatch(h.get("inboxList").textContent, /Later 文件|归档文件/);
  assert.equal(h.get("inboxCount").textContent, "1"); assert.equal(h.get("laterCount").textContent, "1"); assert.equal(h.get("archiveCount").textContent, "1");
  h.respond({ path: "reports/one.md", name: "one.md", format: "markdown", content: "# 重点\n\n正文" }); await h.api.openDocument("reports/one.md", { entryId: "to-read" });
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].options.method, "GET"); assert.equal(h.get("readerActions").hidden, false); assert.equal(h.document.body.dataset.reading, "true"); assert.equal(h.get("main").inert, true);
});
await test("explicit Read and Later save only inbox status and update local lists", async () => {
  const h = harness(); h.ready(); h.respond({ path: "reports/one.md", content: "正文", format: "markdown" }); await h.api.openDocument("reports/one.md", { entryId: "to-read" });
  const archive = inbox(); archive.entries[0].status = "archive"; h.respond(archive); await h.api.moveReader("read");
  assert.deepEqual(JSON.parse(h.calls[1].options.body), { id: "to-read", status: "archive" }); assert.equal(h.get("archiveCount").textContent, "2"); assert.match(h.get("readerNotice").textContent, /电脑上的阅读清单也已更新/);
  const later = inbox(); later.entries[0].status = "later"; h.respond(later); await h.api.moveReader("later"); assert.deepEqual(JSON.parse(h.calls[2].options.body), { id: "to-read", status: "later" }); assert.equal(h.get("laterCount").textContent, "2");
});
await test("paired reference languages are readonly with no inbox controls", async () => {
  const h = harness(); h.ready(); const reference = h.api.state.dashboard.documents.references.items[0];
  h.respond({ path: "nodes.zh.md", content: "# 中文\n\n正文", format: "markdown" }); await h.api.openDocument("nodes.zh.md", { reference });
  assert.equal(h.get("readerActions").hidden, true); assert.equal(h.get("readerLanguages").children.length, 2);
  h.respond({ path: "nodes.en.md", content: "# English\n\nText", format: "markdown" }); await h.get("readerLanguages").children[1].listeners.get("click")();
  // Button listener deliberately launches the async reader without returning it.
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.get("readerContent").lang, "en"); assert.equal(h.get("readerActions").hidden, true); assert.equal(h.calls.filter(call => call.options.method === "POST").length, 0);
});
await test("Markdown remains inert and unsafe links never become navigation", () => {
  const h = harness(); h.api.state.reader = { path: "reports/one.md" }; const target = h.get("readerContent");
  h.api.renderMarkdown('<script>alert(1)</script>\n\n[bad](javascript:alert) [file](file:///secret) ![pixel](https://example.com/pixel.png) [outside](../../../secret.md) [okay](https://example.com/docs)', target);
  assert.equal(h.all(target, "script").length, 0); assert.equal(h.all(target, "img").length, 0); const links = h.all(target, "a"); assert.equal(links.length, 1); assert.equal(links[0].href, "https://example.com/docs"); assert.equal(links[0].rel, "noopener noreferrer"); assert.match(target.textContent, /<script>/);
  assert.equal(h.api.pathValue("C:\\secret.md"), null); assert.equal(h.api.pathValue("%2fsecret.md", "", true), null); assert.equal(h.api.pathValue("../../secret.md", "reports/one.md"), null);
});
await test("reader supports heading navigation, nested lists and scrollable four-column tables", () => {
  const h = harness(); const target = h.get("readerContent"); h.api.renderMarkdown("## 标题\n\n- 项一\n  - 子项\n\n| A | B | C | D |\n| --- | --- | --- | --- |\n| 一 | 二 | 三 | 四 |", target);
  assert.equal(h.all(target, "h2").length, 1); assert.equal(h.all(target, "ul").length, 2); assert.equal(h.all(target, "table").length, 1); assert.equal(h.all(target, "th").length, 4);
  const wrap = target.children.find(child => child.className === "reader-table-scroll"); assert.ok(wrap); assert.equal(wrap.attributes["aria-label"], "表格，可横向滚动");
  h.api.renderMarkdown("| A\\|B | C |\n| --- | --- |\n| 一 | 二 |", target); assert.equal(h.all(target, "th").length, 2); assert.equal(h.all(target, "th")[0].textContent, "A|B");
  const long = "a".repeat(513000); h.api.renderMarkdown(long, target); assert.equal(h.all(target, "pre").length, 1); assert.match(target.textContent, /纯文本显示/); assert.ok(target.textContent.includes(long));
});
await test("message renderer preserves message blocks and newlines without changing an open document reader", () => {
  const h = harness(); h.api.state.reader = { path: "reports/one.md" }; h.get("readerTitle").textContent = "共同标题";
  h.api.renderMarkdown("# 共同标题\n\n## 文档目录", h.get("readerContent")); const headings = [...h.api.state.headings], documentText = h.get("readerContent").textContent, reader = h.api.state.reader;
  const code = 'if (value < 3) {\n  return "<script>literal</script>";\n}', message = h.document.createElement("div");
  const content = ["# 共同标题", "", "第一句话", "第二句话", "", "**重要**和 `原样代码`", "", "- 第一项", "  - 子项", "", "> ## 引用标题", "> 第一行", "> 第二行", "", "```js", code, "```", "", "| **列一** | 列二 |", "| --- | --- |", "| 一\\|二 | 三 |"].join("\n");
  h.api.renderMarkdown(content, message, 0, true); assert.equal(h.all(message, "h1").length, 1); assert.equal(h.all(message, "h2").length, 1); assert.ok([...h.all(message, "h1"), ...h.all(message, "h2")].every(item => !item.id)); assert.equal(h.all(message, "strong").length, 2); assert.equal(h.all(message, "ul").length, 2); assert.equal(h.all(message, "blockquote").length, 1); assert.equal(h.all(message, "pre")[0].textContent, code); assert.equal(h.all(message, "table").length, 1); assert.equal(h.all(message, "td")[0].textContent, "一|二");
  const paragraph = message.children.find(item => item.tagName === "P" && item.textContent === "第一句话第二句话"); assert.equal(h.all(paragraph, "br").length, 1); assert.equal(h.all(h.all(message, "blockquote")[0], "br").length, 1);
  h.api.renderMarkdown("# 共同标题\n\n后续回答", h.document.createElement("div"), 0, true); assert.deepEqual([...h.api.state.headings], headings); assert.equal(h.get("readerContent").textContent, documentText); assert.equal(h.get("readerTitle").textContent, "共同标题"); assert.equal(h.api.state.reader, reader); assert.equal(h.calls.length, 0); assert.equal(h.saved.size, 0);
  const documentParagraph = h.document.createElement("div"); h.api.renderMarkdown("文档第一行\n文档第二行", documentParagraph); assert.equal(documentParagraph.textContent, "文档第一行 文档第二行"); assert.equal(h.all(documentParagraph, "br").length, 0);
});
await test("message renderer keeps dangerous markup images and reader links inert through nested blocks", () => {
  const h = harness(); h.api.state.reader = { path: "reports/one.md" }; const target = h.document.createElement("div");
  h.api.renderMarkdown('<script>alert(1)</script> <img src=x onerror=alert(1)>\n\n[bad](javascript:alert) [data](data:text/html,bad) [file](file:///secret) [relative](later.md) [fragment](#标题) [control](https://example.test/a\u0001) ![pixel](https://example.test/pixel.png) [okay](https://example.test/docs) [http](http://example.test/page)\n\n> ## 引用目录\n> [nested](later.md) ![nested-image](../screenshots/elevator.png)\n\n- **[list](later.md)**\n\n| [cell](#标题) | ![cell-image](../screenshots/elevator.png) |\n| --- | --- |\n| 文字 | 文字 |', target, 0, true);
  assert.equal(h.all(target, "script").length, 0); assert.equal(h.all(target, "img").length, 0); const links = h.all(target, "a"); assert.deepEqual(links.map(item => item.href), ["https://example.test/docs", "http://example.test/page"]); assert.ok(links.every(item => item.target === "_blank" && item.rel === "noopener noreferrer")); assert.match(target.textContent, /<script>alert\(1\)<\/script>/); assert.match(target.textContent, /图片：nested-image/); assert.equal(h.api.state.headings.size, 0); assert.equal(h.calls.length, 0); assert.equal(h.answers.length, 0);
});
await test("a late reader response cannot replace a newer document", async () => {
  const h = harness(); h.ready(); const slow = defer(); h.answers.push(slow.promise); const first = h.api.openDocument("reports/one.md");
  h.respond({ path: "reports/later.md", content: "# New document", format: "markdown" }); await h.api.openDocument("reports/later.md");
  slow.resolve(result({ path: "reports/one.md", content: "# Old document", format: "markdown" })); await first;
  assert.equal(h.get("readerTitle").textContent, "New document"); assert.equal(h.api.state.reader.path, "reports/later.md");
});
await test("401 clears documents plans reader and credential input immediately", async () => {
  const h = harness(); h.ready(); h.get("taskGroups").textContent = "PRIVATE PLAN"; h.get("readerContent").textContent = "PRIVATE DOCUMENT"; h.get("pairCode").value = "123456"; h.respond({ error: "expired" }, 401);
  await assert.rejects(h.api.api("dashboard"), error => error.auth);
  assert.equal(h.api.state.dashboard, null); assert.equal(h.get("taskGroups").textContent, ""); assert.equal(h.get("readerContent").textContent, ""); assert.equal(h.get("pairCode").value, ""); assert.equal(h.get("readerScreen").hidden, true); assert.equal(h.get("pairScreen").hidden, false);
});
await test("logout invalidation also rejects a pending stale dashboard response", async () => {
  const h = harness(); h.ready(); const pending = defer(); h.answers.push(pending.promise); const request = h.api.refreshDashboard();
  h.api.showPair("已断开"); pending.resolve(result(dashboard())); await assert.rejects(request, error => error.cancelled);
  assert.equal(h.api.state.dashboard, null); assert.equal(h.get("appScreen").hidden, true); assert.equal(h.get("pairScreen").hidden, false);
});
await test("the actual logout control sends a request and clears sensitive UI", async () => {
  const h = harness(); h.ready(); h.get("readerContent").textContent = "PRIVATE"; h.respond({ paired: false }); await h.get("logoutButton").listeners.get("click")();
  assert.equal(h.calls[0].url, "/api/phone/logout"); assert.equal(h.calls[0].options.method, "POST"); assert.equal(h.get("readerContent").textContent, ""); assert.equal(h.get("appScreen").hidden, true); assert.equal(h.get("pairScreen").hidden, false);
});
await test("an old connection failure cannot overwrite the current pairing screen", async () => {
  const h = harness(); h.ready(); const pending = defer(); h.answers.push(pending.promise); const request = h.api.api("dashboard"); h.api.showPair("已断开"); pending.reject(new TypeError("old connection error"));
  await assert.rejects(request, error => error.cancelled); assert.equal(h.get("pairScreen").hidden, false); assert.equal(h.get("offlineScreen").hidden, true);
});
await test("offline clears private data and saves only font preference", () => {
  const h = harness(); h.ready(); h.get("readerContent").textContent = "PRIVATE"; h.api.setFont(24); h.api.showOffline(new Error("Wi-Fi 断开"));
  assert.equal(h.api.state.dashboard, null); assert.equal(h.get("readerContent").textContent, ""); assert.equal(h.get("offlineScreen").hidden, false); assert.equal(h.get("appScreen").hidden, true); assert.deepEqual([...h.saved], [["codexPhone.readerFont.v1", "24"]]);
});
await test("music loads lazily without autoplay and existing tabs remain available", async () => {
  const h = harness(); h.ready(); h.api.selectTab("tasks"); h.api.selectTab("device"); h.api.selectTab("documents"); assert.equal(h.calls.length, 0);
  h.respond(playlist()); h.api.selectTab("music"); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url, "/api/phone/music"); assert.equal(h.audio.playCalls, 0); assert.equal(h.audio.src, ""); assert.equal(h.all(h.get("musicTracks"), "button").length, 3);
  assert.equal(h.all(h.get("musicTracks"), "script").length, 0); assert.match(h.get("musicTracks").textContent, /<script>One<\/script>/);
  h.api.selectTab("tasks"); assert.equal(h.get("tasksPanel").hidden, false); assert.equal(h.get("phonePlanTools").hidden, false); assert.equal(h.get("phonePlanTools").open, true); assert.equal(h.get("musicPanel").hidden, true); h.api.selectTab("device"); assert.equal(h.get("devicePanel").hidden, false);
  assert.match(html, /<audio id="musicAudio" preload="none" playsinline>/);
});
await test("tapping a registered track plays directly before any lyric request", async () => {
  const h = harness(); h.ready(); h.respond(playlist()); await h.api.loadMusic(); h.mediaEvents.length = 0;
  h.respond({ path: "album/three.mp3", content: "[00:01]歌词", format: "lrc", language: "zh" }); h.all(h.get("musicTracks"), "button")[2].listeners.get("click")();
  assert.equal(h.audio.playCalls, 1); assert.equal(h.audio.src, "/api/phone/music/audio?path=album%2Fthree.mp3"); assert.ok(h.mediaEvents.indexOf("play") < h.mediaEvents.findIndex(event => event.startsWith("fetch:")));
  await new Promise(resolve => setTimeout(resolve, 0)); assert.match(h.get("musicLyrics").textContent, /歌词/); assert.equal(h.get("musicPlay").textContent, "暂停");
  const playCount = h.audio.playCalls; h.api.selectMusicTrack("https://evil.invalid/audio"); assert.equal(h.audio.playCalls, playCount);
});
await test("play failures stay visible with an explicit tap-to-play retry", async () => {
  const h = harness(); h.ready(); h.respond(playlist()); await h.api.loadMusic(); h.audio.playError = { name: "NotAllowedError" }; h.api.selectMusicTrack("local/one.mp3");
  await new Promise(resolve => setTimeout(resolve, 0)); assert.match(h.get("musicNotice").textContent, /再点一次/); assert.equal(h.get("musicPlay").textContent, "播放");
  h.audio.playError = null; h.get("musicPlay").listeners.get("click")(); assert.equal(h.audio.paused, false); assert.equal(h.audio.playCalls, 2);
});
await test("seek previous next and repeat modes control only the phone media element", async () => {
  const h = harness(); h.ready(); const data = playlist(); data.tracks[2].lyrics = false; h.respond(data); await h.api.loadMusic(); h.api.selectMusicTrack("local/one.mp3");
  h.audio.duration = 200; h.get("musicSeek").value = "250"; h.get("musicSeek").listeners.get("input")(); assert.equal(h.audio.currentTime, 50); assert.equal(h.get("musicElapsed").textContent, "0:50");
  h.get("musicNext").listeners.get("click")(); assert.equal(h.api.state.music.selected.path, "album/two.m4a"); h.get("musicPrevious").listeners.get("click")(); assert.equal(h.api.state.music.selected.path, "local/one.mp3");
  h.get("musicRepeat").listeners.get("click")(); assert.equal(h.api.state.music.repeat, "one"); const count = h.audio.playCalls; h.audio.listeners.get("ended")(); assert.equal(h.api.state.music.selected.path, "local/one.mp3"); assert.equal(h.audio.playCalls, count + 1);
  h.get("musicRepeat").listeners.get("click")(); assert.equal(h.api.state.music.repeat, "off"); assert.equal(h.get("musicRepeat").textContent, "播完停止"); h.api.selectMusicTrack("album/three.mp3"); const last = h.audio.playCalls; h.audio.listeners.get("ended")(); assert.equal(h.audio.playCalls, last);
  assert.equal(h.calls.filter(call => call.options.method === "POST").length, 0);
});

async function repeatHarness() {
  const h = harness(); h.ready();
  const tracks = Array.from({ length: 5 }, (_, index) => ({ name: `Repeat ${index}`, path: `repeat/${index}.mp3`, type: "mp3", tier: index < 3 ? "first" : index === 3 ? "second" : "third" }));
  h.respond({ playback: "phone", tracks, truncated: false }); await h.api.loadMusic(); return h;
}

function endCurrentMusic(h) { h.audio.duration = 200; h.audio.currentTime = 200; h.audio.paused = true; h.audio.listeners.get("ended")(); }
function repeatQueue(h, tier) {
  h.tierTabs.find(tab => tab.dataset.musicTier === tier).listeners.get("click")();
  return h.api.state.music.tracks.filter(track => !tier || track.tier === tier);
}
await test("repeat regression: off stops the current first middle and last track in full and category queues", async () => {
  const h = await repeatHarness(); h.api.state.music.repeat = "off";
  for (const tier of ["", "first"]) {
    const queue = repeatQueue(h, tier);
    for (const index of [0, Math.floor(queue.length / 2), queue.length - 1]) {
      const track = queue[index]; h.api.selectMusicTrack(track.path);
      const before = { src: h.audio.src, play: h.audio.playCalls, pause: h.audio.pauseCalls, load: h.audio.loadCalls };
      endCurrentMusic(h);
      assert.equal(h.api.state.music.selected.path, track.path, `${tier || "all"} track ${index} must stay selected`);
      assert.deepEqual({ src: h.audio.src, play: h.audio.playCalls, pause: h.audio.pauseCalls, load: h.audio.loadCalls }, before);
      assert.equal(h.audio.paused, true); assert.equal(h.audio.currentTime, 200); assert.equal(h.get("musicSeek").value, "1000");
      assert.equal(h.get("musicPlay").textContent, "播放"); assert.equal(h.get("musicRepeat").textContent, "播完停止");
    }
  }
  assert.equal(h.calls.length, 1, "ended events must not fetch another track");
});
await test("repeat regression: off still permits manual previous and next in full and category queues", async () => {
  const h = await repeatHarness(); h.api.state.music.repeat = "off";
  for (const tier of ["", "first"]) {
    const queue = repeatQueue(h, tier);
    for (const index of [0, Math.floor(queue.length / 2), queue.length - 1]) {
      for (const [button, direction] of [["musicPrevious", -1], ["musicNext", 1]]) {
        h.api.selectMusicTrack(queue[index].path); const plays = h.audio.playCalls;
        h.get(button).listeners.get("click")();
        assert.equal(h.api.state.music.selected.path, queue[(index + direction + queue.length) % queue.length].path);
        assert.equal(h.audio.playCalls, plays + 1); assert.equal(h.audio.paused, false);
      }
    }
  }
});
await test("repeat regression: all advances and wraps while one replays in full and category queues", async () => {
  const h = await repeatHarness();
  for (const tier of ["", "first"]) {
    const queue = repeatQueue(h, tier);
    for (const index of [0, Math.floor(queue.length / 2), queue.length - 1]) {
      for (const mode of ["all", "one"]) {
        h.api.state.music.repeat = mode; h.api.selectMusicTrack(queue[index].path);
        const plays = h.audio.playCalls, loads = h.audio.loadCalls; endCurrentMusic(h);
        assert.equal(h.api.state.music.selected.path, queue[mode === "one" ? index : (index + 1) % queue.length].path);
        assert.equal(h.audio.playCalls, plays + 1); assert.equal(h.audio.loadCalls, loads + (mode === "all" ? 1 : 0));
        assert.equal(h.audio.currentTime, 0); assert.equal(h.audio.paused, false);
      }
    }
  }
});
await test("music refresh preserves a surviving selection and never autoplays", async () => {
  const h = harness(); h.ready(); h.respond(playlist()); await h.api.loadMusic(); h.api.selectMusicTrack("local/one.mp3"); h.audio.pause(); const count = h.audio.playCalls;
  h.respond(playlist()); await h.api.loadMusic(true); assert.equal(h.api.state.music.selected.path, "local/one.mp3"); assert.equal(h.audio.playCalls, count); assert.equal(h.audio.paused, true);
  h.respond({ playback: "phone", tracks: [] }); await h.api.loadMusic(true); assert.equal(h.api.state.music.selected, null); assert.equal(h.audio.src, ""); assert.equal(h.audio.paused, true);
});
await test("LRC timestamps offsets repeated lines and text lyrics are parsed without raw HTML", () => {
  const h = harness(); const parsed = h.api.parseMusicLyrics("[offset:-500]\n[ar:艺术家]\n[00:01.25][00:03.500]一句\n[00:03.500]A translation\n[00:99]invalid", "lrc");
  assert.equal(parsed.synced, true); assert.deepEqual(JSON.parse(JSON.stringify(parsed.lines)), [{ time: .75, text: "一句" }, { time: 3, text: "一句" }, { time: 3, text: "A translation" }]);
  const plain = h.api.parseMusicLyrics("<script>literal</script>\n第二句", "text"); assert.equal(plain.synced, false); assert.equal(plain.lines[0].text, "<script>literal</script>");
});
await test("local lyric languages replace content and highlight the current timed line", async () => {
  const h = harness(); h.ready(); h.respond(playlist()); await h.api.loadMusic(); h.respond({ path: "album/three.mp3", content: "[00:01]一句\n[00:03]下一句", format: "lrc", language: "zh" }); h.api.selectMusicTrack("album/three.mp3"); await new Promise(resolve => setTimeout(resolve, 0));
  h.api.syncMusicLyrics(2); assert.equal(h.get("musicLyrics").children[0].dataset.active, "true"); assert.equal(h.get("musicLyrics").children[1].dataset.active, "false");
  assert.equal(h.get("musicLyricLanguages").children[0].textContent, "中文");
  h.respond({ path: "album/three.mp3", content: "[00:01]<script>English stays text</script>", format: "lrc", language: "en" }); h.get("musicLyricLanguages").children[1].listeners.get("click")(); await new Promise(resolve => setTimeout(resolve, 0));
  assert.match(h.calls.at(-1).url, /language=en$/); assert.match(h.get("musicLyrics").textContent, /English stays text/); assert.equal(h.all(h.get("musicLyrics"), "script").length, 0);
});
await test("a late lyric response cannot replace a newer selected track", async () => {
  const h = harness(); h.ready(); h.respond(playlist()); await h.api.loadMusic(); const pending = defer(); h.answers.push(pending.promise); h.api.selectMusicTrack("album/three.mp3"); h.api.selectMusicTrack("local/one.mp3");
  pending.resolve(result({ path: "album/three.mp3", content: "PRIVATE OLD LYRICS", format: "text" })); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.api.state.music.selected.path, "local/one.mp3"); assert.equal(h.get("musicLyrics").textContent, ""); assert.equal(h.get("musicLyricsSection").hidden, true);
});
await test("401 logout and offline stop audio detach the source and clear track metadata", async () => {
  for (const type of ["auth", "logout", "offline"]) {
    const h = harness(); h.ready(); h.respond(playlist()); await h.api.loadMusic(); h.api.selectMusicTrack("local/one.mp3"); assert.equal(h.audio.paused, false);
    if (type === "auth") { h.respond({ error: "expired" }, 401); await assert.rejects(h.api.api("dashboard"), error => error.auth); }
    else if (type === "logout") { h.respond({ paired: false }); await h.get("logoutButton").listeners.get("click")(); }
    else h.api.showOffline(new Error("Wi-Fi lost"));
    assert.equal(h.audio.paused, true); assert.equal(h.audio.src, ""); assert.ok(h.audio.loadCalls >= 2); assert.equal(h.api.state.music.selected, null); assert.equal(h.get("musicTracks").textContent, ""); assert.equal(h.get("musicLyrics").textContent, "");
  }
});
await test("category filters and paging operate locally without changing playback", async () => {
  const h = harness(); h.ready(); const data = playlist(); data.tracks.push(...Array.from({ length: 70 }, (_, index) => ({ name: `Extra ${index}`, path: `extras/${index}.mp3`, type: "mp3" }))); h.respond(data); await h.api.loadMusic();
  assert.equal(h.all(h.get("musicTracks"), "button").length, 60); assert.equal(h.get("musicMore").hidden, false); h.get("musicMore").listeners.get("click")(); assert.equal(h.all(h.get("musicTracks"), "button").length, 73);
  h.api.selectMusicTrack("local/one.mp3"); const count = h.audio.playCalls;
  h.tierTabs[1].listeners.get("click")(); assert.equal(h.all(h.get("musicTracks"), "button").length, 0); assert.match(h.get("musicTracks").textContent, /这个分类还没有音乐/); assert.equal(h.get("musicMore").hidden, true);
  h.tierTabs[3].listeners.get("click")(); assert.equal(h.all(h.get("musicTracks"), "button").length, 60); assert.equal(h.audio.playCalls, count); assert.equal(h.api.state.music.selected.path, "local/one.mp3"); assert.equal(h.calls.length, 1);
});
await test("phone categories preserve within-tier order and mirror saved ordinal colors", async () => {
  const h = harness(); h.ready(); const data = playlist(); data.tracks[0].tier = "third"; data.tracks[1].tier = "second"; data.tracks[2].tier = "first"; data.tracks[2].lyrics = false;
  data.tracks.push({ path: "first/next.mp3", name: "Next first", tier: "first" }, { path: "other/invalid.mp3", name: "Unclassified", tier: "unknown" }); h.respond(data); await h.api.loadMusic();
  const sections = h.get("musicTracks").children;
  assert.deepEqual(sections.map(section => section.dataset.musicTier), ["first", "second", "third"]); assert.deepEqual(h.all(h.get("musicTracks"), "button").map(button => button.textContent.slice(1)), ["三首", "Next first", "Two", "<script>One</script>", "Unclassified"]);
  assert.deepEqual(h.tierTabs.map(button => button.textContent), ["全部", "1st", "2nd", "3rd"]); assert.equal(h.tierTabs[0].attributes["aria-pressed"], "true");
  h.tierTabs[1].listeners.get("click")(); assert.equal(h.tierTabs[1].attributes["aria-pressed"], "true"); assert.equal(h.all(h.get("musicTracks"), "button").length, 2);
  h.api.selectMusicTrack("album/three.mp3"); h.get("musicNext").listeners.get("click")(); assert.equal(h.api.state.music.selected.path, "first/next.mp3"); h.get("musicNext").listeners.get("click")(); assert.equal(h.api.state.music.selected.path, "album/three.mp3");
  const count = h.audio.playCalls; h.respond(data); await h.api.loadMusic(true); assert.equal(h.api.state.music.tier, "first"); assert.equal(h.audio.playCalls, count);
  h.api.showPair(); assert.equal(h.api.state.music.tier, ""); assert.equal(h.tierTabs[0].attributes["aria-pressed"], "true");
  assert.match(css, /--tier-accent:#ebcd88/); assert.match(css, /--tier-accent:#d4e0eb/); assert.match(css, /--tier-accent:#91dcc9/); assert.doesNotMatch(html, /id="music(Search|Folder|ListMeta)"/);
});
await test("untrusted catalog URLs cannot direct playback outside the phone endpoint", () => {
  const h = harness(); const data = playlist(); data.tracks.push({ name: "unsafe", path: "../../secret.mp3", url: "https://evil.invalid/audio" }); data.tracks[0].url = "https://evil.invalid/audio";
  const tracks = h.api.musicTrackList(data); assert.equal(tracks.length, 3); h.ready(); h.api.state.music.tracks = tracks; h.api.selectMusicTrack("local/one.mp3"); assert.match(h.audio.src, /^\/api\/phone\/music\/audio\?path=/); assert.doesNotMatch(h.audio.src, /evil/);
});
const snapshot = (hash = "a") => ({ format: "codex-console-plan-snapshot", schemaVersion: 1, hash: hash.repeat(64), updatedAt: "2026-10-01T12:00:00Z", computerId: "fixture-pc", plan: plan().plan });
await test("QR fragment is removed before any request and automatically pairs remembered phone", async () => {
  const token = "q".repeat(43), h = harness(source, "http://codex-0123456789abcdef.local:8899/?tab=transfer#qrToken=" + token);
  assert.equal(h.calls.length, 0); assert.equal(h.replacedUrls.length, 1); assert.doesNotMatch(h.runtime.window.location.href, /qrToken|#/);
  h.respond({ paired: false }); h.respond({ paired: true, remembered: true }); h.respond(dashboard()); h.respond(snapshot()); await h.api.bootstrap(); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.calls[1].url, "/api/phone/pair"); assert.deepEqual(JSON.parse(h.calls[1].options.body), { qrToken: token, remember: true, deviceName: "手机" });
  assert.equal(h.api.state.tab, "transfer"); assert.equal(h.get("pairScreen").hidden, true); assert.equal(h.get("transferPanel").hidden, false);
  assert.doesNotMatch(JSON.stringify([...h.saved]), /qrToken|qqqq/);
});
await test("invalid QR clears fragment and leaves PIN fallback without sending token", async () => {
  const h = harness(source, "http://192.168.1.2:8899/?tab=transfer#qrToken=short&token=extra");
  assert.equal(h.replacedUrls.length, 1); h.respond({ paired: false }); await h.api.bootstrap(); assert.equal(h.calls.length, 1); assert.equal(h.get("pairScreen").hidden, false); assert.match(h.get("pairNotice").textContent, /二维码无效/);
});
await test("already remembered device opens QR without consuming another device invitation", async () => {
  const h = harness(source, "http://codex-0123456789abcdef.local:8899/?tab=transfer#qrToken=" + "q".repeat(43));
  h.respond({ paired: true, remembered: true }); h.respond(dashboard()); h.respond(snapshot()); await h.api.bootstrap(); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(h.calls.some(call => call.url === "/api/phone/pair"), false); assert.equal(h.api.state.tab, "transfer"); assert.equal(h.get("appScreen").hidden, false);
});
await test("PIN fallback carries user visible remember choice and device label", async () => {
  const h = harness(); h.get("pairRemember").checked = false; h.get("pairCode").value = "123456"; h.respond({ paired: true }); h.respond(dashboard()); h.respond(snapshot());
  await h.get("pairForm").listeners.get("submit")({ preventDefault() {} }); await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(JSON.parse(h.calls[0].options.body), { code: "123456", remember: false, deviceName: "手机" });
});
await test("LAN task polling reads only actual tasks and keeps expanded groups on updates", async () => {
  const h = harness(); h.ready(); h.api.renderPlan(plan()); h.get("taskGroups").children[0].open = true; h.respond(snapshot()); await h.api.pollLivePlan();
  assert.equal(h.calls[0].url, "/api/phone/plan"); assert.equal(h.calls[0].options.method, "GET"); assert.equal(h.get("taskGroups").children[0].open, true); assert.match(h.get("planNotice").textContent, /已同步/); assert.ok(h.saved.has("codexPhone.planSnapshot.v1")); assert.equal(h.get("savePlanSnapshot").disabled, false);
  const updated = snapshot("b"); updated.plan.groups[0].items[0].done = true; updated.plan.groups[0].items.push({ id: "new", text: "电脑新增", done: false }); h.respond(updated); await h.api.pollLivePlan(); assert.match(h.get("taskGroups").textContent, /电脑新增/); assert.equal(h.get("taskGroups").children[0].open, true); assert.equal(h.all(h.get("taskGroups"), "input").length, 0); assert.equal(h.all(h.get("taskGroups"), "span").find(span => span.className === "task-status done").textContent, "✓");
  assert.ok([...h.timers.values()].some(timer => timer.delay === 5000)); assert.equal(h.calls.filter(call => /dashboard|document|music/.test(call.url)).length, 0);
});
await test("actual public task boards may have six groups while initial seeds never claim synchronized progress", () => {
  const h = harness(), payload = plan(); payload.actualDone = true; payload.label = "电脑已保存的计划与进度"; payload.plan.groups.push({ id: "extra-1", title: "五", items: [] }, { id: "extra-2", title: "六", items: [] }); h.api.renderPlan(payload); assert.equal(h.get("taskGroups").children.length, 6);
  payload.actualDone = false; h.api.renderPlan(payload); assert.match(h.get("planNotice").textContent, /实际进度暂未同步/); assert.doesNotMatch(h.get("planNotice").textContent, /已保存的计划与进度/);
});
await test("network interruption keeps last tasks with an explicit cached time while clearing private documents", async () => {
  const h = harness(); h.ready(); h.respond(snapshot()); await h.api.pollLivePlan(); h.get("readerContent").textContent = "PRIVATE DOCUMENT"; h.api.showOffline(new Error("Wi-Fi lost"));
  assert.equal(h.get("readerContent").textContent, ""); assert.equal(h.get("appScreen").hidden, true); assert.match(h.get("offlinePlanNotice").textContent, /上次同步/); assert.equal(h.get("offlineTaskGroups").children.length, 4); assert.equal(h.api.livePlan.timer, null);
  const another = harness(); another.saved.set("codexPhone.planSnapshot.v1", h.saved.get("codexPhone.planSnapshot.v1")); another.api.showOffline(new Error("offline")); assert.equal(another.get("offlineTaskGroups").children.length, 4); assert.equal(another.calls.length, 0);
});
await test("expired pairing removes cached tasks and a late response cannot repopulate them", async () => {
  const h = harness(); h.ready(); h.respond(snapshot()); await h.api.pollLivePlan(); const pending = defer(); h.answers.push(pending.promise); const poll = h.api.pollLivePlan(); h.api.showPair("expired"); pending.resolve(result(snapshot("b"))); await poll;
  assert.equal(h.api.livePlan.snapshot, null); assert.equal(h.saved.has("codexPhone.planSnapshot.v1"), false); assert.equal(h.get("taskGroups").textContent, ""); assert.equal(h.get("offlineTaskGroups").textContent, ""); assert.equal(h.api.livePlan.timer, null);
});
await test("background polling pauses and foreground resumes with status then a task-only update", async () => {
  const h = harness(); h.ready(); h.document.hidden = true; await h.api.pollLivePlan(); assert.equal(h.calls.length, 0); h.documentEvents.get("visibilitychange")(); assert.equal(h.api.livePlan.timer, null);
  h.respond({ paired: true }); h.respond(snapshot()); h.document.hidden = false; await h.documentEvents.get("visibilitychange")(); await new Promise(resolve => setTimeout(resolve, 0)); assert.deepEqual(h.calls.map(call => call.url), ["/api/phone/status", "/api/phone/plan"]);
});
await test("saved task JSON contains no session token or documents and malformed caches are ignored", async () => {
  const h = harness(); h.ready(); h.respond(snapshot()); await h.api.pollLivePlan(); let blob; h.runtime.URL = { createObjectURL(value) { blob = value; return "blob:fixture"; }, revokeObjectURL() {} }; h.api.savePlanSnapshot(); const data = JSON.parse(await blob.text()); assert.equal(data.format, "codex-console-plan-snapshot"); assert.equal(data.computerId, "fixture-pc"); assert.equal(data.plan.groups.length, 4); assert.equal(data.documents, undefined); assert.equal(data.token, undefined);
  const bad = harness(); bad.saved.set("codexPhone.planSnapshot.v1", JSON.stringify({ ...snapshot(), hash: "bad" })); bad.api.showOffline(new Error("offline")); assert.equal(bad.get("offlineTaskGroups").children.length, 0);
  const six = snapshot(); six.plan.groups.push({ id: "extra-1", title: "五", items: [] }, { id: "extra-2", title: "六", items: [] }); assert.equal(h.api.validateLivePlan(six).plan.groups.length, 6);
});
await test("connection failure is visible and an unchanged recovered plan clears the stale warning", async () => {
  const h = harness(); h.ready(); h.respond(snapshot()); await h.api.pollLivePlan();
  h.answers.push(Promise.reject(new TypeError("unavailable"))); await h.api.pollLivePlan();
  assert.equal(h.get("connectionLabel").textContent, "连接中断"); assert.equal(h.get("connectionLabel").dataset.connected, "false");
  assert.match(h.get("planNotice").textContent, /计划已保留/);
  h.respond(snapshot()); await h.api.pollLivePlan();
  assert.equal(h.get("connectionLabel").textContent, "已连接"); assert.equal(h.get("connectionLabel").dataset.connected, "true");
  assert.match(h.get("planNotice").textContent, /已同步/); assert.doesNotMatch(h.get("planNotice").textContent, /暂时连不上/);
});
await test("invalid task data never marks working transfer disconnected", async () => {
  const h = harness(); h.ready(); h.api.selectTab("transfer"); h.respond({}); await h.api.pollLivePlan();
  assert.equal(h.get("connectionLabel").textContent, "已连接"); assert.equal(h.get("connectionLabel").dataset.connected, "true");
  assert.match(h.get("planNotice").textContent, /其他功能仍可使用/); assert.equal(h.api.state.paired, true); assert.equal(h.get("transferPanel").hidden, false);
});
const newShell = (version = "1.0.15") => phoneScripts.map(name => `<script src="/${name}?v=console-app-scripts-${version}-20261004"${Object.hasOwn(retired, name) ? " nomodule" : ""}></script>`).join("\n");
await test("loaded UI baseline comes from all core cache tags and never from the first newer runtime badge", async () => {
  const h = harness(); h.ready(); h.api.renderVersion("1.0.15");
  assert.equal(h.api.uiUpdate.loaded, "1.0.14"); assert.match(h.get("versionLabel").textContent, /电脑版 v1.0.15.*界面 v1.0.14/);
  assert.equal(h.api.scriptVersion("/mobile.js?v=console-workflow-1.0.35-20261004"), "1.0.35");
  assert.equal(h.api.scriptVersion("/mobile.js?v=console-app-scripts-1.0.36-20261004"), "1.0.36");
  assert.equal(h.api.scriptVersion("https://evil.test/mobile.js?v=1.0.15"), "");
  h.scripts.find(item => item.src.includes("/workflow-panel.js?")).src = "/workflow-panel.js?v=older-1.0.13"; assert.equal(h.api.loadedUiVersion(), "");
});
await test("older backend never downgrades a newer loaded UI", async () => {
  const h = harness(source, undefined, { loadedVersion: "1.0.37" }); h.ready(); h.api.renderVersion("1.0.36"); await h.api.maybeReloadConnectedUi(); assert.equal(h.reloads.length, 0); assert.equal(h.calls.length, 0); assert.match(h.get("versionLabel").textContent, /电脑版 v1.0.36.*界面 v1.0.37/); assert.match(h.api.versionNotice.textContent, /不会自动退回/);
});
await test("a missing or malformed latest version invalidates an earlier pending update", async () => {
  const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); h.api.renderVersion("bad"); await h.api.maybeReloadConnectedUi(); assert.equal(h.api.uiUpdate.actual, ""); assert.equal(h.calls.length, 0); assert.equal(h.reloads.length, 0);
});
await test("safe version upgrade reads fresh same-origin shell then reloads once preserving the active Work destination", async () => {
  for (const view of ["api", "plan"]) {
    const h = harness(); h.ready(); h.api.selectWorkView(view); h.respond({ paired: true, version: "1.0.15" }); h.respond(newShell()); await h.api.checkConnectedVersion();
    assert.equal(h.reloads.length, 1); const address = new URL(h.reloads[0]); assert.equal(address.origin, "http://192.0.2.1:8899"); assert.equal(address.pathname, "/mobile.html"); assert.equal(address.searchParams.get("tab"), "work"); assert.equal(address.searchParams.get("workView"), view);
    assert.deepEqual(h.calls.map(call => call.options.method), ["GET", "GET"]); assert.ok(h.calls.every(call => call.options.cache === "no-store" && call.options.redirect === "error")); assert.equal(JSON.parse(h.session.get("codexPhone.connectedUiUpdate.v1")).target, "1.0.15");
    await h.api.checkConnectedVersion(); assert.equal(h.calls.length, 2); assert.equal(h.reloads.length, 1);
  }
});
await test("overlapping timer and foreground reload checks share one in-flight preparation and replace once", async () => {
  const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); const shell = defer(), body = defer();
  h.answers.push(shell.promise);
  const first = h.api.maybeReloadConnectedUi(); await h.api.maybeReloadConnectedUi(); assert.equal(h.api.uiUpdate.preparing, true); assert.equal(h.calls.length, 1);
  shell.resolve({ ok: true, text: () => body.promise }); await new Promise(resolve => setImmediate(resolve));
  await h.api.maybeReloadConnectedUi(); assert.equal(h.api.uiUpdate.preparing, true); assert.equal(h.calls.length, 1);
  body.resolve(newShell()); await first; assert.equal(h.reloads.length, 1); assert.equal(h.api.uiUpdate.preparing, false); await h.api.maybeReloadConnectedUi(); assert.equal(h.reloads.length, 1);
});
await test("navigation receipt or target changes during asynchronous preparation prevent a late duplicate replace", async () => {
  for (const change of [h => h.session.set("codexPhone.connectedUiUpdate.v1", JSON.stringify({ target: "1.0.15" })), h => { h.api.uiUpdate.reloading = true; }, h => h.api.renderVersion("1.0.16"), h => { h.runtime.navigator.serviceWorker = { controller: {} }; }]) {
    const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); const shell = defer();
    h.answers.push(shell.promise); const first = h.api.maybeReloadConnectedUi(); assert.equal(h.calls.length, 1);
    change(h); shell.resolve(result(newShell())); await first; assert.equal(h.reloads.length, 0); assert.equal(h.api.uiUpdate.preparing, false);
  }
});
await test("failed shell preparation releases its in-flight lock for a safe later check", async () => {
  const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); h.respond("unavailable", 503); await h.api.maybeReloadConnectedUi(); assert.equal(h.api.uiUpdate.preparing, false); assert.equal(h.reloads.length, 0); h.respond(newShell()); await h.api.maybeReloadConnectedUi(); assert.equal(h.reloads.length, 1);
});
await test("drafts, editor focus, music and other panel operations delay reload without stopping them", async () => {
  for (const block of [
    h => { h.api.state.busy = true; }, h => { h.api.state.mutationBusy = true; }, h => { h.document.hidden = true; },
    h => { h.audio.paused = false; }, h => { h.api.state.music.loading = true; }, h => { h.otherMedia.push({ paused: false }); },
    h => { h.frames.push({}); }, h => { h.document.activeElement = { tagName: "TEXTAREA" }; },
    h => { h.document.activeElement = { tagName: "INPUT" }; }, h => { h.document.activeElement = { isContentEditable: true }; },
    h => { h.panels.transfer.draft = true; }, h => { h.panels.plan.draft = true; }, h => { h.panels.api.draft = true; },
    h => { h.handoff.busy = true; }, h => { h.get("phoneIdeaImport").disabled = true; }
  ]) {
    const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); block(h); h.respond(newShell()); await h.api.maybeReloadConnectedUi();
    assert.equal(h.reloads.length, 0); assert.match(h.api.versionNotice.textContent, /等待|保持当前页/); assert.equal(h.audio.pauseCalls, 0); assert.equal(h.calls.length, 0);
  }
});
await test("open document or full-size image waits for reading to finish", async () => {
  const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); h.api.state.reader = { path: "reading.md" }; await h.api.maybeReloadConnectedUi(); assert.equal(h.calls.length, 0); assert.equal(h.reloads.length, 0);
  h.api.state.reader = null; const query = h.document.querySelectorAll; h.document.querySelectorAll = selector => selector === "dialog[open]" ? [{ hidden: false }] : query(selector); await h.api.maybeReloadConnectedUi(); assert.equal(h.calls.length, 0); assert.equal(h.reloads.length, 0);
});
await test("initial never-connected offline page does not guess pairing or replay a launch QR", async () => {
  const h = harness(source, "http://192.0.2.1:8899/#qrToken=" + "x".repeat(32)); await h.api.checkConnectedVersion(); assert.equal(h.calls.length, 0); assert.equal(h.api.uiUpdate.trusted, false); assert.equal(h.reloads.length, 0);
});
await test("only the next poll after a draft clears can resume a single reload", async () => {
  for (const name of ["api", "plan", "transfer"]) {
    const h = harness(); h.ready(); h.panels[name].draft = true;
    h.respond({ paired: true, version: "1.0.15" }); await h.api.checkConnectedVersion();
    assert.equal(h.reloads.length, 0); assert.equal(h.calls.length, 1); assert.equal(h.panels[name].clears, 0);
    assert.equal(h.panels[name].draft, true); assert.ok([...h.timers.values()].some(timer => timer.delay === 15000));
    h.panels[name].draft = false; h.respond({ paired: true, version: "1.0.15" }); h.respond(newShell());
    await h.api.checkConnectedVersion(); assert.equal(h.reloads.length, 1);
  }
});
await test("component mismatch or foreign shell cannot reload; old service worker is not removed or bypassed blindly", async () => {
  for (const name of phoneScripts) {
    const page = newShell(), tag = page.split("\n").find(line => line.includes("/" + name + "?"));
    for (const shell of [page.replace(tag, tag.replace("1.0.15", "1.0.14")), page.replace(tag, tag.replace('src="/', 'src="https://evil.test/')), page.replace(tag, ""), page + tag]) {
      const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); h.respond(shell); await h.api.maybeReloadConnectedUi();
      assert.equal(h.reloads.length, 0); assert.match(h.api.versionNotice.textContent, /尚未一致/);
    }
  }
  const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); h.runtime.navigator.serviceWorker = { controller: {}, unregister() { throw new Error("Must not unregister"); } }; await h.api.maybeReloadConnectedUi(); assert.equal(h.calls.length, 0); assert.equal(h.reloads.length, 0); assert.match(h.api.versionNotice.textContent, /缓存仍在接管/);
});
await test("late user edits during fresh-shell or storage verification cancel reload", async () => {
  for (const change of [
    h => { h.audio.paused = false; }, h => { h.panels.transfer.draft = true; }, h => { h.panels.api.draft = true; },
    h => { h.panels.plan.draft = true; }, h => h.api.showPair("配对撤销")
  ]) {
    const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); const pending = defer();
    h.answers.push(pending.promise); const task = h.api.maybeReloadConnectedUi(); assert.equal(h.calls.length, 1);
    change(h); pending.resolve(result(newShell())); await task;
    assert.equal(h.reloads.length, 0); assert.equal(h.session.has("codexPhone.connectedUiUpdate.v1"), false);
  }
  const h = harness(); h.ready(); h.api.renderVersion("1.0.15"); h.respond(newShell());
  h.runtime.sessionStorage.setItem = (key, value) => { h.session.set(key, value); h.panels.plan.draft = true; };
  await h.api.maybeReloadConnectedUi(); assert.equal(h.panels.plan.draft, true); assert.equal(h.reloads.length, 0);
});
await test("a still-old shell after a previous navigation cannot create a reload loop, and failed session storage never navigates", async () => {
  const session = new Map([["codexPhone.connectedUiUpdate.v1", JSON.stringify({ target: "1.0.15", loaded: "1.0.14" })]]); const h = harness(source, undefined, { session }); h.ready(); h.api.renderVersion("1.0.15"); await h.api.maybeReloadConnectedUi(); assert.equal(h.reloads.length, 0); assert.equal(h.calls.length, 0); assert.match(h.api.versionNotice.textContent, /避免反复闪动/);
  const current = harness(source, undefined, { loadedVersion: "1.0.15", session }); current.ready(); current.api.renderVersion("1.0.15"); assert.equal(session.size, 0); assert.equal(current.api.versionNotice.hidden, true);
  const failed = harness(); failed.ready(); failed.api.renderVersion("1.0.15"); failed.runtime.sessionStorage.setItem = () => { throw new Error("QuotaExceededError"); }; failed.respond(newShell()); await failed.api.maybeReloadConnectedUi(); assert.equal(failed.reloads.length, 0);
});
await test("trusted offline page without a plan snapshot reconnects by reads only; expired pairing stops automatic retries", async () => {
  const h = harness(); h.ready(); h.api.showOffline(new Error("offline")); assert.equal(h.api.livePlan.snapshot, null); h.respond({ paired: true, version: "1.0.14" }); h.respond(dashboard()); h.respond(snapshot()); await h.api.checkConnectedVersion(); assert.equal(h.api.state.paired, true); assert.ok(h.calls.every(call => call.options.method === "GET")); assert.equal(h.calls.some(call => /discuss|submit|upload/.test(call.url)), false);
  const expired = harness(); expired.ready(); expired.api.showOffline(new Error("offline")); expired.respond({ paired: false, version: "1.0.14" }); await expired.api.checkConnectedVersion(); assert.equal(expired.api.uiUpdate.trusted, false); const countBefore = expired.calls.length; await expired.api.checkConnectedVersion(); assert.equal(expired.calls.length, countBefore); assert.equal(expired.get("pairScreen").hidden, false);
});
await test("version probe outage leaves both drafts alone and background checks send nothing", async () => {
  for (const view of ["api", "plan"]) {
    const h = harness(); h.ready(); h.api.selectWorkView(view); h.panels[view].draft = true;
    h.answers.push(Promise.reject(new TypeError("offline"))); await h.api.checkConnectedVersion();
    assert.equal(h.api.state.paired, true); assert.equal(h.panels[view].clears, 0); assert.equal(h.panels[view].draft, true);
    assert.equal(h.reloads.length, 0); assert.ok([...h.timers.values()].some(timer => timer.delay === 15000));
    assert.deepEqual(h.calls.map(call => call.options.method), ["GET"]);
    h.document.hidden = true; await h.api.checkConnectedVersion(); assert.equal(h.calls.length, 1);
  }
});
await test("paired idea handoff refreshes only Plan without clearing drafts or opening a retired panel", async () => {
  const h = harness(), receiver = h.handoff.options;
  assert.equal(receiver.isPaired(), false); await receiver.onImported(); assert.equal(h.panels.plan.refreshes, 0);
  h.ready(); h.api.selectTab("api"); h.panels.api.draft = true; h.panels.plan.draft = true;
  assert.equal(receiver.isPaired(), true); await receiver.onImported();
  assert.equal(h.panels.plan.active, true); assert.equal(h.panels.api.active, false);
  assert.equal(h.panels.plan.refreshes, 1); assert.equal(h.panels.api.draft, true); assert.equal(h.panels.plan.draft, true);
  h.api.showPair(); assert.equal(receiver.isPaired(), false); await receiver.onImported();
  assert.equal(h.panels.plan.refreshes, 1); assert.equal(h.panels.plan.active, false); assert.equal(h.calls.length, 0);
});
await test("manual idea import cannot overlap a reload, duplicate an import or outlive a pairing", async () => {
  for (const revoked of [false, true]) {
    const h = harness(), input = h.get("phoneIdeaImport"), change = input.listeners.get("change"), decoded = defer();
    const pack = { title: "本地测试" }, file = {}; let reads = 0, imports = 0;
    h.runtime.window.CodexMobileHandoff.decodePack = value => { assert.equal(value, file); reads++; return decoded.promise; };
    h.runtime.window.CodexMobileHandoff.importExported = async value => { assert.equal(value, pack); imports++; };
    input.files = [file]; await change(); assert.equal(reads, 0);
    h.ready(); h.api.renderVersion("1.0.15"); const importing = change(); assert.equal(input.disabled, true);
    await change(); assert.equal(reads, 1); await h.api.maybeReloadConnectedUi(); assert.equal(h.calls.length, 0);
    if (revoked) { h.api.showPair(); h.ready(); }
    decoded.resolve(pack); await importing;
    assert.equal(imports, revoked ? 0 : 1); assert.equal(input.disabled, false); assert.equal(h.reloads.length, 0);
    assert.equal(h.get("phoneIdeaImportStatus").textContent.includes("已导入 Plan"), !revoked);
  }
});
await test("expired pairing in a remaining panel or idea import clears all private state", async () => {
  for (const source of ["api", "plan", "transfer", 401, 403]) {
    const h = harness(); h.ready(); h.api.selectTab("plan"); h.panels.plan.draft = true; h.panels.api.draft = true;
    if (typeof source === "number") {
      const input = h.get("phoneIdeaImport"); input.files = [{}];
      h.runtime.window.CodexMobileHandoff.decodePack = async () => ({});
      h.runtime.window.CodexMobileHandoff.importExported = async () => { throw Object.assign(new Error("expired"), { status: source }); };
      await input.listeners.get("change")(); assert.equal(input.disabled, false);
    } else if (source === "api") h.panels.api.options();
    else h.panels[source].options.onAuth();
    assert.equal(h.api.state.paired, false); assert.equal(h.api.uiUpdate.trusted, false); assert.equal(h.get("pairScreen").hidden, false);
    assert.equal(h.get("phoneIdeaImportStatus").textContent, ""); assert.equal(h.api.state.dashboard, null); assert.equal(h.calls.length, 0);
    for (const panel of Object.values(h.panels)) {
      assert.equal(panel.active, false); assert.equal(panel.hasDraft(), false); assert.equal(panel.clears, 1);
    }
  }
});
await test("offline drafts survive a verified reconnect without replay, and expire on pairing change", async () => {
  for (const next of ["same", "changed", "expired"]) {
    const h = harness(); h.ready(); h.api.selectTab("plan");
    function paired(id) {
      h.answers.push({...result({paired: true, version: "1.0.14"}), headers: {get: name => name === "X-Console-Pairing" ? id : null}});
    }
    paired("same"); await h.api.api("status");
    h.panels.plan.draft = h.panels.api.draft = true;
    h.api.showOffline(new Error("offline")); h.api.showOffline(new Error("still offline"));
    assert.equal(h.get("appScreen").hidden, true);
    assert.ok(h.panels.plan.draft && h.panels.api.draft);
    if (next === "expired") h.respond({paired: false});
    else paired(next);
    if (next === "same") {
      h.answers.push({...result(dashboard()), headers: {get: () => "same"}});
      h.respond(snapshot());
    }
    await h.api.checkConnectedVersion();
    assert.equal(h.api.state.paired, next === "same");
    assert.equal(h.panels.plan.draft, next === "same");
    assert.equal(h.panels.api.draft, next === "same");
    assert.ok(h.calls.every(call => call.options.method === "GET"));
  }
});
console.log(`PASS phone UI ${count} checks`);
