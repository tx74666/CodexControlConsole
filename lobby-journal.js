// Desktop lobby journal. Editing, saving and publishing are separate operations.
(() => {
  const root = document.getElementById("lobbyJournal");
  if (!root || root.childElementCount) return;
  const api = "/api/randomrealm/journal";
  const draftKey = "randomRealm.lobbyJournal.unsaved.v1";
  const sections = ["news", "log", "featured"];
  const t = (cn, en) => document.documentElement.lang.startsWith("zh") ? cn : en;
  const category = key => ({ news: t("近期公告", "News"), log: t("更新日志", "Updates"), featured: t("精选文章", "Features") })[key];
  const element = (tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const $ = selector => root.querySelector(selector);
  let data, selected, section = "news", busy = false, dirty = false, conflict = false;
  let notice = "", error = false, backupTimer;
  const removed = [];
  const active = () => data?.entries.find(row => row.id === selected);
  const items = () => data?.entries.filter(row => row.section === section) || [];
  const releases = () => sections.flatMap(key => data.entries.filter(row => row.published && row.section === key));

  // Only static markup lives here. User text is always rendered as plain text.
  root.innerHTML = `
    <details>
      <summary>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M11 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M7 17h5M7 8h2"/>
          <path d="m12 10 7.3-7.1a1.6 1.6 0 0 1 2.2 2.2L14 12M12 10c-3-.2-2.1 3-4.3 3.8 2.6 1 6.1 1.1 6.3-1.8z"/>
        </svg>
        <strong data-cn="大厅手记" data-en="Lobby journal"></strong>
        <span class="lj-overview"></span>
        <span class="lj-unsaved" data-cn="未保存" data-en="Unsaved" hidden></span>
      </summary>
      <fieldset>
        <div class="lj-toolbar">
          <div class="lj-tabs" role="group"></div>
          <button type="button" class="ghost-button lj-new" data-cn="＋ 新建" data-en="+ New entry"></button>
        </div>
        <div class="lj-work">
          <div class="lj-entries"></div>
          <div class="lj-editor" hidden>
            <div class="lj-tools">
              <input type="date" class="lj-date">
              <label><input type="checkbox" class="lj-include"><span data-cn="列入发布清单" data-en="Include in release"></span></label>
              <button type="button" class="ghost-button lj-up">↑</button>
              <button type="button" class="ghost-button lj-down">↓</button>
            </div>
            <input class="lj-title" type="text" maxlength="80" dir="auto" autocomplete="off">
            <textarea class="lj-body" maxlength="12000" dir="auto" rows="10"></textarea>
            <small class="lj-count"></small>
          </div>
          <div class="lj-blank" hidden></div>
        </div>
        <div class="lj-footer">
          <span class="lj-notice" role="status"></span>
          <button type="button" class="ghost-button lj-undo" data-cn="撤销删除" data-en="Undo delete" hidden></button>
          <button type="button" class="ghost-button lj-reload" data-cn="重新载入" data-en="Reload"></button>
          <button type="button" class="ghost-button lj-save" data-cn="保存草稿" data-en="Save draft"></button>
          <button type="button" class="ghost-button lj-review" data-cn="预览发布" data-en="Review release"></button>
        </div>
      </fieldset>
    </details>
    <dialog aria-labelledby="lj-review-title">
      <h3 id="lj-review-title" data-cn="发布预览" data-en="Review release"></h3>
      <p class="lj-scope"></p>
      <div class="lj-release"></div>
      <div class="lj-footer">
        <button type="button" class="ghost-button lj-back" data-cn="返回编辑" data-en="Back" autofocus></button>
        <button type="button" class="ghost-button lj-confirm"></button>
      </div>
    </dialog>`;
  const dialog = $("dialog"), fields = $("fieldset");
  const title = $(".lj-title"), body = $(".lj-body"), date = $(".lj-date"), include = $(".lj-include");

  function backup() {
    clearTimeout(backupTimer);
    if (!dirty) return true;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ revision: data.revision, entries: data.entries, selected, section }));
      return true;
    } catch { return false; }
  }

  function showStatus() {
    $(".lj-unsaved").hidden = !dirty;
    const status = $(".lj-notice");
    status.classList.toggle("lj-error", error || conflict);
    status.textContent = notice || (conflict
      ? t("草稿版本不同。请先复制要保留的内容，再重新载入。", "Copy your edits before reloading the newer revision.")
      : dirty ? t("保存草稿不会发布。", "Save your draft before reviewing.")
      : data?.lastPublished ? t("上次发布 ", "Last release ") + new Date(data.lastPublished).toLocaleString(document.documentElement.lang)
      : t("仅列入清单的内容会发布。", "Only entries marked for release will be published."));
    $(".lj-save").disabled = !dirty || conflict;
    $(".lj-review").disabled = !data || data.revision === "initial" || dirty || conflict || !["public", "local"].includes(data.target);
    $(".lj-new").disabled = !data || data.entries.length >= 60;
    $(".lj-undo").hidden = !removed.length;
    $(".lj-undo").disabled = $(".lj-new").disabled;
    fields.disabled = busy;
  }

  function drawList() {
    const list = items(), index = list.findIndex(row => row.id === selected);
    $(".lj-tabs").replaceChildren(...sections.map(key => {
      const button = element("button", category(key));
      button.type = "button";
      button.setAttribute("aria-pressed", String(key === section));
      button.onclick = () => { section = key; selected = items()[0]?.id; draw(); };
      return button;
    }));
    $(".lj-entries").replaceChildren(...list.map(row => {
      const button = element("button", "");
      button.type = "button";
      button.dataset.entry = row.id;
      button.setAttribute("aria-haspopup", "menu");
      button.setAttribute("aria-current", String(row.id === selected));
      button.append(element("strong", row.title.trim() || t("未命名", "Untitled")),
        element("small", row.date + " · " + (row.published ? t("已列入", "In release") : t("草稿", "Draft"))));
      button.onclick = () => { selected = row.id; draw(); };
      return button;
    }));
    $(".lj-up").disabled = index <= 0;
    $(".lj-down").disabled = index < 0 || index === list.length - 1;
  }

  function draw() {
    selected = items().find(row => row.id === selected)?.id || items()[0]?.id;
    const row = active();
    drawList();
    $(".lj-toolbar").hidden = $(".lj-work").hidden = !data;
    $(".lj-editor").hidden = $(".lj-entries").hidden = !row;
    $(".lj-blank").hidden = !!row;
    $(".lj-blank").textContent = t("这里还没有文章。点「新建」开始写作。", "Choose New entry to start writing.");
    if (row) {
      title.value = row.title;
      body.value = row.body;
      body.scrollTop = 0;
      date.value = row.date;
      include.checked = row.published;
      $(".lj-count").textContent = body.value.length + " / 12000";
    }
    showStatus();
  }

  function changed() {
    dirty = true;
    notice = "";
    error = false;
    clearTimeout(backupTimer);
    backupTimer = setTimeout(backup, 300);
    showStatus();
  }

  function setLanguage() {
    for (const node of root.querySelectorAll("[data-cn]")) node.textContent = t(node.dataset.cn, node.dataset.en);
    $(".lj-overview").textContent = sections.map(category).join("  ·  ");
    title.placeholder = t("标题", "Title");
    body.placeholder = t("在这里写正文，换行和分段会保留。", "Write your entry here. Line breaks are preserved.");
    for (const [node, label] of [[title, title.placeholder], [body, t("正文", "Body")], [date, t("日期", "Date")],
        [$(".lj-up"), t("上移", "Move up")], [$(".lj-down"), t("下移", "Move down")]]) {
      node.title = label;
      node.setAttribute("aria-label", label);
    }
    if (dialog.open) dialog.close();
    if (!busy && !error) notice = "";
    drawList();
    $(".lj-blank").textContent = t("这里还没有文章。点「新建」开始写作。", "Choose New entry to start writing.");
    showStatus();
  }

  async function request(action) {
    if (busy) return;
    const publish = action === "publish", load = action === "load";
    if (publish && (!dialog.open || dirty || conflict || !["public", "local"].includes(data?.target))) return;
    if (dialog.open) dialog.close();
    busy = true;
    error = false;
    notice = publish ? t("正在发布…", "Publishing…") : load ? t("载入中…", "Loading…") : t("正在保存…", "Saving…");
    showStatus();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), publish ? 60000 : 15000);
    try {
      const response = await fetch(load ? api : api + "/" + action, {
        method: load ? "GET" : "POST", cache: "no-store", mode: "same-origin", redirect: "error",
        headers: load ? {} : { "Content-Type": "application/json" },
        body: load ? undefined : JSON.stringify(publish ? { revision: data.revision } : { revision: data.revision, entries: data.entries }),
        signal: controller.signal
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) conflict = true;
        throw new Error(result.error || "HTTP " + response.status);
      }
      if (!Array.isArray(result.entries) || typeof result.revision !== "string") throw new Error(t("数据格式不正确。", "Unexpected response."));
      const first = !data;
      if (load || publish) removed.length = 0;
      data = result;
      dirty = false;
      conflict = false;
      notice = load ? "" : publish ? (data.target === "public" ? t("已公开发布。", "Published publicly.") : t("已同步至本机大厅。", "Sent to the local lobby."))
        : t("草稿已保存，尚未发布。", "Draft saved. No changes published.");
      try {
        const saved = first && JSON.parse(sessionStorage.getItem(draftKey));
        if (saved && Array.isArray(saved.entries) && sections.includes(saved.section)) {
          data.entries = saved.entries;
          dirty = true;
          selected = saved.selected;
          section = saved.section;
          conflict = saved.revision !== data.revision;
          notice = conflict ? "" : t("已恢复本窗口的草稿。", "Restored your unsaved draft.");
        } else sessionStorage.removeItem(draftKey);
      } catch { /* Keep the loaded server data when browser storage is unavailable. */ }
      draw();
    } catch (reason) {
      error = true;
      notice = publish ? t("发布未确认，请重新载入核对。", "Release unconfirmed. Reload to check.") + " " + reason.message
        : reason.message;
      if (publish) conflict = true;
    } finally {
      clearTimeout(timeout);
      busy = false;
      showStatus();
    }
  }

  $("details").ontoggle = () => { if ($("details").open && !data) request("load"); };
  $(".lj-reload").onclick = () => {
    if (!dirty || window.confirm(t("放弃未保存的改动并重新载入？", "Discard unsaved edits and reload?"))) request("load");
  };
  $(".lj-new").onclick = () => {
    if (!data || busy || data.entries.length >= 60) return;
    const now = new Date();
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
    data.entries.unshift({ id, section, title: "", body: "", published: false,
      date: new Date(+now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10) });
    selected = id;
    changed();
    draw();
    $(".lj-entries").scrollTop = 0;
    title.focus();
  };
  for (const [input, key] of [[title, "title"], [body, "body"], [date, "date"], [include, "published"]]) {
    input.addEventListener("input", () => {
      if (!active() || busy) return;
      active()[key] = input === include ? input.checked : input.value;
      if (input === body) $(".lj-count").textContent = body.value.length + " / 12000";
      else drawList();
      changed();
    });
  }
  function move(delta, row = active()) {
    const list = items(), entries = data.entries;
    const i = entries.indexOf(row), j = entries.indexOf(list[list.indexOf(row) + delta]);
    if (i < 0 || j < 0) return;
    [entries[i], entries[j]] = [entries[j], entries[i]];
    changed();
    drawList();
    $(".lj-entries").children[list.indexOf(row) + delta]?.scrollIntoView({ block: "nearest" });
  }
  $(".lj-up").onclick = () => move(-1);
  $(".lj-down").onclick = () => move(1);
  function removeEntry(row) {
    const index = data.entries.indexOf(row);
    if (busy || index < 0) return;
    const list = items(), position = list.indexOf(row);
    removed.push({row, index, next: data.entries[index + 1]?.id});
    data.entries.splice(index, 1);
    if (selected === row.id) selected = (list[position + 1] || list[position - 1])?.id;
    changed();
    backup();
    if (!conflict) notice = t("已从草稿删除", "Removed from draft") + " · " + (row.title.trim() || t("未命名", "Untitled"));
    draw();
  }
  $(".lj-undo").onclick = () => {
    if (busy || !removed.length || data.entries.length >= 60) return;
    const {row, index, next} = removed.pop();
    const before = data.entries.findIndex(entry => entry.id === next);
    data.entries.splice(before < 0 ? index : before, 0, row);
    section = row.section;
    selected = row.id;
    changed();
    backup();
    draw();
    $(".lj-entries [aria-current=true]").scrollIntoView({block:"nearest"});
  };
  $(".lj-work").addEventListener("contextmenu", event => {
    if (!data || busy || event.defaultPrevented || !window.ConsoleContext) return;
    const button = event.target.closest("[data-entry]");
    const row = button ? data.entries.find(entry => entry.id === button.dataset.entry) :
      event.target.closest(".lj-editor") && active();
    if (!row) return;
    const list = items(), i = list.indexOf(row);
    const actions = [
      {id:"copyEntry", icon:"copy", label:t("复制文章", "Copy entry"),
        run:() => window.ConsoleContext.copy([row.title, row.body].filter(Boolean).join("\n\n"))},
      {id:"up", label:t("上移", "Move up"), disabled:i <= 0, run:() => move(-1, row)},
      {id:"down", label:t("下移", "Move down"), disabled:i === list.length - 1, run:() => move(1, row)},
      {id:"delete", label:t("删除文章", "Delete entry"), danger:true, run:() => removeEntry(row)}
    ];
    window.ConsoleContext.open(event, actions, row.title.trim() || t("未命名", "Untitled"));
  });
  $(".lj-save").onclick = () => request("save");
  $(".lj-review").onclick = () => {
    if (!data || busy || dirty || conflict) return;
    const list = releases(), isPublic = data.target === "public";
    const invalid = list.find(row => !row.title.trim() || !row.body.trim() || !row.date);
    if (invalid) {
      section = invalid.section;
      selected = invalid.id;
      notice = t("请补全标题、日期和正文。", "Complete the title, date and text.");
      error = true;
      draw();
      return;
    }
    const scope = isPublic ? t("公开发布给所有玩家", "Publish publicly to all players") : t("仅同步到这台电脑", "Sync to this PC only");
    $(".lj-scope").textContent = scope + " · " + (list.length
      ? t("以下 " + list.length + " 篇将替换现有内容。", "These " + list.length + " entries will replace the current journal.")
      : t("清单为空，将清空已发布的手记。", "The list is empty. This will remove all published entries."));
    if (isPublic) $(".lj-scope").textContent += t(" 公开仓库会保留历史版本，请勿包含私密信息。", " Public history is retained. Leave out private information.");
    $(".lj-release").replaceChildren(...list.map(row => {
      const block = document.createElement("section");
      block.append(element("small", category(row.section) + " · " + row.date), element("h4", row.title), element("p", row.body));
      return block;
    }));
    $(".lj-confirm").textContent = isPublic ? t("确认公开发布", "Publish publicly") : t("确认本机同步", "Sync to this PC");
    dialog.showModal();
    $(".lj-release").scrollTop = 0;
  };
  $(".lj-back").onclick = () => dialog.close();
  $(".lj-confirm").onclick = () => request("publish");
  window.addEventListener("pagehide", backup);
  window.LobbyJournal = {hasDraft:() => dirty || busy || dialog.open};
  window.addEventListener("beforeunload", event => {
    if (!backup() || busy) { event.preventDefault(); event.returnValue = ""; }
  });
  new MutationObserver(setLanguage).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  draw();
  setLanguage();
  root.hidden = false;
})();
