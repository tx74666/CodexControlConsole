// Desktop capture only. The task workspace owns any subsequent discussion or execution.
(() => {
  "use strict";
  const labels = {
    title: ["计划收件箱", "Plan inbox"],
    dictate: ["语音输入", "Dictate"],
    latest: ["新窗口打开新版计划 ↗", "Open latest Plan in a new window ↗"],
    keep: ["本窗口的草稿会保留", "Your draft stays in this window"],
    write: ["记个想法…", "Capture an idea…"],
    local: ["保存到本机", "Save locally"],
    api: ["OpenAI 语音转写 · 按量计费", "OpenAI transcription · API rates apply"],
    key: ["请先在 ChatGPT 页设置 API 密钥。", "Set an API key in the ChatGPT tab first."],
    textFile: ["可拖入 UTF-8 编码的 TXT 或 Markdown 文件", "Drop UTF-8 TXT or Markdown files to insert their text"],
    reading: ["正在读取…", "Reading…"],
    audioType: ["请选 12 MiB 以内的 M4A、WAV、OGG 或 WebM，或用键盘听写。", "Use M4A, WAV, OGG or WebM up to 12 MiB, or keyboard dictation."],
    images: ["添加图片", "Add images"], remove: ["移除图片", "Remove image"],
    limit: ["最多 4 张，每张 8 MiB，总计小于 24 MiB", "Up to 4 images, 8 MiB each, under 24 MiB total"],
    save: ["保存想法", "Save idea"], saving: ["保存中…", "Saving…"], saved: ["已存入计划", "Saved to Plan"],
    count: ["已保存", "Saved ideas"], search: ["搜索想法", "Search ideas"], more: ["显示更多", "Show more"],
    noMatch: ["没有匹配的想法", "No matching ideas."], copy: ["复制文字", "Copy text"],
    copied: ["已复制", "Copied"], select: ["请选中文字后复制", "Select the text to copy it."],
    open: ["在任务中打开", "Open in Tasks"], retry: ["重新加载", "Reload"],
    loading: ["正在读取…", "Loading…"], unavailable: ["暂时无法读取已保存的想法。", "Could not load saved ideas."],
    blocked: ["任务区正忙，请稍后再试。", "Tasks is busy. Try again shortly."],
    failed: ["未能确认保存，内容已保留。可以重试。", "Could not confirm the save. Your draft is intact. Try again."],
    invalid: ["请使用有效的 PNG、JPEG、WebP 或 GIF 图片。", "Use valid PNG, JPEG, WebP or GIF images."],
    tooLong: ["文字最多 20,000 个字符，请分开保存。", "Save up to 20,000 characters at a time."],
    drop: ["松开即可添加", "Drop to add"], view: ["查看原图", "View original"]
  };
  const zh = () => document.documentElement.lang.startsWith("zh");
  const t = key => labels[key][zh() ? 0 : 1];
  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const button = (name, click) => Object.assign(node("button", t(name), "ghost-button"), {type: "button", onclick: click});
  // Only remove separated hesitation sounds at the start of a dictated idea.
  function cleanLead(text) {
    const trimmed = text.trim();
    const rest = trimmed.replace(/^(?:(?:[呃嗯]+|u+h+|u+m+)[,，、]+\s*)+/i, "");
    return /[\p{L}\p{N}]/u.test(rest) ? rest : trimmed;
  }
  function create(root, openTask, {phone = false, onAuth} = {}) {
    if (!root) return null;
    const api = phone ? "/api/phone/workflow/" : "/api/workflow/";
    let epoch = 0;
    async function request(path, options) {
      const current = epoch;
      const response = await fetch(api + path, {...options, mode: "same-origin", cache: "no-store", redirect: "error",
        headers: {...options?.headers, ...(phone ? {"X-Codex-Phone":"1"} : {})}});
      if (phone && response.status === 401 && current === epoch) onAuth?.();
      if (current !== epoch) throw Error("expired");
      return response;
    }
    root.innerHTML = '<div class="plan-heading"><h2 data-msg="title"></h2>' +
      '<a hidden id="planLatest" data-msg="latest" target="_blank" rel="noopener noreferrer"></a></div>' +
      '<div class="plan-compose"><textarea id="planText" rows="2"></textarea><div id="planPreviews"></div>' +
      '<div class="plan-actions" id="planWriteBox"><input hidden id="planFiles" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif">' +
      '<button type="button" id="planAttach" class="ghost-button"><span aria-hidden="true">＋ </span><span data-msg="images"></span></button>' +
      '<button type="button" id="planDictate" class="ghost-button" disabled>' +
      '<svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></svg><span data-msg="dictate"></span></button>' +
      '<button type="button" id="planSave" class="ghost-button primary-action" aria-keyshortcuts="Control+Enter"></button></div>' +
      '<div id="planVoicePanel" hidden><button type="button" id="planVoiceCancel" class="ghost-button">×</button>' +
      '<canvas id="planWave" width="150" height="52" aria-hidden="true"></canvas>' +
      '<span id="planVoiceState" role="status"></span><small id="planVoiceTime"></small>' +
      '<button type="button" id="planVoiceStop" class="ghost-button"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>' +
      '<button type="button" id="planVoiceSend" class="ghost-button"><svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V4M5 11l7-7 7 7"/></svg></button></div>' +
      '<div id="planVoiceError" role="alert"></div>' +
      '<div id="planError" role="alert"></div></div>' +
      '<div class="plan-heading"><h3><span data-msg="count"></span> <small id="planCount"></small></h3><input type="search" id="planSearch"></div>' +
      '<div id="planList"></div><div id="planToast" role="status" aria-live="polite" hidden></div>';
    const $ = id => root.querySelector("#plan" + id);
    const field = $("Text"), search = $("Search"), save = $("Save"), picker = $("Files"), attach = $("Attach");
    const compose = root.querySelector(".plan-compose"), toast = $("Toast");
    document.body.append(toast);
    let active = false, saving = false, reading = false, loading = false, loadError = false, generation = 0, nonce = "";
    let timer, errorKey = "", items = [], files = [], shown = 20;
    const voice = window.consoleChatVoice({
      root, chinese: zh, render: update, errorText: key => key === "key" ? t(key) : "",
      el: {Prompt: field, ...Object.fromEntries(["Dictate", "WriteBox", "VoicePanel", "VoiceState", "VoiceTime",
        "VoiceStop", "VoiceSend", "VoiceCancel", "Wave", "VoiceError"].map(key => [key, $(key)]))},
      wording: {
        dictate: labels.dictate.map((label, i) => label + " · " + labels.api[i]),
        recording: labels.api,
        submit: ["转写并保存想法", "Transcribe and save idea"],
        retained: ["录音暂存在此窗口。", "Recording held in this window."],
        retry: ["转为草稿", "Transcribe to draft"]
      },
      begin() {
        let revision;
        return {
          manualOnly: true,
          valid: () => true,
          async prepare() {
            const config = await voiceRequest("status", {});
            if (!config.connected || !config.revision) throw Error("key");
            revision = config.revision;
          },
          post: (action, body) => voiceRequest(action, {revision, ...body})
        };
      },
      onTranscript(text, pos, saveNow) {
        const separator = pos && pos === field.value.length && !/\s$/.test(field.value) ? "\n" : "";
        field.setRangeText(separator + cleanLead(text), pos, pos, "end");
        changed();
        if (saveNow) save.click();
        else if (active && document.hasFocus()) field.focus();
      }
    });
    async function voiceRequest(action, payload) {
      const response = await request((phone ? "assistant/" : "ai/") + action, {
        method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
        headers: {"Content-Type": "application/json"}, body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.code);
      return data;
    }
    const draft = () => Boolean(files.length || field.value.trim());
    if (phone) {
      compose.append(node("small", "可用键盘听写，或录音后用 API 转写（按量计费）。"));
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !window.AudioContext) {
        const clip = Object.assign(node("input"), {type: "file", accept: "audio/*", hidden: true});
        clip.setAttribute("capture", "user");
        compose.append(clip);
        $("Dictate").onclick = () => clip.click();
        clip.onchange = () => {
          const audio = clip.files[0];
          clip.value = "";
          if (!audio || locked() || !active) return;
          const mime = /\.(m4a|mp4)$/i.test(audio.name) ? "audio/mp4" :
            /\.wav$/i.test(audio.name) ? "audio/wav" : audio.type.split(";")[0];
          if (!["audio/mp4","audio/wav","audio/ogg","audio/webm"].includes(mime) || audio.size > 12 * 1048576)
            return error("audioType");
          voice.keepClip(audio.slice(0, audio.size, mime));
        };
      }
    }
    const locked = () => saving || reading || voice.active;
    function update() {
      voice.render(saving || reading, files.length, "plan");
      save.disabled = locked() || !draft();
      save.textContent = t(saving ? "saving" : reading ? "reading" : "save");
      save.title = t("local") + " · Ctrl+Enter";
      field.readOnly = locked();
      attach.disabled = picker.disabled = locked() || files.length >= 4;
      $("Previews").inert = locked();
      $("Error").textContent = errorKey ? t(errorKey) : "";
    }
    function changed() { nonce = ""; errorKey = ""; update(); }
    function error(key) { errorKey = key; update(); }
    function notify(key) {
      clearTimeout(timer);
      toast.textContent = t(key); toast.hidden = false;
      timer = setTimeout(() => { toast.hidden = true; }, 2600);
    }
    function previews() {
      $("Previews").replaceChildren(...files.map(item => {
        const box = node("div");
        const img = Object.assign(node("img"), {src: item.url, alt: item.file.name, title: item.file.name});
        const remove = button("remove", () => {
          if (locked()) return;
          URL.revokeObjectURL(item.url);
          files = files.filter(entry => entry !== item);
          previews(); changed();
        });
        remove.setAttribute("aria-label", t("remove") + " · " + item.file.name);
        remove.textContent = "×"; box.append(img, remove);
        return box;
      }));
    }
    function add(incoming, text = "") {
      if (locked()) return;
      if (incoming.some(file => !file.size || !/^image\/(png|jpeg|gif|webp)$/.test(file.type))) return error("invalid");
      const total = [...files.map(entry => entry.file), ...incoming];
      if (total.length > 4 || total.some(file => file.size > 8 * 1048576) ||
          total.reduce((sum, file) => sum + file.size, 0) > 24 * 1048576 - 84000) return error("limit");
      if (text) {
        const editing = document.activeElement === field;
        const start = editing ? field.selectionStart : field.value.length;
        const end = editing ? field.selectionEnd : start;
        field.setRangeText((!editing && start ? "\n" : "") + text, start, end, "end");
      }
      for (const file of incoming) files.push({file, url: URL.createObjectURL(file)});
      previews(); changed(); if (active && !phone) field.focus();
    }
    async function receive(data) {
      if (locked()) return;
      const incoming = Array.from(data.files);
      const text = data.getData("text/plain");
      if (!incoming.length && !text) return error("invalid");
      const docs = incoming.filter(file => /\.(txt|md|markdown)$/i.test(file.name));
      if (docs.length) {
        if (docs.length > 20 || docs.reduce((sum, file) => sum + file.size, 0) > 80000) return error("tooLong");
        reading = true; update();
        const parts = [];
        try {
          for (const file of docs) {
            const content = new TextDecoder("utf-8", {fatal: true}).decode(await file.arrayBuffer());
            if (content.includes("\0")) return error("textFile");
            parts.push(content);
          }
        } catch { return error("textFile"); }
        finally { reading = false; update(); }
        return add(incoming.filter(file => !docs.includes(file)), parts.join("\n\n"));
      }
      add(incoming, text);
    }
    attach.onclick = () => picker.click();
    picker.onchange = () => { add(Array.from(picker.files)); picker.value = ""; };
    field.oninput = changed;
    field.onkeydown = event => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.isComposing) {
        event.preventDefault(); save.click();
      }
    };
    document.addEventListener("paste", event => {
      if (!active || root.hidden || event.defaultPrevented || !event.clipboardData || document.querySelector("dialog[open]")) return;
      if (event.target !== field && event.target.closest?.("input, textarea, [contenteditable]")) return;
      if (event.target === field && !event.clipboardData.files.length) return; // Native undo for plain text.
      event.preventDefault(); receive(event.clipboardData);
    });
    root.ondragover = event => {
      event.preventDefault(); event.dataTransfer.dropEffect = locked() ? "none" : "copy";
      compose.classList.toggle("is-over", !locked());
    };
    root.ondragleave = event => { if (!root.contains(event.relatedTarget)) compose.classList.remove("is-over"); };
    root.ondrop = event => {
      event.preventDefault(); compose.classList.remove("is-over");
      receive(event.dataTransfer);
    };
    save.onclick = async () => {
      if (locked() || !draft()) return;
      if (Array.from(field.value).length > 20000) return error("tooLong");
      nonce ||= crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
      const current = epoch;
      const form = new FormData();
      form.set("requestId", nonce); form.set("text", field.value);
      for (const {file} of files) form.append("files", file);
      saving = true; errorKey = ""; update();
      try {
        const response = await request("plan/capture", {method: "POST", body: form});
        if (!response.ok) return error(response.status === 413 ? "limit" : response.status === 415 ? "invalid" : "failed");
        const {idea, requestId} = await response.json();
        if (current !== epoch) return;
        if (requestId !== nonce || !idea?.id || !idea.workflowRecordId || idea.attachmentIds?.length !== files.length) return error("failed");
        generation++; loading = false;
        items = [idea, ...items.filter(item => item.id !== idea.id)];
        files.forEach(item => URL.revokeObjectURL(item.url));
        files = []; nonce = ""; field.value = search.value = ""; shown = 20;
        previews(); render(); notify("saved");
        if (active && !phone) field.focus();
        void refresh();
      } catch { if (current === epoch) error("failed"); }
      finally { saving = false; update(); }
    };
    function row(idea) {
      const entry = node("details"), summary = node("summary");
      const date = new Date(idea.createdAt).toLocaleString(zh() ? "zh-CN" : "en-US",
        {month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"});
      summary.append(node("strong", idea.title), node("small", date));
      const gallery = node("div", "", "plan-gallery");
      for (const id of idea.attachmentIds || []) {
        const href = api + "attachment?id=" + encodeURIComponent(id);
        const a = Object.assign(node("a"), {href, title: t("view"), target: "_blank", rel: "noopener"});
        const img = Object.assign(node("img"), {loading: "lazy", alt: t("view")});
        img.onerror = () => { img.onerror = null; img.src = href; };
        img.src = href + "&preview=1"; a.append(img); gallery.append(a);
      }
      if (gallery.childElementCount) {
        const mini = gallery.firstChild.firstChild.cloneNode();
        mini.alt = ""; mini.onerror = () => { mini.hidden = true; };
        summary.prepend(mini);
        summary.insertBefore(node("small", "× " + gallery.childElementCount), summary.lastChild);
      }
      const actions = node("div", "", "plan-actions");
      if (idea.body) actions.append(button("copy", async () => {
        try { await navigator.clipboard.writeText(idea.body); notify("copied"); } catch { notify("select"); }
      }));
      actions.append(button("open", () => { if (!openTask(idea)) notify("blocked"); }));
      entry.append(summary, node("p", idea.body), gallery, actions);
      return entry;
    }
    function render() {
      const query = search.value.trim().toLowerCase();
      const matches = items.filter(item => !query || (item.title + "\n" + item.body).toLowerCase().includes(query));
      $("Count").textContent = String(matches.length);
      const list = $("List");
      const expanded = new Set(Array.from(list.querySelectorAll("details[open]"), el => el.dataset.id));
      list.replaceChildren();
      if (loadError) list.append(node("small", t("unavailable")), button("retry", refresh));
      if (!matches.length && !loadError && (loading || query)) list.append(node("small", t(loading ? "loading" : "noMatch")));
      for (const item of matches.slice(0, shown)) {
        const el = row(item); el.dataset.id = item.id; el.open = expanded.has(item.id); list.append(el);
      }
      if (matches.length > shown) list.append(button("more", () => { shown += 20; render(); }));
    }
    async function refresh() {
      const ticket = ++generation;
      loading = true; loadError = false; if (!items.length) render();
      try {
        const response = await request("mobile/ideas");
        if (!response.ok) throw Error();
        const data = await response.json();
        if (generation === ticket) items = data.ideas.filter(item => item.provenance?.some(source => source.kind === "plan_capture"));
      } catch { if (generation === ticket) loadError = true; }
      finally { if (generation === ticket) { loading = false; render(); } }
    }
    search.oninput = () => { shown = 20; render(); };
    function translate() {
      root.querySelectorAll("[data-msg]").forEach(el => { el.textContent = t(el.dataset.msg); });
      for (const [el, key] of [[field, "write"], [search, "search"]]) {
        el.placeholder = t(key); el.setAttribute("aria-label", t(key));
      }
      compose.dataset.drop = t("drop");
      field.title = t("textFile");
      attach.title = t("limit");
      $("Latest").title = t("keep");
      previews(); update(); render();
    }
    new MutationObserver(translate).observe(document.documentElement, {attributes: true, attributeFilter: ["lang"]});
    window.addEventListener("focus", () => { if (active && !loading && !locked()) void refresh(); });
    translate();
    return {
      hasDraft: () => locked() || voice.hasDraft || draft(),
      refresh,
      clear() {
        epoch++; generation++; active = loading = loadError = false;
        voice.clear();
        files.forEach(item => URL.revokeObjectURL(item.url));
        items = []; files = []; field.value = search.value = picker.value = "";
        toast.hidden = true; previews(); changed(); render();
      },
      offerLatest(href) {
        $("Latest").href = href;
        $("Latest").hidden = false;
      },
      setActive(value, selected) {
        if (!selected) voice.leave();
        if (active === value) return;
        active = value;
        if (active) void refresh();
        else compose.classList.remove("is-over");
      }
    };
  }
  window.ConsolePlan = {create};
})();
