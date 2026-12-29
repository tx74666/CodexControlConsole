#!/usr/bin/env node
// Executes actual desktop Work navigation with isolated component adapters; no APIs or user data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const source = readFileSync(new URL("../app.js", import.meta.url), "utf8").replace(/\r\n?/g, "\n");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const nav = html.match(/<nav class="work-view-nav".*?>([\s\S]*?)<\/nav>/)[1];
const [primary, moreMarkup] = nav.split('<details class="work-view-more">');
const views = markup => [...markup.matchAll(/data-work-view="([^"]+)"/g)].map(match => match[1]);
function extract(name) {
  const start = source.indexOf(`function ${name}(`); assert.ok(start >= 0, `Missing actual function ${name}`); const next = source.slice(start + 1).search(/\n(?:async )?function /); return source.slice(start, next < 0 ? undefined : start + 1 + next);
}
function harness(search = "", { remembered = "music", archived = [] } = {}) {
  const nodes = new Map(), panels = {}, stores = new Map(), created = [];
  const modules = [
    { id: "wallpaper", href: "index.html" },
    { id: "music", href: "music.html" },
    { id: "workspace", href: "workspace.html" }
  ];
  const get = id => { if (!nodes.has(id)) nodes.set(id, { id, hidden: false, open: false, children: [], attributes: {}, listeners: new Map(), append(child) { if (child.parentElement) child.parentElement.children = child.parentElement.children.filter(value => value !== child); this.children.push(child); child.parentElement = this; }, setAttribute(key, value) { this.attributes[key] = String(value); }, addEventListener(name, action) { this.listeners.set(name, action); } }); return nodes.get(id); };
  get("desktopWorkflowDetails").append(get("desktopWorkflowPanel"));
  const tabs = views(nav).map(value => ({ dataset: { workView: value }, attributes: {}, listeners: new Map(), setAttribute(key, value) { this.attributes[key] = String(value); }, addEventListener(name, action) { this.listeners.set(name, action); } }));
  const context = { URLSearchParams, modules, moduleMap: new Map(modules.map(module => [module.id, module])), consoleEdition: "developer", editionModules: { developer: modules.map(module => module.id) }, runtimeActivityReady: true, activeConsoleView: "work", activeModuleId: "workspace", document: { hidden: false, getElementById: get, querySelector: () => null, querySelectorAll: selector => selector === "#consoleWorkView [data-work-view]" ? tabs : [] }, localStorage: { getItem: key => stores.get(key) || null, setItem: (key, value) => stores.set(key, value) }, window: { location: { search } }, desktopWorkflowPanel: null, desktopIncubatorPanel: null, desktopConversationsPanel: null, desktopCodexWorkPanel: null, ensureEditionModuleLayout() {}, currentPageName: () => "index.html", allArchivedModuleIds: () => archived, deletedModuleIds: () => [], lastModuleId: () => remembered, visibleModuleOrder: () => ["music", "workspace"] };
  const more = get("more"), summary = get("summary");
  more.querySelector = selector => selector === "summary" ? summary : null;
  more.contains = target => target === more || target === summary || tabs.some(tab => tab === target && views(moreMarkup).includes(tab.dataset.workView));
  summary.focus = () => { summary.focused = true; };
  const editor = get("draftBody");
  editor.focus = () => { editor.focused = true; };
  context.document.querySelector = selector => selector === "#consoleWorkView .work-view-more" ? more
    : selector === "#desktopIncubatorPanel .incubator-editor textarea" ? editor : null;
  context.document.addEventListener = (name, action) => get("document").listeners.set(name, action);
  context.desktopPlanInbox = null;
  context.desktopTeamPanel = null;
  context.language = "zh";
  context.window.ConsoleTeam = { create(root, options) {
    panels.team = { root, options, setActive(active, language) { this.active = active; this.language = language; } };
    return panels.team;
  } };
  context.isModuleForeground = name => !context.document.hidden && context.activeModuleId === name;
  context.window.ConsolePlan = { create(root, openTask) {
    panels.plan = { root, openTask, setActive(active, selected) { this.active = active; this.selected = selected; } };
    return panels.plan;
  } };
  for (const [name, globalName] of [["workflow", "CodexWorkflowPanel"], ["agents", "CodexWorkPanel"], ["incubator", "CodexIncubatorPanel"], ["conversations", "CodexConversationsPanel"]]) context.window[globalName] = { create(root, options = {}) { created.push({ name, id: root.id }); const panel = { root, options, active: false, activity: [], targets: [], taskOpen: false, taskContext: null, openReady: true, clearReady: true, refreshes: 0, refresh() { this.refreshes++; }, setActive(value) { this.active = Boolean(value); this.activity.push(this.active); }, async useTarget(value) { this.targets.push(value); return true; }, async openTask(value) { if (!this.openReady) return false; this.taskContext = value; return true; }, clearTask() { if (!this.clearReady) return false; this.taskContext = null; return true; }, getTaskContext() { return this.taskContext; }, getWorkSource() { return this.workSource || null; }, hasOpenTask() { return this.taskOpen; }, closeTask() { if (options.onTaskLeave?.() === false) return false; this.taskOpen = false; options.onTaskStateChange?.(); return true; } }; panels[name] = panel; return panel; } };
  const requested = source.match(/^const requestedConsoleView = .+;$/m)?.[0], resume = source.match(/^const requestedResumeModule = .+;$/m)?.[0], view = source.match(/^let activeWorkView = .+;$/m)?.[0]; assert.ok(requested && resume && view, "Use actual URL initialization");
  // Run the actual module predicates and lookup chain against the isolated module registry.
  const functions = ["editionModuleIds", "editionModuleSet", "availableModules", "firstAvailableModule", "isKnownModuleId", "isModuleAvailable", "moduleIdFromPage", "isModuleId", "moduleById", "normalizeConsoleWorkView", "setConsoleWorkView", "syncConsoleWorkActivity", "bindConsoleWorkPanels", "initialModuleId"];
  runInNewContext(`${requested}\n${resume}\n${view}\n${functions.map(extract).join("\n")}`, context);
  context.initial = context.initialModuleId();
  context.bindConsoleWorkPanels();
  return { context, nodes, panels, created, get, tabs, stores, click(view) { tabs.find(tab => tab.dataset.workView === view).listeners.get("click")(); } };
}
let passed = 0;
async function test(name, action) { await action(); passed++; console.log(`PASS ${name}`); }
await test("Plan opens on ideas and the compact actions reuse one workflow panel", () => {
  assert.deepEqual(views(primary), ["plan", "checklist", "team"]);
  assert.deepEqual(views(moreMarkup), ["ideas", "workflow", "agents", "conversations"]);
  assert.match(moreMarkup, /href="\.\/subscription.html"/);
  assert.match(html, /data-i18n="consoleWorkTab">计划/);
  assert.match(html, /id="desktopWorkflowDetails"[^>]*hidden/);
  assert.equal([...html.matchAll(/id="desktopWorkflowPanel"/g)].length, 1);
  const h = harness();
  assert.deepEqual(h.created.filter(item => item.name === "workflow").map(item => item.id), ["desktopWorkflowPanel"]);
  assert.equal(h.panels.plan.active, true);
  assert.equal(h.panels.incubator.active, false);
  assert.equal(h.panels.workflow.active, false);
  assert.equal(h.get("desktopWorkflowDetails").hidden, true);
  assert.equal(h.get("desktopChecklist").hidden, true);
  h.click("checklist");
  assert.equal(h.panels.plan.active, false);
  assert.equal(h.get("desktopChecklist").hidden, false);
  h.click("plan");
  assert.equal(h.get("desktopChecklist").hidden, true);
});
await test("Team opens a prepared handoff in the existing editor once without binding a recipient", () => {
  const h = harness(), { team, incubator } = h.panels;
  assert.equal(team.root.id, "desktopTeamPanel");
  assert.equal(team.root.hidden, true);
  assert.equal(team.active, false);
  h.context.language = "en";
  h.click("team");
  assert.equal(team.root.hidden, false);
  assert.equal(team.active, true);
  assert.equal(team.language, "en");
  const draft = { title: "Review", body: "Status snapshot" }, received = [];
  incubator.prepareHandoff = item => { received.push(item); return true; };
  assert.equal(team.options.onHandoff(draft), true);
  assert.equal(team.active, false);
  assert.equal(team.root.hidden, true);
  assert.equal(incubator.active, true);
  assert.equal(h.get("desktopWorkIdeas").hidden, false);
  assert.equal(h.get("draftBody").focused, true);
  assert.equal(h.panels.workflow.active, false);
  assert.deepEqual(incubator.targets, []);
  assert.equal(team.options.onHandoff(draft), false);
  assert.deepEqual(received, [draft]);
});
await test("a blocked handoff leaves the Team deep link active and the task editor untouched", () => {
  const h = harness("?consoleView=work&workView=team"), { team, incubator } = h.panels;
  incubator.prepareHandoff = () => false;
  assert.equal(team.options.onHandoff({ title: "Review", body: "Update" }), false);
  assert.equal(team.active, true);
  assert.equal(team.root.hidden, false);
  assert.equal(h.tabs.find(t => t.dataset.workView === "team").attributes["aria-pressed"], "true");
  assert.equal(incubator.active, false);
  assert.equal(h.get("desktopWorkIdeas").hidden, true);
  assert.ok(!h.get("draftBody").focused);
  assert.equal(h.stores.size, 0);
});
await test("opening a saved idea goes to its own task or falls back to the same Plan", async () => {
  const h = harness(), idea = { id: "one", title: "same object" };
  h.panels.incubator.selectIdea = (id, selected) => {
    assert.equal(h.panels.incubator.active, true);
    assert.equal(id, idea.id);
    assert.equal(selected, idea);
    return true;
  };
  assert.equal(await h.panels.plan.openTask(idea), true);
  assert.equal(h.panels.incubator.active, true);
  h.click("plan");
  h.panels.incubator.selectIdea = () => false;
  assert.equal(await h.panels.plan.openTask(idea), false);
  assert.equal(h.panels.plan.active, true);
  assert.equal(h.panels.incubator.active, false);
  assert.equal(h.stores.size, 0);
});
await test("each explicit Plan view wins over an earlier music selection", () => {
  for (const tab of harness().tabs) {
    const view = tab.dataset.workView;
    const h = harness("?consoleView=work&workView=" + view);
    assert.equal(h.context.initialModuleId(), "workspace");
    assert.deepEqual(h.tabs.filter(t => t.attributes["aria-pressed"] === "true").map(t => t.dataset.workView), [view]);
  }
});
await test("More closes after a selection, outside click or Escape and keeps internal keyboard navigation", () => {
  const h = harness(), more = h.get("more"), agents = h.tabs.find(t => t.dataset.workView === "agents");
  more.open = true;
  more.listeners.get("focusout")({ relatedTarget: agents });
  assert.equal(more.open, true);
  h.click("agents");
  more.listeners.get("click")({ target: { closest: () => agents } });
  assert.equal(more.open, false);
  assert.equal(h.panels.agents.active, true);
  more.open = true;
  h.get("document").listeners.get("pointerdown")({ target: h.get("outside") });
  assert.equal(more.open, false);
  more.open = true;
  more.listeners.get("keydown")({ key: "Escape" });
  assert.equal(more.open, false);
  assert.equal(h.get("summary").focused, true);
});
await test("Plan stays selected while hidden so a file picker does not abandon dictation", () => {
  const h = harness("?consoleView=work&workView=plan");
  assert.equal(h.panels.plan.active, true); assert.equal(h.panels.incubator.active, false);
  h.context.document.hidden = true; h.context.syncConsoleWorkActivity();
  assert.equal(h.panels.plan.active, false); assert.equal(h.panels.plan.selected, true);
  h.click("ideas"); assert.equal(h.panels.plan.selected, false);
  h.context.document.hidden = false; h.click("plan"); assert.equal(h.panels.plan.active, true);
});
await test("selecting picture dispatch opens its real container and isolates activity", () => {
  const h = harness(); h.click("workflow"); assert.equal(h.get("desktopWorkflowDetails").hidden, false); assert.equal(h.get("desktopWorkflowDetails").open, true); assert.equal(h.get("desktopWorkIdeas").hidden, true); assert.equal(h.get("desktopConversationsPanel").hidden, true); assert.equal(h.panels.workflow.active, true); assert.equal(h.panels.incubator.active, false); assert.equal(h.panels.conversations.active, false); assert.equal(h.tabs.find(tab => tab.dataset.workView === "workflow").attributes["aria-pressed"], "true");
});
await test("desktop Agent entry reads the same cached source and returns to independent records", () => {
  const h = harness(), current = { recordId: "same-record", expectedRevision: 11, text: "本轮工作底稿", attachmentIds: ["selected-image"] };
  h.panels.workflow.workSource = current; h.click("agents");
  assert.deepEqual(h.created.filter(item => item.name === "agents").map(item => item.id), ["desktopCodexWorkPanel"]);
  assert.equal(h.get("desktopCodexWorkPanel").hidden, false); assert.equal(h.panels.agents.active, true); assert.equal(h.panels.agents.options.getSource(), current);
  assert.equal(h.panels.workflow.active, false); assert.equal(h.panels.incubator.active, false); assert.equal(h.panels.conversations.active, false);
  assert.equal(h.tabs.find(tab => tab.dataset.workView === "agents").attributes["aria-pressed"], "true");
  h.panels.workflow.workSource = null; assert.equal(h.panels.agents.options.getSource(), null);
  h.panels.agents.options.onBack(); assert.equal(h.get("desktopWorkflowDetails").hidden, false); assert.equal(h.get("desktopWorkflowDetails").open, true); assert.equal(h.panels.workflow.active, true); assert.equal(h.panels.agents.active, false);
  assert.equal(h.panels.workflow.taskContext, null); assert.equal(h.stores.size, 0);
});
await test("desktop Agent activity follows actual foreground and runtime readiness", () => {
  const h = harness("?consoleView=work&workView=agents"); assert.equal(h.context.initialModuleId(), "workspace"); assert.equal(h.panels.agents.active, true);
  h.context.document.hidden = true; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.agents.active, false);
  h.context.document.hidden = false; h.context.runtimeActivityReady = false; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.agents.active, false);
  h.context.runtimeActivityReady = true; h.context.activeModuleId = "music"; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.agents.active, false);
  h.context.activeModuleId = "workspace"; h.context.activeConsoleView = "document"; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.agents.active, false);
  h.context.activeConsoleView = "work"; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.agents.active, true);
});
await test("switching ideas or conversations stops the picture dispatch panel", () => {
  const h = harness(); h.click("workflow"); h.click("conversations"); assert.equal(h.get("desktopWorkflowDetails").hidden, true); assert.equal(h.panels.workflow.active, false); assert.equal(h.panels.conversations.active, true); h.get("desktopWorkflowDetails").listeners.get("toggle")(); assert.equal(h.panels.workflow.active, false); h.click("ideas"); assert.equal(h.panels.incubator.active, true); assert.equal(h.panels.conversations.active, false); assert.equal(h.panels.workflow.active, false);
});
await test("closed workflow details never activate until opened in its selected view", () => {
  const h = harness(); h.click("workflow"); h.get("desktopWorkflowDetails").open = false; h.get("desktopWorkflowDetails").listeners.get("toggle")(); assert.equal(h.panels.workflow.active, false); h.get("desktopWorkflowDetails").open = true; h.get("desktopWorkflowDetails").listeners.get("toggle")(); assert.equal(h.panels.workflow.active, true);
});
await test("other Console views and modules cannot retain workflow foreground activity", () => {
  const h = harness(); h.click("workflow"); h.context.activeConsoleView = "document"; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.workflow.active, false); h.context.activeConsoleView = "work"; h.context.activeModuleId = "music"; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.workflow.active, false); h.context.activeModuleId = "workspace"; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.workflow.active, true);
});
await test("hidden document or pending runtime readiness cannot activate workflow", () => {
  const h = harness(); h.click("workflow"); h.context.document.hidden = true; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.workflow.active, false); h.context.document.hidden = false; h.context.runtimeActivityReady = false; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.workflow.active, false); h.context.runtimeActivityReady = true; h.context.syncConsoleWorkActivity(); assert.equal(h.panels.workflow.active, true);
});
await test("explicit workflow URL opens Work even if the last module was music", () => {
  const h = harness("?consoleView=work&workView=workflow"); assert.equal(h.context.initialModuleId(), "workspace"); assert.equal(h.get("desktopWorkflowDetails").open, true); assert.equal(h.get("desktopWorkflowDetails").hidden, false); assert.equal(h.panels.workflow.active, true); assert.equal(h.stores.size, 0);
});
await test("ordinary navigation keeps prior module preferences and unknown views are safe", () => {
  const h = harness("?consoleView=work&workView=invalid"); assert.equal(h.context.initial, "music"); assert.equal(h.panels.plan.active, true); assert.equal(h.panels.workflow.active, false); assert.equal(h.get("desktopWorkflowDetails").hidden, true); const archived = harness("?consoleView=work&workView=workflow", { archived: ["workspace"] }); assert.equal(archived.context.initial, "music");
});
await test("a valid one-shot resume hint keeps explicit Work links and module visibility rules", () => {
  assert.equal(harness("?resumeModule=wallpaper").context.initialModuleId(), "wallpaper");
  assert.equal(harness("?resumeModule=invalid").context.initialModuleId(), "music");
  assert.equal(harness("?resumeModule=music", { remembered: "workspace" }).context.initialModuleId(), "workspace");
  assert.equal(harness("?resumeModule=wallpaper", { archived: ["wallpaper"] }).context.initialModuleId(), "music");
  assert.equal(harness("?resumeModule=wallpaper&consoleView=work&workView=agents").context.initialModuleId(), "workspace");
});
await test("target selection returns to ideas and binds metadata without sending a message", async () => {
  const h = harness(); h.click("conversations"); const target = { id: "original-thread", kind: "codex", title: "原标题" }; await h.panels.conversations.options.onTarget(target); assert.equal(h.panels.incubator.active, true); assert.equal(h.panels.conversations.active, false); assert.equal(h.panels.workflow.active, false); assert.deepEqual(h.panels.incubator.targets, [target]); assert.equal(h.get("desktopWorkIdeas").hidden, false); assert.equal(h.stores.size, 0);
});
await test("a task mounts the single existing workflow and foreground activity follows the task", async () => {
  const h = harness(), task = { ideaId: "exact-idea", recordId: "exact-record", revision: 2, title: "底稿", body: "保持同一任务" }, host = h.get("taskHost"); h.click("ideas");
  assert.equal(await h.panels.incubator.options.onTaskOpen(task), true); assert.equal(h.panels.incubator.options.getTaskContext(), task); h.panels.incubator.options.onTaskMount(host); h.panels.incubator.taskOpen = true; h.panels.incubator.options.onTaskStateChange(); assert.equal(h.get("desktopWorkflowPanel").parentElement, host); assert.equal(h.panels.workflow.active, true); assert.equal(h.panels.incubator.active, true); assert.equal(h.created.filter(value => value.name === "workflow").length, 1); assert.equal(h.get("desktopWorkflowDetails").hidden, true);
  h.click("conversations"); assert.equal(h.panels.workflow.active, false); h.click("ideas"); assert.equal(h.panels.workflow.active, true); assert.equal(h.get("desktopWorkflowPanel").parentElement, host); assert.equal(h.stores.size, 0);
});
await test("busy task prevents switching to independent records and later safely restores its existing container", async () => {
  const h = harness(), host = h.get("taskHost"); h.click("ideas"); h.panels.incubator.options.onTaskMount(host); h.panels.incubator.taskOpen = true; h.panels.incubator.options.onTaskStateChange(); h.panels.workflow.clearReady = false;
  assert.equal(h.context.setConsoleWorkView("workflow"), false); assert.equal(h.get("desktopWorkIdeas").hidden, false); assert.equal(h.get("desktopWorkflowDetails").hidden, true); assert.equal(h.panels.incubator.taskOpen, true); assert.equal(h.get("desktopWorkflowPanel").parentElement, host);
  h.panels.workflow.clearReady = true; assert.equal(h.context.setConsoleWorkView("workflow"), true); assert.equal(h.get("desktopWorkflowPanel").parentElement, h.get("desktopWorkflowDetails")); assert.equal(h.panels.incubator.taskOpen, false); assert.equal(h.panels.workflow.active, true); assert.equal(h.created.filter(value => value.name === "workflow").length, 1);
});
await test("rejected task open does not move the panel or activate task workflow", async () => {
  const h = harness(); h.click("ideas"); h.panels.workflow.openReady = false; assert.equal(await h.panels.incubator.options.onTaskOpen({ ideaId: "one" }), false); assert.equal(h.get("desktopWorkflowPanel").parentElement, h.get("desktopWorkflowDetails")); assert.equal(h.panels.workflow.active, false); assert.equal(h.panels.incubator.options.getTaskContext(), null); assert.equal(h.stores.size, 0);
});
await test("workflow task source change only asks the existing incubator to refresh", () => {
  const h = harness(); h.panels.workflow.options.onTaskChange({ ideaId: "one", revision: 2 }); assert.equal(h.panels.incubator.refreshes, 1); assert.equal(h.created.filter(value => value.name === "incubator").length, 1); assert.equal(h.stores.size, 0); assert.equal(h.get("desktopWorkflowPanel").parentElement, h.get("desktopWorkflowDetails"));
});
console.log(`${passed} desktop Work navigation checks passed`);
