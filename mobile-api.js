// Paired phone API conversations are distinct from ordinary App discussions.
(() => {
  "use strict";
  function create(root, onAuth) {
    const get = name => root.querySelector("#phoneApi" + name);
    const list = get("Chats"), log = get("Log"), prompt = get("Prompt"), info = get("Info");
    const drawer = get("Drawer"), history = get("History"), search = get("Search");
    const createChat = get("New"), send = get("Send"), refresh = get("Refresh");
    const drafts = new Map();
    let revision = "", current = null, active = false, busy = false, epoch = 0, pendingReview = false;
    let chats = [], timer = 0, check = 0, unsaved = false, oldest = 0;
    function stopSync() {
      clearTimeout(timer);
      check++;
    }
    function schedule() {
      stopSync();
      if (active && !busy && !unsaved && !pendingReview) timer = setTimeout(sync, current?.busy ? 2000 : 5000);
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
      refresh.disabled = createChat.disabled = busy;
      prompt.readOnly = busy;
      send.disabled = busy || pendingReview || !!current?.busy || !!(current?.reserved && !current.error) ||
        !revision || !prompt.value.trim();
    }
    async function post(action, payload = {}) {
      const generation = epoch;
      const response = await fetch("/api/phone/workflow/assistant/" + action, {
        method: "POST", mode: "same-origin", credentials: "same-origin", cache: "no-store",
        referrerPolicy: "same-origin", redirect: "error",
        headers: {"X-Codex-Phone":"1","Content-Type":"application/json"},
        body: JSON.stringify(action === "status" ? {} : {revision, ...payload})
      });
      if (generation !== epoch) throw Error("expired");
      if (response.status === 401 || response.status === 403) { onAuth(); throw Error("expired"); }
      const data = await response.json();
      if (generation !== epoch) throw Error("expired");
      if (!response.ok) throw Error(data.code || "failed");
      return data;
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
      info.textContent = !revision ? "请先在电脑 ChatGPT 页设置 API 密钥" :
        !current ? "" : current.busy ? "正在回复…" : current.error ? "上次请求未完成，重发前请核对用量。" :
        current.reserved ? "电脑有未发送的草稿或附件，处理后即可继续。" :
        [current.model, current.effort].filter(Boolean).join(" · ");
    }
    function draw(view, keep = false) {
      const same = current?.id === view.id;
      const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 55;
      pendingReview = unsaved = false;
      current = view.chats.find(c => c.id === view.id) || null;
      setChats(view.chats);
      if (!same) prompt.value = drafts.get(view.id) || "";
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
      statusLine();
      if (!same || nearBottom || !keep) log.scrollTop = log.scrollHeight;
    }
    function disconnect() {
      revision = ""; current = null; setChats([]); log.replaceChildren();
      prompt.value = drafts.get("") || ""; statusLine(); update();
    }
    async function sync() {
      if (busy || !active || document.hidden || pendingReview || unsaved) return;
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
          if (prompt.value) drafts.set("", prompt.value);
          draw({id:"", chats:rows, turns:[]});
          info.textContent = "原对话已移出列表。";
        } else if (!current ? rows.length && !prompt.value && document.activeElement !== prompt :
                   current.latest !== selected.latest) {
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
        else info.textContent = "同步暂停，正在重新连接…";
      } finally {
        if (token === check) schedule();
      }
    }
    async function run(action, id = current?.id || "") {
      if (busy || !active) return;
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
            if (original) drafts.set("", original);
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
        if (!text || current.busy) return;
        const chat = current;
        const asked = line(text, true);
        info.textContent = "电脑正在处理…"; prompt.value = "";
        log.scrollTop = log.scrollHeight;
        try {
          const result = await post("chat-send", {id:chat.id,version:chat.version,
            kind:chat.imageTool ? "auto" : "send",prompt:text});
          if (result.unsaved) {
            unsaved = true;
            answerLine({...result.reply, text: result.reply.text || "回复未能保存"});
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
        if (ticket === epoch) info.textContent = "暂时连不上电脑。请检查连接后刷新，不会自动发送。";
      } finally {
        if (ticket === epoch) { busy = false; update(); schedule(); }
      }
    }
    prompt.oninput = () => { drafts.set(current?.id || "", prompt.value); update(); };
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
        } else if (!busy && !unsaved && !pendingReview) {
          if (revision) void sync();
          else void run("read");
        }
      },
      hasDraft: () => busy || unsaved || Array.from(drafts.values()).some(Boolean),
      clear() {
        stopSync(); epoch++; pendingReview = unsaved = busy = active = false; current = null; drafts.clear();
        if (drawer.open) drawer.close();
        revision = prompt.value = info.textContent = search.value = "";
        get("Title").textContent = "ChatGPT"; chats = []; log.replaceChildren(); list.replaceChildren(); update();
      }
    };
  }
  window.ConsoleMobileApi = {create};
})();
