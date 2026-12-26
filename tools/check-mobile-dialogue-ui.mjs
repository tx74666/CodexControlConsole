#!/usr/bin/env node
// User-visible behavior against isolated responses. No production state or App sends.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { randomUUID, createHash } from "node:crypto";
const textHash = value => createHash("sha256").update(value, "utf8").digest("hex");
const source = readFileSync(new URL("../mobile-dialogue.js", import.meta.url), "utf8");
const flush = async () => { for (let n = 0; n < 8; n++) await new Promise(resolve => setImmediate(resolve)); };
const activate = async h => { h.panel.setActive(true); await flush(); };
const until = async (predicate, label) => { for (let n = 0; n < 40 && !predicate(); n++) await new Promise(resolve => setImmediate(resolve)); assert.ok(predicate(), label); };
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
function resultTransport() {
  const connections = [];
  const open = (url, options) => {
    const waiting = [], queued = [], encoder = new TextEncoder(); let ended = false;
    const deliver = item => waiting.length ? waiting.shift()(item) : queued.push(item);
    const reader = { read() { return queued.length ? Promise.resolve(queued.shift()) : ended ? Promise.resolve({ done: true }) : new Promise(resolve => waiting.push(resolve)); }, async cancel() { ended = true; while (waiting.length) waiting.shift()({ done: true }); } };
    const connection = { url, options, reader, write(text) { if (!ended) deliver({ done: false, value: encoder.encode(text) }); }, end() { ended = true; deliver({ done: true }); }, frame(event, data) { this.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }, late(text) { deliver({ done: false, value: encoder.encode(text) }); } }; connections.push(connection);
    options.signal.addEventListener("abort", () => { void reader.cancel(); });
    return Promise.resolve({ ok: true, status: 200, headers: { get(name) { return name.toLowerCase() === "content-type" ? "text/event-stream; charset=utf-8" : null; } }, body: { getReader() { return reader; }, cancel: reader.cancel } });
  };
  return { connections, open };
}
class Element {
  constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.listeners = new Map(); this.attributes = {}; this.dataset = {}; this.hidden = false; this.value = ""; this._text = ""; this.style = { setProperty(key, value) { this[key] = value; } }; this.classList = { add() {} }; this.scrollHeight = 80; }
  append(...items) { this.children.push(...items); }
  prepend(...items) { this.children.unshift(...items); }
  insertBefore(item, before) { this.children.splice(this.children.indexOf(before), 0, item); }
  replaceChildren(...items) { this.children = items; this._text = ""; }
  set textContent(value) { this.children = []; this._text = String(value); }
  get textContent() { return this._text + this.children.map(item => item.textContent).join(""); }
  set innerHTML(_) { throw new Error("Untrusted content must stay text."); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  addEventListener(event, callback) { const items = this.listeners.get(event) || []; items.push(callback); this.listeners.set(event, items); }
  contains(node) { return this === node || this.children.some(child => child.contains(node)); }
  fire(event, value = {}) { for (const callback of this.listeners.get(event) || []) callback({ preventDefault() {}, ...value }); }
  click() { if (!this.disabled) this.fire("click"); }
  focus(options) { this.focused = true; this.focusOptions = options; if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  showModal() { this.open = true; this.modal = true; }
  close() { this.open = false; this.modal = false; this.fire("close"); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 320, bottom: 700 }; }
}
function harness({ storage = new Map(), session = true, offline = false, resumed = null, fileRows = new Map(), options = {}, transport = null } = {}) {
  const root = new Element(), calls = [], events = new Map(), scrolls = [], copies = [], timers = new Map(), receipts = new Map(), files = fileRows, uploads = [], projects = [], attachments = new Map();
  let current = session ? { id: "session-a", recordId: "record-a", revision: 1, ideaId: null, eligibleAttachmentIds: [], uploadedAttachmentIds: [], draft: { text: "", attachmentIds: [] }, requestedProfile: "high", isCurrent: true } : null;
  if (resumed) current = structuredClone(resumed);
  let messages = [], jobs = [], cancellationReceipts = [], clearReceipts = [], responseHook = null, fileQuotaFailure = false, resultCursor = "a".repeat(64), resultStatus = "idle", subscriptionStatus = { connected: false, connectionId: null, catalogRevision: null, models: [], status: "not_connected", busy: false, error: "" };
  let guide = { available: true, target: "codex_guide", author: "Codex Guide", coordinationIntervalSeconds: 60, requests: [] };
  const ideas = [{ id: "idea-1", revision: 3, title: "裙子双模式", body: "物理与手动模式配合", updatedAt: "2026-10-05T03:00:00Z", archived: false, executionDraft: "", keyPoints: [{ id: "point-1", text: "待确认建议", kind: "suggestion", source: { recordId: "record-a" } }] }];
  const value = () => { const allowed = new Set([...(current?.eligibleAttachmentIds || []), ...(current?.uploadedAttachmentIds || [])]), eligible = [...attachments.values()].filter(item => allowed.has(item.id)), projectedMessages = messages.map(item => item.guideInput ? { ...item, guideInput: guide.requests.find(request => request.requestId === item.guideInput.requestId && request.sourceUserMessageId === item.id) || item.guideInput } : item); return structuredClone({ session: current, detail: current ? { record: { id: current.recordId }, messages: projectedMessages, jobs, attachments: eligible } : null, cancellationReceipts, clearReceipts, guide, eligibleAttachments: eligible, preferences: { requestedProfile: "high" }, execution: { relayStatus: "not_connected", actualReceipt: { verified: false, actualProfile: null }, capability: "unverified" }, resultCursor: current ? resultCursor : null, resultStatus: current ? resultStatus : "idle" }); };
  const endpoint = async (action, payload) => {
    calls.push({ action, payload: payload && structuredClone(payload) });
    if (responseHook) { const result = responseHook(action, payload); if (result !== undefined) return result; }
    if (payload && receipts.has(payload.requestId)) return structuredClone(receipts.get(payload.requestId));
    if (action === "subscription/status") return structuredClone(subscriptionStatus);
    if (action.startsWith("mobile/dialogue/guide-send-receipt?")) {
      const query = new URLSearchParams(action.split("?")[1]), receipt = receipts.get(query.get("requestId"))?.guideSendReceipt;
      if (!receipt) throw Object.assign(new Error("Guide 回执不存在。"), { status: 404, data: { code: "guide_receipt_not_found" } });
      for (const key of ["requestId", "clientId", "sessionId", "recordId"]) assert.equal(query.get(key), receipt[key]);
      return { guideSendReceipt: structuredClone(receipt), isCurrent: receipt.sessionId === current.id && receipt.recordId === current.recordId };
    }
    if (action.startsWith("mobile/dialogue?")) return value();
    if (action.startsWith("mobile/ideas?")) { const filter = new URLSearchParams(action.split("?")[1]); return { ideas: structuredClone(ideas.filter(item => Boolean(item.archived) === (filter.get("archived") === "1"))), projects: structuredClone(projects) }; }
    if (action.startsWith("mobile/idea?")) return { idea: structuredClone(ideas.find(item => item.id === new URLSearchParams(action.split("?")[1]).get("id"))), detail: null };
    if (action === "mobile/dialogue/open") { const idea = ideas.find(item => item.id === payload.ideaId); current = { id: transport ? randomUUID().replaceAll("-", "") : `session-${randomUUID()}`, clientId: payload.clientId, recordId: idea?.workflowRecordId || (transport ? randomUUID().replaceAll("-", "") : `record-${randomUUID()}`), revision: 1, ideaId: payload.ideaId || null, ideaRevision: idea?.revision ?? null, eligibleAttachmentIds: [...(idea?.attachmentIds || [])], uploadedAttachmentIds: [], draft: { text: "", attachmentIds: [] }, requestedProfile: "high", isCurrent: true }; messages = []; jobs = []; }
    else if (action === "mobile/dialogue/clear") { assert.equal(payload.clientId, current.clientId); assert.equal(payload.sessionId, current.id); assert.equal(payload.expectedRevision, current.revision); current = { ...current, id: transport ? "b".repeat(32) : "session-b", recordId: transport ? "c".repeat(32) : "record-b", revision: 1, ideaId: null, eligibleAttachmentIds: [], uploadedAttachmentIds: [], draft: { text: "", attachmentIds: [] } }; clearReceipts.push({ ...payload, newSessionId: current.id, newRecordId: current.recordId }); messages = []; jobs = []; }
    else if (action === "mobile/dialogue/draft") { assert.equal(payload.sessionId, current.id); assert.equal(payload.expectedRevision, current.revision); assert.ok(payload.attachmentIds.length <= 4); const allowed = new Set([...(current.eligibleAttachmentIds || []), ...(current.uploadedAttachmentIds || [])]); for (const id of payload.attachmentIds) assert.ok(allowed.has(id), "draft image must belong to this actual session"); current.revision++; current.draft = { text: payload.text, attachmentIds: structuredClone(payload.attachmentIds) }; current.requestedProfile = payload.requestedProfile; current.chatTransport = payload.chatTransport || "browser_chat"; if (payload.subscription) current.subscription = structuredClone(payload.subscription); }
    else if (action === "mobile/dialogue/send") { assert.equal(payload.expectedRevision, current.revision); current.revision++; messages.push({ id: "sent-a", role: "user", text: payload.text, attachmentIds: structuredClone(payload.attachmentIds) }); current.draft = { text: "", attachmentIds: [] }; jobs = [{ status: "waiting", appDispatch: { status: "pending" }, ...(payload.subscription ? { chatTransport: "chatgpt_subscription", subscription: structuredClone(payload.subscription), subscriptionPhase: "accepted" } : {}) }]; }
    else if (action === "mobile/dialogue/guide-send") {
      assert.deepEqual(Object.keys(payload).sort(), ["attachmentIds", "clientId", "expectedRevision", "recordId", "requestId", "sessionId", "text"]);
      assert.equal(payload.expectedRevision, current.revision); assert.equal(payload.sessionId, current.id); assert.equal(payload.recordId, current.recordId); assert.equal(payload.clientId, current.clientId);
      const id = randomUUID().replaceAll("-", ""), acceptedAt = "2026-10-07T13:00:00Z", descriptor = { requestId: payload.requestId, target: "codex_guide", clientId: payload.clientId, sessionId: payload.sessionId, recordId: payload.recordId, sourceUserMessageId: id, status: "waiting", replyMessageId: null, acceptedAt };
      current.revision++; current.draft = { text: "", attachmentIds: [] }; guide.requests.push(descriptor);
      messages.push({ id, role: "user", text: payload.text, attachmentIds: structuredClone(payload.attachmentIds), guideInput: structuredClone(descriptor) });
      const guideSendReceipt = { requestId: payload.requestId, target: "codex_guide", clientId: payload.clientId, sessionId: payload.sessionId, recordId: payload.recordId, sourceUserMessageId: id, sourceGuideChatId: randomUUID(), textSha256: textHash(payload.text), sourceSha256: "a".repeat(64), attachmentIds: structuredClone(payload.attachmentIds), expectedRevision: payload.expectedRevision, acceptedSessionRevision: current.revision, acceptedAt };
      const answer = { ...value(), guideSendReceipt }; receipts.set(payload.requestId, structuredClone(answer)); return answer;
    }
    else if (action === "mobile/dialogue/cancel-pending") {
      assert.deepEqual(Object.keys(payload).sort(), ["clientId", "dispatchId", "expectedRevision", "recordId", "requestId", "sessionId"]);
      assert.equal(payload.clientId, current.clientId); assert.equal(payload.sessionId, current.id); assert.equal(payload.recordId, current.recordId); assert.equal(payload.expectedRevision, current.revision);
      const job = jobs.at(-1); assert.equal(job.appDispatch.id, payload.dispatchId); assert.equal(job.appDispatch.canCancelPending, true);
      job.status = "failed"; job.appDispatch.status = "failed"; job.appDispatch.canCancelPending = false;
      const receipt = { ...payload, jobId: job.id, status: "failed", reason: "cancelled_before_send", unsent: true };
      cancellationReceipts.push(receipt); const cancellation = { ...receipt }; delete cancellation.requestId;
      const reply = { ...value(), cancellation };
      receipts.set(payload.requestId, structuredClone(reply)); return reply;
    }
    else if (action === "mobile/dialogue/save") { assert.equal(payload.expectedRevision, current.revision); current.revision++; current.ideaId = ideas[0].id; current.ideaRevision = ideas[0].revision; current.draft = { text: "", attachmentIds: [] }; }
    else if (action === "mobile/idea/update") { const idea = ideas.find(item => item.id === payload.id); assert.equal(payload.expectedRevision, idea.revision); Object.assign(idea, payload, { revision: idea.revision + 1 }); const reply = { idea: structuredClone(idea) }; receipts.set(payload.requestId, reply); return reply; }
    else if (["mobile/idea/split", "mobile/idea/merge"].includes(action)) {
      const first = ideas.find(item => item.id === (payload.id || payload.firstId)), second = payload.secondId && ideas.find(item => item.id === payload.secondId); assert.equal(first.revision, payload.expectedRevision || payload.firstRevision); if (second) assert.equal(second.revision, payload.secondRevision);
      const newIdea = { id: `idea-${randomUUID()}`, revision: 1, title: payload.title, body: second ? [first.body, second.body].filter(Boolean).join("\n\n") : Array.from(first.body).slice(payload.start, payload.end).join(""), executionDraft: second ? [first.executionDraft, second.executionDraft].filter(Boolean).join("\n\n") : "", archived: false, keyPoints: second ? [...first.keyPoints, ...second.keyPoints].filter((point, index, values) => values.findIndex(other => other.text === point.text && other.kind === point.kind) === index) : [], projectId: "", provenance: { sources: [first, second].filter(Boolean).map(item => ({ id: item.id, revision: item.revision })) } };
      ideas.push(newIdea); const reply = { idea: structuredClone(newIdea), detail: null, duplicate: false, revision: 20 }; receipts.set(payload.requestId, reply); return reply;
    }
    const answer = value(); if (action === "mobile/dialogue/save") answer.idea = structuredClone(ideas[0]); if (payload) receipts.set(payload.requestId, structuredClone(answer)); return answer;
  };
  const runtime = { URL, URLSearchParams, FormData, Blob, structuredClone, console, AbortController, TextDecoder, TextEncoder, crypto: { randomUUID }, localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) }, navigator: { onLine: true, clipboard: { async writeText(text) { copies.push(text); } } }, document: { createElement: tag => new Element(tag), documentElement: { scrollHeight: 2000 }, addEventListener(event, callback) { events.set(event, callback); } }, location: { origin: "http://fixture.test" }, requestAnimationFrame: callback => callback(), window: { location: { href: "http://fixture.test/" }, innerHeight: 700, scrollY: 0, addEventListener(event, callback) { events.set(event, callback); }, scrollTo(value) { scrolls.push(value); this.scrollY = value.top; }, setTimeout(callback) { const id = randomUUID(); timers.set(id, callback); return id; }, clearTimeout(id) { timers.delete(id); } } };
  runtime.document.body = new Element("body"); runtime.document.body.style.position = ""; runtime.document.body.style.top = ""; runtime.document.body.style.width = ""; runtime.document.body.style.overflow = "";
  runtime.document.createElement = tag => { const node = new Element(tag); node.ownerDocument = runtime.document; return node; }; root.ownerDocument = runtime.document;
  if (transport) runtime.fetch = async (url, fetchOptions) => { const parsed = new URL(url, runtime.location.origin), action = parsed.pathname.replace(/^\/api\/phone\/workflow\//, "") + parsed.search; if (parsed.pathname.endsWith("/mobile/dialogue/events")) return transport.open(parsed.href, fetchOptions); const data = await endpoint(action, fetchOptions.body ? JSON.parse(fetchOptions.body) : undefined); return { ok: true, status: 200, async json() { return data; } }; };
  runInNewContext(source, runtime); const panel = runtime.window.CodexMobileDialogue.create(root, { endpoint: transport ? "/api/phone/workflow" : endpoint, offline, blobStore: { async get(key) { return files.get(key); }, async put(value) { if (fileQuotaFailure) throw new Error("图片存储空间不足"); files.set(value.id, value); } }, async uploadAttachments(items, expected, uploadRequest) { assert.equal(uploadRequest.route, "mobile/dialogue/upload"); assert.deepEqual(Object.keys(uploadRequest.scope).sort(), ["clientId", "expectedRevision", "sessionId"]); assert.equal(uploadRequest.recordId, current.recordId); assert.equal(uploadRequest.scope.sessionId, current.id); assert.equal(uploadRequest.scope.clientId, current.clientId); assert.equal(uploadRequest.scope.expectedRevision, current.revision); uploads.push({ sessionId: current.id, recordId: current.recordId, count: items.length, request: structuredClone(uploadRequest) }); const incoming = items.map((file, index) => ({ id: `attachment-${index}`, name: file.name, mimeType: file.type, size: file.size, url: `http://fixture.test/images/attachment-${index}` })); for (const item of incoming) attachments.set(item.id, item); current.uploadedAttachmentIds = [...(current.uploadedAttachmentIds || []), ...incoming.map(item => item.id)]; current.revision++; return { ...value(), uploadedAttachmentIds: incoming.map(item => item.id) }; }, ...options });
  if (current && !current.clientId) current.clientId = JSON.parse([...storage.values()][0]).clientId;
  const all = (node = root) => [node, ...node.children.flatMap(child => all(child))];
  const byText = (text, index = 0) => all().filter(item => item.tagName === "BUTTON" && item.textContent === text)[index];
  const byLabel = label => all().find(item => item.attributes["aria-label"] === label);
  const byClass = name => all().find(item => item.className?.split(" ").includes(name));
  return { panel, root, calls, storage, runtime, events, scrolls, copies, timers, byText, byLabel, byClass, value, uploads, files, quota(value) { fileQuotaFailure = value; }, current: () => current, setSubscriptionStatus(value) { subscriptionStatus = structuredClone(value); }, setJobs(value) { jobs = structuredClone(value); }, setGuide(value) { guide = structuredClone(value); }, setClearReceipts(value) { clearReceipts = structuredClone(value); }, setCancellationReceipts(value) { cancellationReceipts = structuredClone(value); }, switchSession(value) { current = structuredClone(value); messages = []; jobs = []; cancellationReceipts = []; }, result(cursor, status = "succeeded") { resultCursor = cursor; resultStatus = status; }, uploadedImage(id, name = `${id}.png`, size = 8) { current.uploadedAttachmentIds = [...(current.uploadedAttachmentIds || []), id]; attachments.set(id, { id, name, mimeType: "image/png", size, url: `http://fixture.test/images/${id}` }); }, savedImage(ideaId, id, name = `${id}.png`, size = 8) { const idea = ideas.find(item => item.id === ideaId); idea.attachmentIds = [...(idea.attachmentIds || []), id]; attachments.set(id, { id, name, mimeType: "image/png", size, url: `http://fixture.test/images/${id}` }); }, message(value) { messages.push(value); }, hook(fn) { responseHook = fn; }, ideas, projects };
}
function streamHarness(options = {}) { const transport = resultTransport(), h = harness({ transport, options }); h.switchSession({ ...h.current(), id: "1".repeat(32), recordId: "2".repeat(32) }); return { ...h, transport }; }
const resultFrame = (h, cursor = "b".repeat(64), status = "succeeded") => ({ clientId: h.current().clientId, sessionId: h.current().id, recordId: h.current().recordId, cursor, jobId: null, status });
const dialogueReads = h => h.calls.filter(item => item.action.startsWith("mobile/dialogue?")).length;
let count = 0;
async function test(name, fn) { await fn(); count++; console.log(`PASS ${name}`); }
await test("only assistant display uses the host renderer while copy and saved-answer source stay original", async () => {
  const renders = [], original = "# 整理\n\n**先保存**\n\n```text\n<script>仍是文字</script>\n```", user = "**用户原文字面保留**";
  const h = harness({ options: { renderMessage(text, node) { renders.push(text); const heading = h.runtime.document.createElement("h2"); heading.textContent = "已排版的展示"; node.append(heading); } } });
  h.message({ id: "user-original", role: "user", text: user }); h.message({ id: "assistant-original", role: "assistant", text: original });
  h.panel.setActive(true); await flush();
  assert.deepEqual(renders, [original]);
  const rows = h.byClass("dialogue-messages").children;
  assert.equal(rows[0].children[1].textContent, user);
  assert.equal(rows[0].children[1].dataset.formatted, undefined);
  assert.equal(rows[1].children[1].textContent, "已排版的展示");
  assert.equal(rows[1].children[1].dataset.formatted, "true");
  h.byText("复制").click(); await flush(); assert.equal(h.copies.at(-1), original);
  h.byText("存为想法").click(); await flush();
  assert.equal(h.calls.find(call => call.action === "mobile/dialogue/remember")?.payload.sourceMessageId, "assistant-original");
  assert.equal(h.calls.some(call => call.action === "mobile/dialogue/send"), false);
});
await test("a host renderer failure preserves the entire original answer and later rerenders safely", async () => {
  const original = "完整中文回答\n```js\nconst value = '<img onerror=attack()>';\n```";
  const h = harness({ options: { renderMessage(text, node) { node.textContent = "不能留下的半份展示"; throw new Error("fixture parser failure"); } } });
  h.message({ id: "assistant-fallback", role: "assistant", text: original }); h.panel.setActive(true); await flush();
  const body = h.byClass("dialogue-message-text"); assert.equal(body.textContent, original); assert.equal(body.dataset.formatted, undefined);
  h.byText("复制").click(); await flush(); assert.equal(h.copies.at(-1), original);
  await h.panel.refresh(); assert.equal(h.byClass("dialogue-message-text").textContent, original);
  assert.equal(h.calls.some(call => call.action === "mobile/dialogue/send"), false);
});
const pendingJob = h => ({ id: "3".repeat(32), recordId: h.current().recordId, status: "waiting", result: {},
  appDispatch: { id: "4".repeat(32), status: "pending", targetThreadId: null, canCancelPending: true } });
const fixtureReasoning = { fast: { mode: "standard", effort: "low" }, high: { mode: "standard", effort: "high" }, pro: { mode: "pro", effort: "high" } };
const subscriptionCatalog = () => ({ connected: true, connectionId: "connection-actual", catalogRevision: "catalog-actual", models: [{ slug: "model-first", displayName: "目录第一模型" }, { slug: "model-second", displayName: "目录第二模型" }], profileMappings: Object.fromEntries(Object.entries(fixtureReasoning).map(([profile, reasoning]) => [profile, { reasoning: { ...reasoning }, modelSlugs: ["model-first", "model-second"], available: true, actualProfileVerified: false }])), status: "ready", busy: false, error: "" });
const chooseSubscription = async (h, model = "model-second") => { h.setSubscriptionStatus(subscriptionCatalog()); const channel = h.byLabel("讨论通道"); channel.value = "chatgpt_subscription"; channel.fire("change"); await flush(); const picker = h.byLabel("ChatGPT 订阅实际模型"); picker.value = model; picker.fire("change"); await flush(); };
await test("subscription availability never redirects browser drafts and model selection never sends", async () => {
  const h = harness(); h.setSubscriptionStatus(subscriptionCatalog()); h.panel.setActive(true); await flush();
  const input = h.byLabel("提问或保存想法"); input.value = "原草稿仍走旧通道"; input.fire("input");
  assert.equal(h.byLabel("讨论通道").value, "browser_chat"); assert.equal(h.calls.some(item => item.action === "subscription/status"), false);
  const channel = h.byLabel("讨论通道"); channel.value = "chatgpt_subscription"; channel.fire("change"); await flush();
  const models = h.byLabel("ChatGPT 订阅实际模型"); assert.equal(models.value, ""); assert.deepEqual(models.children.map(item => item.value), ["", "model-first", "model-second"]);
  assert.equal(h.byText("发送 ↑").disabled, true); assert.equal(h.byLabel("回答档位").hidden, false); assert.equal(input.value, "原草稿仍走旧通道");
  models.value = "model-second"; models.fire("change"); await flush(); assert.equal(h.byText("发送 ↑").disabled, false);
  assert.match(h.byClass("dialogue-status").textContent, /已选 model-second/); assert.doesNotMatch(h.byClass("dialogue-status").textContent, /实际 高|实际 Pro|实际 极速/);
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("subscription pure-image send freezes the exact original and real model once", async () => {
  const h = harness(); h.savedImage("idea-1", "only-original", "订阅原图.png"); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); await chooseSubscription(h);
  const source = structuredClone(h.current()), choice = h.byLabel("本次引用 订阅原图.png"); choice.checked = true; choice.fire("change"); await flush();
  assert.equal(h.byText("发送 ↑").disabled, false); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  h.byText("发送 ↑").click(); h.byText("发送 ↑").click(); await flush(); const sent = h.calls.filter(item => item.action === "mobile/dialogue/send"); assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.text, ""); assert.deepEqual(sent[0].payload.attachmentIds, ["only-original"]); assert.equal(sent[0].payload.sessionId, source.id);
  assert.equal(sent[0].payload.chatTransport, "chatgpt_subscription"); assert.deepEqual(sent[0].payload.subscription, { provider: "chatgpt_subscription", connectionId: "connection-actual", catalogRevision: "catalog-actual", modelSlug: "model-second", requestedProfile: "high", reasoning: { mode: "standard", effort: "high" } });
  assert.equal(h.uploads.length, 0); const images = h.byClass("dialogue-message").children.find(item => item.className === "dialogue-attachment-grid"); assert.equal(images.children[0].alt, "订阅原图.png");
  assert.match(h.byClass("dialogue-pending").textContent, /已接收，尚未发送/); assert.doesNotMatch(h.root.textContent, /实际模型：/);
});
await test("catalog changes or expiry preserve model choice and draft without a fallback or resend", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const input = h.byLabel("提问或保存想法"); input.value = "刷新目录时保留原文"; input.fire("input");
  const newer = { ...subscriptionCatalog(), catalogRevision: "catalog-new" }; h.setSubscriptionStatus(newer); h.byText("查看订阅连接").click(); await flush();
  assert.equal(input.value, "刷新目录时保留原文"); assert.equal(h.byText("发送 ↑").disabled, true); assert.equal(h.byLabel("ChatGPT 订阅实际模型").value, "stale:model-second");
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); const models = h.byLabel("ChatGPT 订阅实际模型"); models.value = "model-second"; models.fire("change"); await flush();
  assert.equal(h.byText("发送 ↑").disabled, false); h.setSubscriptionStatus({ ...newer, connected: false, status: "expired", error: "订阅已过期" }); h.byText("查看订阅连接").click(); await flush();
  assert.equal(h.byText("发送 ↑").disabled, true); assert.equal(h.byText("只保存").disabled, false); assert.equal(input.value, "刷新目录时保留原文"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("unknown subscription send retains its frozen model nonce and later draft without replay", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const input = h.byLabel("提问或保存想法"); input.value = "A：唯一确认的订阅消息"; input.fire("input");
  h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("result unknown"); }); h.byText("发送 ↑").click(); await flush();
  const pending = JSON.parse([...h.storage.values()][0]).pending; assert.equal(pending.payload.subscription.modelSlug, "model-second"); assert.equal(h.byLabel("讨论通道").disabled, true); assert.equal(h.byLabel("ChatGPT 订阅实际模型").disabled, true);
  input.value = "B：留给下一轮"; input.fire("input"); h.setSubscriptionStatus({ ...subscriptionCatalog(), catalogRevision: "different-catalog" }); h.hook(null); await h.panel.refresh(); await flush();
  assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending); assert.equal(input.value, "B：留给下一轮"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1);
});
await test("a definite subscription selection rejection releases only the unsent nonce and preserves text and image", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); h.uploadedImage("chosen-image", "确认原图.png"); h.current().draft.attachmentIds = ["chosen-image"]; await h.panel.refresh();
  const input = h.byLabel("提问或保存想法"); input.value = "目录刚刚失效时保留这段文字"; input.fire("input");
  h.hook(action => { if (action === "mobile/dialogue/send") { h.setSubscriptionStatus({ ...subscriptionCatalog(), catalogRevision: "changed-at-send" }); throw Object.assign(new Error("模型目录变化，消息尚未发送。"), { status: 409, data: { code: "subscription_selection_stale" } }); } });
  h.byText("发送 ↑").click(); await flush(); assert.equal(JSON.parse([...h.storage.values()][0]).pending, null);
  assert.equal(input.value, "目录刚刚失效时保留这段文字"); assert.deepEqual(h.current().draft.attachmentIds, ["chosen-image"]); assert.equal(h.byText("发送 ↑").disabled, true); assert.equal(h.byLabel("ChatGPT 订阅实际模型").disabled, false); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1);
});
await test("an already completed exact subscription send receipt does not regress to waiting", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const input = h.byLabel("提问或保存想法"); input.value = "这轮立即完成的真实回答"; input.fire("input");
  h.hook((action, payload) => { if (action !== "mobile/dialogue/send") return; h.current().revision++; h.current().draft = { text: "", attachmentIds: [] }; h.message({ id: "completed-now", role: "assistant", text: "确实完成的回答" }); const job = { ...pendingJob(h), status: "succeeded", chatTransport: "chatgpt_subscription", result: { source: "chatgpt_subscription", messageId: "completed-now", text: "确实完成的回答", actualModel: payload.subscription.modelSlug, terminalEventObserved: true, terminalStatus: "completed", completionEvidence: "response.completed" }, appDispatch: { ...pendingJob(h).appDispatch, status: "completed" } }; h.setJobs([job]); return { ...h.value(), job }; });
  h.byText("发送 ↑").click(); await flush(); assert.match(h.byClass("dialogue-notice").textContent, /本轮回答已保存/); assert.doesNotMatch(h.byClass("dialogue-notice").textContent, /等待/); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1);
});
await test("subscription stages and actual model require a same-record explicit completed receipt", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h);
  const job = { ...pendingJob(h), chatTransport: "chatgpt_subscription", subscription: { provider: "chatgpt_subscription" }, subscriptionPhase: "started", appDispatch: { ...pendingJob(h).appDispatch, status: "claimed", canCancelPending: false } };
  h.setJobs([job]); await h.panel.refresh(); assert.match(h.byClass("dialogue-pending").textContent, /核对.*尚未发送/);
  h.setJobs([{ ...job, subscriptionPhase: "generating" }]); await h.panel.refresh(); assert.match(h.byClass("dialogue-pending").textContent, /等待本轮实际回答/);
  h.message({ id: "actual-answer", role: "assistant", text: "完整真实回答" }); const receipt = { source: "chatgpt_subscription", messageId: "actual-answer", text: "完整真实回答", actualModel: "model-second" };
  h.setJobs([{ ...job, status: "succeeded", result: receipt, appDispatch: { ...job.appDispatch, status: "completed" } }]); await h.panel.refresh(); assert.doesNotMatch(h.byClass("dialogue-messages").textContent, /实际模型：/);
  h.setJobs([{ ...job, status: "succeeded", result: { ...receipt, terminalEventObserved: true, terminalStatus: "completed", completionEvidence: "response.completed" }, appDispatch: { ...job.appDispatch, status: "completed" } }]); await h.panel.refresh(); assert.match(h.byClass("dialogue-messages").textContent, /实际模型：model-second · 回答已保存/);
});
await test("all three explicit subscription profiles freeze their actual mode and effort without sending on selection", async () => {
  for (const [profile, reasoning] of Object.entries(fixtureReasoning)) {
    const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const sessionId = h.current().id, input = h.byLabel("提问或保存想法"), tier = h.byLabel("回答档位");
    input.fire("compositionstart"); input.value = "中文与语音草稿"; input.fire("input"); tier.value = profile; tier.fire("change"); await flush();
    assert.equal(tier.hidden, false); assert.equal(input.value, "中文与语音草稿"); assert.equal(h.byText("发送 ↑").disabled, true); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.doesNotMatch(h.byClass("dialogue-status").textContent, /已核实/);
    input.fire("compositionend"); h.byText("发送 ↑").click(); await flush(); const sent = h.calls.filter(item => item.action === "mobile/dialogue/send"); assert.equal(sent.length, 1); assert.equal(sent[0].payload.sessionId, sessionId); assert.equal(sent[0].payload.requestedProfile, profile); assert.equal(sent[0].payload.subscription.requestedProfile, profile); assert.deepEqual(sent[0].payload.subscription.reasoning, reasoning); assert.equal(sent[0].payload.subscription.modelSlug, "model-second"); assert.deepEqual(Object.keys(sent[0].payload.subscription).sort(), ["catalogRevision", "connectionId", "modelSlug", "provider", "reasoning", "requestedProfile"]);
  }
});
await test("restoring a legacy model preference requires an explicit profile choice and never silently upgrades it", async () => {
  const storage = new Map(), warm = harness({ storage }), key = [...storage.keys()][0], saved = JSON.parse(storage.get(key)), legacy = { provider: "chatgpt_subscription", connectionId: "connection-actual", catalogRevision: "catalog-actual", modelSlug: "model-second" };
  saved.chatTransport = "chatgpt_subscription"; saved.subscription = legacy; saved.tier = "pro"; storage.set(key, JSON.stringify(saved)); const h = harness({ storage, resumed: { ...warm.current(), draft: { text: "原模型和草稿保持", attachmentIds: [] } } }); h.setSubscriptionStatus(subscriptionCatalog()); h.panel.setActive(true); await flush();
  assert.deepEqual(JSON.parse(storage.get(key)).subscription, legacy); assert.equal(h.byLabel("回答档位").value, "pro"); assert.equal(h.byLabel("回答档位").hidden, false); assert.equal(h.byLabel("ChatGPT 订阅实际模型").value, "model-second"); assert.match(h.byClass("dialogue-status").textContent, /尚未绑定档位/); assert.equal(h.byText("发送 ↑").disabled, true); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  const tier = h.byLabel("回答档位"); tier.value = "pro"; tier.fire("change"); await flush(); assert.deepEqual(JSON.parse(storage.get(key)).subscription, { ...legacy, requestedProfile: "pro", reasoning: { mode: "pro", effort: "high" } }); assert.equal(h.byLabel("提问或保存想法").value, "原模型和草稿保持"); assert.equal(h.byText("发送 ↑").disabled, false); assert.doesNotMatch(h.byClass("dialogue-status").textContent, /已核实/);
});
await test("a restored legacy frozen request cannot be migrated by changing the visible tier or reading a newer catalog", async () => {
  const storage = new Map(), warm = harness({ storage }), key = [...storage.keys()][0], saved = JSON.parse(storage.get(key)), legacy = { provider: "chatgpt_subscription", connectionId: "connection-actual", catalogRevision: "catalog-actual", modelSlug: "model-second" }, pending = { action: "mobile/dialogue/send", payload: { requestId: randomUUID(), clientId: saved.clientId, sessionId: "session-a", expectedRevision: 1, text: "旧请求已明确发送", attachmentIds: [], requestedProfile: "high", chatTransport: "chatgpt_subscription", subscription: legacy } };
  saved.chatTransport = "chatgpt_subscription"; saved.subscription = legacy; saved.pending = pending; saved.tier = "high"; storage.set(key, JSON.stringify(saved)); const h = harness({ storage, resumed: warm.current() }); h.setSubscriptionStatus(subscriptionCatalog()); h.panel.setActive(true); await flush();
  const tier = h.byLabel("回答档位"); assert.equal(tier.disabled, true); tier.value = "pro"; tier.fire("change"); await flush(); h.byText("查看订阅连接").click(); await flush(); assert.equal(tier.value, "high"); assert.deepEqual(JSON.parse(storage.get(key)).pending, pending); assert.deepEqual(JSON.parse(storage.get(key)).subscription, legacy); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("unsupported profile-model pairs keep the chosen model and tier visible and block sends without fallback", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const catalog = subscriptionCatalog(); catalog.profileMappings.pro.modelSlugs = ["model-first"]; h.setSubscriptionStatus(catalog); h.byText("查看订阅连接").click(); await flush();
  const input = h.byLabel("提问或保存想法"); input.value = "不允许换模型或降档"; input.fire("input"); const tier = h.byLabel("回答档位"); tier.value = "pro"; tier.fire("change"); await flush(); assert.equal(h.byLabel("ChatGPT 订阅实际模型").value, "model-second"); assert.equal(tier.value, "pro"); assert.equal(h.byText("发送 ↑").disabled, true); assert.match(h.byClass("dialogue-status").textContent, /尚不支持「Pro」/); assert.equal(input.value, "不允许换模型或降档"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  const model = h.byLabel("ChatGPT 订阅实际模型"); model.value = "model-first"; model.fire("change"); await flush(); assert.equal(h.byText("发送 ↑").disabled, false); const selected = JSON.parse([...h.storage.values()][0]).subscription; assert.equal(selected.modelSlug, "model-first"); assert.equal(selected.requestedProfile, "pro"); assert.deepEqual(selected.reasoning, { mode: "pro", effort: "high" });
});
await test("missing tampered or account-verified profile mappings never become a ready Pro request", async () => {
  for (const mutate of [value => { delete value.profileMappings; }, value => { value.profileMappings.pro.reasoning.effort = "max"; }, value => { value.profileMappings.pro.actualProfileVerified = true; }, value => { value.profileMappings.pro.modelSlugs = ["outside-catalog"]; }]) {
    const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const catalog = subscriptionCatalog(); mutate(catalog); h.setSubscriptionStatus(catalog); h.byText("查看订阅连接").click(); await flush(); const tier = h.byLabel("回答档位"); tier.value = "pro"; tier.fire("change"); await flush(); assert.equal(h.byText("发送 ↑").disabled, true); assert.match(h.byClass("dialogue-status").textContent, /尚不支持/); assert.doesNotMatch(h.root.textContent, /最近回执已核实|实际 Pro/); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  }
});
await test("only exact persisted completed profile evidence can label an answer and current combination verified", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const tier = h.byLabel("回答档位"); tier.value = "pro"; tier.fire("change"); await flush(); const selected = JSON.parse([...h.storage.values()][0]).subscription, answer = { id: "profile-answer", role: "assistant", text: "原记录真实完整回答" }; h.message(answer);
  const job = { ...pendingJob(h), status: "succeeded", subscription: selected, appDispatch: { ...pendingJob(h).appDispatch, status: "completed" }, result: { source: "chatgpt_subscription", text: answer.text, messageId: answer.id, dispatchId: pendingJob(h).appDispatch.id, responseId: "resp_actual_profile", requestedModel: selected.modelSlug, actualModel: selected.modelSlug, subscription: selected, terminalEventObserved: true, terminalStatus: "completed", completionEvidence: "response.completed", providerErrorObserved: false, actualProfileVerified: true, requestedProfile: "pro", actualProfile: "pro", requestedReasoning: selected.reasoning, actualReasoning: selected.reasoning } };
  h.hook(action => action.startsWith("mobile/dialogue?") ? { ...h.value(), execution: { ...h.value().execution, actualReceipt: { verified: true, actualProfile: "pro", status: "completed", source: "chatgpt_subscription", actualModel: selected.modelSlug, actualReasoning: selected.reasoning } } } : undefined);
  h.setJobs([job]); await h.panel.refresh(); assert.match(h.byClass("dialogue-message-note").textContent, /实际 Pro/); assert.match(h.byClass("dialogue-status").textContent, /最近回执已核实 Pro/); assert.doesNotMatch(h.byClass("dialogue-status").textContent, /本轮已核实/);
  for (const mutate of [item => { delete item.subscription; }, item => { delete item.result.requestedModel; }, item => { item.result.requestedModel = "another-model"; }, item => { item.result.dispatchId = "another-dispatch"; }, item => { delete item.result.responseId; }, item => { item.result.actualProfileVerified = false; }, item => { item.result.actualReasoning.effort = "max"; }, item => { item.result.providerErrorObserved = true; }, item => { item.result.subscription = { ...item.result.subscription, connectionId: "another-account" }; }]) {
    const bad = structuredClone(job); mutate(bad); h.setJobs([bad]); await h.panel.refresh(); assert.doesNotMatch(h.byClass("dialogue-message-note").textContent, /实际 Pro/); assert.doesNotMatch(h.byClass("dialogue-status").textContent, /已核实/);
  }
  h.setJobs([job]); await h.panel.refresh(); const model = h.byLabel("ChatGPT 订阅实际模型"); model.value = "model-first"; model.fire("change"); await flush(); assert.doesNotMatch(h.byClass("dialogue-status").textContent, /已核实/); assert.match(h.byClass("dialogue-message-note").textContent, /实际 Pro/); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("known before-enqueue profile rejections release only the local nonce while unknown failures remain frozen", async () => {
  for (const code of ["subscription_profile_unavailable", "subscription_profile_mismatch", "subscription_reasoning_mismatch", "subscription_binding_invalid", "subscription_profile_unverified"]) {
    const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); h.uploadedImage("keep", "拒绝后保留.png"); h.current().draft.attachmentIds = ["keep"]; await h.panel.refresh(); const input = h.byLabel("提问或保存想法"); input.value = "保留明确未接受的原文"; input.fire("input"); h.hook(action => { if (action === "mobile/dialogue/send") throw Object.assign(new Error("本次状态请核对"), { status: 409, data: { code } }); }); h.byText("发送 ↑").click(); await flush();
    const pending = JSON.parse([...h.storage.values()][0]).pending; assert.equal(Boolean(pending), code === "subscription_profile_unverified"); assert.equal(input.value, "保留明确未接受的原文"); assert.deepEqual(h.current().draft.attachmentIds, ["keep"]); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1); assert.equal(h.uploads.length, 0);
  }
});
await test("only a current latest job with explicit unsent projection offers manual cancellation", async () => {
  const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush();
  assert.equal(h.byClass("dialogue-pending").textContent, "尚未发送，等待转发处理结束这条未发送请求");
  assert.ok(h.byText("结束这条未发送请求")); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/cancel-pending").length, 0);
  for (const change of [job => { delete job.appDispatch.canCancelPending; }, job => { job.appDispatch.canCancelPending = false; },
    job => { job.appDispatch.status = "claimed"; }, job => { job.appDispatch.status = "waiting"; }, job => { job.appDispatch.status = "needs_review"; },
    job => { job.appDispatch.targetThreadId = "sent-thread"; }, job => { job.result = { sendIntentAt: "already" }; },
    job => { job.recordId = "another-record"; }]) {
    const job = pendingJob(h); change(job); h.setJobs([job]); await h.panel.refresh();
    assert.equal(h.byText("结束这条未发送请求"), undefined);
    assert.doesNotMatch(h.byClass("dialogue-pending").textContent, /尚未发送|尚未接通/);
  }
  h.setJobs([pendingJob(h), { id: "5".repeat(32), recordId: h.current().recordId, status: "succeeded", result: {} }]);
  await h.panel.refresh(); assert.equal(h.byText("结束这条未发送请求"), undefined);
});
await test("manual unsent cancellation preserves the session, draft, actual files and selected tier", async () => {
  const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush();
  const input = h.byLabel("提问或保存想法"); input.value = "下一轮草稿，不能清掉"; input.fire("input");
  const tier = h.byLabel("回答档位"); tier.value = "pro"; tier.fire("change");
  const image = new Blob(["original-file"], { type: "image/png" }); image.name = "保留原图.png";
  h.byLabel("选择图片文件").files = [image]; h.byLabel("选择图片文件").fire("change"); await flush();
  const before = structuredClone(h.current()), originalFiles = [...h.files.values()].find(item => item.files?.length);
  h.byText("结束这条未发送请求").click(); await flush();
  const request = h.calls.find(item => item.action === "mobile/dialogue/cancel-pending"); assert.ok(request);
  assert.equal(request.payload.dispatchId, "4".repeat(32)); assert.equal(h.current().id, before.id); assert.equal(h.current().revision, before.revision);
  assert.deepEqual(h.current().draft, before.draft); assert.equal(input.value, "下一轮草稿，不能清掉"); assert.equal(tier.value, "pro");
  assert.equal([...h.files.values()].find(item => item.files?.length).files[0], originalFiles.files[0]);
  assert.equal(h.uploads.length, 0); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(h.byText("结束这条未发送请求"), undefined);
});
await test("unknown cancellation response keeps the exact nonce for a deliberate retry and never sends the draft", async () => {
  const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush(); let first = true;
  h.hook(action => { if (action === "mobile/dialogue/cancel-pending" && first) { first = false; throw new TypeError("response unknown"); } });
  const input = h.byLabel("提问或保存想法"); input.value = "保留新的草稿"; input.fire("input");
  h.byText("结束这条未发送请求").click(); await flush();
  const pending = JSON.parse([...h.storage.values()][0]).pending; assert.equal(pending.action, "mobile/dialogue/cancel-pending");
  assert.equal(input.value, "保留新的草稿"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/cancel-pending").length, 1);
  h.byText("结束这条未发送请求").click(); await flush();
  const attempts = h.calls.filter(item => item.action === "mobile/dialogue/cancel-pending"); assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0].payload, attempts[1].payload); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  assert.equal(input.value, "保留新的草稿");
});
await test("an applied cancellation with a lost POST response recovers only its exact GET receipt and keeps later edits", async () => {
  const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush();
  const input = h.byLabel("提问或保存想法"); input.value = "回执丢失后仍保留的新草稿"; input.fire("input");
  const tier = h.byLabel("回答档位"); tier.value = "pro"; tier.fire("change");
  const image = new Blob(["retained-file"], { type: "image/png" }); image.name = "下一轮图片.png";
  h.byLabel("选择图片文件").files = [image]; h.byLabel("选择图片文件").fire("change"); await flush();
  const originalFiles = [...h.files.values()].find(item => item.files?.length);
  h.hook((action, payload) => { if (action === "mobile/dialogue/cancel-pending") {
    const job = pendingJob(h); job.status = job.appDispatch.status = "failed"; job.appDispatch.canCancelPending = false; h.setJobs([job]);
    h.setCancellationReceipts([{ ...payload, jobId: job.id, status: "failed", reason: "cancelled_before_send", unsent: true }]);
    h.current().revision++; h.current().draft.text = "电脑上后来保存的版本";
    throw new TypeError("successful cancellation response lost");
  } });
  h.byText("结束这条未发送请求").click(); await flush();
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/cancel-pending").length, 1);
  assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(h.byText("结束这条未发送请求"), undefined);
  assert.equal(input.value, "回执丢失后仍保留的新草稿"); assert.equal(tier.value, "pro");
  assert.equal([...h.files.values()].find(item => item.files?.length).files[0], originalFiles.files[0]);
  assert.match(h.root.textContent, /这条未发送请求已结束/);
  assert.equal(h.current().revision, h.calls.find(item => item.action === "mobile/dialogue/cancel-pending").payload.expectedRevision + 1);
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(h.uploads.length, 0);
  assert.equal(h.byText("＋").disabled, false);
});
await test("failed jobs and wrong receipt identities cannot release an unknown cancellation nonce", async () => {
  for (const change of [receipt => { receipt.requestId = "wrong-nonce"; }, receipt => { receipt.clientId = "other-client"; },
    receipt => { receipt.sessionId = "other-session"; }, receipt => { receipt.recordId = "other-record"; },
    receipt => { receipt.dispatchId = "other-dispatch"; }, receipt => { receipt.jobId = "other-job"; },
    receipt => { receipt.expectedRevision++; }, receipt => { receipt.unsent = false; }, receipt => { receipt.reason = "different-reason"; },
    receipt => { receipt.extra = "unexpected"; }, null, (_receipt, job) => { job.recordId = "other-record"; },
    (_receipt, job) => { job.appDispatch.status = "claimed"; }]) {
    const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush();
    const input = h.byLabel("提问或保存想法"); input.value = "不能因错误回执释放"; input.fire("input");
    let original, receipt;
    h.hook((action, payload) => { if (action === "mobile/dialogue/cancel-pending") {
      original = structuredClone(payload); const job = pendingJob(h); job.status = job.appDispatch.status = "failed"; job.appDispatch.canCancelPending = false;
      receipt = { ...payload, jobId: job.id, status: "failed", reason: "cancelled_before_send", unsent: true };
      change?.(receipt, job); h.setJobs([job]); h.setCancellationReceipts(change === null ? [] : [receipt]);
      throw new TypeError("receipt unknown");
    } });
    h.byText("结束这条未发送请求").click(); await flush();
    const pending = JSON.parse([...h.storage.values()][0]).pending;
    assert.equal(pending.action, "mobile/dialogue/cancel-pending"); assert.deepEqual(pending.payload, original);
    assert.equal(input.value, "不能因错误回执释放"); assert.equal(h.byText("结束这条未发送请求"), undefined);
    assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/cancel-pending").length, 1);
    assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  }
});
await test("a cancellation GET receipt cannot release a pending send or another kind of durable operation", async () => {
  const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush();
  const input = h.byLabel("提问或保存想法"); input.value = "其它待核对操作的草稿"; input.fire("input");
  h.hook(action => { if (action === "mobile/dialogue/cancel-pending") throw new TypeError("unknown response"); });
  h.byText("结束这条未发送请求").click(); await flush();
  const [key, raw] = [...h.storage.entries()][0], saved = JSON.parse(raw), original = structuredClone(saved.pending.payload);
  saved.pending.action = "mobile/dialogue/send"; h.storage.set(key, JSON.stringify(saved));
  const restored = harness({ storage: h.storage, resumed: h.current() }), job = pendingJob(restored);
  job.status = job.appDispatch.status = "failed"; job.appDispatch.canCancelPending = false; restored.setJobs([job]);
  restored.setCancellationReceipts([{ ...original, jobId: job.id, status: "failed", reason: "cancelled_before_send", unsent: true }]);
  restored.panel.setActive(true); await flush();
  assert.equal(JSON.parse([...restored.storage.values()][0]).pending.action, "mobile/dialogue/send");
  assert.deepEqual(JSON.parse([...restored.storage.values()][0]).pending.payload, original);
  assert.equal(restored.byLabel("提问或保存想法").value, "其它待核对操作的草稿");
  assert.equal(restored.calls.filter(item => item.payload).length, 0);
});
await test("a cancellation race refreshes the actual claimed state while preserving the local draft", async () => {
  const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush();
  const input = h.byLabel("提问或保存想法"); input.value = "冲突后仍保留"; input.fire("input");
  h.hook(action => { if (action === "mobile/dialogue/cancel-pending") { const job = pendingJob(h); job.appDispatch.status = "claimed"; job.appDispatch.canCancelPending = false; h.setJobs([job]); throw Object.assign(new Error("已领取，不能结束未发送请求"), { status: 409, data: { code: "dispatch_not_unsent" } }); } });
  const reads = dialogueReads(h); h.byText("结束这条未发送请求").click(); await flush();
  assert.ok(dialogueReads(h) > reads); assert.equal(input.value, "冲突后仍保留"); assert.equal(h.byText("结束这条未发送请求"), undefined);
  assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("an old rendered cancellation button cannot act on a newer discussion or another record", async () => {
  const h = harness(); h.setJobs([pendingJob(h)]); h.panel.setActive(true); await flush(); const old = h.byText("结束这条未发送请求");
  h.switchSession({ ...h.current(), id: "session-new", recordId: "record-new", draft: { text: "新讨论独立草稿", attachmentIds: [] } });
  h.setJobs([pendingJob(h)]); h.panel.clear(); h.panel.setActive(true); await flush(); old.click(); await flush();
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/cancel-pending").length, 0);
  assert.equal(h.byLabel("提问或保存想法").value, "新讨论独立草稿");
});
await test("opens ready to compose with high default and honest actual capability", async () => { const h = harness(); h.panel.setActive(true); await flush(); assert.equal(h.byLabel("回答档位").value, "high"); assert.equal(h.byClass("dialogue-capability"), undefined); assert.match(h.root.textContent, /档位待核实/); assert.equal(h.calls.filter(item => item.payload).length, 0); assert.equal(h.byLabel("提问或保存想法").focused, undefined); });
await test("startup deactivation cannot replace a recovered discussion draft with an empty unopened page", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); const input = h.byLabel("提问或保存想法"), text = "继续思考：双模式切换先保留为建议，还没有决定。"; input.value = text; input.fire("input"); for (const callback of [...h.timers.values()]) callback(); await flush(); assert.equal(h.current().draft.text, text); h.events.get("pagehide")(); const restored = harness({ storage: h.storage, resumed: h.current() }); restored.panel.setActive(false); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, text); assert.equal(restored.current().draft.text, text); assert.equal(restored.calls.filter(item => item.payload).length, 0); await restored.panel.refresh(); assert.equal(restored.byLabel("提问或保存想法").value, text);
});
await test("a legacy empty unopened snapshot cannot hide either a server draft or unsynchronized same-session B", async () => {
  for (const localText of [null, "B：未同步的本机文字"]) {
    const storage = new Map(), warm = harness({ storage }), key = [...storage.keys()][0], snapshot = JSON.parse(storage.get(key)); snapshot.drafts.unopened = { text: "", unsynced: true, waitingForSession: true }; if (localText !== null) snapshot.drafts["session-a"] = { text: localText, unsynced: true }; storage.set(key, JSON.stringify(snapshot)); const actual = { ...warm.current(), revision: 2, draft: { text: "A：电脑已同步文字", attachmentIds: [] } }, restored = harness({ storage, resumed: actual }); restored.panel.setActive(false); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, localText ?? actual.draft.text); assert.equal(restored.current().draft.text, actual.draft.text); assert.equal(JSON.parse(storage.get(key)).drafts.unopened, undefined); assert.equal(restored.calls.filter(item => item.payload).length, 0);
  }
});
await test("the exact server empty draft replaces only a synchronized local snapshot after reload", async () => {
  const storage = new Map(), warm = harness({ storage }), key = [...storage.keys()][0], snapshot = JSON.parse(storage.get(key)); snapshot.drafts["session-a"] = { text: "旧的已同步文字", unsynced: false }; storage.set(key, JSON.stringify(snapshot)); const restored = harness({ storage, resumed: warm.current() }); restored.panel.setActive(false); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, ""); assert.equal(restored.calls.filter(item => item.payload).length, 0);
});
await test("actual edits made during the first read including intentional empty input remain local without sending", async () => {
  for (const text of ["B：初次读取期间输入", ""]) {
    const h = harness(), gate = deferred(); h.current().draft.text = "A：旧的电脑草稿"; h.hook(action => action.startsWith("mobile/dialogue?") ? gate.promise : undefined); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = text; input.fire("input"); assert.equal(JSON.parse([...h.storage.values()][0]).drafts.unopened.userEdited, true); gate.resolve(h.value()); await flush(); assert.equal(input.value, text); assert.equal(h.current().draft.text, "A：旧的电脑草稿"); const snapshot = JSON.parse([...h.storage.values()][0]); assert.equal(snapshot.drafts[h.current().id].text, text); assert.equal(snapshot.drafts[h.current().id].unsynced, true); assert.equal(snapshot.drafts.unopened, undefined); assert.equal(h.calls.filter(item => item.payload).length, 0); const restored = harness({ storage: h.storage, resumed: h.current() }); restored.panel.setActive(false); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, text); assert.equal(restored.calls.filter(item => item.payload).length, 0);
  }
});
await test("an initial read cannot replace ongoing composer composition or initiate a second refresh", async () => {
  const h = harness(), gate = deferred(); h.current().draft.text = "A：原草稿"; h.hook(action => action.startsWith("mobile/dialogue?") ? gate.promise : undefined); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.fire("compositionstart"); input.value = "候选字还没确认"; input.fire("input"); gate.resolve(h.value()); await flush(); assert.equal(h.byLabel("提问或保存想法"), input); assert.equal(input.value, "候选字还没确认"); assert.equal(h.panel.canReload(), false); const before = h.calls.length; await h.panel.refresh(); assert.equal(h.calls.length, before); h.byText("发送 ↑").click(); await flush(); assert.equal(h.calls.filter(item => item.payload).length, 0); input.fire("compositionend"); assert.equal(JSON.parse([...h.storage.values()][0]).drafts[h.current().id].text, input.value); assert.equal(h.current().draft.text, "A：原草稿");
});
await test("a profile selected before session hydration remains selected without erasing the server draft", async () => {
  const h = harness(), gate = deferred(); h.current().draft.text = "当前已同步草稿"; h.hook(action => action.startsWith("mobile/dialogue?") ? gate.promise : undefined); h.panel.setActive(false); h.panel.setActive(true); await flush(); const profile = h.byLabel("回答档位"); profile.value = "pro"; profile.fire("change"); gate.resolve(h.value()); await flush(); assert.equal(profile.value, "pro"); assert.equal(JSON.parse([...h.storage.values()][0]).tier, "pro"); assert.equal(h.byLabel("提问或保存想法").value, "当前已同步草稿"); assert.match(h.root.textContent, /档位待核实/); assert.equal(h.calls.filter(item => item.payload).length, 0);
});
await test("unknown delivery and later B survive startup hydration with the original frozen request unchanged", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("lost receipt"); }); const input = h.byLabel("提问或保存想法"); input.value = "A：原确认问题"; input.fire("input"); h.byText("发送 ↑").click(); await flush(); const original = JSON.parse([...h.storage.values()][0]).pending; input.value = "B：等待核对时继续写"; input.fire("input"); h.events.get("pagehide")(); const restored = harness({ storage: h.storage, resumed: h.current() }); restored.panel.setActive(false); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, input.value); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, original); restored.byText("清空当前讨论").click(); await flush(); assert.equal(restored.calls.filter(item => item.payload).length, 0); assert.match(restored.root.textContent, /暂不切换讨论/);
});
await test("a rejected composer write keeps its input and reports unsaved until actual local persistence recovers", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"), setItem = h.runtime.localStorage.setItem, status = h.byClass("dialogue-status").children[0]; h.runtime.localStorage.setItem = () => { throw new Error("storage rejected"); }; input.value = "存储失败时仍要保留的想法"; input.fire("input"); assert.equal(input.value, "存储失败时仍要保留的想法"); assert.equal(status.textContent, "草稿尚未保存在此手机"); assert.equal(h.byClass("dialogue-notice").dataset.error, "true"); assert.equal(h.panel.hasDraft(), true); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false); for (const callback of [...h.timers.values()]) callback(); await flush(); assert.equal(h.calls.filter(item => item.payload).length, 0); assert.equal(JSON.parse([...h.storage.values()][0]).drafts["session-a"], undefined);
  h.runtime.localStorage.setItem = setItem; assert.equal(await h.panel.prepareReload(), true); assert.equal(h.panel.canReload(), true); assert.equal(status.textContent, "草稿已保存在此手机"); assert.equal(h.byClass("dialogue-notice").textContent, ""); assert.equal(JSON.parse([...h.storage.values()][0]).drafts["session-a"].text, input.value); const restored = harness({ storage: h.storage, resumed: h.current() }); restored.panel.setActive(false); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, input.value); assert.equal(h.calls.concat(restored.calls).filter(item => item.payload).length, 0);
});
await test("restoring an unopened input into its actual session never turns a failed local write into saved", async () => {
  const h = harness({ session: false }); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); h.runtime.localStorage.setItem = () => { throw new Error("storage rejected"); }; input.value = "尚未创建讨论时的原输入"; input.fire("input"); h.byText("只保存").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/open").length, 1); assert.equal(h.calls.filter(item => /mobile\/dialogue\/(save|send)$/.test(item.action)).length, 0); assert.equal(input.value, "尚未创建讨论时的原输入"); assert.equal(h.byClass("dialogue-status").children[0].textContent, "草稿尚未保存在此手机"); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false);
});
await test("offline send preserves a failed composer write without claiming saved or navigating away", async () => {
  let connections = 0; const h = harness({ offline: true, options: { onConnect() { connections++; } } }); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"), setItem = h.runtime.localStorage.setItem; h.runtime.localStorage.setItem = () => { throw new Error("storage rejected"); }; input.value = "离线未保存的真实输入"; input.fire("input"); h.byText("发送 ↑").click(); await flush(); assert.equal(input.value, "离线未保存的真实输入"); assert.equal(connections, 0); assert.equal(h.byClass("dialogue-status").children[0].textContent, "草稿尚未保存在此手机"); assert.match(h.byClass("dialogue-notice").textContent, /暂时无法保存草稿/); assert.doesNotMatch(h.byClass("dialogue-notice").textContent, /草稿已保存在此手机/); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false);
  h.runtime.localStorage.setItem = setItem; h.byText("发送 ↑").click(); await flush(); assert.equal(connections, 1); assert.equal(h.byClass("dialogue-status").children[0].textContent, "草稿已保存在此手机"); assert.match(h.byClass("dialogue-notice").textContent, /草稿留在此手机.*打开电脑上的 ChatGPT 后再发送/); assert.equal(JSON.parse([...h.storage.values()][0]).drafts["session-a"].text, input.value); assert.equal(h.calls.filter(item => item.payload).length, 0);
});
await test("a real computer draft receipt remains synchronized when its local metadata write fails", async () => {
  const h = harness(), gate = deferred(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "电脑已实际接收的草稿"; input.fire("input"); h.hook(action => action === "mobile/dialogue/draft" ? gate.promise : undefined); for (const callback of [...h.timers.values()]) callback(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/draft").length, 1); h.runtime.localStorage.setItem = () => { throw new Error("storage rejected after receipt"); }; h.current().revision++; h.current().draft.text = input.value; gate.resolve(h.value()); await flush(); assert.equal(input.value, h.current().draft.text); assert.equal(h.byClass("dialogue-status").children[0].textContent, "草稿已同步电脑；本机保存失败"); assert.match(h.byClass("dialogue-notice").textContent, /暂时无法保存草稿/); assert.equal(h.panel.canReload(), false); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("only save is one persistence action and never sends a Chat", async () => { const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "未成熟的方案"; input.fire("input"); h.byText("只保存").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/save").length, 1); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(input.value, ""); await h.panel.refresh(); assert.equal(input.value, ""); });
