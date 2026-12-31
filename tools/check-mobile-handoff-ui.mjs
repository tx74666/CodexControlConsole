#!/usr/bin/env node
// Isolated same-store and message-boundary behavior. No LAN or App sends.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { randomUUID, webcrypto } from "node:crypto";
const source = readFileSync(new URL("../mobile-handoff.js", import.meta.url), "utf8"), localSource = readFileSync(new URL("../phone/dialogue-local.js", import.meta.url), "utf8");
const flush = async () => { for (let n = 0; n < 12; n++) await new Promise(done => setImmediate(done)); };
const until = async (predicate, stage = "asynchronous handoff") => { const deadline = Date.now() + 2000; while (!predicate()) { assert.ok(Date.now() < deadline, `${stage} did not become ready within two seconds`); await new Promise(done => setTimeout(done, 5)); } };
const crypto = { randomUUID, subtle: webcrypto.subtle, getRandomValues: values => webcrypto.getRandomValues(values) };
function surface(address, extra = {}) {
  const listeners = new Set(), timers = new Map(), window = { location: new URL(address), opener: null, addEventListener(name, fn) { if (name === "message") listeners.add(fn); }, removeEventListener(name, fn) { if (name === "message") listeners.delete(fn); }, setTimeout(fn) { const id = randomUUID(); timers.set(id, fn); return id; }, clearTimeout(id) { timers.delete(id); } };
  const context = { window, crypto, Blob, FormData, URL, URLSearchParams, Uint8Array, TextEncoder, structuredClone, AbortController, btoa, atob, console, ...extra };
  runInNewContext(source, context);
  return { context, window, api: window.CodexMobileHandoff, listeners, timers, message(event) { for (const fn of [...listeners]) void fn(event); } };
}
function local() {
  const stores = Object.fromEntries(["records", "media", "settings"].map(name => [name, new Map()]));
  const phone = surface("https://tx74666.github.io/codex-console/");
  phone.context.PhoneStore = { async get(name, id) { return structuredClone(stores[name].get(id)); }, async put(name, value) { stores[name].set(value.id, structuredClone(value)); }, async mutateRecord(name, id, change) { const value = change(structuredClone(stores[name].get(id))); stores[name].set(id, structuredClone(value)); return structuredClone(value); } };
  runInNewContext(localSource, phone.context);
  const ideaId = "1".repeat(32), imageId = "2".repeat(32), blob = new Blob([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" });
  stores.records.set("incubator", { id: "incubator", ideas: [{ id: ideaId, revision: 1, title: "已保存主题", body: "原文字", targetThreadId: "must-not-export", updatedAt: new Date().toISOString() }], revision: 1, mobile: { current: {}, sessions: {}, receipts: {}, metadata: { [ideaId]: { attachmentIds: [imageId], executionDraft: "这次实际执行稿", archived: false, keyPoints: [{ id: "3".repeat(32), text: "尚未确认方案", kind: "suggestion", source: { private: true } }], provenance: [{ token: "must-not-export" }] } } } });
  const ready = phone.api.digest(blob).then(sha256 => stores.media.set(`dialogue-image:${imageId}`, { id: `dialogue-image:${imageId}`, kind: "dialogue_image", blob, name: "底稿.png", mimeType: blob.type, size: blob.size, sha256 }));
  return { ...phone, local: phone.window.CodexPhoneDialogueLocal, stores, ideaId, imageId, blob, ready };
}
function receipt(exported) {
  return { requestId: exported.requestId, idea: { id: "4".repeat(32), workflowRecordId: "5".repeat(32), revision: 2, title: "电脑真实当前标题" }, detail: { record: { id: "5".repeat(32) } }, duplicate: false, imported: { source: JSON.parse(exported.text).source, sourceHash: "a".repeat(64), ideaId: "4".repeat(32), destinationRevision: 1 }, revision: "2" };
}
let count = 0;
async function test(name, fn) { await fn(); count++; console.log(`PASS ${name}`); }
await test("export freezes exact saved text points execution draft and real image bytes in the existing store", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1), manifest = h.api.decode(exported.text);
  assert.deepEqual(Object.keys(manifest.idea).sort(), ["archived", "body", "executionDraft", "keyPoints", "title"]); assert.equal(manifest.idea.executionDraft, "这次实际执行稿"); assert.deepEqual(Object.keys(manifest.idea.keyPoints[0]).sort(), ["id", "kind", "text"]); assert.equal(exported.files[0].size, 8); assert.equal(manifest.images[0].sha256, await h.api.digest(h.blob)); assert.doesNotMatch(exported.text, /must-not-export|private|token|targetThreadId/);
  const repeated = await h.local.buildExport(h.ideaId, 1); assert.equal(repeated.requestId, exported.requestId); assert.equal(repeated.text, exported.text); assert.equal(h.stores.settings.get("mobileIdeaSource").sourceStoreId, manifest.source.clientId); assert.equal(h.stores.records.get("incubator").ideas[0].body, "原文字");
});
await test("unknown frozen receipt blocks a changed source version while actual receipt keeps the phone original", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1); await h.local.markAttempted(exported, "http://192.168.1.20:8899"); h.stores.records.get("incubator").ideas[0].revision = 2;
  await assert.rejects(() => h.local.buildExport(h.ideaId, 2), /上一版本/); const wrong = receipt(exported); wrong.imported.source.ideaId = "6".repeat(32); await assert.rejects(() => h.local.saveReceipt(exported, wrong), /回执/);
  assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "pending"); const old = await h.local.buildPendingExport(h.ideaId); assert.equal(old.requestId, exported.requestId); assert.equal(old.text, exported.text); assert.equal(JSON.parse(old.text).source.revision, 1); await h.local.saveReceipt(old, receipt(old)); assert.equal(h.stores.records.get("incubator").ideas[0].revision, 2); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "completed"); assert.equal(h.stores.media.size, 1); assert.equal(h.stores.records.get("incubator").ideas.length, 1); const next = await h.local.buildExport(h.ideaId, 2); assert.notEqual(next.requestId, exported.requestId);
});
await test("missing or changed saved image bytes refuse export without inventing an attachment", async () => {
  const h = local(); await h.ready; h.stores.media.get(`dialogue-image:${h.imageId}`).blob = new Blob(["different bytes"], { type: "image/png" }); await assert.rejects(() => h.local.buildExport(h.ideaId, 1), /实际文件或校验值/); assert.equal(h.stores.records.get("incubator").mobile.handoffs, undefined);
});
await test("client codec rejects authority fields and a mismatched image manifest", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1), changed = JSON.parse(exported.text); changed.idea.target = "work"; assert.throws(() => h.api.decode(JSON.stringify(changed)), /内容无效/); await assert.rejects(() => h.api.verify(exported.text, []), /完整/);
});
await test("sender reserves synchronously and rejects unofficial or public destination origins", async () => {
  const unofficial = surface("http://localhost:4000/"), official = surface("https://tx74666.github.io/codex-console/"); let opens = 0;
  unofficial.window.open = official.window.open = () => { opens++; return {}; }; assert.throws(() => unofficial.api.createSender({ getAddress: () => "http://192.168.1.20:8899/" }).reserve(), /正式手机/); assert.throws(() => official.api.createSender({ getAddress: () => "https://example.com/" }).reserve(), /同 Wi-Fi/); assert.equal(opens, 0);
});
await test("HTTPS handoff binds the exact origin and rejects an HTTP reply from the same host", async () => {
  const h = local(); await h.ready;
  const origin = "https://codex-012345abcdef.local:8899";
  assert.equal(h.api.targetAddress("https://192.168.1.20:8899/").origin, "https://192.168.1.20:8899");
  for (const value of [origin + "/?token=x", origin + "/#pair=123456", "https://codex-012345abcdef.local.evil.test/",
    "https://user@192.168.1.20/", "https://127.0.0.1/", "ftp://192.168.1.20/"]) assert.throws(() => h.api.targetAddress(value));
  const payloads = [], popup = { location: {href:"about:blank"}, postMessage(message, target) { payloads.push({message, target}); } };
  h.window.open = () => popup;
  const sender = h.api.createSender({ getAddress: () => origin + "/?tab=transfer", buildExport:h.local.buildExport,
    markAttempted:h.local.markAttempted, saveReceipt:h.local.saveReceipt });
  const reserved = sender.reserve(), sending = sender.send(reserved, h.ideaId, 1);
  await until(() => popup.location.href !== "about:blank");
  assert.equal(new URL(popup.location.href).origin, origin);
  const ready = {protocol:"codex-console-idea-handoff-v1", type:"ready", nonce:reserved.nonce, challenge:randomUUID()};
  h.message({source:popup, origin:origin.replace("https:", "http:"), data:ready});
  await flush(); assert.equal(payloads.length, 0);
  h.message({source:popup, origin, data:ready});
  await until(() => payloads.length === 1);
  assert.equal(payloads[0].target, origin);
  const exported = await h.local.buildPendingExport(h.ideaId);
  assert.equal(exported.destinationOrigin, origin);
  h.message({source:popup, origin, data:{...ready, type:"receipt", receipt:receipt(exported)}});
  await sending;
});
await test("paired LAN HTTP receiver works without SubtleCrypto and accepts only exact opener origin nonce and challenge", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1), nonce = randomUUID(), calls = [], replies = [], opened = [], opener = { postMessage(message, origin) { replies.push({ message, origin }); } }, httpCrypto = { getRandomValues: crypto.getRandomValues };
  const lan = surface(`http://192.168.1.20:8899/mobile.html?ideaHandoff=${nonce}`, { crypto: httpCrypto, async fetch(url, config) { calls.push({ url, config }); return { ok: true, json: async () => receipt(exported) }; } }); lan.window.opener = opener; let paired = false;
  const receiver = lan.api.createReceiver({ isPaired: () => paired, onImported: value => opened.push(value.imported.ideaId) }); receiver.activate(); assert.equal(replies.length, 0); paired = true; receiver.activate(); assert.equal(replies.length, 1); receiver.activate(); assert.equal(replies.length, 1); assert.equal(replies[0].origin, "https://tx74666.github.io");
  const message = { protocol: replies[0].message.protocol, type: "import", nonce, challenge: replies[0].message.challenge, requestId: exported.requestId, text: exported.text, files: exported.files };
  for (const bad of [{ source: {} }, { origin: "https://evil.example" }, { data: { ...message, nonce: randomUUID() } }, { data: { ...message, challenge: randomUUID() } }]) lan.message({ source: opener, origin: "https://tx74666.github.io", data: message, ...bad }); await flush(); assert.equal(calls.length, 0);
  lan.message({ source: opener, origin: "https://tx74666.github.io", data: message }); lan.message({ source: opener, origin: "https://tx74666.github.io", data: message }); await until(() => replies.at(-1)?.message.type === "receipt" && !receiver.isBusy(), "paired import receipt"); assert.equal(calls.length, 1); assert.equal(calls[0].url, "/api/phone/workflow/mobile/idea/import"); assert.equal(calls[0].config.credentials, "same-origin"); assert.equal(calls[0].config.mode, "same-origin"); assert.equal(calls[0].config.body.get("requestId"), exported.requestId); assert.equal(calls[0].config.body.getAll("files")[0].size, h.blob.size); assert.deepEqual(opened, ["4".repeat(32)]); assert.equal(replies.at(-1).message.type, "receipt"); assert.equal(receiver.isBusy(), false);
});
await test("receiver has no authority without an opener or safe random challenge", async () => {
  const lan = surface(`http://192.168.1.20/mobile.html?ideaHandoff=${randomUUID()}`, { crypto: {} }); assert.equal(lan.api.createReceiver({ isPaired: () => true }), null); lan.window.opener = {}; assert.throws(() => lan.api.createReceiver({ isPaired: () => true }), /安全交接/);
});
await test("lost ready timeout preserves frozen request and source data for the next deliberate retry", async () => {
  const h = local(); await h.ready; const sequence = [], popup = { location: { href: "about:blank" }, postMessage() { throw new Error("no ready should mean no payload"); } }; h.window.open = () => { sequence.push("open"); return popup; };
  let exported; const sender = h.api.createSender({ getAddress: () => "http://192.168.1.20:8899/?tab=transfer", async buildExport(id, revision) { sequence.push("read"); exported = await h.local.buildExport(id, revision); return exported; }, saveReceipt: h.local.saveReceipt }); const reserved = sender.reserve(); assert.deepEqual(sequence, ["open"]); const sending = sender.send(reserved, h.ideaId, 1); await until(() => popup.location.href !== "about:blank"); assert.deepEqual(sequence, ["open", "read"]); assert.match(popup.location.href, /ideaHandoff=/); const result = assert.rejects(sending, /尚未取得电脑/); for (const timer of [...h.timers.values()]) timer(); await result; assert.equal(sender.isBusy(), false); const again = await h.local.buildExport(h.ideaId, 1); assert.equal(again.requestId, exported.requestId); assert.equal(again.text, exported.text); assert.equal(h.stores.media.size, 1);
});
await test("sender transmits once to its own challenged tab and stores only a matching actual receipt", async () => {
  const h = local(); await h.ready; const payloads = [], popup = { location: { href: "about:blank" }, postMessage(message, origin) { payloads.push({ message, origin }); } }; h.window.open = () => popup; let exported, saved = 0;
  const sender = h.api.createSender({ getAddress: () => "http://192.168.1.20:8899/", async buildExport(id, revision) { return exported = await h.local.buildExport(id, revision); }, markAttempted: h.local.markAttempted, async saveReceipt(value, answer) { await h.local.saveReceipt(value, answer); saved++; } }); const reserved = sender.reserve(), sending = sender.send(reserved, h.ideaId, 1); await until(() => popup.location.href !== "about:blank"); const ready = { protocol: "codex-console-idea-handoff-v1", type: "ready", nonce: reserved.nonce, challenge: randomUUID() };
  h.message({ source: {}, origin: reserved.target.origin, data: ready }); h.message({ source: popup, origin: "http://192.168.1.21:8899", data: ready }); assert.equal(payloads.length, 0); h.message({ source: popup, origin: reserved.target.origin, data: ready }); h.message({ source: popup, origin: reserved.target.origin, data: ready }); await until(() => payloads.length > 0); assert.equal(payloads.length, 1); assert.equal(payloads[0].origin, reserved.target.origin); assert.equal(payloads[0].message.text, exported.text); assert.ok(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].attemptedAt); h.message({ source: popup, origin: reserved.target.origin, data: { ...ready, type: "receipt", receipt: receipt(exported) } }); await sending; assert.equal(saved, 1); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "completed");
});
await test("portable pack contains actual image bytes and imports through the paired multipart route without HTTPS crypto", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1, true), pack = await h.api.encodePack(exported), raw = JSON.parse(await pack.text()); assert.equal(raw.requestId, exported.requestId); assert.equal(atob(raw.images[0].base64).length, 8); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "exported"); const requests = [], lan = surface("http://192.168.1.20/mobile.html", { crypto: { getRandomValues: crypto.getRandomValues }, async fetch(url, config) { requests.push({ url, config }); return { ok: true, json: async () => receipt(exported) }; } }); const decoded = await lan.api.decodePack(pack); assert.equal(decoded.requestId, exported.requestId); assert.deepEqual(new Uint8Array(await decoded.files[0].arrayBuffer()), new Uint8Array(await h.blob.arrayBuffer())); await lan.api.importExported(decoded); assert.equal(requests.length, 1); assert.equal(requests[0].config.body.getAll("files").length, 1); raw.images[0].base64 = ""; await assert.rejects(() => lan.api.decodePack(new Blob([JSON.stringify(raw)])), /大小不一致/);
});
await test("authentication loss stays pending while exact precommit rejections preserve snapshots and allow newer revisions", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1); await h.local.markAttempted(exported, "http://192.168.1.20:8899"); await assert.rejects(() => h.local.saveRejected(exported, { status: 401, code: "unauthorized" }), /未知/); await assert.rejects(() => h.local.saveRejected(exported, { status: 409, code: "unknown" }), /未知/); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "pending"); await assert.rejects(() => h.local.buildExport(h.ideaId, 1, true), /重送包/); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "pending"); await h.local.saveRejected(exported, { status: 409, code: "import_conflict", message: "电脑已编辑" }); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "rejected"); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].text, exported.text); h.stores.records.get("incubator").ideas[0].revision = 2; assert.notEqual((await h.local.buildExport(h.ideaId, 2)).requestId, exported.requestId);
});
await test("a pending or completed handoff cannot send the same frozen idea to a different computer origin", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1); await h.local.markAttempted(exported, "http://192.168.1.20:8899"); const popup = { location: { href: "about:blank" }, postMessage() { throw new Error("must not send to another computer"); } }; h.window.open = () => popup; const sender = h.api.createSender({ getAddress: () => "http://192.168.1.21:8899/", buildExport: h.local.buildExport, buildPendingExport: h.local.buildPendingExport, markAttempted: h.local.markAttempted, saveReceipt: h.local.saveReceipt }); await assert.rejects(() => sender.send(sender.reserve(), h.ideaId, 1), /另一台电脑/); assert.equal(popup.location.href, "about:blank"); await h.local.saveReceipt(exported, receipt(exported)); await assert.rejects(() => sender.send(sender.reserve(), h.ideaId, 1), /另一台电脑/); assert.equal(popup.location.href, "about:blank"); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].destinationOrigin, "http://192.168.1.20:8899");
});
await test("checking an old unknown version uses only status and never sends its files or changes current edits", async () => {
  const h = local(); await h.ready; const old = await h.local.buildExport(h.ideaId, 1); await h.local.markAttempted(old, "http://192.168.1.20:8899"); h.stores.records.get("incubator").ideas[0].revision = 2; h.stores.records.get("incubator").ideas[0].body = "当前新版本"; const payloads = [], popup = { location: { href: "about:blank" }, postMessage(message) { payloads.push(message); } }; h.window.open = () => popup;
  const sender = h.api.createSender({ getAddress: () => "http://192.168.1.20:8899/", buildExport: h.local.buildExport, buildPendingExport: h.local.buildPendingExport, markAttempted() { throw new Error("read-only status must not mark a new attempt"); }, saveReceipt: h.local.saveReceipt }); const reserved = sender.reserve(), checking = sender.send(reserved, h.ideaId, 2, true);
  // WebCrypto completes independently of setImmediate turns. The real receiver can
  // emit ready only after the sender has installed its listener and navigated this tab.
  await until(() => popup.location.href !== "about:blank", "old-version owned tab navigation");
  const ready = { protocol: "codex-console-idea-handoff-v1", type: "ready", nonce: reserved.nonce, challenge: randomUUID() }; h.message({ source: popup, origin: reserved.target.origin, data: ready }); await until(() => payloads.length > 0, "old-version read-only status payload"); assert.equal(payloads.length, 1); assert.equal(payloads[0].type, "status"); assert.equal(payloads[0].files, undefined); assert.equal(payloads[0].requestId, old.requestId); assert.equal(payloads[0].text, old.text); h.message({ source: popup, origin: reserved.target.origin, data: { ...ready, type: "receipt", receipt: { ...receipt(old), found: true } } }); await checking; assert.equal(h.stores.records.get("incubator").ideas[0].body, "当前新版本"); assert.equal((await h.local.buildExport(h.ideaId, 2)).source.revision, 2);
});
await test("delayed frozen source verification navigates only after it is ready then sends one exact read-only status", async () => {
  const h = local(); await h.ready; const old = await h.local.buildExport(h.ideaId, 1); await h.local.markAttempted(old, "http://192.168.1.20:8899"); h.stores.records.get("incubator").ideas[0].revision = 2; h.stores.records.get("incubator").ideas[0].body = "另一个未交接版本";
  let release, entered = false; const gate = new Promise(resolve => { release = resolve; }), payloads = [], popup = { location: { href: "about:blank" }, postMessage(message) { payloads.push(message); } }; h.window.open = () => popup;
  const sender = h.api.createSender({ getAddress: () => "http://192.168.1.20:8899/", async buildPendingExport(id) { entered = true; await gate; return h.local.buildPendingExport(id); }, markAttempted() { throw new Error("status must not mark an import attempt"); }, saveReceipt: h.local.saveReceipt }); const reserved = sender.reserve(), checking = sender.send(reserved, h.ideaId, 2, true);
  assert.equal(entered, true); assert.equal(sender.isBusy(), true); assert.equal(popup.location.href, "about:blank"); assert.equal(h.listeners.size, 0); assert.equal(payloads.length, 0);
  release(); await until(() => popup.location.href !== "about:blank", "delayed verification owned tab navigation"); assert.equal(h.listeners.size, 1); const ready = { protocol: "codex-console-idea-handoff-v1", type: "ready", nonce: reserved.nonce, challenge: randomUUID() };
  h.message({ source: popup, origin: reserved.target.origin, data: ready }); h.message({ source: popup, origin: reserved.target.origin, data: ready }); await until(() => payloads.length > 0, "delayed verification status payload"); assert.equal(payloads.length, 1); assert.equal(payloads[0].type, "status"); assert.equal(payloads[0].requestId, old.requestId); assert.equal(payloads[0].text, old.text); assert.equal(payloads[0].files, undefined);
  h.message({ source: popup, origin: reserved.target.origin, data: { ...ready, type: "receipt", receipt: { ...receipt(old), found: true } } }); await checking; assert.equal(sender.isBusy(), false); assert.equal(h.listeners.size, 0); assert.equal(h.stores.records.get("incubator").ideas[0].body, "另一个未交接版本"); assert.equal(h.stores.records.get("incubator").mobile.handoffs[h.ideaId][1].status, "completed");
});
await test("receiver status lookup is a read-only JSON route and found false never imports", async () => {
  const h = local(); await h.ready; const exported = await h.local.buildExport(h.ideaId, 1), nonce = randomUUID(), calls = [], replies = [], opener = { postMessage(message) { replies.push(message); } }, lan = surface(`http://192.168.1.20/mobile.html?ideaHandoff=${nonce}`, { crypto: { getRandomValues: crypto.getRandomValues }, async fetch(url, config) { calls.push({ url, config }); return { ok: true, json: async () => ({ requestId: exported.requestId, found: false, source: exported.source, sourceHash: "b".repeat(64), revision: "1" }) }; } }); lan.window.opener = opener;
  const receiver = lan.api.createReceiver({ isPaired: () => true }); receiver.activate(); lan.message({ source: opener, origin: "https://tx74666.github.io", data: { protocol: replies[0].protocol, nonce, challenge: replies[0].challenge, type: "status", requestId: exported.requestId, text: exported.text } }); await until(() => replies.at(-1)?.type === "not_found" && !receiver.isBusy(), "read-only lookup absence receipt"); assert.equal(calls.length, 1); assert.equal(calls[0].url, "/api/phone/workflow/mobile/idea/import-status"); assert.deepEqual(JSON.parse(calls[0].config.body), { requestId: exported.requestId, text: exported.text }); assert.equal(replies.at(-1).type, "not_found"); assert.equal(calls.filter(item => item.url.endsWith("/import")).length, 0);
});
await test("legal 20k points export intact and actual Python import agrees with unchanged Unicode and 80k byte limits", async () => {
  const h = local(); await h.ready; const stored = h.stores.records.get("incubator"); stored.mobile.metadata[h.ideaId].keyPoints[0].text = "p".repeat(20000);
  const exported = await h.local.buildExport(h.ideaId, 1); assert.equal(h.api.decode(exported.text).idea.keyPoints[0].text, "p".repeat(20000));
  const base = JSON.parse(exported.text); base.images = []; const make = point => { const value = structuredClone(base); value.source.ideaId = randomUUID().replaceAll("-", ""); value.idea.keyPoints[0].text = point; return value; };
  const exact = make("p".repeat(20000)); exact.idea.body = ""; exact.idea.executionDraft = "d".repeat(10000); exact.idea.keyPoints = Array.from({ length: 3 }, (_, index) => ({ id: randomUUID().replaceAll("-", ""), text: "p".repeat(20000), kind: index ? "suggestion" : "decision" }));
  const padding = 80000 - new TextEncoder().encode(JSON.stringify(exact)).length; assert.ok(padding > 0 && padding <= 20000); exact.idea.body = "b".repeat(padding); const oneOver = structuredClone(exact); oneOver.idea.body += "b";
  const cases = [make("p".repeat(20000)), make("😀".repeat(19000)), make("p".repeat(20001)), make("😀".repeat(20000)), make("😀".repeat(20001)), exact, oneOver].map(value => ({ requestId: randomUUID(), text: JSON.stringify(value) }));
  const accepted = [true, true, false, false, false, true, false]; assert.equal(new TextEncoder().encode(cases[5].text).length, 80000); assert.equal(new TextEncoder().encode(cases[6].text).length, 80001);
  for (const [index, item] of cases.entries()) { if (accepted[index]) assert.deepEqual(JSON.parse(JSON.stringify(h.api.decode(item.text).idea.keyPoints)), JSON.parse(item.text).idea.keyPoints); else assert.throws(() => h.api.decode(item.text)); }
  const python = process.env.CONSOLE_TEST_PYTHON || (existsSync("D:/Codex/.tools/console-build-py312/Scripts/python.exe") ? "D:/Codex/.tools/console-build-py312/Scripts/python.exe" : "python");
  const program = `import hashlib,json,sys,tempfile\nfrom pathlib import Path\nfrom workflow_service import WorkflowService,WorkflowError\nresults=[]\nwith tempfile.TemporaryDirectory(prefix='console-handoff-codec-cross-') as folder:\n for index,fields in enumerate(json.load(sys.stdin)):\n  service=WorkflowService(Path(folder)/str(index),recover_jobs=False,projects=[{'id':'test','name':'Isolated fixture','root':folder,'capabilities':[]}])\n  try:\n   result=service.mobile_idea_import(fields,[])\n   points=result['idea']['keyPoints']\n   with service._db() as db:\n    assert db.execute('SELECT COUNT(*) FROM jobs').fetchone()[0]==0\n    assert db.execute('SELECT COUNT(*) FROM idea_dispatches').fetchone()[0]==0\n   results.append({'accepted':True,'points':[{'sha256':hashlib.sha256(point['text'].encode()).hexdigest(),'kind':point['kind'],'length':len(point['text'])} for point in points]})\n  except WorkflowError as error:\n   results.append({'accepted':False,'status':error.status,'error':str(error)})\nprint(json.dumps(results))\n`;
  const child = spawnSync(python, ["-X", "utf8", "-B", "-c", program], { cwd: fileURLToPath(new URL("..", import.meta.url)), input: JSON.stringify(cases), encoding: "utf8", maxBuffer: 1024 * 1024 }); assert.equal(child.status, 0, child.stderr);
  const actual = JSON.parse(child.stdout); assert.deepEqual(actual.map(item => item.accepted), accepted, JSON.stringify(actual));
  for (const [index, item] of actual.entries()) if (item.accepted) { const points = JSON.parse(cases[index].text).idea.keyPoints; for (const [offset, point] of points.entries()) { assert.equal(item.points[offset].sha256, await h.api.digest(new Blob([point.text]))); assert.equal(item.points[offset].kind, point.kind); assert.equal(item.points[offset].length, Array.from(point.text).length); } }
});
await test("a Unicode automatic title from actual local save packs and imports without losing the original body", async () => {
  const h = local(); await h.ready; const cases = [];
  for (const amount of [40, 90]) {
    const clientId = randomUUID(), opened = await h.local.endpoint("mobile/dialogue/open", { requestId: randomUUID(), clientId });
    const body = "A" + "😀".repeat(amount) + "\n完整原正文保留", expectedTitle = "A" + "😀".repeat(Math.min(amount, 79));
    const saved = await h.local.endpoint("mobile/dialogue/save", { requestId: randomUUID(), clientId, sessionId: opened.session.id, expectedRevision: opened.session.revision, text: body, attachmentIds: [], requestedProfile: "high" });
    assert.equal(saved.idea.title, expectedTitle); assert.equal(Array.from(saved.idea.title).length, Math.min(amount + 1, 80)); assert.equal(saved.idea.body, body); assert.equal(saved.idea.provenance[0].sessionId, opened.session.id);
    const exported = await h.local.buildExport(saved.idea.id, saved.idea.revision), packed = await h.api.encodePack(exported), decoded = await h.api.decodePack(packed);
    assert.equal(decoded.text, exported.text); assert.equal(h.api.decode(decoded.text).idea.title, expectedTitle); assert.equal(h.api.decode(decoded.text).idea.body, body); assert.equal(decoded.files.length, 0);
    cases.push({ requestId: decoded.requestId, text: decoded.text });
  }
  const python = process.env.CONSOLE_TEST_PYTHON || (existsSync("D:/Codex/.tools/console-build-py312/Scripts/python.exe") ? "D:/Codex/.tools/console-build-py312/Scripts/python.exe" : "python");
  const program = `import json,sys,tempfile\nfrom pathlib import Path\nfrom workflow_service import WorkflowService\nresults=[]\nwith tempfile.TemporaryDirectory(prefix='console-local-title-import-') as folder:\n service=WorkflowService(Path(folder),recover_jobs=False,projects=[{'id':'test','name':'Isolated fixture','root':folder,'capabilities':[]}])\n for fields in json.load(sys.stdin):\n  actual=service.mobile_idea_import(fields,[])\n  results.append({'title':actual['idea']['title'],'body':actual['idea']['body'],'source':actual['imported']['source']})\n with service._db() as db:\n  assert db.execute('SELECT COUNT(*) FROM jobs').fetchone()[0]==0\n  assert db.execute('SELECT COUNT(*) FROM idea_dispatches').fetchone()[0]==0\nprint(json.dumps(results))\n`;
  const child = spawnSync(python, ["-X", "utf8", "-B", "-c", program], { cwd: fileURLToPath(new URL("..", import.meta.url)), input: JSON.stringify(cases), encoding: "utf8", maxBuffer: 1024 * 1024 }); assert.equal(child.status, 0, child.stderr);
  const actual = JSON.parse(child.stdout); assert.equal(actual.length, cases.length); actual.forEach((item, index) => { const frozen = JSON.parse(cases[index].text); assert.equal(item.title, frozen.idea.title); assert.equal(item.body, frozen.idea.body); assert.deepEqual(item.source, frozen.source); });
});
console.log(`${count} mobile handoff checks passed.`);
