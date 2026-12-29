// Paired phone API conversations are distinct from ordinary App discussions.
(() => {
  "use strict";
  function create(root, onAuth) {
    const get = name => root.querySelector("#phoneApi" + name);
    const list = get("Chats"), log = get("Log"), prompt = get("Prompt"), info = get("Info");
    const drawer = get("Drawer"), history = get("History"), search = get("Search");
    const createChat = get("New"), send = get("Send"), refresh = get("Refresh");
    const drafts = new Map(), pending = new Map(), requests = new Set();
    let revision = "", current = null, active = false, busy = false, epoch = 0, sending = false;
    let composing = false, outgoing = null;
    let chats = [], timer = 0, check = 0, unsaved = false, oldest = 0;
    function stopSync() {
      clearTimeout(timer);
      check++;
    }
    function schedule() {
      stopSync();
      if (active && !busy && !unsaved) timer = setTimeout(sync, current?.busy ? 2000 : 5000);
    }
    function resize() {
      if (!active) return;
      prompt.style.height = "auto";
      prompt.style.height = Math.max(44, prompt.scrollHeight) + "px";
    }
    function setPrompt(text) {
      prompt.value = text;
      resize();
    }
    function notice(text, label = "刷新", action = () => void run("read")) {
      info.textContent = text + " ";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onclick = action;
      info.append(button);
    }
    function renderHistory() {
      const query = search.value.trim().toLocaleLowerCase();
      const rows = [];
      for (const chat of chats) {
        const title = chat.title || "新对话";
        if (!title.toLocaleLowerCase().includes(query)) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = title;
        button.setAttribute("aria-current", String(chat.id === current?.id));
        button.disabled = busy;
        button.onclick = () => {
          drawer.close();
          if (chat.id !== current?.id) void run("read", chat.id);
        };
        rows.push(button);
      }
      if (!rows.length) {
        const empty = document.createElement("p");
        empty.textContent = query ? "未找到对话" : "暂无对话";
        rows.push(empty);
      }
      list.replaceChildren(...rows);
    }
    function update() {
      if (drawer.open) for (const button of list.querySelectorAll("button")) button.disabled = busy;
      refresh.disabled = createChat.disabled = busy || unsaved;
      history.disabled = unsaved;
      prompt.readOnly = busy && !sending;
      send.disabled = busy || composing || unsaved || pending.has(current?.id) || !!current?.busy || !!(current?.reserved && !current.error) ||
        !revision || !prompt.value.trim() || prompt.value.length > prompt.maxLength;
    }
    async function post(action, payload = {}) {
      const generation = epoch, controller = new AbortController();
      requests.add(controller);
      const timeout = setTimeout(() => controller.abort(), action === "chat-send" ? 120000 : 20000);
      try {
        const response = await fetch("/api/phone/workflow/assistant/" + action, {
          method: "POST", mode: "same-origin", credentials: "same-origin", cache: "no-store",
          referrerPolicy: "same-origin", redirect: "error", signal: controller.signal,
          headers: {"X-Codex-Phone":"1","Content-Type":"application/json"},
          body: JSON.stringify(action === "status" ? {} : {revision, ...payload})
        });
        if (generation !== epoch) throw Error("expired");
        if (response.status === 401) { onAuth(); throw Error("expired"); }
        // A rejected POST (e.g. a missing Origin) is not proof of an expired
        // pairing. Let the paired status request verify the session separately.
        if (response.status === 403) throw Error("request_denied");
        const data = await response.json();
        if (generation !== epoch) throw Error("expired");
        if (!response.ok) throw Error(data.code || "failed");
        return data;
      } finally {
        clearTimeout(timeout); requests.delete(controller);
      }
    }
    function line(text, user = false, target = log) {
      const item = document.createElement("article");
      item.className = user ? "phone-api-user" : "phone-api-answer";
      item.textContent = text;
      target.append(item);
      return item;
    }
    function answerLine(turn, target = log) {
      if (!turn.localRepo || turn.stopped) return line(turn.stopped ? "回复已停止" : turn.text, false, target);
      const answer = line("", false, target);
      answer.classList.add("phone-api-repo");
      const source = document.createElement("small");
      source.textContent = turn.github ? "GitHub · 电脑只读查询" : "电脑仓库 · 本地查询";
      answer.append(source);
      // Only format the computer's short summary. Repository contents are plain text.
      for (const part of turn.text.split("\n")) {
        const text = document.createElement("div");
        text.textContent = part.replace(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g, (_, bold, code) => bold || code).replace(/^- /, "• ");
        answer.append(text);
      }
      if (turn.github && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(turn.repoUrl || "")) {
        const link = document.createElement("a");
        const commit = /^[0-9a-f]{40}$/.test(turn.repoCommit || "");
        link.href = turn.repoUrl + (commit ? "/commit/" + turn.repoCommit : "");
        link.target = "_blank"; link.rel = "noopener noreferrer";
        link.textContent = commit ? "查看提交 ↗" : "查看仓库 ↗";
        answer.append(link);
      }
      if (turn.github && turn.repoFile) {
        const {path, ref, content} = turn.repoFile;
        const details = document.createElement("details"), summary = document.createElement("summary");
        summary.textContent = path + " · " + ref + " · 摘录";
        const pre = document.createElement("pre"), hint = document.createElement("small");
        pre.textContent = content;
        hint.textContent = "仅供预览。选中并复制到消息中发送后，模型才能读到摘录。";
        details.append(summary, hint, pre);
        details.ontoggle = () => {
          if (details.open && active && details.isConnected) details.scrollIntoView({block:"start"});
        };
        answer.append(details);
      }
      return answer;
    }
    function addTurn(turn, chatId, target = log) {
      const question = line(turn.prompt, true, target);
      question.dataset.seq = String(turn.seq);
      const answer = answerLine(turn, target);
      if (!turn.image) return;
      const button = document.createElement("button");
      button.textContent = "查看图片";
      button.onclick = async () => {
        button.disabled = true;
        try {
          const result = await post("chat-png", {id:chatId,seq:turn.seq});
          if (!button.isConnected || current?.id !== chatId) return;
          const img = new Image();
          img.alt = "生成的图片"; img.src = "data:image/png;base64," + result.png;
          button.replaceWith(img);
        } catch { button.disabled = false; button.textContent = "重新读取图片"; }
      };
      answer.prepend(button);
    }
    function showOlder() {
      const before = oldest, id = current.id;
      const button = document.createElement("button");
      button.className = "phone-api-older";
      button.textContent = "查看更早的消息";
      button.onclick = async () => {
        button.disabled = true;
        try {
          const page = await post("chat-older", {id, before});
          if (!button.isConnected || id !== current?.id) return;
          const height = log.scrollHeight, top = log.scrollTop;
          button.remove();
          const earlier = document.createDocumentFragment();
          for (const turn of page.turns) addTurn(turn, id, earlier);
          log.prepend(earlier);
          oldest = page.turns[0]?.seq || before;
          if (page.older && oldest < before) showOlder();
          log.scrollTop = top + log.scrollHeight - height;
        } catch { button.disabled = false; button.textContent = "重新读取更早的消息"; }
      };
      log.prepend(button);
    }
    function setChats(rows) {
      chats = rows;
      if (drawer.open) renderHistory();
    }
    function statusLine() {
      get("Title").textContent = current?.title || "ChatGPT";
      const item = pending.get(current?.id);
      if (item && !current.busy) {
        if (item.confirmed) return notice("消息已送达，正在读取回复。");
        if (!item.checked) return notice("送达情况待核对，不会自动重发。", "核对");
        const warning = item.denied ? "电脑拒绝了发送请求，请检查连接。" :
          item.conflict ? "电脑端有新内容，请先核对。" : "未读到上一条回复，请核对用量。";
        return notice(warning, prompt.value ? "插入原文" : "取回原文", () => {
          if (busy || pending.get(current?.id) !== item) return;
          // Never replace the next draft if it was typed while we were waiting.
          const text = prompt.value ? item.original + "\n\n" + prompt.value : item.original;
          if (text.length > prompt.maxLength) {
            info.textContent = "输入内容过长，请先复制上方原文。";
            return;
          }
          pending.delete(current.id);
          outgoing?.remove(); outgoing = null;
          drafts.set(current.id, text);
          setPrompt(text);
          statusLine(); update();
        });
      }
      info.textContent = !revision ? "请先在电脑 ChatGPT 页设置 API 密钥" :
        !current ? "" : current.busy ? "正在回复…" : current.error ? "上次请求未完成，重发前请核对用量。" :
        current.reserved ? "电脑有未发送的草稿或附件，处理后即可继续。" :
        [current.model, current.effort].filter(Boolean).join(" · ");
    }
    function draw(view, keep = false) {
      const same = current?.id === view.id;
      const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 55;
      unsaved = false;
      outgoing?.remove(); outgoing = null;
      current = view.chats.find(c => c.id === view.id) || null;
      setChats(view.chats);
      if (!same) setPrompt(drafts.get(view.id) || "");
      // No rebuilding on metadata-only changes. A batch can add turns at the
      // same version, so compare the last sequence as well as the version.
      const last = keep && same ? log.lastElementChild?.previousElementSibling : null;
      const seq = Number(last?.dataset.seq);
      const overlap = seq ? view.turns.findIndex(t => t.seq === seq) : -1;
      if (overlap < 0) {
        log.replaceChildren();
        oldest = view.turns[0]?.seq || 0;
        if (view.older && oldest) showOlder();
      }
      for (const turn of view.turns.slice(overlap + 1)) addTurn(turn, view.id);
      const item = pending.get(view.id);
      if (item) {
        // A lost POST response can still be a paid, completed turn. Never
        // mistake an identical older prompt for this send.
        const found = view.turns.some(t => t.seq > item.latest && t.prompt === item.original.trim());
        if (item.confirmed || found) pending.delete(view.id);
        else {
          item.checked = !current?.busy;
          outgoing = line(item.original, true);
        }
      }
      statusLine();
      if (!same || nearBottom || !keep) log.scrollTop = log.scrollHeight;
    }
    function disconnect() {
      revision = ""; current = null; setChats([]); log.replaceChildren();
      setPrompt(drafts.get("") || ""); statusLine(); update();
    }
    async function sync() {
      if (busy || !active || document.hidden || unsaved) return;
      const token = ++check;
      try {
        if (!revision) {
          const status = await post("status");
          if (token !== check || !status.connected) return;
          revision = status.revision;
        }
        const {chats: rows} = await post("chat-index");
        if (token !== check) return;
        const selected = current && rows.find(c => c.id === current.id);
        if (JSON.stringify(chats) !== JSON.stringify(rows)) setChats(rows);
        if (current && !selected) {
          // An archived conversation cannot receive a late reply. Keep its local
          // draft in a blank composer, never attach it to an unrelated thread.
          orphanDraft(current.id);
          draw({id:"", chats:rows, turns:[]});
          info.textContent = "原对话已移出列表。";
        } else if (!current ? rows.length && !prompt.value && document.activeElement !== prompt :
                   current.latest !== selected.latest || (pending.has(current.id) && !selected.busy &&
                     (!pending.get(current.id).checked || current.busy))) {
          const view = await post("chat-open", {id:selected?.id || rows[0].id});
          if (token !== check || (!current && (prompt.value || document.activeElement === prompt))) return;
          draw(view, true);
        } else {
          current = selected || null;
          statusLine();
        }
        update();
      } catch (error) {
        if (token !== check) return;
        if (error.message === "ai_changed") disconnect();
        else notice("同步暂停，正在重新连接…");
      } finally {
        if (token === check) schedule();
      }
    }
    function orphanDraft(id) {
      const item = pending.get(id);
      const text = [item && !item.confirmed && item.original, drafts.get(id), drafts.get("")].filter(Boolean).join("\n\n");
      if (text) drafts.set("", text);
      pending.delete(id); drafts.delete(id);
    }
    async function run(action, id = current?.id || "") {
      if (busy || unsaved || !active) return;
      stopSync();
      const ticket = epoch, original = prompt.value, text = original.trim();
      busy = true; update();
      try {
        if (action === "read" || !revision) {
          const status = await post("status");
          if (!status.connected) {
            disconnect(); return;
          }
          revision = status.revision;
        }
        if (action === "read") {
          try {
            const view = await post("chat-open", {id});
            if (!id && !current && original) { setChats(view.chats); statusLine(); }
            else draw(view, true);
          }
          catch (e) {
            if (e.message !== "chat_changed" || !id) throw e;
            const {chats:rows} = await post("chat-index");
            if (id === current?.id) orphanDraft(id);
            else { setChats(rows); notice("对话已移出列表。"); return; }
            draw({id:"",chats:rows,turns:[]});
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
        if (!text || !current || current.busy || pending.has(current.id)) return;
        const chat = current;
        const item = {original, latest: chat.latest || 0, confirmed: false, checked: false};
        pending.set(chat.id, item); drafts.delete(chat.id);
        outgoing = line(text, true);
        info.textContent = "电脑正在处理…";
        sending = true; setPrompt(""); update();
        log.scrollTop = log.scrollHeight;
        try {
          const result = await post("chat-send", {id:chat.id,version:chat.version,
            kind:chat.imageTool ? "auto" : "send",prompt:text});
          if (result.unsaved) {
            pending.delete(chat.id); unsaved = true;
            answerLine({...result.reply, text: result.reply.text || "回复未能保存"});
            if (result.reply.png) {
              const img = new Image(); img.src = "data:image/png;base64," + result.reply.png; log.append(img);
            }
            notice("电脑未能保存回复，请先复制。", "已复制，继续", () => {
              unsaved = false; void run("read");
            });
            return;
          }
          item.confirmed = result.id === chat.id || !!result.stopped;
        } catch (e) {
          if (ticket !== epoch) return;
          if (e.message === "ai_changed") {
            // Rejected before dispatch. Keep the text out of the new account's threads.
            orphanDraft(chat.id); disconnect(); return;
          }
          item.conflict = e.message === "chat_changed";
          item.denied = e.message === "request_denied";
          if (item.denied) item.checked = true;
        }
        // Distinguish a delivery receipt from a history retrieval failure. Only
        // re-read this conversation after a transport error, never resend.
        try {
          draw(await post("chat-open", {id:chat.id}), true);
        } catch {
          if (ticket === epoch) statusLine();
        }
      } catch (e) {
        if (ticket === epoch) notice("暂时连不上电脑，不会自动发送。");
      } finally {
        if (ticket === epoch) { busy = sending = false; update(); schedule(); }
      }
    }
    prompt.oninput = () => {
      const id = current?.id || "";
      if (prompt.value) drafts.set(id, prompt.value); else drafts.delete(id);
      resize(); update();
    };
    prompt.oncompositionstart = () => { composing = true; update(); };
    prompt.oncompositionend = () => { composing = false; update(); };
    prompt.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 ||
          !(event.ctrlKey || event.metaKey) || send.disabled) return;
      event.preventDefault();
      void run("send");
    };
    send.onclick = () => { if (!send.disabled) void run("send"); };
    history.onclick = () => {
      search.value = "";
      renderHistory(); drawer.showModal(); get("Close").focus();
    };
    get("Close").onclick = () => drawer.close();
    drawer.addEventListener("click", event => {
      if (event.target === drawer && event.clientX > drawer.getBoundingClientRect().right) drawer.close();
    });
    search.oninput = renderHistory;
    createChat.onclick = () => void run("new");
    refresh.onclick = () => { drawer.close(); void run("read"); };
    update();
    return {
      setActive(value) {
        if (active === value) return;
        active = value;
        if (!active) {
          stopSync();
          if (drawer.open) drawer.close();
        } else {
          resize();
          if (busy || unsaved) return;
          if (revision) void sync();
          else void run("read");
        }
      },
      refresh() { if (active && !busy && !unsaved) void sync(); },
      hasDraft: () => busy || unsaved || composing || pending.size > 0 || Array.from(drafts.values()).some(Boolean),
      clear() {
        stopSync(); epoch++; sending = composing = unsaved = busy = active = false; current = outgoing = null;
        for (const controller of requests) controller.abort();
        requests.clear(); pending.clear(); drafts.clear();
        if (drawer.open) drawer.close();
        revision = prompt.value = info.textContent = search.value = "";
        get("Title").textContent = "ChatGPT"; chats = []; log.replaceChildren(); list.replaceChildren(); update();
      }
    };
  }
  window.ConsoleMobileApi = {create};
})();