await test("IME Enter and ordinary newline never send; deliberate click sends once", async () => { const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "你好"; input.fire("input"); input.fire("compositionstart"); input.fire("keydown", { key: "Enter", ctrlKey: true, isComposing: true }); h.byText("发送 ↑").click(); await flush(); assert.equal(h.calls.filter(item => item.action.endsWith("/send")).length, 0); input.fire("compositionend"); input.fire("keydown", { key: "Enter" }); await flush(); assert.equal(h.calls.filter(item => item.action.endsWith("/send")).length, 0); h.byText("发送 ↑").click(); h.byText("发送 ↑").click(); await flush(); assert.equal(h.calls.filter(item => item.action.endsWith("/send")).length, 1); assert.match(h.byClass("dialogue-pending").textContent, /等待转发处理/); assert.doesNotMatch(h.byClass("dialogue-pending").textContent, /尚未接通/); });
await test("selected Pro survives reopening without claiming actual Pro", async () => { const storage = new Map(), h = harness({ storage }); const select = h.byLabel("回答档位"); select.value = "pro"; select.fire("change"); const restored = harness({ storage }); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("回答档位").value, "pro"); assert.match(restored.root.textContent, /档位待核实/); });
await test("local draft survives refresh before a computer session exists", async () => { const storage = new Map(), h = harness({ storage, session: false }); const input = h.byLabel("提问或保存想法"); input.value = "尚未发送的长想法"; input.fire("input"); const restored = harness({ storage, session: false }); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, input.value); assert.equal(restored.calls.filter(item => item.payload).length, 0); });
await test("clear creates a new discussion and ignores a late old result event", async () => { const h = harness(); h.panel.setActive(true); await flush(); const oldId = h.current().id; h.byText("清空当前讨论").click(); await flush(); assert.equal(h.current().id, "session-b"); const reads = h.calls.length; h.events.get("codex:dialogue-result")({ detail: { sessionId: oldId } }); await flush(); assert.equal(h.calls.length, reads); assert.doesNotMatch(h.byClass("dialogue-messages").textContent, /旧回答/); });
await test("a delayed older GET cannot restore a cleared discussion", async () => { const h = harness(); h.panel.setActive(true); await flush(); const gate = deferred(), old = h.value(); h.hook(action => action.startsWith("mobile/dialogue?") ? gate.promise : undefined); const refreshing = h.panel.refresh(); h.byText("清空当前讨论").click(); await flush(); gate.resolve(old); await refreshing; assert.equal(h.current().id, "session-b"); const input = h.byLabel("提问或保存想法"); input.value = "B的新问题"; input.fire("input"); h.byText("发送 ↑").click(); await flush(); assert.equal(h.calls.find(item => item.action === "mobile/dialogue/send").payload.sessionId, "session-b"); });
await test("reading history keeps its position when a fresh answer arrives", async () => { const h = harness(); h.message({ id: "u1", role: "user", text: "旧问题" }); h.panel.setActive(true); await flush(); h.scrolls.length = 0; h.runtime.window.scrollY = 20; h.message({ id: "answer-a", role: "assistant", text: "<script>新回答仍是文字</script>" }); await h.panel.refresh(); assert.equal(h.scrolls.length, 0); assert.equal(h.byText("有新回复 ↓").hidden, false); assert.match(h.byClass("dialogue-messages").textContent, /<script>/); });
await test("idea list restores search and exact scroll after returning", async () => { const h = harness(); h.panel.setActive(true); await flush(); void h.panel.showIdeas(); await flush(); const search = h.byLabel("搜索想法"); search.value = "裙子"; search.fire("input"); await flush(); h.runtime.window.scrollY = 360; h.byClass("dialogue-idea-row").click(); await flush(); h.byText("‹ 返回").click(); await flush(); assert.equal(search.value, "裙子"); assert.equal(h.scrolls.at(-1).top, 360); });
await test("slow idea A cannot overwrite a newer detail request", async () => { const h = harness(), gate = deferred(); h.ideas.push({ ...h.ideas[0], id: "idea-2", title: "另一个想法" }); h.panel.setActive(true); await flush(); h.hook(action => action === "mobile/idea?id=idea-1" ? gate.promise : undefined); const first = h.panel.openIdea("idea-1"); await h.panel.openIdea("idea-2"); gate.resolve({ idea: h.ideas[0], detail: null }); await first; assert.equal(h.byLabel("想法标题").value, "另一个想法"); });
await test("execution draft remains local across leaving detail and reopening", async () => { const storage = new Map(), h = harness({ storage }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("执行稿").click(); const input = h.byLabel("执行稿"); input.value = "我的新执行范围"; input.fire("input"); const restored = harness({ storage }); await activate(restored); await restored.panel.openIdea("idea-1"); restored.byText("执行稿").click(); assert.equal(restored.byLabel("执行稿").value, input.value); });
await test("point edits send only editable fields and retain source on server", async () => { const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); const editor = h.byLabel("编辑长期要点"); editor.value = "改过的要点"; h.byText("保存要点").click(); await flush(); const input = h.calls.find(item => item.action === "mobile/idea/update").payload.keyPoints[0]; assert.deepEqual(Object.keys(input).sort(), ["id", "kind", "text"]); });
await test("a point becomes a decision only after an explicit click and can return to a suggestion", async () => { const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0); assert.equal(h.ideas[0].keyPoints[0].kind, "suggestion"); h.byText("确认为决定").click(); await flush(); const confirmation = h.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(confirmation.id, "idea-1"); assert.equal(confirmation.expectedRevision, 3); assert.deepEqual(confirmation.keyPoints[0], { id: "point-1", text: "待确认建议", kind: "decision" }); assert.match(h.byClass("dialogue-point").textContent, /你确认的决定/); h.byText("改为建议").click(); await flush(); const reverted = h.calls.filter(item => item.action === "mobile/idea/update").at(-1).payload; assert.equal(reverted.expectedRevision, 4); assert.deepEqual(reverted.keyPoints[0], { id: "point-1", text: "待确认建议", kind: "suggestion" }); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); });
await test("an old point confirmation cannot change a different idea", async () => { const h = harness(); h.ideas.push({ ...h.ideas[0], id: "idea-2", revision: 8, title: "另一个想法", keyPoints: [{ id: "point-1", text: "B 的独立要点", kind: "suggestion" }] }); await activate(h); await h.panel.openIdea("idea-1"); const oldConfirmation = h.byText("确认为决定"); await h.panel.openIdea("idea-2"); oldConfirmation.click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0); assert.equal(h.ideas[0].keyPoints[0].kind, "suggestion"); assert.equal(h.ideas[1].keyPoints[0].kind, "suggestion"); h.byText("确认为决定").click(); await flush(); const write = h.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(write.id, "idea-2"); assert.equal(write.expectedRevision, 8); assert.deepEqual(write.keyPoints[0], { id: "point-1", text: "B 的独立要点", kind: "decision" }); assert.equal(h.ideas[0].keyPoints[0].kind, "suggestion"); });
await test("a point text and kind draft survive actual background return, refresh and reload without a write", async () => {
  const storage = new Map(), h = harness({ storage }); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); let input = h.byLabel("编辑长期要点"), kind = h.byLabel("要点类型"); input.value = "手机里尚未保存的要点 😀"; input.fire("input"); kind.value = "decision"; kind.fire("change"); assert.equal(h.panel.hasDraft(), true); assert.equal(await h.panel.prepareReload(), true); h.runtime.document.hidden = true; h.events.get("visibilitychange")(); h.runtime.document.hidden = false; h.events.get("visibilitychange")(); await flush(); assert.notEqual(h.byLabel("编辑长期要点"), input); assert.equal(h.byLabel("编辑长期要点").value, input.value); assert.equal(h.byLabel("要点类型").value, "decision"); h.byText("刷新当前页面").click(); await flush(); assert.equal(h.byLabel("编辑长期要点").value, input.value); assert.equal(h.byLabel("要点类型").value, "decision"); const stored = JSON.parse([...storage.values()][0]).pointDrafts["idea-1"]; assert.deepEqual(stored, { ideaId: "idea-1", pointId: "point-1", sourceRevision: 3, sourceText: "待确认建议", sourceKind: "suggestion", text: input.value, kind: "decision" }); const restored = harness({ storage }); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byLabel("编辑长期要点").value, input.value); assert.equal(restored.byLabel("要点类型").value, "decision"); assert.equal(restored.panel.hasDraft(), true); assert.equal(h.calls.concat(restored.calls).filter(item => /(?:update|send)$/.test(item.action)).length, 0); assert.equal(h.ideas[0].keyPoints[0].text, "待确认建议"); assert.equal(h.ideas[0].keyPoints[0].kind, "suggestion");
});
await test("a disconnected point draft remains recoverable after a failed refresh", async () => {
  const storage = new Map(), h = harness({ storage }); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); const input = h.byLabel("编辑长期要点"); input.value = "断线时继续写的内容"; input.fire("input"); h.byLabel("要点类型").value = "decision"; h.byLabel("要点类型").fire("change"); h.hook(action => { if (action.startsWith("mobile/idea?")) throw new TypeError("电脑连接中断"); }); await h.panel.refresh(); assert.equal(h.byLabel("编辑长期要点").value, input.value); assert.match(h.root.textContent, /电脑连接中断/); h.events.get("pagehide")(); const restored = harness({ storage }); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byLabel("编辑长期要点").value, input.value); assert.equal(restored.byLabel("要点类型").value, "decision"); assert.equal(h.calls.concat(restored.calls).filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("a changed source preserves the point draft and requires explicit rechecking before saving", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = "本机修改仍保留"; h.byLabel("编辑长期要点").fire("input"); h.byLabel("要点类型").value = "decision"; h.byLabel("要点类型").fire("change"); h.ideas[0].revision = 4; h.ideas[0].keyPoints = [{ id: "point-1", text: "电脑最新要点", kind: "suggestion" }, { id: "new-point", text: "当前另一个要点", kind: "decision" }]; await h.panel.refresh(); assert.equal(h.byText("保存要点").disabled, true); assert.equal(h.byLabel("编辑长期要点").value, "本机修改仍保留"); assert.equal(h.byLabel("要点类型").value, "decision"); assert.match(h.root.textContent, /想法已更新.*第 3 版/); assert.match(h.root.textContent, /电脑最新要点/); h.byText("保存要点").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0); h.byText("基于当前版本继续编辑").click(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0); assert.equal(h.byText("保存要点").disabled, false); h.byText("保存要点").click(); await flush(); const saved = h.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(saved.expectedRevision, 4); assert.deepEqual(saved.keyPoints, [{ id: "point-1", text: "本机修改仍保留", kind: "decision" }, { id: "new-point", text: "当前另一个要点", kind: "decision" }]); assert.equal(JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"], undefined); assert.equal(h.byLabel("编辑长期要点"), undefined);
});
await test("a deleted point keeps a copyable orphan draft and never revives the removed point", async () => {
  const storage = new Map(), h = harness({ storage }); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = "已删点的未保存输入"; h.byLabel("编辑长期要点").fire("input"); h.ideas[0].revision++; h.ideas[0].keyPoints = []; await h.panel.refresh(); assert.equal(h.byLabel("编辑长期要点").value, "已删点的未保存输入"); assert.match(h.root.textContent, /这个要点已删除/); assert.equal(h.byText("保存要点").disabled, true); assert.equal(h.byText("基于当前版本继续编辑"), undefined); h.byText("复制要点草稿").click(); await flush(); assert.deepEqual(h.copies, ["已删点的未保存输入"]); h.byText("保存要点").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0); assert.deepEqual(h.ideas[0].keyPoints, []); const restored = harness({ storage }); restored.ideas[0] = structuredClone(h.ideas[0]); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byText("保存要点").disabled, true); assert.equal(restored.byLabel("编辑长期要点").value, "已删点的未保存输入"); restored.byText("取消要点编辑").click(); assert.equal(JSON.parse([...storage.values()][0]).pointDrafts["idea-1"], undefined); assert.equal(restored.byLabel("编辑长期要点"), undefined); assert.equal(restored.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("point drafts and stale editor controls stay bound to their own idea and point", async () => {
  const h = harness(); h.ideas[0].keyPoints.push({ id: "point-2", text: "A 的另一个要点", kind: "suggestion" }); h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", revision: 8, title: "另一条想法", keyPoints: [{ id: "point-1", text: "B 的独立要点", kind: "suggestion" }] }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); const aInput = h.byLabel("编辑长期要点"), aKind = h.byLabel("要点类型"), aSave = h.byText("保存要点"), aCancel = h.byText("取消要点编辑"); aInput.value = "A 的编辑草稿"; aInput.fire("input"); h.byText("编辑").click(); assert.match(h.root.textContent, /先保存或取消当前要点草稿/); assert.equal(JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"].pointId, "point-1"); await h.panel.openIdea("idea-2"); assert.equal(h.byLabel("编辑长期要点"), undefined); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = "B 的编辑草稿"; h.byLabel("编辑长期要点").fire("input"); aInput.value = "迟到 A 输入"; aInput.fire("input"); aKind.value = "decision"; aKind.fire("change"); aSave.click(); aCancel.click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0); assert.equal(h.byLabel("编辑长期要点").value, "B 的编辑草稿"); await h.panel.openIdea("idea-1"); assert.equal(h.byLabel("编辑长期要点").value, "A 的编辑草稿"); assert.equal(h.byLabel("要点类型").value, "suggestion"); h.byText("取消要点编辑").click(); assert.equal(JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"], undefined); assert.equal(h.panel.hasDraft(), true); await h.panel.openIdea("idea-2"); assert.equal(h.byLabel("编辑长期要点").value, "B 的编辑草稿");
});
await test("a failed point save retains text, kind and exact source across reload", async () => {
  const storage = new Map(), h = harness({ storage }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = "保存失败也不能丢"; h.byLabel("编辑长期要点").fire("input"); h.byLabel("要点类型").value = "decision"; h.byLabel("要点类型").fire("change"); h.hook(action => { if (action === "mobile/idea/update") throw new TypeError("没有收到保存回执"); }); h.byText("保存要点").click(); await flush(); assert.match(h.root.textContent, /没有收到保存回执/); const draft = JSON.parse([...storage.values()][0]).pointDrafts["idea-1"]; assert.equal(draft.sourceRevision, 3); assert.equal(draft.text, "保存失败也不能丢"); assert.equal(draft.kind, "decision"); const restored = harness({ storage }); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byLabel("编辑长期要点").value, draft.text); assert.equal(restored.byLabel("要点类型").value, draft.kind); assert.equal(restored.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("an accepted point save clears only its draft while later input remains a separate local edit", async () => {
  const h = harness(), gate = deferred(); await activate(h); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = "A：本次保存"; h.byLabel("编辑长期要点").fire("input"); let frozen; h.hook((action, payload) => { if (action === "mobile/idea/update") { frozen = structuredClone(payload); return gate.promise; } }); h.byText("保存要点").click(); await flush(); assert.equal(frozen.keyPoints[0].text, "A：本次保存"); h.byLabel("编辑长期要点").value = "B：等待时继续输入"; h.byLabel("编辑长期要点").fire("input"); Object.assign(h.ideas[0], { revision: 4, keyPoints: frozen.keyPoints }); gate.resolve({ idea: structuredClone(h.ideas[0]) }); await flush(); assert.equal(h.ideas[0].keyPoints[0].text, "A：本次保存"); assert.equal(h.byLabel("编辑长期要点").value, "B：等待时继续输入"); assert.equal(h.byText("保存要点").disabled, true); assert.equal(JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"].text, "B：等待时继续输入"); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 1);
});
await test("an accepted normalized point receipt clears the original raw draft but preserves input typed later", async () => {
  const raw = " \n\u001c\ufeff实际要点 😀\ufeff\u001d \t", normalized = "\ufeff实际要点 😀\ufeff", h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = raw; h.byLabel("编辑长期要点").fire("input"); h.byText("保存要点").click(); await flush(); assert.equal(h.calls.find(item => item.action === "mobile/idea/update").payload.keyPoints[0].text, normalized); assert.equal(h.ideas[0].keyPoints[0].text, normalized); assert.equal(JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"], undefined); assert.equal(h.byLabel("编辑长期要点"), undefined); const late = harness(), gate = deferred(); await activate(late); await late.panel.openIdea("idea-1"); late.byText("编辑").click(); late.byLabel("编辑长期要点").value = raw; late.byLabel("编辑长期要点").fire("input"); let frozen; late.hook((action, payload) => { if (action === "mobile/idea/update") { frozen = structuredClone(payload); return gate.promise; } }); late.byText("保存要点").click(); await flush(); assert.equal(frozen.keyPoints[0].text, normalized); late.byLabel("编辑长期要点").value = "回执前的下一份输入"; late.byLabel("编辑长期要点").fire("input"); Object.assign(late.ideas[0], { revision: 4, keyPoints: frozen.keyPoints }); gate.resolve({ idea: structuredClone(late.ideas[0]) }); await flush(); assert.equal(late.byLabel("编辑长期要点").value, "回执前的下一份输入"); assert.equal(JSON.parse([...late.storage.values()][0]).pointDrafts["idea-1"].text, "回执前的下一份输入"); assert.equal(late.byText("保存要点").disabled, true); assert.equal(late.calls.filter(item => item.action === "mobile/idea/update").length, 1);
});
await test("reload preparation captures point fields and refuses when their local persistence fails", async () => {
  const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); const store = h.runtime.localStorage.setItem; h.runtime.localStorage.setItem = () => { throw new Error("quota"); }; h.byLabel("编辑长期要点").value = "尚未落盘的输入"; h.byLabel("编辑长期要点").fire("input"); h.byLabel("要点类型").value = "decision"; h.byLabel("要点类型").fire("change"); assert.equal(h.panel.hasDraft(), true); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false); assert.equal(h.byLabel("编辑长期要点").value, "尚未落盘的输入"); h.runtime.localStorage.setItem = store; assert.equal(await h.panel.prepareReload(), true); const draft = JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"]; assert.equal(draft.text, "尚未落盘的输入"); assert.equal(draft.kind, "decision"); const restored = harness({ storage: h.storage }); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byLabel("编辑长期要点").value, draft.text); assert.equal(restored.byLabel("要点类型").value, draft.kind);
});
await test("point composition cannot save, reload or replace the active editor during refresh", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); const input = h.byLabel("编辑长期要点"); input.fire("compositionstart"); input.value = "中文候选词尚未确认"; input.fire("input"); assert.equal(h.byText("保存要点").disabled, true); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false); const before = h.calls.length; await h.panel.refresh(); assert.equal(h.calls.length, before); assert.equal(h.byLabel("编辑长期要点"), input); input.fire("compositionend"); assert.equal(h.panel.canReload(), true); assert.equal(h.byText("保存要点").disabled, false); await h.panel.refresh(); assert.equal(h.byLabel("编辑长期要点").value, "中文候选词尚未确认"); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("a refresh already in flight cannot replace a point editor after composition starts", async () => {
  const h = harness(), gate = deferred(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); const input = h.byLabel("编辑长期要点"); h.hook(action => action.startsWith("mobile/idea?") ? gate.promise : undefined); const refreshing = h.panel.refresh(); await flush(); input.fire("compositionstart"); input.value = "晚于请求开始的中文候选"; input.fire("input"); gate.resolve({ idea: structuredClone(h.ideas[0]), detail: null }); await refreshing; assert.equal(h.byLabel("编辑长期要点"), input); assert.equal(input.value, "晚于请求开始的中文候选"); input.fire("compositionend"); assert.equal(JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"].text, input.value); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("a failed local cancellation preserves the point input until cancellation is actually stored", async () => {
  const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = "取消也需要明确保存草稿状态"; h.byLabel("编辑长期要点").fire("input"); const store = h.runtime.localStorage.setItem; h.runtime.localStorage.setItem = () => { throw new Error("storage unavailable"); }; h.byText("取消要点编辑").click(); assert.equal(h.byLabel("编辑长期要点").value, "取消也需要明确保存草稿状态"); assert.equal(h.panel.canReload(), false); assert.match(h.root.textContent, /暂时无法保存草稿/); h.runtime.localStorage.setItem = store; h.byText("取消要点编辑").click(); assert.equal(h.byLabel("编辑长期要点"), undefined); assert.equal(JSON.parse([...h.storage.values()][0]).pointDrafts["idea-1"], undefined); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("lost save response retries the exact request instead of duplicating an idea", async () => { const h = harness(); h.panel.setActive(true); await flush(); let first = true; h.hook((action, payload) => { if (action === "mobile/dialogue/save" && first) { first = false; throw new TypeError("lost response"); } }); const input = h.byLabel("提问或保存想法"); input.value = "不要重复建立的想法"; input.fire("input"); h.byText("只保存").click(); await flush(); h.byText("只保存").click(); await flush(); const writes = h.calls.filter(item => item.action === "mobile/dialogue/save"); assert.equal(writes.length, 2); assert.equal(writes[0].payload.requestId, writes[1].payload.requestId); });
await test("a confirmed local revision conflict releases only the rejected save and preserves its draft", async () => { const h = harness({ offline: true }); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "刷新版本后仍要保存"; input.fire("input"); let rejected = false; h.hook(action => { if (action === "mobile/dialogue/save" && !rejected) { rejected = true; h.current().revision = 2; throw Object.assign(new Error("版本已更新，本次没有保存"), { status: 409, code: "revision_conflict" }); } }); h.byText("只保存").click(); await flush(); assert.equal(input.value, "刷新版本后仍要保存"); assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(h.current().ideaId, null); await h.panel.refresh(); assert.equal(input.value, "刷新版本后仍要保存"); h.byText("只保存").click(); await flush(); const attempts = h.calls.filter(item => item.action === "mobile/dialogue/save"); assert.equal(attempts.length, 2); assert.notEqual(attempts[0].payload.requestId, attempts[1].payload.requestId); assert.equal(attempts[1].payload.expectedRevision, 2); assert.equal(input.value, ""); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); });
await test("an unknown local 409 retains the same pending save and prevents clear or discussion switching", async () => { const h = harness({ offline: true }); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "保留结果不明的原保存"; input.fire("input"); h.hook(action => { if (action === "mobile/dialogue/save") throw Object.assign(new Error("保存结果不明"), { status: 409, code: "unknown_save_outcome" }); }); h.byText("只保存").click(); await flush(); const original = JSON.parse([...h.storage.values()][0]).pending; assert.ok(original); h.byText("清空当前讨论").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/clear").length, 0); h.byText("只保存").click(); await flush(); const attempts = h.calls.filter(item => item.action === "mobile/dialogue/save"); assert.equal(attempts[0].payload.requestId, attempts[1].payload.requestId); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/open").length, 0); assert.equal(h.current().id, "session-a"); assert.equal(JSON.parse([...h.storage.values()][0]).pending.payload.requestId, original.payload.requestId); assert.match(h.root.textContent, /暂不切换讨论/); });
await test("an async draft reply cannot leak chat welcome into the idea list", async () => { const h = harness(), gate = deferred(); h.panel.setActive(true); await flush(); h.byLabel("提问或保存想法").value = "草稿"; h.byLabel("提问或保存想法").fire("input"); h.hook(action => action === "mobile/dialogue/draft" ? gate.promise : undefined); void h.panel.showIdeas(); await flush(); gate.resolve(h.value()); await flush(); assert.equal(h.root.dataset.view, "ideas"); assert.equal(h.byClass("dialogue-welcome").hidden, true); assert.equal(h.byClass("dialogue-messages").hidden, true); });
await test("a draft write is single flight and deliberate send waits for its revision", async () => { const h = harness(), gate = deferred(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "同一份草稿"; input.fire("input"); h.hook(action => action === "mobile/dialogue/draft" ? gate.promise : undefined); for (const callback of [...h.timers.values()]) callback(); await flush(); h.byText("发送 ↑").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); h.current().revision = 2; const reply = h.value(); h.hook(null); gate.resolve(reply); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/draft").length, 1); assert.equal(h.calls.find(item => item.action === "mobile/dialogue/send").payload.expectedRevision, 2); });
await test("unknown send delivery keeps original identity and blocks clear or session switch", async () => { const h = harness(); h.panel.setActive(true); await flush(); h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("lost delivery receipt"); }); const input = h.byLabel("提问或保存想法"); input.value = "原问题"; input.fire("input"); h.byText("发送 ↑").click(); await flush(); h.byText("清空当前讨论").click(); await flush(); assert.equal(h.current().id, "session-a"); assert.equal(h.calls.filter(item => item.action.endsWith("/clear")).length, 0); assert.match(h.root.textContent, /暂不切换讨论/); });
await test("editing idea body preserves a separate unsent execution draft", async () => { const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byText("执行稿").click(); const execution = h.byLabel("执行稿"); execution.value = "独立执行稿"; execution.fire("input"); h.byText("‹ 返回").click(); const body = h.byLabel("想法内容"); body.value = "更新想法正文"; body.fire("input"); h.byText("保存修改").click(); await flush(); h.byText("执行稿").click(); assert.equal(h.byLabel("执行稿").value, "独立执行稿"); });
await test("an image alone can be saved without a Chat send and has actual attachment ids", async () => { const h = harness(); h.panel.setActive(true); await flush(); const image = new Blob(["fixture"], { type: "image/png" }); image.name = "example.png"; const input = h.byLabel("选择图片文件"); input.files = [image]; input.fire("change"); await flush(); assert.equal(h.byText("只保存").disabled, false, h.root.textContent); h.byText("只保存").click(); await flush(); assert.equal(h.uploads.length, 1); assert.equal(h.uploads[0].recordId, "record-a"); const saved = h.calls.find(item => item.action === "mobile/dialogue/save").payload; assert.equal(saved.text, ""); assert.deepEqual(saved.attachmentIds, ["attachment-0"]); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); });
await test("an unuploaded A image is preserved but never uploaded into B after clear", async () => { const h = harness(); h.panel.setActive(true); await flush(); const image = new Blob(["A"], { type: "image/png" }); image.name = "original-a.png"; const input = h.byLabel("选择图片文件"); input.files = [image]; input.fire("change"); await flush(); h.byText("清空当前讨论").click(); await flush(); const draft = h.byLabel("提问或保存想法"); draft.value = "B 的文字"; draft.fire("input"); h.byText("只保存").click(); await flush(); assert.equal(h.uploads.length, 0); const write = h.calls.find(item => item.action === "mobile/dialogue/save").payload; assert.equal(write.sessionId, "session-b"); assert.deepEqual(write.attachmentIds, []); assert.equal([...h.files.values()].some(item => item.fileOwner === "session-a" && item.files.length === 1), true); });
await test("image quota failure retains the live draft and blocks unsafe automatic reload", async () => { const h = harness(); h.panel.setActive(true); await flush(); h.quota(true); const image = new Blob(["preserve"], { type: "image/png" }); image.name = "unsaved.png"; const input = h.byLabel("选择图片文件"); input.files = [image]; input.fire("change"); await flush(); assert.match(h.root.textContent, /图片存储空间不足/); assert.equal(Boolean(h.panel.hasDraft()), true); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false); h.byText("只保存").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/save").length, 0); assert.equal(h.uploads.length, 0); h.quota(false); h.byText("只保存").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/save").length, 1); });
await test("first unopened draft saves once and never comes back after clear or page reload", async () => { const storage = new Map(), h = harness({ storage, session: false }); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "裙子先保留双模式"; input.fire("input"); h.byText("只保存").click(); await flush(); assert.equal(h.calls.find(item => item.action === "mobile/dialogue/save").payload.text, "裙子先保留双模式"); assert.equal(input.value, ""); h.byText("清空当前讨论").click(); await flush(); assert.equal(h.current().id, "session-b"); await h.panel.refresh(); assert.equal(input.value, ""); const snapshot = JSON.parse([...storage.values()][0]); assert.equal(Object.hasOwn(snapshot.drafts, "unopened"), false); const restored = harness({ storage, resumed: h.current() }); restored.panel.setActive(true); await flush(); assert.equal(restored.byLabel("提问或保存想法").value, ""); await restored.panel.refresh(); assert.equal(restored.byLabel("提问或保存想法").value, ""); void restored.panel.showIdeas(); await flush(); assert.match(restored.byClass("dialogue-ideas-list").textContent, /裙子双模式/); });
await test("offline discussion uses the phone shell for global navigation and keeps the local idea list accessible", async () => {
  const h = harness({ offline: true }); await activate(h);
  assert.equal(h.byText("资料与更新"), undefined); assert.equal(h.byText("Projects / Recents"), undefined);
  await h.panel.showIdeas(); assert.equal(h.root.dataset.view, "ideas");
  h.byText("＋ 记想法").click(); assert.equal(h.root.dataset.view, "chat");
  assert.equal(h.runtime.document.activeElement, h.byLabel("提问或保存想法"));
  assert.equal(h.calls.some(item => item.action === "mobile/dialogue/send"), false);
});
await test("clear discussion is offered only on chat and still replaces the actual discussion on return", async () => { const h = harness(); h.panel.setActive(true); await flush(); const clear = h.byText("清空当前讨论"); assert.equal(clear.hidden, false); void h.panel.showIdeas(); await flush(); assert.equal(clear.hidden, true); await h.panel.openIdea("idea-1"); assert.equal(clear.hidden, true); h.byText("执行稿").click(); assert.equal(clear.hidden, true); h.byText("‹ 返回").click(); h.byText("‹ 返回").click(); await flush(); h.byText("‹ 返回").click(); await flush(); assert.equal(clear.hidden, false); clear.click(); await flush(); assert.equal(h.current().id, "session-b"); assert.equal(h.ideas.length, 1); });
await test("carry to computer reserves a tab inside the tap and freezes only the selected saved idea", async () => { const order = [], gate = deferred(), reservation = { popup: {} }, h = harness({ offline: true, options: { onHandoffReserve() { order.push("reserve"); return reservation; }, async onHandoff(value, idea) { assert.equal(value, reservation); order.push({ idea }); return gate.promise; } } }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("带到电脑").click(); assert.equal(order[0], "reserve"); assert.deepEqual(structuredClone(order[1].idea), { id: "idea-1", revision: 3, retryPending: false }); assert.equal(h.panel.canReload(), false); gate.resolve({ imported: { ideaId: "computer-idea" } }); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.match(h.root.textContent, /手机原副本保留/); });
await test("offline Codex handoff saves the actual edited execution draft before exporting without execution", async () => { const order = [], gate = deferred(), h = harness({ offline: true, options: { onHandoffReserve() { order.push("reserve"); return { popup: {} }; }, async onHandoff(_, idea) { order.push("handoff"); assert.equal(idea.revision, 4); assert.equal(h.ideas[0].executionDraft, "本轮准确执行要求"); } } }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("执行稿").click(); const editor = h.byLabel("执行稿"); editor.value = "本轮准确执行要求"; editor.fire("input"); h.hook(action => { if (action === "mobile/idea/update") { order.push("save"); return gate.promise; } }); h.byText("交给 Codex").click(); assert.deepEqual(order, ["reserve", "save"]); assert.equal(h.panel.canReload(), false); h.ideas[0].revision = 4; h.ideas[0].executionDraft = editor.value; gate.resolve({ idea: h.ideas[0] }); await flush(); assert.deepEqual(order, ["reserve", "save", "handoff"]); assert.equal(h.calls.filter(item => /dialogue\/(send|save)$/.test(item.action)).length, 0); });
await test("moving an idea selects an actual existing project or unclassified and preserves its content", async () => {
  const h = harness(), body = h.ideas[0].body, points = structuredClone(h.ideas[0].keyPoints); h.projects.push({ id: "project-real", name: "裙子项目" }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("移动到项目").click(); await flush(); const select = h.byLabel("移动到项目"); assert.deepEqual(select.children.map(item => item.value), ["", "unclassified", "project-real"]); select.value = "made-up-project"; select.fire("change"); assert.equal(h.byText("保存归类").disabled, true); select.value = "project-real"; select.fire("change"); h.byText("保存归类").click(); await flush(); const moved = h.calls.find(item => item.action === "mobile/idea/update").payload; assert.deepEqual(Object.keys(moved).sort(), ["expectedRevision", "id", "projectId", "requestId"]); assert.equal(moved.expectedRevision, 3); assert.equal(moved.projectId, "project-real"); assert.equal(h.ideas[0].body, body); assert.deepEqual(h.ideas[0].keyPoints, points); h.byText("移动到项目").click(); await flush(); const destination = h.byLabel("移动到项目"); destination.value = "unclassified"; destination.fire("change"); h.byText("保存归类").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").at(-1).payload.projectId, null); assert.equal(h.ideas.length, 1); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("split copies the precise saved Unicode selection and keeps the complete source", async () => {
  const h = harness(); h.ideas[0].body = "A😀裙子Z"; h.ideas[0].executionDraft = "独立执行范围"; const original = structuredClone(h.ideas[0]); await activate(h); await h.panel.openIdea("idea-1"); h.byText("拆分选中内容").click(); const editor = h.byLabel("选择拆分正文"); assert.equal(editor.readOnly, true); editor.selectionStart = 1; editor.selectionEnd = 5; editor.fire("select"); assert.equal(h.byClass("dialogue-management-preview").textContent, "😀裙子"); assert.equal(h.panel.canReload(), false); h.byLabel("拆分想法标题").value = "独立的裙子方案"; h.byLabel("拆分想法标题").fire("input"); h.byText("保存为独立想法").click(); await flush(); const split = h.calls.find(item => item.action === "mobile/idea/split").payload; assert.equal(split.start, 1); assert.equal(split.end, 4); assert.equal(split.expectedRevision, 3); assert.equal(Object.hasOwn(split, "attachmentIds"), false); assert.deepEqual(h.ideas[0], original); assert.equal(h.ideas[1].body, "😀裙子"); assert.deepEqual(h.ideas[1].keyPoints, []); assert.equal(h.ideas[1].executionDraft, ""); assert.equal(h.byLabel("想法标题").value, "独立的裙子方案"); assert.equal(h.calls.filter(item => /dialogue\/send|dispatch|execute/.test(item.action)).length, 0);
});
await test("a surrogate-pair boundary or an unsaved body cannot be used to split", async () => {
  const h = harness(); h.ideas[0].body = "A😀Z"; await activate(h); await h.panel.openIdea("idea-1"); h.byText("拆分选中内容").click(); const editor = h.byLabel("选择拆分正文"); editor.selectionStart = 2; editor.selectionEnd = 3; h.byText("使用选中内容").click(); assert.equal(h.byText("保存为独立想法").disabled, true); assert.match(h.root.textContent, /完整字符中间/); h.byText("取消").click(); const body = h.byLabel("想法内容"); body.value = "未保存的修改"; body.fire("input"); h.byText("拆分选中内容").click(); assert.equal(h.byClass("dialogue-management").hidden, true); assert.match(h.root.textContent, /先保存当前修改/); assert.equal(h.calls.filter(item => item.action === "mobile/idea/split").length, 0);
});
await test("merge uses two explicit saved revisions and creates a third idea without changing either source", async () => {
  const h = harness(); h.ideas[0].executionDraft = "A的范围"; h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", revision: 7, title: "手动配合", body: "B的补充", executionDraft: "B的范围", archived: true, keyPoints: [{ id: "b1", text: "待确认建议", kind: "suggestion" }, { id: "b2", text: "待确认建议", kind: "decision" }] }); const originals = structuredClone(h.ideas); await activate(h); await h.panel.openIdea("idea-1"); h.byText("合并另一条想法").click(); await flush(); const select = h.byLabel("选择合并想法"); assert.deepEqual(select.children.map(item => item.value), ["", "idea-2"]); assert.equal(h.byText("保存合并想法").disabled, true); select.value = "idea-2"; select.fire("change"); await flush(); assert.match(h.byClass("dialogue-management-preview").textContent, /A的范围\n\nB的范围/); h.byLabel("合并想法标题").value = "双模式整理"; h.byLabel("合并想法标题").fire("input"); h.byText("保存合并想法").click(); await flush(); const merged = h.calls.find(item => item.action === "mobile/idea/merge").payload; assert.equal(merged.firstId, "idea-1"); assert.equal(merged.firstRevision, 3); assert.equal(merged.secondId, "idea-2"); assert.equal(merged.secondRevision, 7); assert.equal(Object.hasOwn(merged, "attachmentIds"), false); assert.deepEqual(h.ideas.slice(0, 2), originals); assert.equal(h.ideas.length, 3); assert.equal(h.ideas[2].executionDraft, "A的范围\n\nB的范围"); assert.deepEqual(h.ideas[2].keyPoints.map(item => item.kind), ["suggestion", "decision"]); assert.equal(h.byLabel("想法标题").value, "双模式整理");
});
await test("a late merge source response cannot populate another idea", async () => {
  const h = harness(), gate = deferred(); h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", title: "另一个想法", revision: 6 }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("合并另一条想法").click(); await flush(); h.hook(action => action === "mobile/idea?id=idea-2" ? gate.promise : undefined); const select = h.byLabel("选择合并想法"); select.value = "idea-2"; select.fire("change"); h.hook(null); await h.panel.openIdea("idea-2"); gate.resolve({ idea: h.ideas[1] }); await flush(); assert.equal(h.byLabel("想法标题").value, "另一个想法"); assert.equal(h.byClass("dialogue-management").hidden, true); assert.equal(h.calls.filter(item => item.action === "mobile/idea/merge").length, 0);
});
await test("unknown split outcome survives reload and retries the frozen request after source edits", async () => {
  const storage = new Map(), h = harness({ storage }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("拆分选中内容").click(); const editor = h.byLabel("选择拆分正文"); editor.selectionStart = 0; editor.selectionEnd = 2; editor.fire("select"); h.hook(action => { if (action === "mobile/idea/split") throw new TypeError("receipt lost"); }); h.byText("保存为独立想法").click(); await flush(); const frozen = h.calls.find(item => item.action === "mobile/idea/split").payload; assert.ok(JSON.parse([...storage.values()][0]).pending.management); const restored = harness({ storage }); restored.ideas[0].revision = 9; restored.ideas[0].body = "当前新版正文"; restored.ideas.push({ ...structuredClone(restored.ideas[0]), id: "actual-split", title: frozen.title, body: "物理", revision: 1 }); restored.hook((action, payload) => { if (action === "mobile/idea/split") { assert.deepEqual(structuredClone(payload), frozen); return { idea: restored.ideas[1], detail: null, duplicate: true, revision: 22 }; } }); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byText("重试上次整理").hidden, false); restored.byText("重试上次整理").click(); assert.match(restored.byClass("dialogue-management-preview").textContent, /物理/); restored.byText("重试原请求").click(); await flush(); assert.equal(restored.byLabel("想法内容").value, "物理"); assert.equal(restored.ideas[0].body, "当前新版正文"); assert.equal(JSON.parse([...storage.values()][0]).pending, null); assert.equal(restored.calls.filter(item => item.action === "mobile/idea/split").length, 1);
});
await test("known management conflict permits re-selection while an ambiguous receipt keeps its request", async () => {
  const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byText("拆分选中内容").click(); let editor = h.byLabel("选择拆分正文"); editor.selectionStart = 0; editor.selectionEnd = 2; editor.fire("select"); h.hook(action => { if (action === "mobile/idea/split") throw Object.assign(new Error("版本已改变"), { status: 409, code: "revision_conflict" }); }); h.byText("保存为独立想法").click(); await flush(); assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.match(h.root.textContent, /版本已改变/); h.hook(action => action === "mobile/idea/split" ? { idea: h.ideas[0] } : undefined); h.byText("保存为独立想法").click(); await flush(); const pending = JSON.parse([...h.storage.values()][0]).pending; assert.ok(pending.management); assert.match(h.root.textContent, /待核对/); h.byText("合并另一条想法").click(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/merge").length, 0); assert.equal(JSON.parse([...h.storage.values()][0]).pending.payload.requestId, pending.payload.requestId);
});
await test("continuing a saved idea offers only its eligible images and never selects them automatically", async () => {
  const h = harness(); h.savedImage("idea-1", "saved-a", "原图A.png"); h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", attachmentIds: [] }); h.savedImage("idea-2", "saved-b", "其它图B.png"); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); assert.equal(h.current().ideaId, "idea-1"); assert.deepEqual(h.current().eligibleAttachmentIds, ["saved-a"]); assert.deepEqual(h.current().draft.attachmentIds, []); assert.equal(h.byLabel("本次引用 原图A.png").checked, false); assert.equal(h.byLabel("本次引用 其它图B.png"), undefined); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/draft").length, 0); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(h.uploads.length, 0);
});
await test("explicit saved image selection and removal persist only the current draft", async () => {
  const h = harness(); h.savedImage("idea-1", "saved-a", "原图A.png"); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); const firstRevision = h.current().revision, choice = h.byLabel("本次引用 原图A.png"); choice.checked = true; choice.fire("change"); await flush(); assert.deepEqual(h.current().draft.attachmentIds, ["saved-a"]); let writes = h.calls.filter(item => item.action === "mobile/dialogue/draft"); assert.equal(writes.length, 1); assert.equal(writes[0].payload.expectedRevision, firstRevision); assert.equal(h.byLabel("本次引用 原图A.png").checked, true); const remove = h.byLabel("本次引用 原图A.png"); remove.checked = false; remove.fire("change"); await flush(); writes = h.calls.filter(item => item.action === "mobile/dialogue/draft"); assert.equal(writes.length, 2); assert.equal(writes[1].payload.expectedRevision, firstRevision + 1); assert.deepEqual(h.current().draft.attachmentIds, []); assert.equal(h.byLabel("本次引用 原图A.png").checked, false); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(h.uploads.length, 0);
});
await test("saved-image-only Chat stays disabled until explicit selection and sends its exact source once", async () => {
  const h = harness(); h.savedImage("idea-1", "saved-original", "明确原图.png");
  await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush();
  const sourceSession = h.current().id, sourceRecord = h.current().recordId;
  assert.equal(h.byText("发送 ↑").disabled, true);
  h.byText("发送 ↑").click(); await flush();
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  const choice = h.byLabel("本次引用 明确原图.png"); choice.checked = true; choice.fire("change"); await flush();
  assert.equal(h.byLabel("提问或保存想法").value, ""); assert.equal(h.byText("发送 ↑").disabled, false);
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  const tier = h.byLabel("回答档位"); tier.value = "fast"; tier.fire("change"); await flush();
  const revision = h.current().revision;
  h.byText("发送 ↑").click(); h.byText("发送 ↑").click(); await flush();
  const sends = h.calls.filter(item => item.action === "mobile/dialogue/send"); assert.equal(sends.length, 1);
  assert.equal(sends[0].payload.text, ""); assert.deepEqual(sends[0].payload.attachmentIds, ["saved-original"]);
  assert.equal(sends[0].payload.requestedProfile, "fast"); assert.equal(sends[0].payload.sessionId, sourceSession);
  assert.equal(sends[0].payload.clientId, h.current().clientId); assert.equal(sends[0].payload.expectedRevision, revision);
  assert.equal(h.current().recordId, sourceRecord); assert.equal(h.uploads.length, 0);
  assert.deepEqual(h.current().draft.attachmentIds, []); assert.equal(h.byText("发送 ↑").disabled, true);
  const round = h.byClass("dialogue-message"), images = round.children.find(item => item.className === "dialogue-attachment-grid");
  assert.equal(images.children.length, 1); assert.equal(images.children[0].alt, "明确原图.png");
  assert.equal(images.children[0].src, "http://fixture.test/images/saved-original");
  assert.match(h.root.textContent, /自动转发尚未接通/); assert.doesNotMatch(h.root.textContent, /回答已完成/);
});
await test("message thumbnails use only exact same-record attachment ids and same-origin URLs", async () => {
  const h = harness(); h.uploadedImage("known", "本轮原图.png"); h.uploadedImage("foreign", "外部来源.png");
  h.message({ id: "confirmed-image-round", role: "user", text: "", attachmentIds: ["known", "missing", "foreign"] });
  h.hook(action => { if (!action.startsWith("mobile/dialogue?")) return; const value = h.value();
    value.detail.attachments.find(item => item.id === "foreign").url = "https://unrelated.example/private.png"; return value; });
  h.panel.setActive(true); await flush();
  const round = h.byClass("dialogue-message"), images = round.children.find(item => item.className === "dialogue-attachment-grid");
  assert.equal(images.children.length, 1); assert.equal(images.children[0].alt, "本轮原图.png");
  assert.equal(images.children[0].src, "http://fixture.test/images/known");
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(h.uploads.length, 0);
});
await test("removing the only selected original disables empty Chat without uploading or sending", async () => {
  const h = harness(); h.savedImage("idea-1", "saved-original", "可取消原图.png");
  await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush();
  let choice = h.byLabel("本次引用 可取消原图.png"); choice.checked = true; choice.fire("change"); await flush();
  assert.equal(h.byText("发送 ↑").disabled, false);
  choice = h.byLabel("本次引用 可取消原图.png"); choice.checked = false; choice.fire("change"); await flush();
  assert.equal(h.byText("发送 ↑").disabled, true); h.byText("发送 ↑").click(); await flush();
  assert.deepEqual(h.current().draft.attachmentIds, []); assert.equal(h.uploads.length, 0);
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("local-image-only Chat uploads then freezes the same session draft before one confirmed send", async () => {
  const h = harness(); h.panel.setActive(true); await flush();
  const image = new Blob(["only-selected-local-image"], { type: "image/png" }); image.name = "手机原图.png";
  const source = structuredClone(h.current()), input = h.byLabel("选择图片文件");
  input.files = [image]; input.fire("change"); await flush();
  assert.equal(h.byText("发送 ↑").disabled, false); assert.equal(h.uploads.length, 0);
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  h.byText("发送 ↑").click(); h.byText("发送 ↑").click(); await flush();
  assert.equal(h.uploads.length, 1); const uploaded = h.uploads[0];
  assert.equal(uploaded.recordId, source.recordId); assert.equal(uploaded.sessionId, source.id); assert.equal(uploaded.count, 1);
  assert.equal(uploaded.request.scope.clientId, source.clientId); assert.equal(uploaded.request.scope.expectedRevision, source.revision);
  const draft = h.calls.find(item => item.action === "mobile/dialogue/draft").payload;
  const sends = h.calls.filter(item => item.action === "mobile/dialogue/send"); assert.equal(sends.length, 1);
  assert.equal(draft.sessionId, source.id); assert.equal(draft.expectedRevision, source.revision + 1);
  assert.deepEqual(draft.attachmentIds, ["attachment-0"]); assert.equal(draft.text, "");
  assert.equal(sends[0].payload.sessionId, source.id); assert.equal(sends[0].payload.text, "");
  assert.deepEqual(sends[0].payload.attachmentIds, draft.attachmentIds); assert.equal(sends[0].payload.expectedRevision, source.revision + 2);
  assert.equal(sends[0].payload.requestedProfile, source.requestedProfile); assert.equal(h.current().recordId, source.recordId);
  const savedOriginal = h.value().eligibleAttachments.find(item => item.id === "attachment-0");
  assert.equal(savedOriginal.name, image.name); assert.equal(savedOriginal.size, image.size); assert.equal(savedOriginal.mimeType, image.type);
  assert.equal([...h.files.values()].some(row => row.files?.includes(image)), false);
});
await test("unknown image-send receipt preserves frozen ids nonce and later draft file without automatic resend", async () => {
  const h = harness(); h.panel.setActive(true); await flush();
  const first = new Blob(["confirmed-image-A"], { type: "image/png" }); first.name = "A原图.png";
  let fileInput = h.byLabel("选择图片文件"); fileInput.files = [first]; fileInput.fire("change"); await flush();
  h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("image-send receipt unavailable"); });
  h.byText("发送 ↑").click(); await flush();
  const frozen = JSON.parse([...h.storage.values()][0]).pending;
  assert.equal(frozen.action, "mobile/dialogue/send"); assert.equal(frozen.payload.text, "");
  assert.deepEqual(frozen.payload.attachmentIds, ["attachment-0"]); assert.equal(h.uploads.length, 1);
  const input = h.byLabel("提问或保存想法"); input.value = "B：稍后另发的草稿"; input.fire("input");
  const later = new Blob(["retained-image-B"], { type: "image/png" }); later.name = "B原图.png";
  fileInput = h.byLabel("选择图片文件"); fileInput.files = [later]; fileInput.fire("change"); await flush();
  assert.equal([...h.files.values()].find(row => row.files?.length).files[0], later);
  await h.panel.refresh(); await flush(); h.events.get("pagehide")();
  const restored = harness({ storage: h.storage, resumed: h.current(), fileRows: h.files });
  restored.panel.setActive(true); await flush();
  assert.deepEqual(JSON.parse([...restored.storage.values()][0]).pending, frozen);
  assert.equal(restored.byLabel("提问或保存想法").value, "B：稍后另发的草稿");
  assert.equal([...restored.files.values()].find(row => row.files?.length).files[0], later);
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1);
  assert.equal(restored.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  restored.byText("发送 ↑").click(); await flush();
  assert.deepEqual(JSON.parse([...restored.storage.values()][0]).pending, frozen);
  assert.equal(restored.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(restored.uploads.length, 0);
  assert.equal([...restored.files.values()].find(row => row.files?.length).files[0], later);
});
await test("three selected originals plus one scoped upload keep all four ids and advance the actual revision", async () => {
  const h = harness(); for (let n = 1; n <= 3; n++) h.savedImage("idea-1", `saved-${n}`, `原图${n}.png`); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); for (let n = 1; n <= 3; n++) { const choice = h.byLabel(`本次引用 原图${n}.png`); choice.checked = true; choice.fire("change"); await flush(); } const image = new Blob(["new-image"], { type: "image/png" }); image.name = "新图.png"; const input = h.byLabel("选择图片文件"); input.files = [image]; input.fire("change"); await flush(); const beforeUpload = h.current().revision; assert.equal(beforeUpload, 4); h.byText("只保存").click(); await flush(); assert.equal(h.uploads.length, 1); const upload = h.uploads[0]; assert.equal(upload.request.route, "mobile/dialogue/upload"); assert.equal(upload.request.scope.sessionId, upload.sessionId); assert.equal(upload.request.scope.expectedRevision, beforeUpload); const afterUploadDraft = h.calls.filter(item => item.action === "mobile/dialogue/draft").at(-1).payload; assert.equal(afterUploadDraft.expectedRevision, beforeUpload + 1); assert.deepEqual(afterUploadDraft.attachmentIds, ["saved-1", "saved-2", "saved-3", "attachment-0"]); const saved = h.calls.find(item => item.action === "mobile/dialogue/save").payload; assert.equal(saved.expectedRevision, beforeUpload + 2); assert.deepEqual(saved.attachmentIds, afterUploadDraft.attachmentIds); assert.equal(saved.attachmentIds.length, 4); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("a fifth combined image is rejected visibly without dropping any selected original", async () => {
  const h = harness(); for (let n = 1; n <= 4; n++) h.savedImage("idea-1", `saved-${n}`, `原图${n}.png`); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); for (let n = 1; n <= 4; n++) { const choice = h.byLabel(`本次引用 原图${n}.png`); choice.checked = true; choice.fire("change"); await flush(); } const before = h.calls.length, image = new Blob(["fifth"], { type: "image/png" }); image.name = "第五张.png"; const input = h.byLabel("选择图片文件"); input.files = [image]; input.fire("change"); await flush(); assert.match(h.root.textContent, /最多.*4.*图片/); assert.deepEqual(h.current().draft.attachmentIds, ["saved-1", "saved-2", "saved-3", "saved-4"]); assert.equal(h.calls.length, before); assert.equal(h.uploads.length, 0); assert.equal([...h.files.values()].some(item => item.files?.length), false);
});
await test("selecting a fifth saved image after four actual local files preserves every live file", async () => {
  const h = harness(); h.savedImage("idea-1", "saved-a", "原图A.png"); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); const incoming = Array.from({ length: 4 }, (_, index) => { const image = new Blob([`new-${index}`], { type: "image/png" }); image.name = `新图${index}.png`; return image; }), input = h.byLabel("选择图片文件"); input.files = incoming; input.fire("change"); await flush(); const before = h.calls.length, choice = h.byLabel("本次引用 原图A.png"); choice.checked = true; choice.fire("change"); await flush(); assert.match(h.root.textContent, /最多.*4.*图片/); assert.deepEqual(h.current().draft.attachmentIds, []); assert.equal(h.byLabel("本次引用 原图A.png").checked, false); assert.equal([...h.files.values()].find(item => item.files?.length)?.files.length, 4); assert.equal(h.calls.length, before); assert.equal(h.uploads.length, 0);
});
await test("visible per-image removal preserves composing text other files and original selection across recovery", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); h.uploadedImage("keep-original", "保留原图.png"); h.current().draft.attachmentIds = ["keep-original"]; await h.panel.refresh();
  const first = new Blob(["local-A"], { type: "image/png" }); first.name = "本机A.png";
  const second = new Blob(["local-B"], { type: "image/png" }); second.name = "本机B.png";
  const picker = h.byLabel("选择图片文件"); picker.files = [first, second]; picker.fire("change"); await flush();
  const baseKey = [...h.files.keys()][0], sessionId = h.current().id;
  h.files.set(`${baseKey}:${sessionId}`, { ...h.files.get(baseKey), files: [first, second] });
  const input = h.byLabel("提问或保存想法"); input.fire("compositionstart"); input.value = "语音听写和中文输入仍保留"; input.fire("input");
  const remove = h.byLabel("移除本次图片 本机A.png"); assert.ok(remove); assert.equal(remove.hidden, false); assert.equal(remove.type, "button"); assert.equal(remove.textContent, "×"); remove.click(); await flush();
  assert.equal(input.value, "语音听写和中文输入仍保留"); assert.equal(h.byText("发送 ↑").disabled, true); assert.deepEqual(h.current().draft.attachmentIds, ["keep-original"]);
  assert.equal(h.files.get(baseKey).files.length, 1); assert.equal(h.files.get(baseKey).files[0], second); assert.equal(h.files.get(`${baseKey}:${sessionId}`).files[0], second);
  h.byLabel("移除本次图片 本机B.png").click(); await flush(); assert.equal(h.files.get(baseKey).files.length, 0); assert.equal(h.files.get(`${baseKey}:${sessionId}`).files.length, 0);
  const restored = harness({ storage: h.storage, resumed: h.current(), fileRows: h.files }); restored.uploadedImage("keep-original", "保留原图.png"); restored.panel.setActive(true); await flush();
  assert.equal(restored.byLabel("提问或保存想法").value, input.value); assert.equal(restored.byLabel("移除本次图片 本机A.png"), undefined); assert.equal(restored.byLabel("移除本次图片 本机B.png"), undefined); assert.ok(restored.byLabel("移除本次图片 保留原图.png"));
  assert.equal(h.uploads.length, 0); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("removing a selected saved picture updates only this draft and keeps originals available to select again", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); h.savedImage("idea-1", "saved-a", "原图A.png"); h.savedImage("idea-1", "saved-b", "原图B.png"); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush();
  for (const name of ["原图A.png", "原图B.png"]) { const choice = h.byLabel(`本次引用 ${name}`); choice.checked = true; choice.fire("change"); await flush(); }
  h.uploadedImage("uploaded-c", "已上传C.png"); await h.panel.refresh(); const uploadedChoice = h.byLabel("本次引用 已上传C.png"); uploadedChoice.checked = true; uploadedChoice.fire("change"); await flush();
  const original = structuredClone(h.ideas[0]), input = h.byLabel("提问或保存想法"); input.value = "只取消第一张，正文不变"; input.fire("input");
  h.byLabel("移除本次图片 原图A.png").click(); await flush();
  const payload = h.calls.filter(item => item.action === "mobile/dialogue/draft").at(-1).payload;
  assert.equal(payload.sessionId, h.current().id); assert.equal(payload.text, input.value); assert.deepEqual(payload.attachmentIds, ["saved-b", "uploaded-c"]); assert.equal(h.byLabel("本次引用 原图A.png").checked, false); assert.equal(h.byClass("dialogue-saved-image-choice").dataset.selected, "false");
  assert.deepEqual(h.ideas[0], original); assert.equal(h.value().eligibleAttachments.length, 3); assert.ok(h.byLabel("移除本次图片 原图B.png")); assert.ok(h.byLabel("移除本次图片 已上传C.png"));
  const chooseAgain = h.byLabel("本次引用 原图A.png"); chooseAgain.checked = true; chooseAgain.fire("change"); await flush(); assert.ok(h.byLabel("移除本次图片 原图A.png"));
  assert.equal(h.uploads.length, 0); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send" || item.action.includes("delete")).length, 0);
});
await test("old picture removal buttons cannot remove the same selected original from a newer discussion", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); h.uploadedImage("shared", "共享原图.png"); h.current().draft.attachmentIds = ["shared"]; await h.panel.refresh();
  const image = new Blob(["local-owned-A"], { type: "image/png" }); image.name = "A本机图.png"; const picker = h.byLabel("选择图片文件"); picker.files = [image]; picker.fire("change"); await flush();
  const oldSaved = h.byLabel("移除本次图片 共享原图.png"), oldLocal = h.byLabel("移除本次图片 A本机图.png");
  h.switchSession({ ...h.current(), id: "session-new", recordId: "record-new", uploadedAttachmentIds: ["shared"], draft: { text: "B独立正文", attachmentIds: ["shared"] }, revision: 1 }); h.panel.clear(); h.panel.setActive(true); await flush();
  const before = h.calls.length; oldSaved.click(); oldLocal.click(); await flush(); assert.equal(h.calls.length, before); assert.deepEqual(h.current().draft.attachmentIds, ["shared"]); assert.equal(h.current().draft.text, "B独立正文"); assert.ok(h.byLabel("移除本次图片 共享原图.png")); assert.equal(h.byLabel("移除本次图片 A本机图.png"), undefined);
});
await test("an unknown frozen send disables saved and local image removal without changing its original request", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); h.uploadedImage("selected", "已选原图.png"); h.current().draft.attachmentIds = ["selected"]; await h.panel.refresh();
  h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("lost confirmed receipt"); }); h.byText("发送 ↑").click(); await flush();
  const frozen = JSON.parse([...h.storage.values()][0]).pending, local = new Blob(["later-local"], { type: "image/png" }); local.name = "后续草稿.png";
  const picker = h.byLabel("选择图片文件"); picker.files = [local]; picker.fire("change"); await flush();
  const savedRemove = h.byLabel("移除本次图片 已选原图.png"), localRemove = h.byLabel("移除本次图片 后续草稿.png"); assert.equal(savedRemove.disabled, true); assert.equal(localRemove.disabled, true); assert.equal(h.byLabel("本次引用 已选原图.png").disabled, true);
  const before = h.calls.length; savedRemove.click(); localRemove.click(); await flush(); assert.equal(h.calls.length, before); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, frozen); assert.equal([...h.files.values()].find(row => row.files?.length).files[0], local);
});
await test("an uncertain upload keeps its frozen files and selected originals uneditable until reviewed", async () => {
  const h = harness({ options: { async uploadAttachments() { throw new TypeError("upload receipt unknown"); } } }); h.panel.setActive(true); await flush(); h.uploadedImage("original", "保留原图.png"); h.current().draft.attachmentIds = ["original"]; await h.panel.refresh();
  const image = new Blob(["frozen-upload"], { type: "image/png" }); image.name = "上传待核对.png"; const picker = h.byLabel("选择图片文件"); picker.files = [image]; picker.fire("change"); await flush(); h.byText("只保存").click(); await flush();
  const row = [...h.files.values()].find(item => item.uploadRequest), nonce = structuredClone(row.uploadRequest), before = h.calls.length;
  assert.equal(h.byLabel("移除本次图片 上传待核对.png").disabled, true); assert.equal(h.byLabel("移除本次图片 保留原图.png").disabled, true); assert.equal(h.byLabel("本次引用 保留原图.png").disabled, true);
  h.byLabel("移除本次图片 上传待核对.png").click(); h.byLabel("移除本次图片 保留原图.png").click(); h.byText("清空当前讨论").click(); await flush(); assert.equal(h.calls.length, before); assert.equal(row.files[0], image); assert.deepEqual(structuredClone(row.uploadRequest), nonce); assert.deepEqual(h.current().draft.attachmentIds, ["original"]);
});
await test("a failed durable picture removal keeps every actual file and allows a later explicit retry", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const image = new Blob(["preserve-on-failure"], { type: "image/png" }); image.name = "不能丢失.png"; const picker = h.byLabel("选择图片文件"); picker.files = [image]; picker.fire("change"); await flush();
  const input = h.byLabel("提问或保存想法"); input.value = "保留文字"; input.fire("input"); h.quota(true); const before = h.calls.length; h.byLabel("移除本次图片 不能丢失.png").click(); await flush();
  assert.match(h.root.textContent, /图片存储空间不足/); assert.equal(h.calls.length, before); assert.equal(input.value, "保留文字"); assert.equal([...h.files.values()].find(row => row.files?.length).files[0], image); assert.ok(h.byLabel("移除本次图片 不能丢失.png"));
  h.quota(false); h.byLabel("移除本次图片 不能丢失.png").click(); await flush(); assert.equal([...h.files.values()].some(row => row.files?.length), false); assert.equal(input.value, "保留文字"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(h.uploads.length, 0);
});
await test("visiting related ideas syncs the draft without sending or creating another discussion", async () => {
  const h = harness(); await activate(h); const input = h.byLabel("提问或保存想法"); input.value = "看过关联想法以后继续写"; input.fire("input"); const original = structuredClone(h.current());
  h.byClass("dialogue-sidebar-toggle").click(); h.byText("关联想法").click(); await flush();
  assert.equal(h.root.dataset.view, "ideas"); assert.equal(h.current().id, original.id); assert.equal(input.value, "看过关联想法以后继续写"); assert.equal(h.current().draft.text, input.value); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send" || item.action === "mobile/dialogue/open").length, 0);
});
await test("an old upload nonce without dialogue scope preserves its files and is never resent", async () => {
  const storage = new Map(), warm = harness({ storage }); warm.panel.setActive(true); await flush(); const image = new Blob(["legacy-image"], { type: "image/png" }); image.name = "旧上传原图.png"; warm.byLabel("选择图片文件").files = [image]; warm.byLabel("选择图片文件").fire("change"); await flush(); const [key, row] = [...warm.files.entries()][0], legacy = { requestId: randomUUID(), recordId: warm.current().recordId }; warm.files.set(key, { ...row, uploadRequest: legacy }); const restored = harness({ storage, resumed: warm.current(), fileRows: warm.files }); restored.panel.setActive(true); await flush(); restored.byText("只保存").click(); await flush(); assert.match(restored.root.textContent, /旧图片上传结果尚需核对/); assert.equal(restored.uploads.length, 0); assert.equal(restored.calls.filter(item => /dialogue\/(draft|save|upload)$/.test(item.action)).length, 0); assert.equal(restored.files.get(key).files.length, 1); assert.deepEqual(restored.files.get(key).uploadRequest, legacy); assert.equal(restored.byLabel("添加图片").disabled, true);
});
await test("a delayed A image draft receipt cannot apply its selection to a newer B discussion", async () => {
  const h = harness(), gate = deferred(); h.savedImage("idea-1", "saved-a", "原图A.png"); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); const first = structuredClone(h.current()); let aReceipt; h.hook((action, payload) => { if (action === "mobile/dialogue/draft") { assert.equal(payload.sessionId, first.id); aReceipt = h.value(); aReceipt.session.revision++; aReceipt.session.draft.attachmentIds = ["saved-a"]; return gate.promise; } }); const choice = h.byLabel("本次引用 原图A.png"); choice.checked = true; choice.fire("change"); await flush(); const b = { ...first, id: "session-later-b", recordId: "record-b", ideaId: null, ideaRevision: null, eligibleAttachmentIds: [], uploadedAttachmentIds: [], revision: 1, draft: { text: "B独立草稿", attachmentIds: [] } }; h.switchSession(b); h.panel.clear(); h.panel.setActive(true); await flush(); const bInput = h.byLabel("提问或保存想法"); bInput.value = "B独立草稿"; bInput.fire("input"); gate.resolve(aReceipt); await flush(); assert.equal(h.current().id, b.id); assert.deepEqual(h.current().draft.attachmentIds, []); assert.equal(h.byClass("dialogue-saved-image-picker").hidden, true); assert.equal(h.byLabel("提问或保存想法").value, "B独立草稿"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/draft" && item.payload.sessionId === b.id).length, 0); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("an old A checkbox cannot select an identically eligible image in a later B session", async () => {
  const h = harness(); h.savedImage("idea-1", "shared-original", "共享原图.png"); h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", title: "B的独立想法", revision: 7 }); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); const oldChoice = h.byLabel("本次引用 共享原图.png"), aSession = h.current().id; await h.panel.openIdea("idea-2"); h.byText("继续讨论").click(); await flush(); const bSession = h.current().id, before = h.calls.filter(item => item.action === "mobile/dialogue/draft").length; assert.notEqual(aSession, bSession); assert.deepEqual(h.current().eligibleAttachmentIds, ["shared-original"]); oldChoice.checked = true; oldChoice.fire("change"); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/draft").length, before); assert.deepEqual(h.current().draft.attachmentIds, []); assert.equal(h.byLabel("本次引用 共享原图.png").checked, false); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("saving A while the first session opens keeps B for the next draft", async () => {
  const h = harness({ session: false }), gate = deferred(); h.panel.setActive(true); await flush(); let opening; h.hook((action, payload) => { if (action === "mobile/dialogue/open") { opening = structuredClone(payload); return gate.promise; } }); const input = h.byLabel("提问或保存想法"); input.value = "A：本次保存"; input.fire("input"); h.byText("只保存").click(); await flush(); assert.ok(opening); input.value = "B：留给下次"; input.fire("input"); h.switchSession({ id: "session-opened", clientId: opening.clientId, recordId: "record-opened", revision: 1, ideaId: null, eligibleAttachmentIds: [], uploadedAttachmentIds: [], draft: { text: "", attachmentIds: [] }, requestedProfile: "high", isCurrent: true }); gate.resolve(h.value()); await flush(); const saved = h.calls.find(item => item.action === "mobile/dialogue/save").payload; assert.equal(saved.text, "A：本次保存"); assert.equal(input.value, "B：留给下次"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); const stored = JSON.parse([...h.storage.values()][0]); assert.equal(stored.drafts[h.current().id].text, "B：留给下次");
});
await test("the first-session send freezes A before waiting and leaves later B unsent", async () => {
  const h = harness({ session: false }), gate = deferred(); h.panel.setActive(true); await flush(); let opening; h.hook((action, payload) => { if (action === "mobile/dialogue/open") { opening = structuredClone(payload); return gate.promise; } }); const input = h.byLabel("提问或保存想法"); input.value = "A：本次提问"; input.fire("input"); h.byText("发送 ↑").click(); await flush(); assert.ok(opening); input.value = "B：下个问题"; input.fire("input"); h.switchSession({ id: "session-opened", clientId: opening.clientId, recordId: "record-opened", revision: 1, ideaId: null, eligibleAttachmentIds: [], uploadedAttachmentIds: [], draft: { text: "", attachmentIds: [] }, requestedProfile: "high", isCurrent: true }); gate.resolve(h.value()); await flush(); const sent = h.calls.find(item => item.action === "mobile/dialogue/send").payload; assert.equal(sent.text, "A：本次提问"); assert.equal(input.value, "B：下个问题"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1); const stored = JSON.parse([...h.storage.values()][0]); assert.equal(stored.drafts[h.current().id].text, "B：下个问题");
});
await test("saving A waits for the previous draft revision without consuming newly typed B", async () => {
  const h = harness(), gate = deferred(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "A：已在同步"; input.fire("input"); h.hook(action => action === "mobile/dialogue/draft" ? gate.promise : undefined); for (const callback of [...h.timers.values()]) callback(); await flush(); h.byText("只保存").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/save").length, 0); input.value = "B：同步期间新增"; input.fire("input"); h.current().revision++; h.current().draft.text = "A：已在同步"; const reply = h.value(); h.hook(null); gate.resolve(reply); await flush(); const saved = h.calls.find(item => item.action === "mobile/dialogue/save").payload; assert.equal(saved.text, "A：已在同步"); assert.equal(saved.expectedRevision, 2); assert.equal(input.value, "B：同步期间新增"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("saving A during scoped image upload freezes text and retains later B after the receipt", async () => {
  const gate = deferred(); let upload; const h = harness({ options: { async uploadAttachments(items, expected, request) { upload = { items, expected: structuredClone(expected), request: structuredClone(request) }; return gate.promise; } } }); h.panel.setActive(true); await flush(); const image = new Blob(["image-A"], { type: "image/png" }); image.name = "A原图.png"; h.byLabel("选择图片文件").files = [image]; h.byLabel("选择图片文件").fire("change"); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "A：附图保存"; input.fire("input"); h.byText("只保存").click(); await flush(); assert.ok(upload); input.value = "B：图片等待时的新草稿"; input.fire("input"); h.uploadedImage("uploaded-a", image.name, image.size); h.current().revision++; gate.resolve({ ...h.value(), uploadedAttachmentIds: ["uploaded-a"] }); await flush(); const saved = h.calls.find(item => item.action === "mobile/dialogue/save").payload; assert.equal(saved.text, "A：附图保存"); assert.deepEqual(saved.attachmentIds, ["uploaded-a"]); assert.equal(saved.expectedRevision, upload.expected.revision + 2); assert.equal(input.value, "B：图片等待时的新草稿"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("selected original image sizes count toward 24 MB and a new file is limited to 8 MB", async () => {
  const limit = 8 * 1024 * 1024, h = harness(); for (let n = 1; n <= 3; n++) h.savedImage("idea-1", `saved-${n}`, `大原图${n}.png`, limit); await activate(h); await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); for (let n = 1; n <= 3; n++) { const choice = h.byLabel(`本次引用 大原图${n}.png`); choice.checked = true; choice.fire("change"); await flush(); } const tiny = new Blob(["x"], { type: "image/png" }); tiny.name = "超出总量一字节.png"; const input = h.byLabel("选择图片文件"); input.files = [tiny]; input.fire("change"); await flush(); assert.match(h.root.textContent, /总共不超过 24 MB/); assert.deepEqual(h.current().draft.attachmentIds, ["saved-1", "saved-2", "saved-3"]); assert.equal([...h.files.values()].some(row => row.files?.length), false); const remove = h.byLabel("本次引用 大原图3.png"); remove.checked = false; remove.fire("change"); await flush(); const exact = new Blob([new Uint8Array(limit)], { type: "image/png" }); exact.name = "恰好8MB.png"; input.files = [exact]; input.fire("change"); await flush(); assert.equal([...h.files.values()].find(row => row.files?.length)?.files[0].size, limit); assert.deepEqual(h.current().draft.attachmentIds, ["saved-1", "saved-2"]); assert.equal(h.uploads.length, 0); const fresh = harness(); fresh.panel.setActive(true); await flush(); const over = new Blob([new Uint8Array(limit + 1)], { type: "image/png" }); over.name = "单张超出一字节.png"; fresh.byLabel("选择图片文件").files = [over]; fresh.byLabel("选择图片文件").fire("change"); await flush(); assert.match(fresh.root.textContent, /每张不超过 8 MB/); assert.equal([...fresh.files.values()].some(row => row.files?.length), false); assert.equal(fresh.uploads.length, 0); assert.equal(fresh.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("an offline restored discussion never claims computer synchronization", async () => { const h = harness({ offline: true }); h.panel.setActive(true); await flush(); assert.doesNotMatch(h.root.textContent, /草稿已同步电脑/); assert.match(h.root.textContent, /草稿已保存在此手机/); });
await test("a body save freezes A and preserves later title and body B through refresh and reload", async () => {
  const h = harness(), gate = deferred(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1");
  const title = h.byLabel("想法标题"), body = h.byLabel("想法内容"); title.value = "A标题"; title.fire("input"); body.value = "A正文"; body.fire("input");
  h.hook(action => action === "mobile/idea/update" ? gate.promise : undefined); h.byText("保存修改").click(); await flush();
  const sent = h.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(sent.expectedRevision, 3); assert.equal(sent.title, "A标题"); assert.equal(sent.body, "A正文");
  title.value = "B标题"; title.fire("input"); body.value = "B正文留待下次保存"; body.fire("input"); Object.assign(h.ideas[0], { title: sent.title, body: sent.body, revision: 4 }); gate.resolve({ idea: structuredClone(h.ideas[0]) }); await flush(); h.hook(null);
  assert.equal(title.value, "B标题"); assert.equal(body.value, "B正文留待下次保存"); assert.match(h.root.textContent, /新输入仍是本机草稿/); assert.equal(h.byText("保存修改").disabled, false);
  let local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.dirty, true); assert.equal(local.title, "B标题"); assert.equal(local.bodySource.revision, 4); assert.deepEqual(local.bodySource.fields, ["A标题", "A正文"]);
  await h.panel.refresh(); assert.equal(body.value, "B正文留待下次保存"); const restored = harness({ storage: h.storage }); Object.assign(restored.ideas[0], h.ideas[0]); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byLabel("想法标题").value, "B标题"); assert.equal(restored.byLabel("想法内容").value, body.value); assert.equal(restored.byText("保存修改").disabled, false); assert.equal(Boolean(restored.panel.hasDraft()), true); assert.equal(await restored.panel.prepareReload(), true); assert.equal(restored.calls.filter(item => item.payload).length, 0);
});
await test("a normalized Python-strip title receipt clears only the unchanged frozen draft", async () => {
  const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); const title = h.byLabel("想法标题"), body = h.byLabel("想法内容"); title.value = "\u001c\u0085 标题 \u3000"; title.fire("input"); body.value = "  正文保留空白  "; body.fire("input"); h.byText("保存修改").click(); await flush();
  const sent = h.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(sent.title, "标题"); assert.equal(sent.body, "  正文保留空白  "); assert.equal(title.value, "标题"); const local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.dirty, false); assert.equal(Boolean(h.panel.hasDraft()), false); assert.match(h.root.textContent, /修改已保存/);
});
await test("execution save retains B as an independent dirty draft while accepting actual A", async () => {
  const h = harness(), gate = deferred(); h.ideas[0].executionDraft = "原保存执行稿"; h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("执行稿").click(); const input = h.byLabel("执行稿"); input.value = "A实际保存要求"; input.fire("input"); h.hook(action => action === "mobile/idea/update" ? gate.promise : undefined); h.byText("保存执行稿").click(); await flush(); input.value = "B尚未提交的新执行稿"; input.fire("input");
  const sent = h.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(sent.executionDraft, "A实际保存要求"); Object.assign(h.ideas[0], { executionDraft: sent.executionDraft, revision: 4 }); gate.resolve({ idea: structuredClone(h.ideas[0]) }); await flush(); h.hook(null); assert.equal(input.value, "B尚未提交的新执行稿"); assert.equal(h.ideas[0].executionDraft, "A实际保存要求");
  await h.panel.refresh(); assert.equal(input.value, "B尚未提交的新执行稿"); const local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.executionDirty, true); assert.equal(local.executionSource.revision, 4); assert.deepEqual(local.executionSource.fields, ["A实际保存要求"]); const restored = harness({ storage: h.storage }); Object.assign(restored.ideas[0], h.ideas[0]); await activate(restored); await restored.panel.openIdea("idea-1"); restored.byText("执行稿").click(); assert.equal(restored.byLabel("执行稿").value, input.value); assert.equal(restored.byText("保存执行稿").disabled, false); assert.equal(Boolean(restored.panel.hasDraft()), true);
});
await test("body drafts keep their source revision across visibility refresh and require explicit review", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); const body = h.byLabel("想法内容"); body.value = "v3未提交正文"; body.fire("input"); Object.assign(h.ideas[0], { revision: 4, title: "电脑新版标题", body: "电脑新版正文" }); h.runtime.document.hidden = true; h.events.get("visibilitychange")(); h.runtime.document.hidden = false; h.events.get("visibilitychange")(); await flush();
  assert.equal(body.value, "v3未提交正文"); assert.equal(h.byText("保存修改").disabled, true); assert.equal(h.byLabel("当前已保存正文").value, "电脑新版正文"); assert.match(h.root.textContent, /草稿来自第 3 版/); h.byText("保存修改").click(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
  const local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.bodySource.revision, 3); const restored = harness({ storage: h.storage }); Object.assign(restored.ideas[0], h.ideas[0]); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byLabel("想法内容").value, body.value); assert.equal(restored.byText("保存修改").disabled, true); restored.byText("基于当前正文继续编辑").click(); assert.equal(restored.calls.filter(item => item.payload).length, 0); assert.equal(restored.byLabel("想法内容").value, body.value); assert.equal(restored.byText("保存修改").disabled, false); restored.byText("保存修改").click(); await flush(); const sent = restored.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(sent.expectedRevision, 4); assert.equal(sent.body, "v3未提交正文");
});
await test("execution source changes preserve the old input and prevent Work until explicit review", async () => {
  const work = [], h = harness({ options: { onExecution(value) { work.push(value); } } }); h.ideas[0].executionDraft = "v3已保存执行稿"; h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byText("执行稿").click(); h.byLabel("执行稿").value = "v3的未提交修改"; h.byLabel("执行稿").fire("input"); Object.assign(h.ideas[0], { revision: 4, executionDraft: "v4当前已保存执行稿" }); await h.panel.refresh();
  assert.equal(h.byLabel("执行稿").value, "v3的未提交修改"); assert.equal(h.byLabel("当前已保存执行稿").value, "v4当前已保存执行稿"); assert.equal(h.byText("保存执行稿").disabled, true); assert.equal(h.byText("交给 Codex").disabled, true); h.byText("交给 Codex").click(); assert.equal(work.length, 0); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
  const restored = harness({ storage: h.storage }); Object.assign(restored.ideas[0], h.ideas[0]); await activate(restored); await restored.panel.openIdea("idea-1"); restored.byText("执行稿").click(); assert.equal(restored.byText("保存执行稿").disabled, true); restored.byText("基于当前执行稿继续编辑").click(); assert.equal(restored.byLabel("执行稿").value, "v3的未提交修改"); restored.byText("保存执行稿").click(); await flush(); const sent = restored.calls.find(item => item.action === "mobile/idea/update").payload; assert.equal(sent.expectedRevision, 4); assert.equal(sent.executionDraft, "v3的未提交修改"); assert.equal(JSON.parse([...restored.storage.values()][0]).editDrafts["idea-1"].executionDirty, false);
});
await test("same revision with changed source fields cannot borrow a matching revision number", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byLabel("想法内容").value = "精确原版的本机修改"; h.byLabel("想法内容").fire("input"); h.ideas[0].body = "同版本号但内容不同"; await h.panel.refresh(); assert.equal(h.byText("保存修改").disabled, true); assert.match(h.root.textContent, /核对当前版本/); assert.equal(JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"].bodySource.fields[1], "物理与手动模式配合"); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("a body source review cannot be reused for another idea and returning retains the original draft", async () => {
  const h = harness(); h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", title: "B想法", body: "B已保存正文", revision: 8 }); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byLabel("想法内容").value = "A本机旧稿"; h.byLabel("想法内容").fire("input"); h.ideas[0].revision = 4; await h.panel.refresh(); const aReview = h.byText("基于当前正文继续编辑"); h.byText("‹ 返回").click(); await flush(); await h.panel.openIdea("idea-2"); h.byLabel("想法内容").value = "B本机草稿"; h.byLabel("想法内容").fire("input"); aReview.click(); assert.equal(JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"].bodySource.revision, 3); assert.equal(JSON.parse([...h.storage.values()][0]).editDrafts["idea-2"].bodySource.revision, 8); assert.equal(h.byLabel("想法内容").value, "B本机草稿"); await h.panel.openIdea("idea-1"); assert.equal(h.byLabel("想法内容").value, "A本机旧稿"); assert.equal(h.byText("保存修改").disabled, true); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("failed local source review does not release the conflict or discard old input", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byLabel("想法内容").value = "保留源冲突输入"; h.byLabel("想法内容").fire("input"); h.ideas[0].revision = 4; await h.panel.refresh(); const store = h.runtime.localStorage.setItem; h.runtime.localStorage.setItem = () => { throw new Error("local storage full"); }; h.byText("基于当前正文继续编辑").click(); assert.equal(h.byText("保存修改").disabled, true); assert.equal(h.byLabel("想法内容").value, "保留源冲突输入"); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false); h.runtime.localStorage.setItem = store; h.byText("基于当前正文继续编辑").click(); assert.equal(h.byText("保存修改").disabled, false); assert.equal(JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"].bodySource.revision, 4); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0);
});
await test("source identity and exact receipt content are required before clearing a body draft", async () => {
  for (const alter of [idea => ({ ...idea, id: "other-idea" }), idea => ({ ...idea, revision: idea.revision + 1 }), idea => ({ ...idea, body: "其它实际内容" })]) {
    const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byLabel("想法内容").value = "A必须核对的提交"; h.byLabel("想法内容").fire("input"); h.hook((action, payload) => action === "mobile/idea/update" ? { idea: alter({ ...structuredClone(h.ideas[0]), title: payload.title, body: payload.body, revision: payload.expectedRevision + 1 }) } : undefined); h.byText("保存修改").click(); await flush(); const local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.body, "A必须核对的提交"); assert.equal(local.dirty, true); assert.equal(local.bodySource.revision, 3); assert.match(h.root.textContent, /来源或内容暂时无法核对/); assert.equal(h.byLabel("想法内容").value, local.body);
  }
});
await test("a rejected ordinary save preserves the exact draft and source for a later review", async () => {
  const h = harness(); await activate(h); await h.panel.openIdea("idea-1"); h.byLabel("想法内容").value = "拒绝后仍保留的文字"; h.byLabel("想法内容").fire("input"); h.hook(action => { if (action === "mobile/idea/update") throw Object.assign(new Error("当前版本已变化"), { status: 409, code: "revision_conflict" }); }); h.byText("保存修改").click(); await flush(); const restored = harness({ storage: h.storage }); await activate(restored); await restored.panel.openIdea("idea-1"); assert.equal(restored.byLabel("想法内容").value, "拒绝后仍保留的文字"); assert.equal(JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"].bodySource.revision, 3); assert.equal(restored.calls.filter(item => item.payload).length, 0);
});
await test("Work handover freezes execution A while B typed during saving remains only a local draft", async () => {
  const work = [], gate = deferred(), h = harness({ options: { onExecution(value) { work.push(structuredClone(value)); } } }); h.ideas[0].executionDraft = "原执行稿"; await activate(h); await h.panel.openIdea("idea-1"); h.byText("执行稿").click(); const input = h.byLabel("执行稿"); input.value = "A本轮执行要求"; input.fire("input"); h.hook(action => action === "mobile/idea/update" ? gate.promise : undefined); h.byText("交给 Codex").click(); await flush(); assert.equal(work.length, 0); input.value = "B下一轮执行要求"; input.fire("input"); const saved = h.calls.find(item => item.action === "mobile/idea/update").payload; Object.assign(h.ideas[0], { revision: 4, executionDraft: saved.executionDraft }); gate.resolve({ idea: structuredClone(h.ideas[0]) }); await flush(); assert.equal(work.length, 1); assert.equal(work[0].ideaId, "idea-1"); assert.equal(work[0].revision, 4); assert.equal(work[0].executionDraft, "A本轮执行要求"); assert.equal(input.value, "B下一轮执行要求"); const local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.executionDraft, input.value); assert.equal(local.executionDirty, true); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("ordinary editor IME prevents refresh replacement and any premature save", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); const body = h.byLabel("想法内容"); body.fire("compositionstart"); body.value = "尚未完成候选词"; body.fire("input"); assert.equal(h.byText("保存修改").disabled, true); assert.equal(h.panel.canReload(), false); const before = h.calls.length; await h.panel.refresh(); assert.equal(h.calls.length, before); h.byText("保存修改").click(); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 0); body.fire("compositionend"); assert.equal(h.byText("保存修改").disabled, false); assert.equal(h.panel.canReload(), true); assert.equal(JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"].body, body.value);
});
await test("failure to persist an accepted ordinary receipt retains raw input and blocks unsafe reload", async () => {
  const h = harness(), gate = deferred(); await activate(h); await h.panel.openIdea("idea-1"); const title = h.byLabel("想法标题"), body = h.byLabel("想法内容"); title.value = "\u001c A规范化标题 \u3000"; title.fire("input"); body.value = "A正文原输入"; body.fire("input"); const rawTitle = title.value; h.hook(action => action === "mobile/idea/update" ? gate.promise : undefined); h.byText("保存修改").click(); await flush(); const sent = h.calls.find(item => item.action === "mobile/idea/update").payload; Object.assign(h.ideas[0], { revision: 4, title: sent.title, body: sent.body }); const store = h.runtime.localStorage.setItem; h.runtime.localStorage.setItem = () => { throw new Error("receipt storage full"); }; gate.resolve({ idea: structuredClone(h.ideas[0]) }); await flush(); assert.equal(title.value, rawTitle); assert.equal(body.value, "A正文原输入"); assert.equal(h.panel.canReload(), false); assert.equal(await h.panel.prepareReload(), false); assert.match(h.root.textContent, /暂时无法保存草稿|本机草稿状态尚未保存/); h.runtime.localStorage.setItem = store; assert.equal(await h.panel.prepareReload(), true); const local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.title, rawTitle); assert.equal(local.dirty, true); assert.equal(local.bodySource.revision, 4);
});
await test("legacy ordinary drafts without an exact source remain visible but cannot silently adopt the current version", async () => {
  const warm = harness(), [key, raw] = [...warm.storage.entries()][0], saved = JSON.parse(raw); saved.editDrafts = { "idea-1": { title: "旧版草稿标题", body: "旧版草稿正文", dirty: true, executionDraft: "旧版独立执行稿" } }; warm.storage.set(key, JSON.stringify(saved)); const h = harness({ storage: warm.storage }); await activate(h); await h.panel.openIdea("idea-1"); assert.equal(h.byLabel("想法内容").value, "旧版草稿正文"); assert.equal(h.byText("保存修改").disabled, true); assert.match(h.root.textContent, /正文草稿的来源版本未记录/); h.byText("基于当前正文继续编辑").click(); h.byText("保存修改").click(); await flush(); h.byText("执行稿").click(); assert.equal(h.byLabel("执行稿").value, "旧版独立执行稿"); assert.equal(h.byText("保存执行稿").disabled, true); assert.match(h.root.textContent, /执行稿草稿的来源版本未记录/); const local = JSON.parse([...h.storage.values()][0]).editDrafts["idea-1"]; assert.equal(local.executionSource, undefined); assert.equal(local.executionDirty, true); assert.equal(h.calls.filter(item => item.action === "mobile/idea/update").length, 1);
});
await test("a full point list reports the actual remembered answer as saved without claiming a new point", async () => {
  for (const omitted of [true, false]) { const h = harness(); h.panel.setActive(true); await flush(); h.message({ id: "actual-answer", role: "assistant", text: "这是一份完整回答" }); await h.panel.refresh(); h.hook(action => action === "mobile/dialogue/remember" ? { ...h.value(), ...(omitted ? { keyPointAdded: false, keyPointOmittedReason: "point_limit" } : {}) } : undefined); h.byText("存为想法").click(); await flush(); assert.equal(h.calls.find(item => item.action === "mobile/dialogue/remember").payload.sourceMessageId, "actual-answer"); if (omitted) { assert.match(h.root.textContent, /完整回答与来源已保存；长期要点已满，未新增要点/); assert.doesNotMatch(h.root.textContent, /回答被截断|回答未保存/); } else assert.doesNotMatch(h.root.textContent, /长期要点已满/); }
});
await test("a current same-origin result stream validates every identity and reads only on a new result", async () => {
  const h = streamHarness(); assert.equal(h.transport.connections.length, 0); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "current stream should open after the actual session read"); const stream = h.transport.connections[0], url = new URL(stream.url); assert.equal(url.origin, h.runtime.location.origin); assert.equal(url.searchParams.get("sessionId"), h.current().id); assert.equal(url.searchParams.get("clientId"), h.current().clientId); assert.equal(url.searchParams.get("cursor"), "a".repeat(64)); assert.equal(stream.options.credentials, "same-origin"); assert.equal(stream.options.mode, "same-origin"); assert.equal(stream.options.redirect, "error"); assert.equal(stream.options.headers.Accept, "text/event-stream"); assert.equal(stream.options.headers["X-Codex-Phone"], "1");
  const ready = resultFrame(h, "a".repeat(64), "idle"); stream.write(": keepalive\r\n\r\nevent: dialogue.ready\r\n"); stream.write(`data: ${JSON.stringify(ready)}\r`); stream.write("\n\r\n"); await flush(); assert.equal(dialogueReads(h), 1); for (const wrong of [{ clientId: randomUUID() }, { sessionId: "3".repeat(32) }, { recordId: "4".repeat(32) }, { cursor: "invalid" }, { jobId: "unknown-id" }, { status: null }, { extra: "unknown-field" }]) stream.frame("dialogue.result", { ...ready, cursor: "c".repeat(64), ...wrong }); stream.frame("other.result", ready); stream.write("event: dialogue.result\ndata: {broken}\n\n"); await flush(); assert.equal(dialogueReads(h), 1);
  const input = h.byLabel("提问或保存想法"); input.value = "B：正在阅读时保留的未发文字"; input.fire("input"); h.runtime.window.scrollY = 20; h.scrolls.length = 0; h.result("c".repeat(64)); h.message({ id: "event-answer", role: "assistant", text: "当前讨论的实际新回答" }); stream.frame("dialogue.result", resultFrame(h, "c".repeat(64))); await until(() => h.byClass("dialogue-messages").textContent.includes("当前讨论的实际新回答"), "matching result should read its actual current response"); assert.equal(dialogueReads(h), 2); assert.equal(input.value, "B：正在阅读时保留的未发文字"); assert.equal(h.scrolls.length, 0); assert.equal(h.byText("有新回复 ↓").hidden, false); stream.frame("dialogue.result", resultFrame(h, "c".repeat(64))); await flush(); assert.equal(dialogueReads(h), 2); assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
});
await test("a result arriving during Chinese composition remains deferred until the same composer is released", async () => {
  const h = streamHarness(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "stream ready for composition test"); const stream = h.transport.connections[0], input = h.byLabel("提问或保存想法"); input.fire("compositionstart"); input.value = "候选内容尚未确认"; input.fire("input"); h.result("b".repeat(64)); h.message({ id: "ime-answer", role: "assistant", text: "输入期间返回的回答" }); stream.frame("dialogue.result", resultFrame(h)); stream.frame("dialogue.result", resultFrame(h)); await flush(); assert.equal(dialogueReads(h), 1); assert.equal(input.value, "候选内容尚未确认"); assert.equal(h.panel.canReload(), false); input.fire("compositionend"); await until(() => h.byClass("dialogue-messages").textContent.includes("输入期间返回的回答"), "one deferred refresh must run after composition ends"); assert.equal(dialogueReads(h), 2); assert.equal(input.value, "候选内容尚未确认"); assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
});
await test("a result received behind an older GET triggers one fresh read instead of losing its cursor", async () => {
  const h = streamHarness(), gate = deferred(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "stream ready for pending read test"); const before = h.value(); h.hook(action => action.startsWith("mobile/dialogue?") ? gate.promise : undefined); const oldRead = h.panel.refresh(); await until(() => dialogueReads(h) === 2, "older read should be in flight"); h.result("b".repeat(64)); h.message({ id: "after-old-read", role: "assistant", text: "旧读取以后才完成的回答" }); h.transport.connections[0].frame("dialogue.result", resultFrame(h)); await flush(); assert.equal(dialogueReads(h), 2); h.hook(null); gate.resolve(before); await oldRead; await until(() => h.byClass("dialogue-messages").textContent.includes("旧读取以后才完成的回答"), "pending event must survive an older read response"); assert.equal(dialogueReads(h), 3); assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
});
await test("a result received while sending A waits for that receipt and never consumes later B or sends again", async () => {
  const h = streamHarness(), gate = deferred(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "stream ready for send race"); const input = h.byLabel("提问或保存想法"); input.value = "A：点击时确认的唯一问题"; input.fire("input"); h.hook(action => action === "mobile/dialogue/send" ? gate.promise : undefined); h.byText("发送 ↑").click(); await until(() => h.calls.some(item => item.action === "mobile/dialogue/send"), "actual frozen send should wait for its receipt"); h.current().revision++; const accepted = h.value(); input.value = "B：等待时继续写的草稿"; input.fire("input"); h.result("b".repeat(64)); h.message({ id: "busy-answer", role: "assistant", text: "A的准确回答" }); h.transport.connections[0].frame("dialogue.result", resultFrame(h)); await flush(); assert.equal(dialogueReads(h), 1); h.hook(null); gate.resolve(accepted); await until(() => h.byClass("dialogue-messages").textContent.includes("A的准确回答"), "busy result should refresh once after the exact send receipt"); assert.equal(input.value, "B：等待时继续写的草稿"); assert.equal(dialogueReads(h), 2); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1); assert.equal(h.calls.find(item => item.action === "mobile/dialogue/send").payload.text, "A：点击时确认的唯一问题"); h.panel.clear();
});
await test("clear and opening another saved idea close the old stream before late A can refresh B", async () => {
  const h = streamHarness(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "stream A should open"); const a = h.transport.connections[0], oldFrame = resultFrame(h); a.frame("dialogue.result", oldFrame); h.byText("清空当前讨论").click(); await until(() => h.transport.connections.length === 2, "clear must establish a different actual discussion"); assert.equal(a.options.signal.aborted, true); assert.equal(h.current().id, "b".repeat(32)); assert.equal(new URL(h.transport.connections[1].url).searchParams.get("sessionId"), h.current().id); a.late(`event: dialogue.result\ndata: ${JSON.stringify(oldFrame)}\n\n`); await flush(); assert.equal(dialogueReads(h), 1); assert.equal(h.byLabel("提问或保存想法").value, ""); const b = h.transport.connections[1]; await h.panel.openIdea("idea-1"); assert.equal(b.options.signal.aborted, true); assert.equal(h.root.dataset.view, "detail"); h.byText("继续讨论").click(); await until(() => h.transport.connections.length === 3, "continuing the selected idea must establish its own exact stream"); assert.equal(new URL(h.transport.connections[2].url).searchParams.get("sessionId"), h.current().id); assert.equal(h.current().ideaId, "idea-1"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); h.panel.clear();
});
await test("inactive hidden offline and page lifecycle states close streams and reconnect only on actual reactivation", async () => {
  const h = streamHarness(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "first lifecycle stream"); h.panel.setActive(false); assert.equal(h.transport.connections[0].options.signal.aborted, true); await flush(); assert.equal(h.transport.connections.length, 1); h.panel.setActive(true); await until(() => h.transport.connections.length === 2, "reactivated stream"); h.events.get("pagehide")(); assert.equal(h.transport.connections[1].options.signal.aborted, true); await flush(); assert.equal(h.transport.connections.length, 2); h.events.get("pageshow")(); await until(() => h.transport.connections.length === 3, "page show should reconnect its actual discussion"); h.runtime.document.hidden = true; h.events.get("visibilitychange")(); assert.equal(h.transport.connections[2].options.signal.aborted, true); h.runtime.document.hidden = false; h.events.get("visibilitychange")(); await until(() => h.transport.connections.length === 4, "visible active page should reconnect"); h.runtime.navigator.onLine = false; h.events.get("offline")(); assert.equal(h.transport.connections[3].options.signal.aborted, true); await flush(); assert.equal(h.transport.connections.length, 4); h.runtime.navigator.onLine = true; h.events.get("online")(); await until(() => h.transport.connections.length === 5, "actual online event should reconnect"); assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear(); assert.equal(h.transport.connections[4].options.signal.aborted, true); await flush(); assert.equal(h.transport.connections.length, 5);
});
await test("EOF schedules bounded recovery and explicit reconnect uses the observed cursor; closed remains stopped", async () => {
  const h = streamHarness(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "first EOF stream"); const first = h.transport.connections[0]; h.result("b".repeat(64)); first.frame("dialogue.ready", resultFrame(h, "b".repeat(64), "idle")); await flush(); first.end(); await until(() => first.options.signal.aborted, "EOF should finish the scoped stream"); assert.match(h.byClass("dialogue-notice").textContent, /回答通知连接已断开/); assert.equal(h.transport.connections.length, 1); assert.equal(dialogueReads(h), 2); assert.equal(h.timers.size, 1); await flush(); assert.equal(h.transport.connections.length, 1); h.events.get("online")(); await until(() => h.transport.connections.length === 2, "online should perform a single reconnect"); const next = h.transport.connections[1]; assert.equal(new URL(next.url).searchParams.get("cursor"), "b".repeat(64)); h.result("c".repeat(64)); h.message({ id: "reconnected-answer", role: "assistant", text: "断线期间的原讨论回答" }); next.frame("dialogue.result", resultFrame(h, "c".repeat(64))); await until(() => h.byClass("dialogue-messages").textContent.includes("断线期间的原讨论回答"), "cursor result restores the exact current answer"); assert.equal(dialogueReads(h), 4); next.frame("dialogue.closed", resultFrame(h, "c".repeat(64), "closed")); await until(() => next.options.signal.aborted, "closed frame must terminate its connection"); await flush(); assert.equal(h.transport.connections.length, 2); assert.equal(h.timers.size, 0); assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
});
await test("a result read preserves an unknown send nonce and late B without resending or clearing evidence", async () => {
  const h = streamHarness(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "unknown send stream"); h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("accepted response unavailable"); }); const input = h.byLabel("提问或保存想法"); input.value = "A：送达尚不明确"; input.fire("input"); h.byText("发送 ↑").click(); await until(() => h.calls.some(item => item.action === "mobile/dialogue/send") && h.panel.canReload(), "unknown delivery should retain its nonce after the attempted send"); const pending = JSON.parse([...h.storage.values()][0]).pending; input.value = "B：保留在本机"; input.fire("input"); h.result("b".repeat(64), "needs_review"); h.transport.connections[0].frame("dialogue.result", resultFrame(h, "b".repeat(64), "needs_review")); await until(() => dialogueReads(h) === 2, "unknown status can trigger only a read"); await flush(); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending); assert.equal(input.value, "B：保留在本机"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1); h.byText("清空当前讨论").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/clear").length, 0); h.panel.clear();
});
await test("only exact historical DOM observation is displayed and never upgrades requested Pro to actual capability", async () => {
  const valid = { requestedProfile: "fast", actualProfileObserved: "Instant", source: "browser_dom_ui_label", dispatchId: "a".repeat(32), jobId: "b".repeat(32), messageId: "c".repeat(32), observedAt: "2026-10-05T05:00:00Z", capabilitiesVerified: false };
  for (const changes of [null, { capabilitiesVerified: true }, { source: "unverified_label" }, { dispatchId: "unknown" }, { observedAt: "not-a-date" }, { actualProfileObserved: "Pro" }, { extra: "unexpected" }]) { const h = harness(); const profile = h.byLabel("回答档位"); profile.value = "pro"; profile.fire("change"); h.hook(action => action.startsWith("mobile/dialogue?") ? { ...h.value(), execution: { ...h.value().execution, profileObservation: { ...valid, ...changes } } } : undefined); h.panel.setActive(true); await flush(); assert.equal(profile.value, "pro"); assert.equal(h.byClass("dialogue-status").children[1].textContent, "档位待核实"); assert.doesNotMatch(h.root.textContent, /实际 极速|实际 Pro/); if (changes === null) { assert.match(h.byClass("dialogue-menu-meta").textContent, /上一轮页面显示 Instant；实际模型／推理未核实/); assert.match(h.byClass("dialogue-status").children[1].title, /上一轮页面显示 Instant/); } else assert.doesNotMatch(h.byClass("dialogue-menu-meta").textContent, /上一轮页面显示/); assert.equal(h.calls.filter(item => item.payload).length, 0); }
});
const scopedMobileJob = (h, status = "failed", error = "tab_load_timeout: 专用页面未在有界等待内加载，保留核对，不发送。") => ({
  id: "3".repeat(32), recordId: h.current().recordId, kind: "discuss", purpose: "discussion", status, error, result: {},
  mobileDialogue: { id: h.current().id, clientId: h.current().clientId, recordId: h.current().recordId, revision: h.current().revision },
  appDispatch: { id: "4".repeat(32), status: status === "failed" ? "failed" : "pending", error, targetThreadId: null, canCancelPending: false }
});
await test("same-job terminal failure replaces the accepted wait after SSE without consuming an IME draft or resending", async () => {
  const h = streamHarness(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "failure stream should open");
  h.hook((action, payload) => {
    if (action !== "mobile/dialogue/send") return undefined;
    h.current().revision++; h.message({ id: "confirmed-question", role: "user", text: payload.text }); h.setJobs([scopedMobileJob(h, "waiting", "")]);
    return { ...h.value(), execution: { ...h.value().execution, relayStatus: "connected" } };
  });
  const input = h.byLabel("提问或保存想法"); input.value = "A：明确发送的问题"; input.fire("input"); h.byText("发送 ↑").click();
  await until(() => h.byClass("dialogue-notice").textContent.includes("请求已接收"), "actual acceptance should be visible before failure");
  input.fire("compositionstart"); input.value = "B：中文候选草稿尚未确认"; input.fire("input");
  h.setJobs([scopedMobileJob(h)]); h.result("b".repeat(64), "failed");
  h.transport.connections[0].frame("dialogue.result", { ...resultFrame(h, "b".repeat(64), "failed"), jobId: "3".repeat(32) });
  await flush(); assert.equal(dialogueReads(h), 1); assert.match(h.byClass("dialogue-notice").textContent, /请求已接收/);
  input.fire("compositionend");
  await until(() => h.byClass("dialogue-pending").dataset.status === "failed", "released IME should read the exact terminal failure");
  assert.equal(h.byClass("dialogue-pending").hidden, false); assert.match(h.byClass("dialogue-pending").textContent, /这轮未完成：专用页面未在有界等待内加载/);
  assert.doesNotMatch(h.byClass("dialogue-pending").textContent, /tab_load_timeout/); assert.match(h.byClass("dialogue-pending").textContent, /未自动重发/);
  assert.equal(h.byClass("dialogue-notice").textContent, ""); assert.equal(input.value, "B：中文候选草稿尚未确认");
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1); assert.equal(dialogueReads(h), 2); h.panel.clear();
});
await test("old or foreign scoped failures and inconsistent terminal projections cannot replace the current discussion status", async () => {
  for (const alter of [
    job => ({ ...job, mobileDialogue: { ...job.mobileDialogue, id: "another-session" } }),
    job => ({ ...job, mobileDialogue: { ...job.mobileDialogue, clientId: randomUUID() } }),
    job => ({ ...job, mobileDialogue: { ...job.mobileDialogue, recordId: "another-record" } }),
    job => ({ ...job, appDispatch: { ...job.appDispatch, status: "needs_review" } })
  ]) {
    const h = harness(); h.setJobs([alter(scopedMobileJob(h, "failed", "错误不应进入本轮"))]); h.panel.setActive(true); await flush();
    assert.notEqual(h.byClass("dialogue-pending").dataset.status, "failed"); assert.doesNotMatch(h.root.textContent, /错误不应进入本轮|这轮未完成/);
    assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
  }
  const h = harness(); h.setJobs([scopedMobileJob(h, "failed", "旧轮错误"), { ...scopedMobileJob(h, "waiting", ""), id: "5".repeat(32), appDispatch: { ...scopedMobileJob(h, "waiting", "").appDispatch, id: "6".repeat(32) } }]);
  h.panel.setActive(true); await flush(); assert.doesNotMatch(h.root.textContent, /旧轮错误|这轮未完成/); assert.match(h.byClass("dialogue-pending").textContent, /等待转发处理/); h.panel.clear();
});
await test("only a deliberate new submission replaces a shown terminal failure with its new waiting job", async () => {
  const h = harness(); h.setJobs([scopedMobileJob(h)]); h.panel.setActive(true); await flush(); assert.match(h.byClass("dialogue-pending").textContent, /这轮未完成/);
  const failed = scopedMobileJob(h); h.hook((action, payload) => {
    if (action !== "mobile/dialogue/send") return undefined;
    h.current().revision++; h.message({ id: "new-confirmed-question", role: "user", text: payload.text });
    h.setJobs([failed, { ...scopedMobileJob(h, "waiting", ""), id: "5".repeat(32), appDispatch: { ...scopedMobileJob(h, "waiting", "").appDispatch, id: "6".repeat(32) } }]);
    return { ...h.value(), execution: { ...h.value().execution, relayStatus: "connected" } };
  });
  const input = h.byLabel("提问或保存想法"); input.value = "这一条是我明确确认的新请求"; input.fire("input");
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); h.byText("发送 ↑").click();
  await until(() => h.byClass("dialogue-notice").textContent.includes("请求已接收"), "new acceptance should supersede old failure");
  assert.notEqual(h.byClass("dialogue-pending").dataset.status, "failed"); assert.doesNotMatch(h.root.textContent, /这轮未完成|专用页面未在有界等待内加载/);
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1); assert.equal(h.calls.find(item => item.action === "mobile/dialogue/send").payload.text, "这一条是我明确确认的新请求"); h.panel.clear();
});
await test("a terminal failure read retains an unknown send nonce and the complete human uncertainty reason", async () => {
  const h = streamHarness(); h.panel.setActive(true); await until(() => h.transport.connections.length === 1, "unknown failure stream should open");
  h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("accepted response unavailable"); });
  const input = h.byLabel("提问或保存想法"); input.value = "A：未核实送达"; input.fire("input"); h.byText("发送 ↑").click();
  await until(() => h.calls.some(item => item.action === "mobile/dialogue/send") && h.panel.canReload(), "unknown send should retain its durable nonce");
  const pending = JSON.parse([...h.storage.values()][0]).pending; input.value = "B：不能覆盖的下一轮草稿"; input.fire("input");
  h.setJobs([scopedMobileJob(h, "failed", "page_changed: 页面已改变，送达情况仍待核对。")]); h.result("b".repeat(64), "failed");
  h.transport.connections[0].frame("dialogue.result", resultFrame(h, "b".repeat(64), "failed"));
  await until(() => h.byClass("dialogue-pending").dataset.status === "failed", "matching failed read should expose the human reason");
  assert.match(h.byClass("dialogue-pending").textContent, /页面已改变，送达情况仍待核对/); assert.doesNotMatch(h.byClass("dialogue-pending").textContent, /page_changed|未发送|尚未发送/);
  assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending); assert.equal(input.value, "B：不能覆盖的下一轮草稿");
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1); h.panel.clear();
});
await test("message dates use saved instants in Shanghai across midnight and never post on display", async () => {
  const h = harness();
  h.message({ id: "user-time", role: "user", text: "用户原文\n<script>仍是文字</script>", createdAt: "2026-10-05T16:19:54.123456Z" });
  h.message({ id: "answer-time", role: "assistant", text: "真实回答", createdAt: "2026-10-05T20:19:54.123456+04:00" });
  h.panel.setActive(true); await flush();
  const rows = h.byClass("dialogue-messages").children, clocks = rows.map(row => row.children[0].children.find(item => item.tagName === "TIME"));
  for (const clock of clocks) { assert.equal(clock.textContent, "2026-10-06 00:19:54（UTC+08:00）"); assert.match(clock.title, /Asia\/Shanghai/); }
  assert.equal(clocks[0].attributes.datetime, "2026-10-05T16:19:54.123456Z");
  assert.equal(rows[0].children[1].textContent, "用户原文\n<script>仍是文字</script>");
  const input = h.byLabel("提问或保存想法"); input.value = "后来的草稿仍保留"; input.fire("input"); await h.panel.refresh();
  assert.equal(input.value, "后来的草稿仍保留"); assert.equal(h.byClass("dialogue-message-time").textContent, clocks[0].textContent);
  assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
});
await test("legacy missing or ambiguous message timestamps stay unknown without using the refresh clock", async () => {
  const h = harness();
  for (const [index, createdAt] of [undefined, "invalid", "2026-10-05T16:19:54"].entries()) h.message({ id: `old-${index}`, role: "user", text: `旧记录${index}`, ...(createdAt === undefined ? {} : { createdAt }) });
  h.panel.setActive(true); await flush(); await h.panel.refresh();
  for (const row of h.byClass("dialogue-messages").children) { const clock = row.children[0].children.find(item => item.tagName === "TIME"); assert.equal(clock.textContent, "时间未记录"); assert.equal(clock.attributes.datetime, undefined); }
  assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
});
await test("outside taps dismiss only dialogue popups without consuming input or reopening their summary", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); h.uploadedImage("selected", "原选图.png"); h.current().draft.attachmentIds = ["selected"]; await h.panel.refresh();
  const input = h.byLabel("提问或保存想法"); input.value = "中文语音仍在输入"; input.selectionStart = 2; input.selectionEnd = 5; input.fire("compositionstart"); input.fire("input");
  const more = h.byClass("dialogue-more"), images = h.byClass("dialogue-saved-image-picker"), tap = target => h.events.get("pointerdown")({ target, preventDefault() { throw new Error("outside dismissal must not consume the tap"); } });
  more.open = true; tap(more.children[0]); assert.equal(more.open, true); more.open = !more.open; assert.equal(more.open, false);
  more.open = true; tap(h.byLabel("讨论通道")); assert.equal(more.open, true);
  images.open = true; tap(h.byLabel("本次引用 原选图.png")); assert.equal(images.open, true); assert.equal(more.open, false);
  more.open = images.open = true; const before = h.calls.length; tap(input); assert.equal(more.open, false); assert.equal(images.open, false);
  assert.equal(input.value, "中文语音仍在输入"); assert.equal(input.selectionStart, 2); assert.equal(input.selectionEnd, 5); assert.equal(h.byText("发送 ↑").disabled, true); assert.deepEqual(h.current().draft.attachmentIds, ["selected"]); assert.equal(h.calls.length, before);
  input.fire("compositionend"); assert.equal(h.byText("发送 ↑").disabled, false);
  await h.panel.openIdea("idea-1"); const ideaMore = h.byClass("dialogue-detail-actions").children.find(node => node.tagName === "DETAILS"), body = h.byLabel("想法内容"); body.value = "保留想法中文选区"; body.selectionStart = 1; body.selectionEnd = 4; body.fire("compositionstart"); body.fire("input"); ideaMore.open = true; tap(ideaMore.children[0]); assert.equal(ideaMore.open, true); tap(body); assert.equal(ideaMore.open, false); assert.equal(body.value, "保留想法中文选区"); assert.equal(body.selectionStart, 1); assert.equal(body.selectionEnd, 4); body.fire("compositionend"); h.panel.clear();
  const after = h.calls.length; more.open = true; tap(new Element()); assert.equal(more.open, true); assert.equal(h.calls.length, after);
});
await test("catalog initialization visibly blocks the picker and restores real choices without selecting or sending", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "等待目录时保留正文"; input.fire("input");
  const wait = deferred(); h.hook(action => action === "subscription/status" ? wait.promise : undefined);
  const channel = h.byLabel("讨论通道"); channel.value = "chatgpt_subscription"; channel.fire("change");
  assert.match(h.byClass("dialogue-model-feedback").textContent, /正在读取.*模型状态/); assert.equal(h.byLabel("ChatGPT 订阅实际模型").disabled, true); assert.equal(h.byText("查看模型状态").disabled, true);
  wait.resolve({ ...subscriptionCatalog(), connected: false, catalogRevision: null, models: [], profileMappings: {}, status: "catalog_required" }); await flush(); h.hook(null);
  assert.match(h.byClass("dialogue-model-feedback").textContent, /模型目录尚未准备好.*电脑/); assert.equal(h.byClass("dialogue-model-row").hidden, false); assert.equal(h.byText("查看模型状态").hidden, false); assert.equal(input.value, "等待目录时保留正文"); assert.equal(h.byText("发送 ↑").disabled, true);
  for (const [state, message] of [["catalog_loading", /正在恢复模型目录/], ["catalog_failed", /读取模型目录未完成/]]) { h.setSubscriptionStatus({ ...subscriptionCatalog(), connected: false, models: [], catalogRevision: null, profileMappings: {}, status: state }); h.byText("查看模型状态").click(); await flush(); assert.match(h.byClass("dialogue-model-feedback").textContent, message); assert.equal(h.byLabel("ChatGPT 订阅实际模型").disabled, true); }
  h.setSubscriptionStatus(subscriptionCatalog()); const before = h.calls.length; h.byText("查看模型状态").click(); await flush(); const requests = h.calls.slice(before); assert.deepEqual(requests.map(item => item.action), ["subscription/status"]); assert.equal(requests[0].payload, undefined);
  const picker = h.byLabel("ChatGPT 订阅实际模型"); assert.equal(picker.disabled, false); assert.equal(picker.value, ""); assert.deepEqual(picker.children.map(item => item.value), ["", "model-first", "model-second"]); assert.equal(h.byText("发送 ↑").disabled, true);
  picker.value = "model-second"; picker.fire("change"); await flush(); assert.equal(h.byText("发送 ↑").disabled, false); assert.equal(input.value, "等待目录时保留正文"); assert.equal(h.calls.some(item => item.action.includes("signin") || item.action === "subscription/models" || item.action === "mobile/dialogue/send"), false);
});
await test("stale model feedback stays visible outside More and requires an explicit recovered selection", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const input = h.byLabel("提问或保存想法"); input.value = "旧模型和档位原文"; input.fire("input");
  h.setSubscriptionStatus({ ...subscriptionCatalog(), catalogRevision: "catalog-recovered" }); h.byText("查看订阅连接").click(); await flush();
  assert.match(h.byClass("dialogue-model-feedback").textContent, /目录或连接已变化.*重新选择/); assert.equal(h.byClass("dialogue-more").open, undefined); assert.equal(h.byLabel("ChatGPT 订阅实际模型").value, "stale:model-second"); assert.equal(h.byText("发送 ↑").disabled, true);
  h.byLabel("ChatGPT 订阅实际模型").value = "model-first"; h.byLabel("ChatGPT 订阅实际模型").fire("change"); await flush(); assert.match(h.byClass("dialogue-model-feedback").textContent, /当前选择已保存/); assert.equal(h.byLabel("回答档位").value, "high"); assert.equal(input.value, "旧模型和档位原文"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
const subscriptionReviewJob = (h, extra = {}) => ({ ...scopedMobileJob(h, "waiting", "raw exception must not be rendered"), chatTransport: "chatgpt_subscription", subscription: { provider: "chatgpt_subscription", connectionId: "connection-actual", catalogRevision: "catalog-actual", modelSlug: "model-second", requestedProfile: "high", reasoning: { mode: "standard", effort: "high" } }, subscriptionPhase: "unknown", appDispatch: { id: "4".repeat(32), status: "needs_review", error: "private raw error must not be rendered" }, result: { source: "chatgpt_subscription", status: "unknown", code: "completed_reasoning_unverified", actualProfileVerified: false, partialText: "这是真实收到但尚待核对的文字。\n<script>不能执行</script>", partialTextComplete: false }, ...extra });
await test("subscription review shows a safe specific reason and received text without a completed assistant or replay", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const original = "A：唯一确认消息"; h.message({ id: "original-question", role: "user", text: original }); h.setJobs([subscriptionReviewJob(h)]);
  const input = h.byLabel("提问或保存想法"); input.value = "B：之后中文草稿"; input.fire("input"); await h.panel.refresh();
  assert.equal(h.byClass("dialogue-pending").dataset.status, "needs_review"); assert.match(h.byClass("dialogue-pending").textContent, /实际档位未返回/); assert.match(h.byClass("dialogue-review-label").textContent, /已收到文字 · 待核对/); assert.equal(h.byClass("dialogue-review-text").textContent, subscriptionReviewJob(h).result.partialText);
  assert.doesNotMatch(h.root.textContent, /raw exception|private raw|回答已保存|最近回执已核实/); assert.equal(h.byClass("dialogue-messages").children.filter(row => row.dataset.role === "assistant").length, 0); assert.equal(input.value, "B：之后中文草稿"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  for (const [code, expected] of [["completed_reasoning_mismatch", /实际档位.*不一致/], ["unknown_provider_code_token_secret", /证据尚未核实/]]) { const job = subscriptionReviewJob(h); job.result.code = code; h.setJobs([job]); await h.panel.refresh(); assert.match(h.byClass("dialogue-pending").textContent, expected); assert.doesNotMatch(h.root.textContent, /unknown_provider_code_token_secret/); }
});
await test("foreign or malformed review evidence never becomes visible received text in the current session", async () => {
  for (const alter of [job => { job.mobileDialogue.id = "old-session"; }, job => { job.mobileDialogue.clientId = randomUUID(); }, job => { job.mobileDialogue.recordId = "foreign-record"; }, job => { job.result.source = "foreign_source"; }, job => { job.result.status = "completed"; }, job => { job.result.partialTextComplete = true; }, job => { job.result.partialText = "x".repeat(128 * 1024 + 1); }]) {
    const h = harness(), job = subscriptionReviewJob(h); alter(job); h.setJobs([job]); h.panel.setActive(true); await flush(); assert.equal(h.byClass("dialogue-review-answer"), undefined); assert.doesNotMatch(h.root.textContent, /这是真实收到|raw exception|private raw/); assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear();
  }
});
await test("review read preserves a durable unknown send nonce and later draft without automatic retry", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); await chooseSubscription(h); const input = h.byLabel("提问或保存想法"); input.value = "A：送达未知的原请求"; input.fire("input"); h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("response lost"); }); h.byText("发送 ↑").click(); await flush();
  const frozen = JSON.parse([...h.storage.values()][0]).pending; input.value = "B：新草稿保留"; input.fire("input"); h.hook(null); h.setJobs([subscriptionReviewJob(h)]); await h.panel.refresh();
  assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, frozen); assert.equal(input.value, "B：新草稿保留"); assert.equal(h.byLabel("回答档位").disabled, true); assert.match(h.byClass("dialogue-review-label").textContent, /待核对/); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 1);
});
await test("Work source is an independent cache snapshot of this discussion and never submits or drops selected images", async () => {
  const h = harness(); assert.equal(h.panel.getWorkSource(), null); h.panel.setActive(true); await flush(); h.uploadedImage("original-image", "本轮原图.png"); h.current().draft.attachmentIds = ["original-image"]; await h.panel.refresh();
  const input = h.byLabel("提问或保存想法"); input.value = "  当前草稿原文\n保留换行  "; input.fire("input"); const before = h.calls.length, source = structuredClone(h.panel.getWorkSource());
  assert.deepEqual(Object.keys(source).sort(), ["attachmentIds", "clientId", "expectedRevision", "recordId", "sessionId", "text"]); assert.equal(source.recordId, h.current().recordId); assert.equal(source.clientId, h.current().clientId); assert.equal(source.sessionId, h.current().id); assert.equal(source.expectedRevision, h.current().revision); assert.equal(source.text, input.value); assert.deepEqual(source.attachmentIds, ["original-image"]);
  source.attachmentIds.push("tampered-copy"); assert.deepEqual(structuredClone(h.panel.getWorkSource()).attachmentIds, ["original-image"]); assert.equal(h.calls.length, before);
  const scope = h.panel.getWorkScope(), tier = h.byLabel("回答档位").value;
  assert.equal(h.panel.focusComposer({ ...scope, sessionId: "foreign-session" }), false); assert.equal(input.focused, undefined);
  assert.equal(h.panel.focusComposer(scope), true); assert.equal(h.runtime.document.activeElement, input); assert.equal(input.focusOptions.preventScroll, true);
  assert.equal(input.value, source.text); assert.equal(h.byLabel("回答档位").value, tier); assert.deepEqual(structuredClone(h.panel.getWorkSource()).attachmentIds, ["original-image"]); assert.equal(h.calls.length, before);
  h.root.hidden = true; assert.equal(h.panel.focusComposer(scope), false); h.root.hidden = false;
  h.panel.setActive(false); assert.equal(h.panel.focusComposer(scope), false);
  const wait = deferred(); h.hook(action => action.startsWith("mobile/dialogue?") ? wait.promise : undefined); h.panel.setActive(true);
  const reading = h.calls.length; assert.equal(h.panel.focusComposer(scope), true); assert.equal(input.value, source.text); assert.equal(h.calls.length, reading); wait.resolve(h.value()); await flush(); h.hook(null);
  h.panel.setActive(false); assert.equal(h.panel.getWorkSource().text, input.value); assert.equal(h.calls.length, reading); assert.equal(h.calls.some(item => item.payload), false); h.panel.clear(); assert.equal(h.panel.getWorkSource(), null);
});
await test("Work source waits for composition saving and local images rather than silently exporting an incomplete draft", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "不能提前交接的中文草稿"; input.fire("compositionstart"); input.fire("input"); assert.equal(h.panel.getWorkSource(), null); input.fire("compositionend");
  const wait = deferred(); h.hook(action => action === "mobile/dialogue/draft" ? wait.promise : undefined); h.byClass("dialogue-sidebar-toggle").click(); h.byText("关联想法").click(); assert.equal(h.panel.getWorkSource(), null); await flush(); wait.resolve(h.value()); await flush(); h.hook(null);
  h.byClass("dialogue-sidebar-toggle").click(); h.byText("浏览器与订阅").click(); await flush(); assert.equal(h.panel.getWorkSource().text, input.value);
  h.current().draft.attachmentIds = ["missing-original"]; await h.panel.refresh(); assert.equal(h.panel.getWorkSource(), null); h.current().draft.attachmentIds = []; await h.panel.refresh();
  const image = new Blob(["unsaved-local-image"], { type: "image/png" }); image.name = "尚未上传.png"; const picker = h.byLabel("选择图片文件"); picker.files = [image]; picker.fire("change"); await flush(); assert.equal(h.panel.getWorkSource(), null); assert.equal(h.uploads.length, 0); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
  const uncertain = harness(); uncertain.panel.setActive(true); await flush(); const other = uncertain.byLabel("提问或保存想法"); other.value = "原消息未知"; other.fire("input"); uncertain.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("receipt lost"); }); uncertain.byText("发送 ↑").click(); await flush(); const pending = JSON.parse([...uncertain.storage.values()][0]).pending; const before = uncertain.calls.length; assert.equal(uncertain.panel.getWorkSource(), null); assert.equal(uncertain.calls.length, before); assert.deepEqual(JSON.parse([...uncertain.storage.values()][0]).pending, pending);
});
await test("Work cancellation scope stays available during composition and uncertain sends without publishing the draft", async () => {
  const h = harness(); assert.equal(h.panel.getWorkScope(), null); h.panel.setActive(true); await flush();
  const expected = { clientId: h.current().clientId, sessionId: h.current().id, recordId: h.current().recordId };
  const input = h.byLabel("提问或保存想法"); input.value = "仍在听写的私有草稿"; input.fire("compositionstart"); input.fire("input");
  const before = h.calls.length, scope = structuredClone(h.panel.getWorkScope()); assert.deepEqual(scope, expected); assert.equal(h.panel.getWorkSource(), null);
  scope.recordId = "foreign"; assert.deepEqual(structuredClone(h.panel.getWorkScope()), expected); assert.equal(h.calls.length, before); assert.equal(input.value, "仍在听写的私有草稿");
  input.fire("compositionend"); h.hook(action => { if (action === "mobile/dialogue/send") throw new TypeError("receipt lost"); }); h.byText("发送 ↑").click(); await flush();
  const pending = JSON.parse([...h.storage.values()][0]).pending, after = h.calls.length; assert.ok(pending); assert.equal(h.panel.getWorkSource(), null); assert.deepEqual(structuredClone(h.panel.getWorkScope()), expected); assert.equal(h.calls.length, after); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending);
  h.panel.clear(); assert.equal(h.panel.getWorkScope(), null);
});
await test("Work cancellation scope follows validated discussion changes and never adopts an invalid foreign response", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const old = structuredClone(h.panel.getWorkScope());
  h.switchSession({ ...h.current(), id: "new-session", recordId: "new-record", revision: 1, draft: { text: "新讨论的草稿", attachmentIds: [] } }); await h.panel.refresh();
  assert.deepEqual(structuredClone(h.panel.getWorkScope()), { clientId: old.clientId, sessionId: "new-session", recordId: "new-record" });
  h.current().clientId = randomUUID(); await h.panel.refresh(); assert.equal(h.panel.getWorkScope(), null); assert.equal(h.calls.filter(item => item.payload).length, 0); h.panel.clear(); assert.equal(h.panel.getWorkScope(), null);
});
await test("a definite pre-write upload rejection releases only its image fence and preserves editable originals", async () => {
  for (const error of [Object.assign(new Error("实际图片内容不符"), { status: 415, code: "invalid_request" }), Object.assign(new Error("原草稿版本已更新"), { status: 409, code: "revision_conflict" })]) {
    let attempts = 0; const h = harness({ options: { async uploadAttachments() { attempts++; throw error; } } }); h.panel.setActive(true); await flush();
    h.uploadedImage("original", "已选原图.png"); h.current().draft.attachmentIds = ["original"]; await h.panel.refresh();
    const image = new Blob(["invalid-image"], { type: "image/png" }); image.name = "需要更换.png"; const picker = h.byLabel("选择图片文件"); picker.files = [image]; picker.fire("change"); await flush();
    const input = h.byLabel("提问或保存想法"); input.value = "原文字保持"; input.fire("input"); h.byText("发送 ↑").click(); await flush();
    assert.equal(attempts, 1); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.equal(input.value, "原文字保持"); assert.deepEqual(h.current().draft.attachmentIds, ["original"]);
    assert.equal([...h.files.values()].some(item => item.uploadRequest), false); assert.equal(h.byLabel("添加图片").disabled, false); assert.equal(h.byLabel("移除本次图片 需要更换.png").disabled, false);
    h.byLabel("移除本次图片 需要更换.png").click(); await flush(); assert.equal(input.value, "原文字保持"); assert.deepEqual(h.current().draft.attachmentIds, ["original"]); assert.ok(h.byLabel("移除本次图片 已选原图.png"));
  }
});
await test("unknown upload 400 403 404 5xx or unclassified conflict keeps the exact image nonce and never retries on GET", async () => {
  for (const error of [Object.assign(new Error("upload result unknown"), { status: 400 }), Object.assign(new Error("authorization changed after upload"), { status: 403 }), Object.assign(new Error("state could not be read after upload"), { status: 404 }), Object.assign(new Error("upload result unknown"), { status: 503 }), Object.assign(new Error("upload result unknown"), { status: 409, code: "unknown_upload_outcome" })]) {
    let attempts = 0; const h = harness({ options: { async uploadAttachments() { attempts++; throw error; } } }); h.panel.setActive(true); await flush();
    const image = new Blob(["keep"], { type: "image/png" }); image.name = "待核对.png"; h.byLabel("选择图片文件").files = [image]; h.byLabel("选择图片文件").fire("change"); await flush(); h.byText("只保存").click(); await flush();
    const nonce = structuredClone([...h.files.values()].find(item => item.uploadRequest).uploadRequest); assert.equal(h.byLabel("移除本次图片 待核对.png").disabled, true); assert.equal(h.byLabel("添加图片").disabled, true);
    await h.panel.refresh(); assert.equal(attempts, 1); assert.deepEqual(structuredClone([...h.files.values()].find(item => item.uploadRequest).uploadRequest), nonce); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/save" || item.action === "mobile/dialogue/send").length, 0);
  }
});
await test("a rejection after upload acceptance cannot release the already issued image receipt fence", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const image = new Blob(["accepted-image"], { type: "image/png" }); image.name = "已上传待核对.png";
  h.byLabel("选择图片文件").files = [image]; h.byLabel("选择图片文件").fire("change"); await flush(); h.hook(action => { if (action === "mobile/dialogue/draft") throw Object.assign(new Error("选图草稿未保存"), { status: 415, code: "invalid_request" }); });
  h.byText("只保存").click(); await flush(); assert.equal(h.uploads.length, 1); const row = [...h.files.values()].find(item => item.uploadRequest); assert.ok(row); assert.equal(row.files[0], image); assert.equal(h.byLabel("移除本次图片 已上传待核对.png").disabled, true); await h.panel.refresh(); assert.equal(h.uploads.length, 1);
});
await test("lost clear response recovers the exact new session via GET while old later draft and pictures stay scoped", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const old = structuredClone(h.current()), input = h.byLabel("提问或保存想法"); input.value = "旧草稿A"; input.fire("input");
  const image = new Blob(["old-original"], { type: "image/png" }); image.name = "旧讨论图.png"; h.byLabel("选择图片文件").files = [image]; h.byLabel("选择图片文件").fire("change"); await flush();
  h.hook((action, payload) => { if (action !== "mobile/dialogue/clear") return; h.switchSession({ ...old, id: "cleared-b", recordId: "cleared-record-b", revision: 1, draft: { text: "", attachmentIds: [] } }); h.setClearReceipts([{ ...payload, newSessionId: "cleared-b", newRecordId: "cleared-record-b" }]); throw new TypeError("accepted but clear response lost"); });
  h.byText("清空当前讨论").click(); await flush(); const frozen = JSON.parse([...h.storage.values()][0]).pending; assert.equal(frozen.action, "mobile/dialogue/clear"); assert.equal(frozen.payload.sessionId, old.id); assert.equal(h.byText("发送 ↑").disabled, true);
  input.value = "回执遗失后仍留在旧讨论的草稿B"; input.fire("input"); await h.panel.refresh(); const saved = JSON.parse([...h.storage.values()][0]); assert.equal(saved.pending, null); assert.equal(saved.drafts[old.id].text, "回执遗失后仍留在旧讨论的草稿B"); assert.equal(input.value, ""); assert.equal(h.panel.getWorkScope().sessionId, "cleared-b");
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/clear").length, 1); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0); assert.ok([...h.files.values()].some(row => row.fileOwner === old.id && row.files.includes(image))); assert.equal(h.byLabel("移除本次图片 旧讨论图.png"), undefined);
  const reads = h.calls.length; h.events.get("codex:dialogue-result")({ detail: { sessionId: old.id } }); await flush(); assert.equal(h.calls.length, reads);
});
await test("clear recovery after reload uses only its saved nonce and GET proof without opening or clearing again", async () => {
  const storage = new Map(), h = harness({ storage }); h.panel.setActive(true); await flush(); const old = structuredClone(h.current()), input = h.byLabel("提问或保存想法"); input.value = "保留重开前的旧草稿"; input.fire("input"); let proof;
  h.hook((action, payload) => { if (action !== "mobile/dialogue/clear") return; proof = { ...structuredClone(payload), newSessionId: "recovered-b", newRecordId: "recovered-record-b" }; h.switchSession({ ...old, id: proof.newSessionId, recordId: proof.newRecordId, revision: 1, draft: { text: "", attachmentIds: [] } }); throw new TypeError("lost clear response"); });
  h.byText("清空当前讨论").click(); await flush(); const pending = structuredClone(JSON.parse([...storage.values()][0]).pending), resumed = harness({ storage, resumed: h.current() }); resumed.setClearReceipts([proof]); assert.equal(resumed.byLabel("提问或保存想法").value, "保留重开前的旧草稿"); resumed.panel.setActive(true); await flush();
  assert.equal(JSON.parse([...storage.values()][0]).pending, null); assert.equal(resumed.byLabel("提问或保存想法").value, ""); assert.equal(resumed.panel.getWorkScope().sessionId, proof.newSessionId); assert.equal(resumed.calls.some(item => item.payload), false); assert.equal(pending.payload.requestId, proof.requestId); assert.equal(JSON.parse([...storage.values()][0]).drafts[old.id].text, "保留重开前的旧草稿");
});
await test("an unaccepted unknown clear stays pending and only a human click reuses the original request", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "不能重复创建讨论"; input.fire("input"); h.hook(action => { if (action === "mobile/dialogue/clear") throw new TypeError("not known whether accepted"); }); h.byText("清空当前讨论").click(); await flush();
  const pending = structuredClone(JSON.parse([...h.storage.values()][0]).pending); await h.panel.refresh(); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/clear").length, 1); assert.equal(input.value, "不能重复创建讨论");
  h.hook(null); h.byText("清空当前讨论").click(); await flush(); const attempts = h.calls.filter(item => item.action === "mobile/dialogue/clear"); assert.equal(attempts.length, 2); assert.deepEqual(attempts[1].payload, attempts[0].payload); assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(input.value, "");
});
await test("foreign stale or malformed clear receipts cannot release the pending clear or adopt another discussion", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const old = structuredClone(h.current()), input = h.byLabel("提问或保存想法"); input.value = "原讨论仍需保护"; input.fire("input"); let proof;
  h.hook((action, payload) => { if (action !== "mobile/dialogue/clear") return; proof = { ...structuredClone(payload), newSessionId: "proof-b", newRecordId: "proof-record-b" }; h.switchSession({ ...old, id: proof.newSessionId, recordId: proof.newRecordId, revision: 1, draft: { text: "", attachmentIds: [] } }); throw new TypeError("lost"); }); h.byText("清空当前讨论").click(); await flush();
  const pending = structuredClone(JSON.parse([...h.storage.values()][0]).pending); for (const bad of [{ ...proof, requestId: "foreign" }, { ...proof, clientId: randomUUID() }, { ...proof, expectedRevision: proof.expectedRevision + 1 }, { ...proof, newRecordId: "wrong-record" }, { ...proof, unexpected: true }]) { h.setClearReceipts([bad]); await h.panel.refresh(); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending); assert.equal(input.value, "原讨论仍需保护"); assert.equal(h.panel.getWorkScope().sessionId, old.id); }
  h.setClearReceipts([proof]); h.current().isCurrent = false; await h.panel.refresh(); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending); h.current().isCurrent = true; await h.panel.refresh(); assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/clear").length, 1);
});
await test("a definite clear rejection releases only its unsent nonce and clear cannot interrupt Chinese composition", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "保留中文输入"; input.fire("compositionstart"); h.byText("清空当前讨论").click(); await flush(); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/clear").length, 0); input.fire("compositionend");
  h.hook(action => { if (action === "mobile/dialogue/clear") throw Object.assign(new Error("草稿版本冲突，未清空"), { status: 409, code: "revision_conflict" }); }); h.byText("清空当前讨论").click(); await flush(); assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(input.value, "保留中文输入"); assert.equal(h.current().id, "session-a"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/send").length, 0);
});
await test("sidebar opens without a request or keyboard focus and restores the exact draft and scroll on Escape", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); h.uploadedImage("original", "原图.png"); h.current().draft.attachmentIds = ["original"]; await h.panel.refresh();
  const input = h.byLabel("提问或保存想法"), toggle = h.byClass("dialogue-sidebar-toggle"), sidebar = h.byClass("dialogue-sidebar"); input.value = "还在中文选词，保留原图和草稿"; input.fire("input"); input.fire("compositionstart"); input.focus();
  h.runtime.window.scrollY = 360; const before = h.calls.length, stored = [...h.storage.values()][0], source = structuredClone(h.current()); toggle.click();
  assert.equal(sidebar.open, true); assert.equal(toggle.attributes["aria-expanded"], "true"); assert.equal(h.runtime.document.activeElement, h.byLabel("关闭侧栏")); assert.equal(h.runtime.document.body.style.position, "fixed"); assert.equal(h.runtime.document.body.style.top, "-360px");
  assert.equal(h.calls.length, before); assert.equal([...h.storage.values()][0], stored); assert.deepEqual(h.current(), source); assert.equal(input.value, "还在中文选词，保留原图和草稿");
  let prevented = false; sidebar.fire("keydown", { key: "Escape", preventDefault() { prevented = true; } }); await flush();
  assert.equal(prevented, true); assert.equal(sidebar.open, false); assert.equal(toggle.attributes["aria-expanded"], "false"); assert.equal(h.runtime.document.activeElement, toggle); assert.equal(h.runtime.document.body.style.position, ""); assert.equal(h.runtime.document.body.style.overflow, ""); assert.equal(h.runtime.window.scrollY, 360); assert.equal(h.calls.length, before);
  input.fire("compositionend");
});
await test("sidebar traps Tab on its last action or loaded idea and closes only on the backdrop or close action", async () => {
  const h = harness(); await activate(h); const sidebar = h.byClass("dialogue-sidebar"), close = h.byLabel("关闭侧栏"), toggle = h.byClass("dialogue-sidebar-toggle");
  assert.equal(toggle.attributes["aria-label"], "切换讨论"); toggle.click();
  close.focus(); sidebar.fire("keydown", { key: "Tab", shiftKey: true }); assert.equal(h.runtime.document.activeElement, h.byText("关联想法"));
  sidebar.fire("keydown", { key: "Tab" }); assert.equal(h.runtime.document.activeElement, close);
  h.byText("关联想法").click(); await flush(); toggle.click();
  const lastIdea = h.byClass("dialogue-sidebar-idea-list").children.at(-1); assert.ok(lastIdea);
  close.focus(); sidebar.fire("keydown", { key: "Tab", shiftKey: true }); assert.equal(h.runtime.document.activeElement, lastIdea);
  sidebar.fire("keydown", { key: "Tab" }); assert.equal(h.runtime.document.activeElement, close);
  sidebar.fire("click", { target: sidebar, clientX: 280, clientY: 550 }); assert.equal(sidebar.open, true);
  sidebar.fire("click", { target: sidebar, clientX: 370, clientY: 300 }); assert.equal(sidebar.open, false); assert.equal(h.runtime.document.body.style.position, "");
  h.byClass("dialogue-sidebar-toggle").click(); close.click(); assert.equal(sidebar.open, false); assert.equal(h.runtime.document.activeElement, h.byClass("dialogue-sidebar-toggle"));
});
await test("sidebar navigation reuses saved ideas and the current discussion without clearing edits or changing identity", async () => {
  const h = harness(); h.panel.setActive(true); await flush(); const input = h.byLabel("提问或保存想法"); input.value = "回到这条讨论再继续"; input.fire("input"); const source = structuredClone(h.current()); h.runtime.window.scrollY = 210;
  h.byClass("dialogue-sidebar-toggle").click(); h.byText("关联想法").click(); await flush(); assert.equal(h.root.dataset.view, "ideas"); assert.equal(h.byClass("dialogue-sidebar").open, false); assert.equal(input.value, "回到这条讨论再继续");
  const search = h.byLabel("搜索想法"); search.value = "裙子"; search.fire("input"); await flush(); h.runtime.window.scrollY = 390; h.byClass("dialogue-idea-row").click(); await flush(); const body = h.byLabel("想法内容"); body.value = "尚未提交的正文修改"; body.fire("input");
  h.byClass("dialogue-sidebar-toggle").click(); h.byText("浏览器与订阅").click(); await flush(); assert.equal(h.root.dataset.view, "chat"); assert.equal(h.runtime.window.scrollY, 210); assert.equal(input.value, "回到这条讨论再继续"); assert.equal(h.current().id, source.id); assert.equal(h.current().recordId, source.recordId);
  h.byClass("dialogue-sidebar-toggle").click(); h.byText("关联想法").click(); await flush(); assert.equal(search.value, "裙子"); assert.equal(h.runtime.window.scrollY, 390); h.byClass("dialogue-idea-row").click(); await flush(); assert.equal(body.value, "尚未提交的正文修改");
  assert.equal(h.calls.some(item => ["mobile/dialogue/send", "mobile/dialogue/clear", "mobile/dialogue/save", "mobile/idea/update"].includes(item.action)), false);
});
await test("only discussion shortcuts remain in the sidebar and offline connection requires an explicit action", async () => {
  for (const offline of [false, true]) {
    const connections = [], h = harness({ offline, options: { phone: true, onConnect(view) { connections.push(view); } } }); await activate(h);
    const title = offline ? "ChatGPT" : "浏览器与订阅";
    assert.equal(h.byClass("dialogue-title").textContent, title);
    assert.equal(h.byClass("dialogue-more").children[0].textContent, "选项");
    assert.doesNotMatch(h.byClass("dialogue-menu").textContent, /ChatGPT API|计划收件箱|Plan/);
    assert.equal(h.byText("想法"), undefined); assert.equal(h.byClass("dialogue-sidebar-more"), undefined);
    const input = h.byLabel("提问或保存想法"); input.value = "切换讨论也保留"; input.fire("input"); const before = h.calls.length;
    h.byClass("dialogue-sidebar-toggle").click();
    assert.deepEqual(h.byClass("dialogue-sidebar-nav").children.map(button => button.textContent), [title, "关联想法"]);
    h.byText(title).click(); await flush(); assert.equal(h.byClass("dialogue-sidebar").open, false);
    assert.deepEqual(connections, []); assert.equal(h.calls.length, before);
    if (offline) {
      h.byText("打开 ChatGPT · API ↗").click(); assert.deepEqual(connections, ["api"]);
      assert.equal(h.byText("浏览器与订阅 ↗"), undefined);
      assert.deepEqual(connections, ["api"]);
    }
    assert.equal(input.value, "切换讨论也保留"); assert.equal(h.calls.length, before);
  }
});
await test("deactivation pagehide and clear release sidebar scroll locks without focusing a hidden panel", async () => {
  for (const leave of [h => h.panel.setActive(false), h => h.events.get("pagehide")(), h => h.panel.clear()]) {
    const h = harness(); h.panel.setActive(true); await flush(); h.runtime.document.body.style.overflow = "clip"; h.runtime.window.scrollY = 280; h.byClass("dialogue-sidebar-toggle").click(); const focused = h.runtime.document.activeElement; leave(h);
    assert.equal(h.byClass("dialogue-sidebar").open, false); assert.equal(h.runtime.document.body.style.position, ""); assert.equal(h.runtime.document.body.style.overflow, "clip"); assert.equal(h.runtime.window.scrollY, 280); assert.equal(h.runtime.document.activeElement, focused);
  }
});
await test("topbar displays only host-provided connection state and the actual idea title", async () => {
  const h = harness(), badge = h.byClass("dialogue-connection"); assert.equal(badge.hidden, true); const before = h.calls.length; h.panel.setConnectionStatus("已连接", true); assert.equal(badge.textContent, "已连接"); assert.equal(badge.dataset.connected, "true"); assert.equal(h.calls.length, before);
  h.panel.setConnectionStatus("连接中断", false); assert.equal(badge.dataset.connected, "false"); h.panel.setConnectionStatus("", undefined); assert.equal(badge.hidden, true);
  const known = harness({ options: { getConnectionStatus: () => ({ text: "正在连接电脑", connected: false }) } }); assert.equal(known.byClass("dialogue-connection").textContent, "正在连接电脑"); assert.equal(known.byClass("dialogue-connection").hidden, false);
  h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); assert.equal(h.byClass("dialogue-title").textContent, "裙子双模式"); h.byText("继续讨论").click(); await flush(); assert.equal(h.byClass("dialogue-title").textContent, "裙子双模式"); assert.equal(h.calls.some(item => item.action === "mobile/dialogue/send"), false);
});
await test("returning from idea B cannot borrow its title for idea A discussion without a source task", async () => {
  const h = harness(); h.ideas.push({ id: "idea-2", revision: 1, title: "B：另一个想法", body: "与 A 不同的主题", archived: false, executionDraft: "", keyPoints: [] }); h.panel.setActive(true); await flush();
  await h.panel.openIdea("idea-1"); h.byText("继续讨论").click(); await flush(); const source = structuredClone(h.current()); assert.equal(source.ideaId, "idea-1"); assert.equal(h.value().detail.sourceTask, undefined);
  const input = h.byLabel("提问或保存想法"); input.value = "只继续 A 的讨论"; input.fire("input"); h.byClass("dialogue-sidebar-toggle").click(); h.byText("关联想法").click(); await flush(); await h.panel.openIdea("idea-2"); assert.equal(h.byClass("dialogue-title").textContent, "B：另一个想法");
  h.byClass("dialogue-sidebar-toggle").click(); h.byText("浏览器与订阅").click(); await flush(); assert.equal(h.byClass("dialogue-title").textContent, "想法讨论"); assert.doesNotMatch(h.byClass("dialogue-context").textContent, /B：另一个想法/); assert.equal(h.current().ideaId, source.ideaId); assert.equal(h.current().recordId, source.recordId); assert.equal(h.current().id, source.id); assert.equal(input.value, "只继续 A 的讨论");
  h.hook(action => { if (!action.startsWith("mobile/dialogue?")) return; const data = h.value(); data.detail.sourceTask = { ideaId: "idea-2", title: "B：另一个想法" }; return data; }); await h.panel.refresh(); assert.equal(h.byClass("dialogue-title").textContent, "想法讨论"); assert.doesNotMatch(h.byClass("dialogue-context").textContent, /B：另一个想法/); h.hook(null);
  h.byText("发送 ↑").click(); await flush(); const sent = h.calls.filter(item => item.action === "mobile/dialogue/send"); assert.equal(sent.length, 1); assert.equal(sent[0].payload.sessionId, source.id); assert.equal(sent[0].payload.text, "只继续 A 的讨论"); assert.equal(h.current().ideaId, "idea-1"); assert.equal(h.current().recordId, source.recordId);
});
await test("sidebar lists only up to six already read ideas in order and replaces keyboard targets on refresh", async () => {
  const h = harness(); h.projects.push({ id: "project-a", name: "原有项目" }); h.ideas[0].projectId = "project-a";
  for (let n = 2; n <= 8; n++) h.ideas.push({ ...structuredClone(h.ideas[0]), id: `idea-${n}`, title: `已存想法 ${n}` });
  h.panel.setActive(true); await flush(); const sidebar = h.byClass("dialogue-sidebar"), list = h.byClass("dialogue-sidebar-idea-list"), section = h.byClass("dialogue-sidebar-ideas"), before = h.calls.length;
  h.byClass("dialogue-sidebar-toggle").click(); assert.equal(list.children.length, 0); assert.match(section.textContent, /先打开想法列表/); assert.equal(h.calls.length, before); h.byLabel("关闭侧栏").click();
  void h.panel.showIdeas(); await flush(); h.byClass("dialogue-sidebar-toggle").click();
  assert.deepEqual(list.children.map(item => item.children[0].textContent), ["裙子双模式", "已存想法 2", "已存想法 3", "已存想法 4", "已存想法 5", "已存想法 6"]);
  assert.match(list.children[0].textContent, /原有项目.*10\/5/); assert.match(section.children[1].textContent, /未归档想法.*全部项目.*前 6 条/); assert.doesNotMatch(section.textContent, /本机编辑草稿|执行中|任务数/);
  const removed = list.children[4]; removed.focus(); let prevented = false; sidebar.fire("keydown", { key: "Tab", preventDefault() { prevented = true; } }); assert.equal(prevented, false); assert.equal(h.runtime.document.activeElement, removed);
  h.byLabel("关闭侧栏").click(); h.ideas.splice(1); await h.panel.refresh(); h.byClass("dialogue-sidebar-toggle").click(); assert.equal(list.children.length, 1);
  removed.focus(); sidebar.fire("keydown", { key: "Tab" }); assert.equal(h.runtime.document.activeElement, h.byLabel("关闭侧栏"));
  list.children[0].focus(); prevented = false; sidebar.fire("keydown", { key: "Tab", preventDefault() { prevented = true; } }); assert.equal(prevented, true); assert.equal(h.runtime.document.activeElement, h.byLabel("关闭侧栏"));
  h.panel.clear(); assert.equal(list.children.length, 0); assert.match(section.textContent, /先打开想法列表/);
});
await test("sidebar names the loaded search project and archive scope while a newer filter is still unread", async () => {
  const h = harness(); h.projects.push({ id: "project-a", name: "设计项目" }); h.ideas[0].projectId = "project-a"; h.ideas.push({ ...structuredClone(h.ideas[0]), id: "archived-a", title: "归档原想法", archived: true }); h.panel.setActive(true); await flush(); void h.panel.showIdeas(); await flush();
  const search = h.byLabel("搜索想法"), project = h.byLabel("按项目筛选"); search.value = "裙子"; search.fire("input"); await flush(); project.value = "project-a"; project.fire("change"); await flush();
  const section = h.byClass("dialogue-sidebar-ideas"), list = h.byClass("dialogue-sidebar-idea-list"), wait = deferred(); h.hook(action => action.startsWith("mobile/ideas?") ? wait.promise : undefined); search.value = "尚未读取的新词"; search.fire("input"); h.byClass("dialogue-sidebar-toggle").click();
  assert.match(section.children[1].textContent, /未归档想法.*设计项目.*搜索「裙子」/); assert.doesNotMatch(section.children[1].textContent, /尚未读取/); h.byLabel("关闭侧栏").click();
  wait.resolve({ ideas: [], projects: h.projects }); await flush(); h.hook(null); h.byClass("dialogue-sidebar-toggle").click(); assert.equal(list.children.length, 0); assert.match(section.children[1].textContent, /搜索「尚未读取的新词」.*当前筛选下没有想法/); h.byLabel("关闭侧栏").click();
  h.byText("查看归档").click(); await flush(); h.byClass("dialogue-sidebar-toggle").click(); assert.match(section.children[1].textContent, /^归档想法/); assert.equal(list.children[0].children[0].textContent, "归档原想法"); assert.match(list.children[0].textContent, /已归档/);
  assert.equal(h.calls.some(item => ["mobile/dialogue/open", "mobile/dialogue/send", "mobile/idea/update"].includes(item.action)), false);
});
await test("a sidebar idea opens its original record and returns to the exact chat draft without replacing list scroll", async () => {
  const h = harness(); h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", title: "B 的原记录", body: "B 的已保存正文", workflowRecordId: "record-b-saved" }); h.panel.setActive(true); await flush(); h.runtime.window.scrollY = 210;
  void h.panel.showIdeas(); await flush(); h.runtime.window.scrollY = 380; h.byClass("dialogue-idea-row").click(); await flush(); h.byText("‹ 返回").click(); await flush(); assert.equal(h.runtime.window.scrollY, 380); h.byText("‹ 返回").click(); await flush();
  const input = h.byLabel("提问或保存想法"), source = structuredClone(h.current()); input.value = "A 讨论的本机草稿\n第二行也保留"; input.fire("input"); h.runtime.window.scrollY = 640; const before = h.calls.length;
  h.byClass("dialogue-sidebar-toggle").click(); h.byClass("dialogue-sidebar-idea-list").children[1].click(); await flush(); assert.equal(h.root.dataset.view, "detail"); assert.equal(h.byLabel("想法内容").value, "B 的已保存正文"); assert.equal(h.byClass("dialogue-title").textContent, "B 的原记录");
  assert.equal(h.current().id, source.id); assert.equal(h.current().recordId, source.recordId); assert.equal(h.panel.getWorkScope().recordId, source.recordId); assert.equal(h.calls.slice(before).filter(item => item.action === "mobile/idea?id=idea-2").length, 1);
  assert.equal(h.calls.slice(before).some(item => ["mobile/dialogue/open", "mobile/dialogue/send", "mobile/dialogue/save", "mobile/idea/update"].includes(item.action)), false);
  h.byText("‹ 返回").click(); await flush(); assert.equal(h.root.dataset.view, "chat"); assert.equal(h.runtime.window.scrollY, 640); assert.equal(input.value, "A 讨论的本机草稿\n第二行也保留");
  void h.panel.showIdeas(); await flush(); assert.equal(h.runtime.window.scrollY, 380); assert.equal(JSON.parse([...h.storage.values()][0]).listScroll, 380);
});
await test("sidebar switching keeps independent body execution and point drafts with accurate local markers", async () => {
  const h = harness(); for (let n = 2; n <= 4; n++) h.ideas.push({ ...structuredClone(h.ideas[0]), id: `idea-${n}`, title: `想法 ${n}`, body: `已保存正文 ${n}`, executionDraft: `已保存执行稿 ${n}` }); h.panel.setActive(true); await flush(); void h.panel.showIdeas(); await flush();
  const choose = async index => { h.byClass("dialogue-sidebar-toggle").click(); h.byClass("dialogue-sidebar-idea-list").children[index].click(); await flush(); };
  await choose(0); h.byLabel("想法内容").value = "A 正文只留在本机"; h.byLabel("想法内容").fire("input");
  await choose(1); h.byText("执行稿").click(); h.byLabel("执行稿").value = "B 执行稿尚未交给 Codex"; h.byLabel("执行稿").fire("input");
  await choose(2); h.byText("编辑").click(); h.byLabel("编辑长期要点").value = "C 长期要点草稿"; h.byLabel("编辑长期要点").fire("input"); h.byLabel("要点类型").value = "decision"; h.byLabel("要点类型").fire("change");
  await choose(0); assert.equal(h.byLabel("想法内容").value, "A 正文只留在本机"); h.byClass("dialogue-sidebar-toggle").click(); const rows = h.byClass("dialogue-sidebar-idea-list").children;
  assert.deepEqual(rows.map(item => /本机编辑草稿/.test(item.textContent)), [true, true, true, false]); assert.equal(rows[0].attributes["aria-current"], "page"); rows[1].click(); await flush(); h.byText("执行稿").click(); assert.equal(h.byLabel("执行稿").value, "B 执行稿尚未交给 Codex");
  await choose(2); assert.equal(h.byLabel("编辑长期要点").value, "C 长期要点草稿"); assert.equal(h.byLabel("要点类型").value, "decision");
  const saved = JSON.parse([...h.storage.values()][0]); assert.equal(saved.editDrafts["idea-1"].body, "A 正文只留在本机"); assert.equal(saved.editDrafts["idea-2"].executionDraft, "B 执行稿尚未交给 Codex"); assert.equal(saved.pointDrafts["idea-3"].text, "C 长期要点草稿");
  assert.equal(h.calls.some(item => ["mobile/dialogue/open", "mobile/dialogue/send", "mobile/idea/update"].includes(item.action)), false);
});
await test("a new idea read hides and disables A until its own receipt and late B cannot replace C", async () => {
  const executed = [], h = harness({ options: { onExecution(value) { executed.push(value); } } }); h.ideas.push({ ...structuredClone(h.ideas[0]), id: "idea-2", title: "B 读取记录", body: "B 正文" }, { ...structuredClone(h.ideas[0]), id: "idea-3", title: "C 读取记录", body: "C 正文" }); h.panel.setActive(true); await flush(); await h.panel.openIdea("idea-1"); h.byLabel("想法内容").value = "A 必须保留的修改"; h.byLabel("想法内容").fire("input");
  const b = deferred(), c = deferred(), bValue = { idea: structuredClone(h.ideas[1]), detail: null }, cValue = { idea: structuredClone(h.ideas[2]), detail: null }; h.hook(action => action === "mobile/idea?id=idea-2" ? b.promise : action === "mobile/idea?id=idea-3" ? c.promise : undefined); const openingB = h.panel.openIdea("idea-2");
  assert.equal(h.byLabel("想法内容").value, ""); assert.equal(h.byLabel("想法标题").value, ""); assert.equal(h.byLabel("想法内容").disabled, true); assert.equal(h.byText("继续讨论").disabled, true); assert.equal(h.byText("执行稿").disabled, true); assert.equal(h.byText("归档想法").disabled, true); assert.equal(h.byText("交给 Codex").disabled, true); assert.match(h.byClass("dialogue-notice").textContent, /正在读取想法/); assert.equal(h.byText("编辑"), undefined);
  h.byText("继续讨论").click(); h.byText("执行稿").click(); h.byText("交给 Codex").click(); h.byText("归档想法").click(); const openingC = h.panel.openIdea("idea-3"); c.resolve(cValue); await openingC;
  assert.equal(h.byLabel("想法内容").value, "C 正文"); assert.equal(h.byLabel("想法内容").disabled, false); assert.equal(h.byClass("dialogue-title").textContent, "C 读取记录"); assert.equal(h.byClass("dialogue-notice").textContent, ""); b.resolve(bValue); await openingB;
  assert.equal(h.byLabel("想法内容").value, "C 正文"); assert.equal(h.byClass("dialogue-title").textContent, "C 读取记录"); h.hook(null); await h.panel.openIdea("idea-1"); assert.equal(h.byLabel("想法内容").value, "A 必须保留的修改");
  assert.equal(executed.length, 0); assert.equal(h.calls.some(item => ["mobile/dialogue/open", "mobile/dialogue/send", "mobile/idea/update", "mobile/idea/archive"].includes(item.action)), false);
});
await test("fresh answers behind the sidebar preserve both history and bottom positions while the body is fixed", async () => {
  for (const position of [20, 1400]) {
    const h = harness(); h.message({ id: "old-user", role: "user", text: "原讨论" }); h.panel.setActive(true); await flush(); h.runtime.window.scrollY = position; h.byClass("dialogue-sidebar-toggle").click(); h.runtime.window.scrollY = 0; h.scrolls.length = 0;
    h.message({ id: `new-${position}`, role: "assistant", text: "新回复也在原讨论" }); await h.panel.refresh(); assert.equal(h.byClass("dialogue-sidebar").open, true); assert.equal(h.scrolls.length, 0); assert.equal(h.runtime.document.body.style.top, `-${position}px`); assert.equal(h.byText("有新回复 ↓").hidden, false);
    h.byLabel("关闭侧栏").click(); assert.equal(h.runtime.window.scrollY, position); h.byText("有新回复 ↓").click(); assert.equal(h.runtime.window.scrollY, 2000);
  }
});
await test("a deferred fresh-answer scroll checks current view sidebar and discussion identity", async () => {
  for (const leave of ["detail", "sidebar", "another-discussion", "inactive"]) {
    const h = harness(); h.message({ id: "old-user", role: "user", text: "原讨论" }); h.panel.setActive(true); await flush(); h.runtime.window.scrollY = 1400; const frames = []; h.runtime.requestAnimationFrame = callback => frames.push(callback); h.message({ id: "fresh-answer", role: "assistant", text: "等待绘制的新回复" }); await h.panel.refresh(); assert.equal(frames.length, 1);
    if (leave === "detail") await h.panel.openIdea("idea-1"); else if (leave === "sidebar") h.byClass("dialogue-sidebar-toggle").click(); else if (leave === "inactive") h.panel.setActive(false); else { h.switchSession({ ...h.current(), id: "session-other", recordId: "record-other" }); await h.panel.refresh(); }
    h.scrolls.length = 0; frames.forEach(callback => callback()); assert.equal(h.scrolls.length, 0, leave);
  }
  const h = harness(); h.panel.setActive(true); await flush(); h.runtime.window.scrollY = 1400; const frames = []; h.runtime.requestAnimationFrame = callback => frames.push(callback); h.message({ id: "same-discussion-answer", role: "assistant", text: "仍在同一讨论底部" }); await h.panel.refresh(); h.scrolls.length = 0; frames.forEach(callback => callback()); assert.equal(h.scrolls.at(-1).top, 2000);
});
await test("return scroll callbacks cannot move a cleared or inactive host after list loading", async () => {
  for (const entry of ["ideas", "back"]) for (const leave of ["clear", "inactive"]) {
    const h = harness(); h.panel.setActive(true); await flush(); if (entry === "back") await h.panel.openIdea("idea-1");
    const frames = [], wait = deferred(); h.runtime.requestAnimationFrame = callback => frames.push(callback); h.hook(action => action.startsWith("mobile/ideas?") ? wait.promise : undefined);
    const opening = entry === "ideas" ? h.panel.showIdeas() : (h.byText("‹ 返回").click(), null); await until(() => h.calls.some(item => item.action.startsWith("mobile/ideas?")), "list read started");
    leave === "clear" ? h.panel.clear() : h.panel.setActive(false); wait.resolve({ ideas: h.ideas, projects: h.projects }); if (opening) await opening; await flush(); h.scrolls.length = 0; frames.forEach(callback => callback()); assert.equal(h.scrolls.length, 0, `${entry} / ${leave}`);
  }
  for (const leave of ["clear", "inactive"]) {
    const h = harness(); h.panel.setActive(true); await flush(); void h.panel.showIdeas(); await flush(); const frames = []; h.runtime.requestAnimationFrame = callback => frames.push(callback); h.byText("‹ 返回").click(); assert.equal(frames.length, 1);
    leave === "clear" ? h.panel.clear() : h.panel.setActive(false); h.scrolls.length = 0; frames.forEach(callback => callback()); assert.equal(h.scrolls.length, 0, `chat / ${leave}`);
  }
});
await test("native fetch JSON completed after clear or deactivation cannot refill sidebar ideas or old detail", async () => {
  for (const entry of ["ideas", "detail"]) for (const leave of ["clear", "inactive"]) for (const status of [200, 409]) {
    const connections = [], h = harness({ session: false, transport: resultTransport(), options: { onConnectionState(value) { connections.push(value); } } }); await activate(h);
    h.byClass("dialogue-sidebar-toggle").click(); h.byLabel("关闭侧栏").click(); const nativeFetch = h.runtime.fetch, wait = deferred(); let parsing = false, body;
    h.runtime.fetch = async (url, options) => {
      const response = await nativeFetch(url, options), path = new URL(url, h.runtime.location.origin).pathname;
      if (!path.endsWith(entry === "ideas" ? "/mobile/ideas" : "/mobile/idea")) return response;
      body = await response.json(); return { ok: status === 200, status, json() { parsing = true; return wait.promise; } };
    };
    const reading = entry === "ideas" ? h.panel.showIdeas() : h.panel.openIdea("idea-1"); await until(() => parsing, "native response JSON is pending"); const notice = h.byClass("dialogue-notice").textContent, before = connections.length;
    leave === "clear" ? h.panel.clear() : h.panel.setActive(false); h.scrolls.length = 0; wait.resolve(status === 200 ? body : { ...body, error: "旧页面的过期错误" }); await reading; await flush();
    assert.equal(h.byClass("dialogue-sidebar-idea-list").children.length, 0, `${entry} / ${leave} / ${status}`); assert.match(h.byClass("dialogue-sidebar-ideas").textContent, /先打开想法列表/); assert.equal(h.byClass("dialogue-ideas-list").children.length, 0);
    assert.equal(h.byLabel("想法内容").value, ""); assert.equal(h.byLabel("想法标题").value, ""); assert.equal(h.byText("编辑"), undefined); assert.equal(h.scrolls.length, 0); assert.equal(h.byClass("dialogue-notice").textContent, notice);
    assert.equal(connections.length, before, "late or inactive JSON must not report a restored connection"); if (leave === "clear") { assert.equal(h.root.hidden, true); assert.equal(h.panel.getWorkScope(), null); }
    if (entry === "detail") { assert.equal(h.byLabel("想法内容").disabled, true); assert.equal(h.byText("继续讨论").disabled, true); }
    assert.equal(h.calls.some(item => ["mobile/dialogue/open", "mobile/dialogue/send", "mobile/dialogue/save", "mobile/idea/update"].includes(item.action)), false);
  }
});
await test("adapter call receipts after clear or deactivation cannot repopulate idea caches or details", async () => {
  for (const entry of ["ideas", "detail"]) for (const leave of ["clear", "inactive"]) {
    const h = harness({ session: false }); await activate(h); h.byClass("dialogue-sidebar-toggle").click(); h.byLabel("关闭侧栏").click(); const wait = deferred(); let started = false;
    h.hook(action => { if (!action.startsWith(entry === "ideas" ? "mobile/ideas?" : "mobile/idea?")) return; started = true; return wait.promise; });
    const reading = entry === "ideas" ? h.panel.showIdeas() : h.panel.openIdea("idea-1"); await until(() => started, "adapter read is pending"); leave === "clear" ? h.panel.clear() : h.panel.setActive(false); h.scrolls.length = 0;
    wait.resolve(entry === "ideas" ? { ideas: structuredClone(h.ideas), projects: [] } : { idea: structuredClone(h.ideas[0]), detail: null }); await reading; await flush();
    assert.equal(h.byClass("dialogue-sidebar-idea-list").children.length, 0); assert.match(h.byClass("dialogue-sidebar-ideas").textContent, /先打开想法列表/); assert.equal(h.byClass("dialogue-ideas-list").children.length, 0); assert.equal(h.byLabel("想法内容").value, ""); assert.equal(h.byText("编辑"), undefined); assert.equal(h.scrolls.length, 0);
    if (entry === "detail") assert.equal(h.byText("继续讨论").disabled, true); assert.equal(h.calls.some(item => ["mobile/dialogue/open", "mobile/dialogue/send", "mobile/dialogue/save", "mobile/idea/update"].includes(item.action)), false);
  }
});
await test("caller continuations recheck activity and generation after a native call has already returned", async () => {
  for (const entry of ["ideas", "detail"]) for (const leave of ["clear", "inactive"]) {
    let armed = false, left = false;
    const h = harness({ session: false, transport: resultTransport(), options: { onConnectionState(connected) { if (connected && armed) { armed = false; queueMicrotask(() => { left = true; leave === "clear" ? h.panel.clear() : h.panel.setActive(false); }); } } } }); await activate(h); h.byClass("dialogue-sidebar-toggle").click(); h.byLabel("关闭侧栏").click(); h.scrolls.length = 0;
    armed = true; await (entry === "ideas" ? h.panel.showIdeas() : h.panel.openIdea("idea-1")); await flush(); assert.equal(left, true, "host leaves between call result and caller continuation");
    assert.equal(h.byClass("dialogue-sidebar-idea-list").children.length, 0); assert.match(h.byClass("dialogue-sidebar-ideas").textContent, /先打开想法列表/); assert.equal(h.byClass("dialogue-ideas-list").children.length, 0); assert.equal(h.byLabel("想法内容").value, ""); assert.equal(h.byText("编辑"), undefined); assert.equal(h.scrolls.length, 0);
    if (entry === "detail") assert.equal(h.byText("继续讨论").disabled, true); assert.equal(h.calls.some(item => ["mobile/dialogue/open", "mobile/dialogue/send", "mobile/dialogue/save", "mobile/idea/update"].includes(item.action)), false);
  }
});
await test("old native fetch aborts cannot mark a newly activated host disconnected", async () => {
  for (const leave of ["clear-and-reactivate", "inactive", "active"]) {
    const connections = [], h = harness({ session: false, transport: resultTransport(), options: { onConnectionState(value) { connections.push(value); } } }); await activate(h);
    const nativeFetch = h.runtime.fetch, wait = deferred(); let started = false, signal;
    h.runtime.fetch = (url, options) => { if (new URL(url, h.runtime.location.origin).pathname.endsWith("/mobile/idea")) { started = true; signal = options.signal; return wait.promise; } return nativeFetch(url, options); };
    const reading = h.panel.openIdea("idea-1"); await until(() => started, "native fetch is pending");
    if (leave === "clear-and-reactivate") { h.panel.clear(); assert.equal(signal.aborted, true); await activate(h); } else if (leave === "inactive") h.panel.setActive(false);
    const before = connections.length, notice = h.byClass("dialogue-notice").textContent; h.scrolls.length = 0; wait.resolve(Promise.reject(Object.assign(new Error("fixture old abort"), { name: "AbortError" }))); await reading; await flush();
    assert.equal(connections.length, before + (leave === "active" ? 1 : 0)); if (leave === "active") assert.equal(connections.at(-1), false); else assert.equal(h.byClass("dialogue-notice").textContent, notice);
    assert.equal(h.byLabel("想法内容").value, ""); assert.equal(h.byText("编辑"), undefined); assert.equal(h.scrolls.length, 0);
  }
});
const guideReply = h => ({ id: "e".repeat(32), role: "assistant", text: "  Guide 的原文\n<script>只是文字</script>\n保留尾换行\n", createdAt: "2026-10-07T11:00:00Z", attachmentIds: [], guideSource: {
  kind: "codex_guide", author: "Codex Guide", messageId: "e".repeat(32), clientId: h.current().clientId, sessionId: h.current().id, recordId: h.current().recordId,
  sourceUserMessageId: "c".repeat(32), sourceGuideChatId: randomUUID(), requestId: randomUUID(), textSha256: textHash("  Guide 的原文\n<script>只是文字</script>\n保留尾换行\n")
} });
await test("Guide reply arrives through the original idle SSE cursor and preserves ChatGPT answer IME draft and tier", async () => {
  const h = streamHarness(); h.message({ id: "c".repeat(32), role: "user", text: "Guide，看到了请在这里回复" }); h.message({ id: "a".repeat(32), role: "assistant", text: "原 ChatGPT 回答保留" }); await activate(h);
  const input = h.byLabel("提问或保存想法"); input.value = "还在输入的中文草稿"; input.fire("input"); input.fire("compositionstart"); const tier = h.byLabel("回答档位").value, reads = dialogueReads(h), reply = guideReply(h), cursor = "f".repeat(64);
  h.message(reply); h.result(cursor, "idle"); h.transport.connections.at(-1).frame("dialogue.result", resultFrame(h, cursor, "idle")); await flush();
  assert.equal(dialogueReads(h), reads); assert.equal(h.byClass("dialogue-messages").children.length, 2); input.fire("compositionend"); await until(() => dialogueReads(h) > reads, "Guide result refresh waits for composition release"); await flush();
  const rows = h.byClass("dialogue-messages").children; assert.equal(rows.length, 3); assert.equal(rows[1].children[0].children[0].textContent, "来源未确认"); assert.equal(rows[1].children[1].textContent, "原 ChatGPT 回答保留");
  assert.equal(rows[2].children[0].children[0].textContent, "电脑 · Codex Guide"); assert.equal(rows[2].dataset.author, "codex_guide"); assert.equal(rows[2].children[1].textContent, reply.text); assert.equal(rows[2].children.some(node => node.className === "dialogue-message-note"), false);
  assert.equal(input.value, "还在输入的中文草稿"); assert.equal(h.byLabel("回答档位").value, tier); assert.equal(h.calls.some(item => item.payload), false); h.panel.clear();
});
await test("foreign or malformed Guide provenance cannot borrow the current conversation or ChatGPT author", async () => {
  for (const alter of [value => { value.guideSource.sessionId = "9".repeat(32); }, value => { value.guideSource.clientId = randomUUID(); }, value => { value.guideSource.recordId = "9".repeat(32); }, value => { value.guideSource.messageId = "9".repeat(32); }, value => { value.guideSource.sourceUserMessageId = "9".repeat(32); }, value => { value.guideSource.sourceGuideChatId = "invalid"; }, value => { value.guideSource.author = "ChatGPT"; }, value => { value.guideSource.textSha256 = "invalid"; }, value => { value.role = "user"; }]) {
    const h = streamHarness(); h.message({ id: "c".repeat(32), role: "user", text: "原消息" }); await activate(h); const reply = guideReply(h); alter(reply); h.message(reply); await h.panel.refresh();
    assert.equal(h.byClass("dialogue-messages").children.length, 1); assert.doesNotMatch(h.byClass("dialogue-messages").textContent, /Guide 的原文|Codex Guide|ChatGPT/); assert.equal(h.calls.some(item => item.payload), false); h.panel.clear();
  }
});
await test("a Guide reply never receives a model completion label even from an inconsistent job projection", async () => {
  const h = streamHarness(); h.message({ id: "c".repeat(32), role: "user", text: "原消息" }); await activate(h); const reply = guideReply(h); h.message(reply);
  h.setJobs([{ recordId: h.current().recordId, status: "succeeded", result: { messageId: reply.id, text: reply.text, source: "chatgpt_subscription", terminalEventObserved: true, terminalStatus: "completed", completionEvidence: "response.completed", actualModel: "inconsistent-fixture-model" } }]); await h.panel.refresh();
  assert.match(h.byClass("dialogue-messages").textContent, /Codex Guide/); assert.doesNotMatch(h.byClass("dialogue-messages").textContent, /实际模型|inconsistent-fixture-model|实际 Pro/);
  const guideRow = h.byClass("dialogue-messages").children.at(-1), actions = guideRow.children.find(node => node.className === "dialogue-message-actions"); actions.children.find(node => node.textContent === "复制").click(); await flush(); assert.equal(h.copies.at(-1), reply.text); assert.equal(h.calls.some(item => item.payload), false); h.panel.clear();
});
await test("model settings start collapsed and only explicit tier changes update the preserved selection", async () => {
  const h = harness(); await activate(h); await chooseSubscription(h); const input = h.byLabel("提问或保存想法"), select = h.byLabel("回答档位"), model = h.byLabel("ChatGPT 订阅实际模型"), panel = h.byClass("dialogue-model-settings"), summary = h.byClass("dialogue-tier-summary");
  input.value = "设置开合保留原中文"; input.fire("input"); input.selectionStart = 3; input.selectionEnd = 5; input.focus();
  const before = h.calls.length, selected = model.value, session = h.current().id;
  assert.equal(panel.hidden, true); assert.equal(summary.textContent, "高"); assert.equal(summary.attributes["aria-expanded"], "false");
  summary.click(); assert.equal(panel.hidden, false); assert.equal(summary.attributes["aria-expanded"], "true"); h.byText("收起设置").click();
  assert.equal(panel.hidden, true); assert.equal(h.calls.length, before); assert.equal(model.value, selected); assert.equal(select.value, "high"); assert.equal(h.current().id, session); assert.equal(input.selectionStart, 3); assert.equal(input.selectionEnd, 5);
  summary.click(); select.value = "pro"; select.fire("change"); await flush(); assert.equal(summary.textContent, "Pro"); assert.equal(model.value, selected);
  h.byText("Codex Guide").click(); assert.equal(panel.hidden, true); assert.equal(summary.hidden, true); assert.equal(input.value, "设置开合保留原中文");
  h.byText("Chat").click(); assert.equal(select.value, "pro"); assert.equal(model.value, selected); assert.equal(panel.hidden, true); assert.equal(summary.textContent, "Pro"); assert.equal(h.calls.some(item => item.action.endsWith("/send") || item.action.endsWith("/guide-send")), false);
});
await test("reply tabs defer during IME and preserve the exact textarea caret attachments scope and offline target", async () => {
  const h = streamHarness(); await activate(h); const input = h.byLabel("提问或保存想法"), session = structuredClone(h.current()); h.uploadedImage("d".repeat(32), "原图片.png"); h.current().draft.attachmentIds = ["d".repeat(32)]; await h.panel.refresh();
  input.focus(); input.selectionStart = input.selectionEnd = 2; input.fire("compositionstart"); input.value = "中文还在选词"; input.fire("input"); const before = h.calls.length;
  h.byText("Codex Guide").click(); assert.equal(h.byText("Chat").attributes["aria-pressed"], "true"); assert.equal(h.byText("发送 ↑").disabled, true); assert.equal(h.calls.length, before);
  input.fire("compositionend"); assert.equal(h.byText("Codex Guide").attributes["aria-pressed"], "true"); assert.equal(h.byLabel("提问或保存想法"), input); assert.equal(h.runtime.document.activeElement, input); assert.equal(input.selectionStart, 2); assert.equal(input.value, "中文还在选词");
  assert.equal(h.current().id, session.id); assert.equal(h.current().recordId, session.recordId); assert.equal(h.current().clientId, session.clientId); assert.deepEqual(h.current().draft.attachmentIds, ["d".repeat(32)]); assert.equal(h.calls.length, before); assert.equal(h.uploads.length, 0);
  h.panel.clear(); let connects = 0; const local = harness({ offline: true, options: { onConnect() { connects++; } } }); await activate(local); const draft = local.byLabel("提问或保存想法"); draft.value = "离线 Guide 草稿"; draft.fire("input"); local.byText("Codex Guide").click(); local.byText("发给 Codex Guide").click(); await flush();
  assert.equal(connects, 1); assert.equal(draft.value, "离线 Guide 草稿"); assert.equal(JSON.parse([...local.storage.values()][0]).replyTarget, "codex_guide"); assert.equal(local.calls.some(item => item.action === "mobile/dialogue/guide-send" || item.action === "mobile/dialogue/send"), false); assert.doesNotMatch(local.byClass("dialogue-guide-pending").textContent, /已接收/);
});
await test("Guide send freezes exact independent seven fields and renders its server waiting and reply without a model job", async () => {
  const h = streamHarness(); await activate(h); await chooseSubscription(h); const input = h.byLabel("提问或保存想法"); input.value = "  Guide，保留原文 😀\n"; input.fire("input"); h.byText("Codex Guide").click(); h.byText("发给 Codex Guide").click(); await flush();
  const sent = h.calls.filter(item => item.action === "mobile/dialogue/guide-send"); assert.equal(sent.length, 1); assert.deepEqual(Object.keys(sent[0].payload).sort(), ["attachmentIds", "clientId", "expectedRevision", "recordId", "requestId", "sessionId", "text"]); assert.equal(sent[0].payload.text, "  Guide，保留原文 😀\n"); assert.equal(h.value().detail.jobs.length, 0); assert.equal(input.value, "");
  assert.match(h.byClass("dialogue-messages").textContent, /你 · 目标：Codex Guide.*已接收，等待 Codex Guide/); assert.match(h.byClass("dialogue-guide-pending").textContent, /约 60 秒检查/); assert.doesNotMatch(h.byClass("dialogue-capability-status").textContent, /实际模型|档位/);
  const value = h.value(), original = value.detail.messages.at(-1), reply = guideReply(h); reply.guideSource.sourceUserMessageId = original.id; h.message(reply); const request = value.guide.requests[0]; request.status = "replied"; request.replyMessageId = reply.id; h.setGuide(value.guide); await h.panel.refresh();
  assert.match(h.byClass("dialogue-messages").textContent, /已回复.*电脑 · Codex Guide/s); assert.equal(h.byClass("dialogue-guide-pending").hidden, true); h.byText("Chat").click(); assert.equal(h.byLabel("ChatGPT 订阅实际模型").value, "model-second"); assert.equal(h.byLabel("回答档位").value, "high"); assert.equal(h.value().detail.messages.length, 2); h.panel.clear();
});
await test("unknown Guide send keeps its frozen action nonce body and next draft until an exact GET receipt is recovered", async () => {
  const h = streamHarness(); await activate(h); const input = h.byLabel("提问或保存想法"); input.value = "A：唯一确认原消息"; input.fire("input"); h.byText("Codex Guide").click(); let receipt;
  h.hook((action, payload) => { if (action === "mobile/dialogue/guide-send") { receipt = { ...payload, target: "codex_guide", sourceUserMessageId: "d".repeat(32), sourceGuideChatId: randomUUID(), textSha256: textHash(payload.text), sourceSha256: "a".repeat(64), acceptedSessionRevision: payload.expectedRevision + 1, acceptedAt: "2026-10-07T13:00:00Z" }; delete receipt.text; throw new TypeError("unknown after submit"); } });
  h.byText("发给 Codex Guide").click(); await flush(); const pending = structuredClone(JSON.parse([...h.storage.values()][0]).pending); assert.equal(pending.action, "mobile/dialogue/guide-send"); assert.match(h.byClass("dialogue-guide-pending").textContent, /需要核对/); assert.doesNotMatch(h.byClass("dialogue-guide-pending").textContent, /已接收/);
  input.value = "B：后续草稿不能抹掉"; input.fire("input"); h.byText("Chat").click(); assert.equal(h.byText("发送 ↑").disabled, true); h.byText("发送 ↑").click(); await flush(); assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending);
  h.hook(action => action.startsWith("mobile/dialogue/guide-send-receipt?") ? { guideSendReceipt: receipt, isCurrent: true } : undefined); await h.panel.refresh();
  assert.equal(JSON.parse([...h.storage.values()][0]).pending, null); assert.equal(input.value, "B：后续草稿不能抹掉"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/guide-send").length, 1); assert.equal(h.calls.some(item => item.action === "mobile/dialogue/send"), false); h.panel.clear();
});
await test("Guide mismatched receipt or unknown GET cannot accept a different original payload or redirect the pending target", async () => {
  for (const wrong of ["text", "source", "scope", "images", "revision", "unknown"]) {
    const h = streamHarness(); await activate(h); const input = h.byLabel("提问或保存想法"); input.value = "核对原文"; input.fire("input"); h.byText("Codex Guide").click(); let receipt;
    h.hook((action, payload) => { if (action === "mobile/dialogue/guide-send") { receipt = { ...payload, target: "codex_guide", sourceUserMessageId: "d".repeat(32), sourceGuideChatId: randomUUID(), textSha256: textHash(payload.text), sourceSha256: "a".repeat(64), acceptedSessionRevision: payload.expectedRevision + 1, acceptedAt: "2026-10-07T13:00:00Z" }; delete receipt.text; throw new TypeError("unknown"); } }); h.byText("发给 Codex Guide").click(); await flush();
    const pending = structuredClone(JSON.parse([...h.storage.values()][0]).pending);
    if (wrong === "text") receipt.textSha256 = textHash("另一条正文"); if (wrong === "source") receipt.sourceSha256 = "invalid"; if (wrong === "scope") receipt.sessionId = "f".repeat(32); if (wrong === "images") receipt.attachmentIds = ["e".repeat(32)]; if (wrong === "revision") receipt.expectedRevision++;
    h.hook(action => { if (action.startsWith("mobile/dialogue/guide-send-receipt?") && wrong !== "unknown") return { guideSendReceipt: receipt, isCurrent: true }; }); await h.panel.refresh();
    assert.deepEqual(JSON.parse([...h.storage.values()][0]).pending, pending); assert.equal(input.value, "核对原文"); assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/guide-send").length, 1); h.panel.clear();
  }
});
await test("API computer browser and unknown sources require same-record exact completed evidence and never assistant self-description", async () => {
  const h = streamHarness(); await activate(h); const id = "e".repeat(32), text = "自称在电脑并不能证明来源"; h.message({ id, role: "assistant", text }); await h.panel.refresh(); const label = () => h.byClass("dialogue-messages").children.at(-1).children[0].children[0].textContent;
  assert.equal(label(), "来源未确认"); const job = { id: "c".repeat(32), kind: "discuss", recordId: h.current().recordId, status: "succeeded", appDispatch: { id: "d".repeat(32), status: "completed" }, result: { messageId: id, text, dispatchId: "d".repeat(32), source: "chatgpt_subscription", responseId: "resp_exact", terminalEventObserved: true, terminalStatus: "completed", completionEvidence: "response.completed", providerErrorObserved: false } };
  h.setJobs([job]); await h.panel.refresh(); assert.equal(label(), "API · ChatGPT");
  for (const change of [value => { value.recordId = "0".repeat(32); }, value => { value.result.messageId = "0".repeat(32); }, value => { value.result.text += "旧"; }, value => { value.appDispatch.status = "waiting"; }, value => { value.result.terminalEventObserved = false; }, value => { value.result.source = "computer"; }]) { const stale = structuredClone(job); change(stale); h.setJobs([stale]); await h.panel.refresh(); assert.equal(label(), "来源未确认"); }
  const browser = structuredClone(job); browser.appDispatch.targetThreadId = randomUUID(); browser.result = { messageId: id, text, dispatchId: browser.appDispatch.id, sourceKind: "browser_dom", targetThreadId: browser.appDispatch.targetThreadId, browserEvidence: { source: "browser_dom", answerText: text, promptText: "原问题", sourceUserMessageId: randomUUID(), assistantMessageId: randomUUID(), sourceUnitKey: "fallback-turn-2:3:user", assistantUnitKey: "fallback-turn-2:4:assistant", observedAt: "2026-10-07T13:00:00Z", profile: { requestedProfile: "high", observedBefore: "Thinking", observedAfter: "Thinking" }, completion: { text: "回答已完成", observedAfterCommit: true, stopPresent: false } } }; browser.result.browserEvidence.conversationUrl = `https://chatgpt.com/c/${browser.result.targetThreadId}`;
  h.setJobs([browser]); await h.panel.refresh(); assert.equal(label(), "电脑 · ChatGPT");
  for (const change of [value => { value.result.browserEvidence.completion.observedAfterCommit = false; }, value => { delete value.result.browserEvidence.sourceUnitKey; }, value => { value.result.browserEvidence.assistantUnitKey = "fallback-turn-9:4:assistant"; }, value => { value.result.browserEvidence.observedAt = "unknown"; }, value => { value.appDispatch.targetThreadId = randomUUID(); }, value => { value.result.browserEvidence.profile.observedAfter = "Instant"; }]) { const stale = structuredClone(browser); change(stale); h.setJobs([stale]); await h.panel.refresh(); assert.equal(label(), "来源未确认"); }
  const app = structuredClone(job); app.appDispatch.sourceType = "workflow_discussion"; app.appDispatch.targetThreadId = "real-codex-chat"; app.result = { messageId: id, text, dispatchId: app.appDispatch.id, sourceMessageId: "original-app-message", turnId: "real-turn", targetThreadId: app.appDispatch.targetThreadId }; h.setJobs([app]); await h.panel.refresh(); assert.equal(label(), "电脑 · 已登录 App"); app.result.sourceMessageId = ""; h.setJobs([app]); await h.panel.refresh(); assert.equal(label(), "来源未确认"); h.panel.clear();
});
async function checkSendRecovery() {
  const saved = h => JSON.parse([...h.storage.values()][0]);
  const inputOf = h => h.byLabel('提问或保存想法');
  const unknown = () => { throw new TypeError('fixture: interrupted before server commit'); };
  const missing = code => { throw Object.assign(new Error('fixture: absent receipt'), { status: 404, data: { code } }); };
  const fireOnlyTimer = async h => {
    assert.equal(h.timers.size, 1, 'one bounded timer, never a timer storm');
    const [id, callback] = [...h.timers][0]; h.timers.delete(id); callback(); await flush();
  };
  const guideReceipt = payload => ({ requestId: payload.requestId, target: 'codex_guide', clientId: payload.clientId,
    sessionId: payload.sessionId, recordId: payload.recordId, sourceUserMessageId: 'd'.repeat(32),
    sourceGuideChatId: '01234567-89ab-4cde-8fab-0123456789ab', textSha256: textHash(payload.text),
    sourceSha256: 'a'.repeat(64), attachmentIds: structuredClone(payload.attachmentIds), expectedRevision: payload.expectedRevision,
    acceptedSessionRevision: payload.expectedRevision + 1, acceptedAt: '2026-10-07T13:00:00Z' });
  const canonical = value => {
    const sorted = item => Array.isArray(item) ? item.map(sorted) : item && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, sorted(item[key])])) : item;
    return JSON.stringify(sorted(value));
  };
  const chatReceipt = (h, payload) => ({ requestId: payload.requestId, clientId: payload.clientId,
    sessionId: payload.sessionId, recordId: h.current().recordId, jobId: 'f'.repeat(32), sourceUserMessageId: 'e'.repeat(32),
    requestSha256: textHash(canonical(payload)), textSha256: textHash(payload.text),
    attachmentIds: structuredClone(payload.attachmentIds), acceptedAt: '2026-10-07T13:00:00Z' });
  const startUnknownGuide = async h => {
    await activate(h); inputOf(h).value = 'A: frozen original'; inputOf(h).fire('input'); h.byText('Codex Guide').click();
    h.hook((action) => { if (action === 'mobile/dialogue/guide-send') unknown(); });
    h.byText('发给 Codex Guide').click(); await flush();
    const operation = structuredClone(saved(h).pending); assert.equal(operation.action, 'mobile/dialogue/guide-send');
    return operation;
  };

  await test('clear retires composer IME and reactivation preserves its local text', async () => {
    const h = streamHarness(); await activate(h); const input = inputOf(h);
    input.value = '未发送的中文草稿'; input.fire('compositionstart'); input.fire('input');
    assert.equal(h.byText('发送 ↑').disabled, true);
    h.panel.clear(); assert.equal(h.panel.canReload(), true);
    await activate(h); assert.equal(inputOf(h).value, '未发送的中文草稿');
    inputOf(h).value += '，已结束选词'; inputOf(h).fire('input');
    assert.equal(h.byText('发送 ↑').disabled, false); assert.equal(h.calls.some(call => call.action === 'mobile/dialogue/send'), false);
    h.panel.clear();
  });

  await test('aborted old draft cannot resume its retired send preparation', async () => {
    const h = harness(), gate = deferred(); await activate(h); const input = inputOf(h);
    h.hook(action => action === 'mobile/dialogue/draft' ? gate.promise : undefined);
    input.value = 'A before host clear'; input.fire('input'); await fireOnlyTimer(h);
    h.byText('发送 ↑').click(); await flush(); assert.equal(h.byText('Chat').disabled, true);
    const snapshot = h.value(), before = h.calls.length; h.panel.clear(); gate.resolve(snapshot); await flush();
    const followOn = h.calls.slice(before).filter(call => call.payload);
    assert.deepEqual(followOn, [], 'retired send must not open a session, upload, or send after swallowed cancellation');
    assert.equal(h.panel.canReload(), true);
  });

  for (const kind of ['clear', 'remember']) {
    await test('old ' + kind + ' finally cannot release the new generation busy fence', async () => {
      const h = streamHarness(), first = deferred(), second = deferred(); await activate(h);
      if (kind === 'remember') { h.message({ id: 'e'.repeat(32), role: 'assistant', text: '需要保存的原回答', attachmentIds: [] }); await h.panel.refresh(); }
      const action = kind === 'clear' ? 'mobile/dialogue/clear' : 'mobile/dialogue/remember';
      const label = kind === 'clear' ? '清空当前讨论' : '存为想法'; let attempts = 0;
      h.hook(name => name === action ? (++attempts === 1 ? first.promise : second.promise) : undefined);
      h.byText(label).click(); await flush(); assert.equal(attempts, 1);
      h.panel.clear(); await activate(h); h.byText(label).click(); await flush(); assert.equal(attempts, 2);
      const countBefore = h.transport.connections.length; assert.equal(h.byText('Chat').disabled, true);
      first.resolve(h.value()); await flush();
      assert.equal(h.byText('Chat').disabled, true, 'an old finally may not clear the new busy flag');
      if (kind === 'clear') assert.equal(h.transport.connections.length, countBefore, 'old finally may not end current clear SSE suppression');
      second.resolve(h.value()); await flush(); h.panel.clear();
    });
  }

  await test('pending Guide A keeps B local when its actual 800ms timer fires', async () => {
    const h = streamHarness(), operation = await startUnknownGuide(h);
    inputOf(h).value = 'B stays local'; inputOf(h).fire('input'); const revision = h.current().revision;
    const writes = h.calls.filter(call => call.action === 'mobile/dialogue/draft').length;
    await fireOnlyTimer(h);
    assert.equal(h.calls.filter(call => call.action === 'mobile/dialogue/draft').length, writes);
    assert.equal(h.current().revision, revision); assert.deepEqual(saved(h).pending, operation);
    assert.equal(inputOf(h).value, 'B stays local'); h.panel.clear();
  });

  await test('exact Guide GET receipt retires A while preserving B without replay', async () => {
    const h = streamHarness(), operation = await startUnknownGuide(h); inputOf(h).value = 'B after A'; inputOf(h).fire('input');
    h.hook(action => action.startsWith('mobile/dialogue/guide-send-receipt?') ? { guideSendReceipt: guideReceipt(operation.payload), isCurrent: true } : undefined);
    const before = h.calls.length; await h.panel.refresh();
    assert.equal(saved(h).pending, null); assert.equal(inputOf(h).value, 'B after A');
    assert.equal(h.calls.slice(before).some(call => call.payload), false); h.panel.clear();
  });

  await test('ordinary Chat exact GET receipt retires A without consuming B or re-POSTing', async () => {
    const h = streamHarness(); await activate(h); inputOf(h).value = 'A Chat raw text 😀\n'; inputOf(h).fire('input');
    h.hook(action => action === 'mobile/dialogue/send' ? unknown() : undefined);
    h.byText('发送 ↑').click(); await flush(); const operation = structuredClone(saved(h).pending);
    inputOf(h).value = 'B Chat must survive'; inputOf(h).fire('input');
    h.hook(action => action.startsWith('mobile/dialogue/send-receipt?') ? { sendReceipt: chatReceipt(h, operation.payload), isCurrent: true } : undefined);
    const before = h.calls.length; await h.panel.refresh();
    assert.equal(saved(h).pending, null); assert.equal(inputOf(h).value, 'B Chat must survive');
    assert.equal(h.calls.slice(before).some(call => call.payload), false); h.panel.clear();
  });

  await test('ordinary Chat manual retry uses the frozen full-body hash and original nonce', async () => {
    const h = streamHarness(); await activate(h); inputOf(h).value = 'A Chat original'; inputOf(h).fire('input');
    h.hook(action => action === 'mobile/dialogue/send' ? unknown() : undefined);
    h.byText('发送 ↑').click(); await flush(); const operation = structuredClone(saved(h).pending);
    inputOf(h).value = 'B remains local'; inputOf(h).fire('input'); let accepted = false;
    h.hook((action, payload) => {
      if (action.startsWith('mobile/dialogue/send-receipt?')) return accepted
        ? { sendReceipt: chatReceipt(h, operation.payload), isCurrent: true } : missing('send_receipt_not_found');
      if (action === 'mobile/dialogue/send') {
        assert.deepEqual(payload, operation.payload); accepted = true; h.current().revision++;
        h.message({ id: 'e'.repeat(32), role: 'user', text: payload.text, attachmentIds: structuredClone(payload.attachmentIds) });
        h.setJobs([{ id: 'f'.repeat(32), recordId: h.current().recordId, kind: 'discuss', status: 'waiting', result: {} }]);
        return h.value();
      }
    });
    await h.panel.refresh(); assert.equal(h.byText('重试上一条原请求').hidden, false);
    h.byText('重试上一条原请求').click(); await flush();
    const attempts = h.calls.filter(call => call.action === 'mobile/dialogue/send');
    assert.equal(attempts.length, 2); assert.deepEqual(attempts[1].payload, operation.payload);
    assert.equal(saved(h).pending, null); assert.equal(inputOf(h).value, 'B remains local'); h.panel.clear();
  });

  await test('only explicit dedicated-404 retry reuses all seven original fields and nonce', async () => {
    const h = streamHarness(), operation = await startUnknownGuide(h); inputOf(h).value = 'B must not replace original A'; inputOf(h).fire('input');
    h.hook(action => action.startsWith('mobile/dialogue/guide-send-receipt?') ? missing('guide_send_receipt_not_found') : undefined);
    await h.panel.refresh(); assert.equal(h.byText('重试上一条原请求').hidden, false);
    assert.equal(h.calls.filter(call => call.action === 'mobile/dialogue/guide-send').length, 1);
    h.byText('重试上一条原请求').click(); await flush();
    const attempts = h.calls.filter(call => call.action === 'mobile/dialogue/guide-send');
    assert.equal(attempts.length, 2); assert.deepEqual(attempts[1].payload, operation.payload);
    assert.equal(saved(h).pending, null); assert.equal(inputOf(h).value, 'B must not replace original A');
    assert.equal(h.calls.some(call => call.action === 'mobile/dialogue/send'), false); h.panel.clear();
  });

  await test('generic or wrong-endpoint 404 cannot expose the original-request retry', async () => {
    for (const code of ['guide_receipt_not_found', 'other_route_not_found']) {
      const h = streamHarness(), operation = await startUnknownGuide(h);
      h.hook(action => action.startsWith('mobile/dialogue/guide-send-receipt?') ? missing(code) : undefined);
      await h.panel.refresh(); assert.equal(h.byText('重试上一条原请求').hidden, true);
      assert.deepEqual(saved(h).pending, operation); assert.equal(h.calls.filter(call => call.action === 'mobile/dialogue/guide-send').length, 1);
      h.panel.clear();
    }
  });

  await test('Guide reply locator only reads this discussion and preserves composer B', async () => {
    const h = streamHarness(); await activate(h); inputOf(h).value = 'A'; inputOf(h).fire('input'); h.byText('Codex Guide').click(); h.byText('发给 Codex Guide').click(); await flush();
    const user = h.value().detail.messages.at(-1), text = '这个讨论的 Guide 回复';
    h.message({ id: 'e'.repeat(32), role: 'assistant', text, attachmentIds: [], guideSource: { kind: 'codex_guide', author: 'Codex Guide', messageId: 'e'.repeat(32), clientId: h.current().clientId, sessionId: h.current().id, recordId: h.current().recordId, sourceUserMessageId: user.id, sourceGuideChatId: '01234567-89ab-4cde-8fab-0123456789ab', requestId: randomUUID(), textSha256: textHash(text) } });
    inputOf(h).value = 'B while reading'; inputOf(h).fire('input'); const before = h.calls.length;
    h.byText('Guide 回复').click(); await flush();
    assert.equal(inputOf(h).value, 'B while reading'); assert.match(h.byClass('dialogue-messages').textContent, /这个讨论的 Guide 回复/);
    assert.equal(h.calls.slice(before).some(call => call.payload), false); h.panel.clear();
  });

  await test('EOF uses at most three one-shot retries, closed never retries, explicit refresh resets budget', async () => {
    const h = streamHarness(); await activate(h); assert.equal(h.transport.connections.length, 1);
    for (let retry = 0; retry < 3; retry++) {
      h.transport.connections.at(-1).end(); await flush(); assert.equal(h.timers.size, 1);
      await fireOnlyTimer(h); assert.equal(h.transport.connections.length, retry + 2);
    }
    h.transport.connections.at(-1).end(); await flush(); assert.equal(h.timers.size, 0);
    assert.equal(h.transport.connections.length, 4); assert.equal(dialogueReads(h), 1, 'reconnect is bounded transport recovery, not dialogue polling');
    await h.panel.refresh(); assert.equal(h.transport.connections.length, 5);
    h.transport.connections.at(-1).frame('dialogue.closed', resultFrame(h, 'c'.repeat(64), 'closed')); await flush();
    assert.equal(h.timers.size, 0); assert.equal(h.calls.some(call => call.payload), false); h.panel.clear();
  });

  await test('reconnect ready with a changed cursor reads the missed exact-scope answer once', async () => {
    const h = streamHarness(); await activate(h); h.transport.connections[0].end(); await flush(); await fireOnlyTimer(h);
    h.result('c'.repeat(64)); h.message({ id: 'f'.repeat(32), role: 'assistant', text: '断线期间保存的回答', attachmentIds: [] });
    const before = dialogueReads(h), stream = h.transport.connections.at(-1);
    stream.frame('dialogue.ready', resultFrame(h, 'c'.repeat(64), 'succeeded')); await flush();
    assert.equal(dialogueReads(h), before + 1); assert.match(h.byClass('dialogue-messages').textContent, /断线期间保存的回答/);
    stream.frame('dialogue.result', resultFrame(h, 'c'.repeat(64), 'succeeded')); await flush(); assert.equal(dialogueReads(h), before + 1);
    assert.equal(h.calls.some(call => call.payload), false); h.panel.clear();
  });

  await test('SSE 401 never reconnects, and a retired timer cannot reconnect after host clear', async () => {
    let auth = 0; const denied = streamHarness({ onAuth() { auth++; } }), originalOpen = denied.transport.open;
    denied.transport.open = async (url, options) => ({ ...await originalOpen(url, options), status: 401, ok: false });
    await activate(denied); assert.equal(auth, 1); assert.equal(denied.timers.size, 0); assert.equal(denied.transport.connections.length, 1); denied.panel.clear();
    const h = streamHarness(); await activate(h); h.transport.connections[0].end(); await flush();
    const callback = [...h.timers.values()][0]; assert.equal(typeof callback, 'function'); h.panel.clear(); assert.equal(h.timers.size, 0);
    callback(); await flush(); assert.equal(h.transport.connections.length, 1);
    await activate(h); assert.equal(h.transport.connections.length, 2);
    for (let retry = 0; retry < 3; retry++) { h.transport.connections.at(-1).end(); await flush(); await fireOnlyTimer(h); }
    assert.equal(h.transport.connections.length, 5, 'clear must reset the retired reconnect budget'); h.panel.clear();
  });

}
await checkSendRecovery();
await test("retired saved-image selection cannot send the newly restored same-session draft", async () => {
  const h = harness(), gate = deferred(); await activate(h); h.uploadedImage("8".repeat(32), "旧图.png"); await h.panel.refresh();
  h.hook(action => action === "mobile/dialogue/draft" ? gate.promise : undefined);
  const input = h.byLabel("提问或保存想法"); input.value = "旧页 A"; input.fire("input"); const [timerId, timer] = [...h.timers][0]; h.timers.delete(timerId); timer(); await flush();
  assert.equal(h.calls.filter(item => item.action === "mobile/dialogue/draft").length, 1);
  const choice = h.byLabel("本次引用 旧图.png"); choice.checked = true; choice.fire("change"); await flush();
  const snapshot = h.value(), before = h.calls.length; h.panel.clear(); await activate(h); h.byLabel("提问或保存想法").value = "新页 B"; h.byLabel("提问或保存想法").fire("input");
  gate.resolve(snapshot); await flush(); assert.equal(h.calls.slice(before).some(item => item.payload), false);
  assert.equal(h.byLabel("提问或保存想法").value, "新页 B"); assert.equal(h.byText("发送 ↑").disabled, false); h.panel.clear();
});
await test("retired local-image removal cannot overwrite the active shared blob pointer or lock input", async () => {
  const rows = new Map(), writes = [], gate = deferred(); let paused = false;
  const h = harness({ options: { blobStore: { async get(id) { return rows.get(id); }, async put(value) { writes.push(value.id); if (paused) await gate.promise; rows.set(value.id, value); } } } }); await activate(h);
  const file = new Blob(["fixture-image"], { type: "image/png" }); file.name = "本地原图.png"; const inputFile = h.byLabel("选择图片文件"); inputFile.files = [file]; inputFile.fire("change"); await flush();
  const before = writes.length; paused = true; h.byLabel("移除本次图片 本地原图.png").click(); await flush(); assert.equal(writes.length, before + 1);
  h.panel.clear(); await activate(h); const input = h.byLabel("提问或保存想法"); input.value = "移除期间保留的新草稿"; input.fire("input"); assert.equal(h.byText("发送 ↑").disabled, false);
  gate.resolve(); await flush(); assert.equal(writes.length, before + 1); assert.equal(input.value, "移除期间保留的新草稿"); assert.equal(h.panel.canReload(), true);
  assert.equal(h.calls.some(item => item.action === "mobile/dialogue/send"), false); h.panel.clear();
});
console.log(`${count} mobile dialogue behavior checks passed.`);
