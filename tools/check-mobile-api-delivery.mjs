// Paired-chat transport and draft regression tests. No browser, network or user data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../mobile-api.js", import.meta.url), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));
class Element {
  constructor() {
    this.style = {}; this.dataset = {}; this.value = ""; this.children = [];
    this.clientHeight = this.scrollHeight = 44; this.maxLength = 24000;
  }
  addEventListener() {}
  setAttribute() {}
  focus() {}
  close() { this.open = false; }
  showModal() { this.open = true; }
  append(...nodes) { for (const child of nodes) { child.parent = this; this.children.push(child); } }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  get lastElementChild() { return this.children.at(-1); }
  get previousElementSibling() { return this.parent.children[this.parent.children.indexOf(this)-1]; }
  set textContent(text) { this.text = text; this.replaceChildren(); }
  get textContent() { return (this.text || "") + this.children.map(node => node.textContent).join(""); }
}
async function fixture() {
  const ui = {}, requests = [], timers = new Map(), window = {};
  const turns = [{seq: 1, prompt: "same", text: "old"}];
  const row = {id: "a", version: 1, title: "A", latest: 1};
  const chats = [row, {id:"b", version: 2, title:"B"}];
  const script = [];
  const fetch = async (url, options) => {
    const action = url.split("/").at(-1), body = JSON.parse(options.body);
    requests.push({action, body});
    const expected = script[0];
    if (expected?.action === action) { script.shift(); return await expected.fn(options); }
    if (action === "status") return ok({revision: "1", connected: true});
    if (action === "chat-index") return ok({chats});
    if (action === "chat-open") return ok({id: body.id || "a", chats, turns:body.id === "b" ? [] : turns});
    throw Error("Unexpected request " + action);
  };
  function ok(data) { return {ok:true, status:200, json:async () => structuredClone(data)}; }
  runInNewContext(source, {window, document:{createElement:()=>new Element()}, fetch, AbortController,
    setTimeout: (fn,ms)=>{timers.set(fn,ms);return fn;}, clearTimeout:fn=>timers.delete(fn)});
  const api = window.ConsoleMobileApi.create({querySelector:s => ui[s.slice(9)] ??= new Element()}, ()=>api.clear());
  api.setActive(true); await flush();
  const type = text => { ui.Prompt.value=text; ui.Prompt.oninput(); };
  const send = text => { type(text); assert.equal(ui.Send.disabled,false); ui.Send.onclick(); };
  const count = () => requests.filter(r=>r.action === "chat-send").length;
  const queue = (action,fn) => script.push({action,fn});
  const commit = (prompt="same") => { row.version++; row.latest++; turns.push({seq:row.latest,prompt,text:"answer"}); };
  return {ui, api, type, send, ok, count, queue, commit, timers, row};
}
const offline = () => { throw new TypeError("connection lost"); };
{
  const h=await fixture();
  let resolve;
  h.queue("chat-send",()=>new Promise(done=>{resolve=done;}));
  h.queue("chat-open",offline);
  h.send("same"); h.ui.Send.onclick();
  assert.equal(h.ui.Prompt.readOnly,false);
  h.type("next draft"); assert.equal(h.ui.Send.disabled,true);
  h.commit(); resolve(h.ok({id:"a"})); await flush();
  assert.equal(h.ui.Prompt.value,"next draft");
  assert.match(h.ui.Info.textContent,/已送达/);
  h.api.refresh(); await flush();
  assert.match(h.ui.Log.textContent,/answer/);
  assert.equal(h.ui.Prompt.value,"next draft");
  assert.equal(h.ui.Send.disabled,false);
  assert.equal(h.count(),1);
}
{
  const h=await fixture();
  h.queue("chat-send",()=>{h.commit();offline();});
  h.send("same"); await flush();
  assert.match(h.ui.Log.textContent,/answer/);
  assert.equal(h.ui.Prompt.value,"");
  assert.equal(h.api.hasDraft(),false);
  assert.equal(h.count(),1);
}
{
  const h=await fixture();
  h.queue("chat-send",offline); h.queue("chat-open",offline);
  h.send("same"); await flush();
  assert.equal(h.api.hasDraft(),true);
  h.api.setActive(false); h.api.setActive(true); await flush();
  assert.match(h.ui.Info.textContent,/取回原文/);
  h.ui.Info.lastElementChild.onclick();
  assert.equal(h.ui.Prompt.value,"same");
  h.ui.History.onclick(); h.ui.Chats.children[1].onclick(); await flush();
  assert.equal(h.ui.Prompt.value,"");
  h.ui.History.onclick(); h.ui.Chats.children[0].onclick(); await flush();
  assert.equal(h.ui.Prompt.value,"same");
  assert.equal(h.count(),1);
}
{
  const h=await fixture();
  h.queue("chat-send",({signal})=>new Promise((_,reject)=>signal.onabort=()=>reject(Error("timeout"))));
  h.send("same");
  const [expire] = h.timers.keys(); expire();
  await flush(); assert.equal(h.ui.Prompt.readOnly,false);
  assert.equal(h.api.hasDraft(),true); assert.equal(h.count(),1);
  h.api.clear(); assert.equal(h.api.hasDraft(),false);
  assert.equal(h.ui.Log.textContent,""); assert.equal(h.timers.size,0);
}
{
  const h=await fixture();
  h.queue("chat-send",()=>h.ok({unsaved:true,reply:{text:"copy me"}}));
  h.send("same"); await flush();
  assert.match(h.ui.Log.textContent,/copy me/);
  assert.equal(h.ui.History.disabled,true);
  assert.equal(h.ui.New.disabled,true);
  assert.equal(h.api.hasDraft(),true);
  h.ui.Info.lastElementChild.onclick(); await flush();
  assert.equal(h.api.hasDraft(),false); assert.equal(h.count(),1);
}
{
  const h=await fixture();
  h.type("中文"); h.ui.Prompt.oncompositionstart();
  h.ui.Prompt.onkeydown({key:"Enter",ctrlKey:true});
  h.ui.Prompt.oncompositionend(); h.ui.Prompt.onkeydown({key:"Enter"});
  assert.equal(h.count(),0);
  h.queue("chat-send",()=>({status:401}));
  h.ui.Prompt.onkeydown({key:"Enter",metaKey:true,preventDefault(){}});
  await flush();
  assert.equal(h.count(),1); assert.equal(h.api.hasDraft(),false); assert.equal(h.ui.Log.textContent,"");
}
{
  const h = await fixture();
  h.queue("chat-send", () => ({status:403}));
  h.queue("chat-open", () => ({status:403}));
  h.send("blocked by origin"); await flush();
  assert.match(h.ui.Info.textContent, /拒绝/);
  h.ui.Info.lastElementChild.onclick();
  assert.equal(h.ui.Prompt.value, "blocked by origin");
  assert.equal(h.count(), 1);
}
console.log("PASS paired ChatGPT delivery, history recovery, thread drafts, timeout, denied POST, IME and sign-out");
