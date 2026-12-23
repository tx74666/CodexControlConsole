// Paired phone API conversations are distinct from ordinary App discussions.
(() => {
  "use strict";
  function create(root, onAuth) {
    const get = name => root.querySelector("#phoneApi" + name);
    const select = get("Chats"), log = get("Log"), prompt = get("Prompt"), info = get("Info");
    const createChat = get("New"), send = get("Send"), refresh = get("Refresh");
    const drafts = new Map();
    let revision = "", current = null, active = false, busy = false, epoch = 0, frame = 0, pendingReview = false;
    function update() {
      select.disabled = busy || !select.length;
      refresh.disabled = createChat.disabled = busy;
      prompt.readOnly = busy;
      send.disabled = busy || pendingReview || !!current?.busy || !revision || !prompt.value.trim();
    }
    async function post(action, payload = {}) {
      const generation = epoch;
      const response = await fetch("/api/phone/workflow/assistant/" + action, {
        method: "POST", mode: "same-origin", credentials: "same-origin", cache: "no-store",
        referrerPolicy: "same-origin", redirect: "error",
        headers: {"X-Codex-Phone":"1","Content-Type":"application/json"},
        body: JSON.stringify(action === "status" ? {} : {revision, ...payload})
      });
      const data = await response.json();
      if (generation !== epoch) throw Error("expired");
      if (response.status === 401) { onAuth(); throw Error("expired"); }
      if (!response.ok) throw Error(data.code || "failed");
      return data;
    }
    function line(text, user = false) {
      const item = document.createElement("article");
      item.className = user ? "phone-api-user" : "phone-api-answer";
      item.textContent = text;
      log.append(item);
      return item;
    }
    function draw(view) {
      const ticket = ++frame;
      pendingReview = false;
      current = view.chats.find(c => c.id === view.id) || null;
      select.replaceChildren(...view.chats.map(c => new Option(c.title || "新对话", c.id)));
      select.value = view.id;
      prompt.value = drafts.get(view.id) || "";
      log.replaceChildren();
      for (const turn of view.turns) {
        line(turn.prompt, true);
        const answer = line(turn.stopped ? "回复已停止" : turn.text);
        if (turn.image) {
          const button = document.createElement("button");
          button.textContent = "查看图片";
          button.onclick = async () => {
            button.disabled = true;
            try {
              const result = await post("chat-png", {id:view.id,seq:turn.seq});
              if (frame !== ticket) return;
              const img = new Image();
              img.alt = "生成的图片"; img.src = "data:image/png;base64," + result.png;
              button.replaceWith(img);
            } catch { button.disabled = false; button.textContent = "重新读取图片"; }
          };
          answer.prepend(button);
        }
      }
      info.textContent = !current ? "输入问题，发送时创建对话" : current.busy ? "电脑正在处理，稍后点刷新查看" :
        current.error ? "上次请求未完成，重发前请核对用量。" : [current.model, current.effort].filter(Boolean).join(" · ");
      log.scrollTop = log.scrollHeight;
    }
    async function run(action, id = current?.id || "") {
      if (busy || !active) return;
      const ticket = epoch, original = prompt.value, text = original.trim();
      busy = true; update();
      try {
        if (action === "read" || !revision) {
          const status = await post("status");
          if (!status.connected) {
            revision = ""; frame++; log.replaceChildren(); select.replaceChildren(); current = null;
            info.textContent = "请先在电脑 ChatGPT 页设置 API 密钥"; return;
          }
          revision = status.revision;
        }
        if (action === "read") {
          try { draw(await post("chat-open", {id})); }
          catch (e) {
            if (e.message !== "chat_changed" || !id) throw e;
            draw(await post("chat-open", {id:""}));
          }
          return;
        }
        if (action === "new" || !current) {
          const view = await post("chat-new");
          if (action === "send" || !current) {
            drafts.delete(""); drafts.set(view.id, original);
          }
          draw(view);
          if (action === "new" || !active) return;
        }
        if (!text || current.busy) return;
        const chat = current;
        const asked = line(text, true);
        info.textContent = "正在思考…"; prompt.value = "";
        log.scrollTop = log.scrollHeight;
        try {
          const result = await post("chat-send", {id:chat.id,version:chat.version,
            kind:chat.imageTool ? "auto" : "send",prompt:text});
          if (result.unsaved) {
            line(result.reply.text || "回复未能保存");
            if (result.reply.png) {
              const img = new Image(); img.src = "data:image/png;base64," + result.reply.png; log.append(img);
            }
            info.textContent = "电脑未能保存回复，请先复制。";
            return;
          }
          drafts.delete(chat.id);
          draw(await post("chat-open", {id:chat.id}));
        } catch (e) {
          if (ticket !== epoch) return;
          asked.remove();
          pendingReview = true;
          prompt.value = original;
          info.textContent = e.message === "chat_changed" ? "电脑上有新内容或草稿，请刷新核对。" :
            "未确认回复，输入已保留。请先刷新核对，不会自动重发。";
        }
      } catch (e) {
        if (ticket === epoch) info.textContent = "连接失败，请刷新或检查电脑的 API 设置。";
      } finally {
        if (ticket === epoch) { busy = false; select.value = current?.id || ""; update(); }
      }
    }
    prompt.oninput = () => { drafts.set(current?.id || "", prompt.value); update(); };
    send.onclick = () => { if (!send.disabled) void run("send"); };
    select.onchange = () => void run("read", select.value);
    createChat.onclick = () => void run("new");
    refresh.onclick = () => void run("read");
    update();
    return {
      setActive(value) {
        if (active === value) return;
        active = value;
        if (active && !busy) void run("read");
      },
      hasDraft: () => busy || Array.from(drafts.values()).some(Boolean),
      clear() {
        epoch++; frame++; pendingReview = busy = active = false; current = null; drafts.clear();
        revision = prompt.value = info.textContent = ""; log.replaceChildren(); select.replaceChildren(); update();
      }
    };
  }
  window.ConsoleMobileApi = {create};
})();
