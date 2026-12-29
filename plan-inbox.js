// Plan inbox. The task workspace owns any subsequent discussion or execution.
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
    copyImage: ["复制图片", "Copy image"], copyFirst: ["复制第一张图片", "Copy first image"],
    expand: ["展开详情", "Show details"], collapse: ["收起详情", "Hide details"],
    imageFailed: ["复制失败，请打开原图后复制。", "Could not copy. Open the original image to copy it."],
    archived: ["已归档", "Archived"], back: ["返回已保存", "Back to saved"],
    emptyArchive: ["暂无已归档的想法", "No archived ideas."],
    delete: ["删除想法", "Delete idea"],
    deleted: ["已移到「已归档」", "Moved to Archived"], restore: ["恢复想法", "Restore idea"],
    restored: ["已恢复到已保存列表", "Restored to saved ideas"],
    edit: ["编辑想法", "Edit idea"], ideaTitle: ["标题", "Title"], body: ["正文", "Text"],
    apply: ["保存修改", "Save changes"], updated: ["修改已保存", "Changes saved"], cancel: ["取消", "Cancel"],
    titleLimit: ["标题需为 1 到 160 个字符。", "Enter a title of 1 to 160 characters."],
    required: ["没有图片的想法需要保留正文。", "Ideas without images need some text."],
    busy: ["这条想法正在完善中，请结束后再操作。", "This idea is being refined. Try again when it finishes."],
    conflict: ["这条想法已有更新，请核对最新内容后再试。", "This idea has changed. Review the latest version and try again."],
    changeFailed: ["未能确认更改，请检查列表后重试。", "Could not confirm the change. Check the list and try again."],
    open: ["在任务中打开", "Open in Tasks"], retry: ["重新加载", "Reload"],
    loading: ["正在读取…", "Loading…"], unavailable: ["暂时无法读取已保存的想法。", "Could not load saved ideas."],
    blocked: ["任务区正忙，请稍后再试。", "Tasks is busy. Try again shortly."],
    retrySave: ["重试保存", "Retry save"],
    failed: ["没有收到保存回执。草稿已保留，可重试。", "No save receipt. Your draft is intact. You can retry."],
    denied: ["电脑拒绝了请求。请检查手机连接地址，草稿已保留。", "Check the phone connection address. The computer declined the request. Draft retained."],
    uploadBusy: ["电脑正忙，请稍后重试。草稿已保留。", "Computer busy. Your draft is intact. Try again shortly."],
    network: ["连接中断。草稿已保留，重新连上电脑后可重试。", "Connection interrupted. Your draft is intact. Retry when reconnected."],
    timeout: ["等待保存回执超时。草稿已保留，可重试。", "Timed out waiting for a save receipt. Your draft is intact. You can retry."],
    rejected: ["电脑未接受这次保存。草稿已保留，请检查文字和图片。", "Save declined. Check the text and images. Your draft is intact."],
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
  const icons = {
    copy: '<rect x="8" y="8" width="13" height="13" rx="3"/><path d="M15.5 5V4.5A2.5 2.5 0 0 0 13 2H5a3 3 0 0 0-3 3v8a2.5 2.5 0 0 0 2.5 2.5H5"/>',
    copied: '<path d="m4 12 5 5L20 6"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m4 19 5-5 3 3 5-6 4 4"/>',
    edit: '<path d="m15 5 4 4M4 20l1-5L17 3a2.8 2.8 0 0 1 4 4L9 19Z"/>',
    expand: '<path d="m6 9 6 6 6-6"/>', collapse: '<path d="m6 15 6-6 6 6"/>',
    open: '<path d="M13 4h7v7M20 4 10 14M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4"/>',
    delete: '<path d="M3 6h18M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14M10 10v8m4-8v8"/>',
    restore: '<path d="M3 4v6h6M3 10a9 9 0 1 1 2 8M12 7v5l3 2"/>'
  };
  function setIcon(el, icon, label = icon) {
    el.title = t(label);
    el.setAttribute("aria-label", el.title);
    el.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[icon] + '</svg>';
  }
  function iconButton(icon, label, click) {
    const el = node("button", "", "plan-icon plan-" + icon);
    el.type = "button";
    setIcon(el, icon, label);
    el.onclick = event => {
      event.preventDefault(); // Keep the surrounding summary in its current state.
      event.stopPropagation();
      click(el);
    };
    return el;
  }
  const newRequestId = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
  // Pasted images and converted photos can have a missing or stale suffix.
  // Preserve the original bytes. The server still checks the actual format.
  const imageSuffix = new Map([["image/jpeg", "jpg"], ["image/png", "png"], ["image/gif", "gif"], ["image/webp", "webp"]]);
  function uploadName(file) {
    const suffix = imageSuffix.get(file.type);
    const name = file.name.split(/[\\/]/).pop().replace(/[\x00-\x1f\x7f]/g, "").trim();
    const ext = name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
    if (Array.from(name).length <= 160 && (ext === suffix || (suffix === "jpg" && ext === "jpeg")) && !name.startsWith(".")) return name;
    const stem = name.replace(/\.[a-z0-9]+$/i, "").trim() || "image";
    return Array.from(stem).slice(0, 155).join("") + "." + suffix;
  }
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
      const response = await fetch(api + path, {...options, mode: "same-origin", credentials: "same-origin",
        referrerPolicy: "same-origin", cache: "no-store", redirect: "error",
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
    let archived = false, changing = false;
    const dialog = node("dialog"), menu = phone ? null : node("div");
    if (!phone) {
      menu.id = "planMenu";
      menu.popover = "auto";
      menu.setAttribute("role", "menu");
      root.append(menu);
      window.addEventListener("blur", closeMenu);
      window.addEventListener("resize", closeMenu);
      const toggle = button("archived", () => {
        if (changing) return;
        archived = !archived;
        items = []; shown = 20;
        void refresh();
      });
      toggle.id = "planArchive";
      search.before(toggle);
      dialog.id = "planConfirm";
      dialog.setAttribute("aria-labelledby", "planQuestion");
      dialog.innerHTML = '<h3 id="planQuestion" data-msg="edit"></h3>' +
        '<div id="planEditor"><label><span data-msg="ideaTitle"></span><input id="planEditTitle"></label>' +
        '<label><span data-msg="body"></span><textarea id="planEditBody" rows="7"></textarea></label></div>' +
        '<div id="planChangeError" role="alert"></div><div class="plan-actions">' +
        '<button type="button" class="ghost-button" id="planCancel" data-msg="cancel"></button>' +
        '<button type="button" class="ghost-button" id="planAccept" data-msg="apply"></button></div>';
      root.append(dialog);
      $("Cancel").onclick = () => dialog.close();
      dialog.oncancel = event => { if (changing) event.preventDefault(); };
      dialog.ondragover = dialog.ondrop = event => {
        event.stopPropagation();
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      };
    }
    let active = false, saving = false, reading = false, loading = false, loadError = false, generation = 0;
    let pending = null, captureController = null;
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
    const imagesLocked = () => locked() && (phone || !voice.recording);
    function update() {
      voice.render(saving || reading, files.length, "plan");
      save.disabled = locked() || !draft();
      save.textContent = t(saving ? "saving" : reading ? "reading" : pending ? "retrySave" : "save");
      save.title = t("local") + " · Ctrl+Enter";
      field.readOnly = locked();
      if (!phone) {
        const anchor = voice.recording ? $("Wave") : $("Dictate");
        if (attach.nextElementSibling !== anchor) anchor.before(attach);
      }
      attach.disabled = picker.disabled = imagesLocked() || files.length >= 4;
      $("Previews").inert = imagesLocked();
      $("Error").textContent = errorKey ? t(errorKey) : "";
    }
    function changed() {
      if (pending && (field.value !== pending.text || files.length !== pending.urls.length ||
          files.some((item, i) => item.url !== pending.urls[i]))) pending = null;
      errorKey = ""; update();
    }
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
          if (imagesLocked()) return;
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
      if (imagesLocked() || (text && locked())) return;
      if (incoming.some(file => !file.size || !imageSuffix.has(file.type))) return error("invalid");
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
      previews(); changed(); if (active && !phone && !voice.active) field.focus();
    }
    async function receive(data) {
      if (imagesLocked()) return;
      const incoming = Array.from(data.files);
      // Preserve the dictation cursor, even when a screenshot includes text.
      if (voice.recording) {
        if (incoming.length) add(incoming);
        return;
      }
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
      const allowed = !imagesLocked() && (!voice.recording || event.dataTransfer.types.includes("Files"));
      event.preventDefault(); event.dataTransfer.dropEffect = allowed ? "copy" : "none";
      compose.classList.toggle("is-over", allowed);
    };
    root.ondragleave = event => { if (!root.contains(event.relatedTarget)) compose.classList.remove("is-over"); };
    root.ondrop = event => {
      event.preventDefault(); compose.classList.remove("is-over");
      receive(event.dataTransfer);
    };
    save.onclick = async () => {
      if (locked() || !draft()) return;
      if (Array.from(field.value).length > 20000) return error("tooLong");
      pending ||= {id: newRequestId(), text: field.value, urls: files.map(item => item.url)};
      const current = epoch;
      const controller = captureController = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90000);
      saving = true; errorKey = ""; update();
      try {
        const form = new FormData();
        form.set("requestId", pending.id); form.set("text", pending.text);
        for (const {file} of files) form.append("files", file, uploadName(file));
        const response = await request("plan/capture", {method: "POST", body: form, signal: controller.signal});
        if (!response.ok) {
          const code = {400: "rejected", 403: "denied", 408: "timeout", 413: "limit", 415: "invalid",
            429: "uploadBusy", 503: "uploadBusy", 504: "timeout"}[response.status];
          return error(code || "failed");
        }
        const {idea, requestId} = await response.json();
        if (current !== epoch) return;
        if (requestId !== pending?.id || !idea?.id || !idea.workflowRecordId || idea.attachmentIds?.length !== files.length) return error("failed");
        generation++; loading = false;
        if (archived) { archived = false; items = []; }
        items = [idea, ...items.filter(item => item.id !== idea.id)];
        files.forEach(item => URL.revokeObjectURL(item.url));
        files = []; pending = null; field.value = search.value = ""; shown = 20;
        previews(); render(); notify("saved");
        if (active && !phone) field.focus();
        void refresh();
      } catch (e) {
        if (current === epoch) error(controller.signal.aborted ? "timeout" : e instanceof TypeError ? "network" : "failed");
      } finally {
        clearTimeout(timeout);
        if (captureController === controller) { captureController = null; saving = false; update(); }
      }
    };
    async function originalPng(id) {
      const response = await request("attachment?id=" + encodeURIComponent(id));
      if (!response.ok) throw Error("attachment");
      const blob = await response.blob();
      if (blob.type === "image/png") return blob;
      const image = await createImageBitmap(blob);
      try {
        const canvas = new OffscreenCanvas(image.width, image.height);
        canvas.getContext("2d").drawImage(image, 0, 0);
        return await canvas.convertToBlob({type: "image/png"});
      } finally { image.close(); }
    }
    async function copyIdea(idea, entry, control, label = "copy") {
      const text = label === "copy" ? idea.body || idea.title : "";
      try {
        if (text) await navigator.clipboard.writeText(text);
        else await navigator.clipboard.write([new ClipboardItem({"image/png": originalPng(idea.attachmentIds[0])})]);
        notify("copied");
        if (control) {
          setIcon(control, "copied");
          clearTimeout(control.resetIcon);
          control.resetIcon = setTimeout(() => setIcon(control, "copy", label), 1800);
        }
      } catch {
        entry.open = true;
        if (text) window.getSelection()?.selectAllChildren(entry.querySelector(idea.body.trim() ? "p" : "strong"));
        notify(text ? "select" : "imageFailed");
      }
    }
    function editIdea(idea) {
      if (changing || dialog.open) return;
      $("EditTitle").value = idea.title;
      $("EditBody").value = idea.body;
      $("ChangeError").textContent = "";
      $("Accept").onclick = () => changeIdea(idea, true);
      dialog.showModal();
      $("EditBody").focus();
    }
    async function changeIdea(idea, edit) {
      if (changing) return;
      const changes = {requestId: newRequestId(), id: idea.id, expectedRevision: idea.revision};
      const problem = key => {
        if (dialog.open) $("ChangeError").textContent = t(key);
        else notify(key);
      };
      if (edit) {
        changes.title = $("EditTitle").value.trim();
        changes.body = $("EditBody").value;
        if (!changes.title || Array.from(changes.title).length > 160) return problem("titleLimit");
        if (!changes.body.trim() && !idea.attachmentIds?.length) return problem("required");
        if (Array.from(changes.body).length > 20000) return problem("tooLong");
        if (changes.title === idea.title && changes.body === idea.body) return dialog.close();
      } else changes.archived = !idea.archived;
      function pending(value) {
        changing = $("Cancel").disabled = $("Accept").disabled = $("Archive").disabled = value;
        $("EditTitle").readOnly = $("EditBody").readOnly = value;
      }
      pending(true);
      $("ChangeError").textContent = "";
      try {
        // The shared idea API stops active refinements on a revision change.
        const state = await request("incubator");
        if (!state.ok) throw Error("tasks");
        const {refinements} = await state.json();
        if (refinements.some(r => r.ideaId === idea.id && r.state === "active")) return problem("busy");
        const response = await request("mobile/idea/" + (edit ? "update" : "archive"), {
          method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(changes)
        });
        if (response.status === 409) {
          problem("conflict");
          return void refresh();
        }
        if (!response.ok) throw Error("change");
        const {idea: result} = await response.json();
        if (result?.id !== idea.id || result.revision !== idea.revision + 1 ||
            (edit ? result.title !== changes.title || result.body !== changes.body : result.archived !== changes.archived))
          throw Error("receipt");
        if (edit) dialog.close();
        items = items.filter(item => item.id !== idea.id);
        if (result.archived === archived) items.unshift(result);
        render();
        notify(edit ? "updated" : result.archived ? "deleted" : "restored");
        void refresh();
      } catch {
        problem("changeFailed");
        void refresh();
      } finally { pending(false); }
    }
    function closeMenu() {
      if (menu?.matches(":popover-open")) menu.hidePopover();
    }
    function showMenu(event, entry, idea, label, open) {
      closeMenu();
      const selection = window.getSelection();
      if (event.defaultPrevented || event.target.closest("a, input, textarea, [contenteditable]") ||
          (selection && !selection.isCollapsed && selection.containsNode(entry, true))) return;
      event.preventDefault();
      const summary = entry.querySelector("summary");
      const commands = [];
      function add(action, run, name = action) {
        const item = node("button");
        item.type = "button";
        item.tabIndex = -1;
        item.dataset.action = action;
        item.setAttribute("role", "menuitem");
        setIcon(item, action, name);
        item.removeAttribute("title");
        item.append(t(name));
        item.onclick = () => {
          closeMenu();
          summary.focus({preventScroll: true});
          run();
        };
        commands.push(item);
      }
      add("copy", () => entry.querySelector(".plan-copy").click(), label);
      if (label === "copy" && idea.attachmentIds?.length) {
        const image = idea.attachmentIds.length > 1 ? "copyFirst" : "copyImage";
        add("image", () => copyIdea(idea, entry, null, image), image);
      }
      if (!idea.archived) add("edit", () => editIdea(idea));
      add(entry.open ? "collapse" : "expand", () => { entry.open = !entry.open; });
      add("open", open);
      add(idea.archived ? "restore" : "delete", () => changeIdea(idea, false));
      menu.replaceChildren(...commands);
      menu.setAttribute("aria-label", idea.title);
      const bounds = summary.getBoundingClientRect();
      // A scroll queued before the right-click can arrive after the menu opens.
      function dismissIfMoved() {
        const current = summary.getBoundingClientRect();
        if (current.top !== bounds.top || current.left !== bounds.left) closeMenu();
      }
      menu.onbeforetoggle = e => {
        const showing = e.newState === "open";
        entry.classList.toggle("plan-menu-target", showing);
        if (showing) document.addEventListener("scroll", dismissIfMoved, true);
        else document.removeEventListener("scroll", dismissIfMoved, true);
      };
      menu.onkeydown = e => {
        const i = commands.indexOf(document.activeElement), n = commands.length;
        const next = {ArrowDown: (i + 1) % n, ArrowUp: (i + n - 1) % n, Home: 0, End: n - 1}[e.key];
        if (next !== undefined) {
          e.preventDefault();
          commands[next].focus();
        } else if (e.key === "Escape" || e.key === "Tab") {
          if (e.key === "Escape") e.preventDefault();
          closeMenu();
          summary.focus({preventScroll: true});
        }
      };
      menu.showPopover();
      const x = event.clientX ?? bounds.left + 12, y = event.clientY ?? bounds.bottom;
      menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + "px";
      menu.style.top = Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6)) + "px";
      commands[0].focus({preventScroll: true});
    }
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
      // A reused row can have newer task metadata without a change to its preview.
      const open = () => {
        const latest = items.find(item => item.id === idea.id);
        if (!latest || !openTask(latest)) notify("blocked");
      };
      if (idea.body) actions.append(button("copy", () => copyIdea(idea, entry)));
      if (!phone) {
        const label = idea.body.trim() || !gallery.childElementCount ? "copy" : gallery.childElementCount > 1 ? "copyFirst" : "copyImage";
        summary.setAttribute("aria-haspopup", "menu");
        entry.oncontextmenu = event => showMenu(event, entry, idea, label, open);
        entry.onkeydown = event => {
          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
            showMenu(event, entry, idea, label, open);
        };
        const tools = node("span", "", "plan-tools");
        tools.append(iconButton("copy", label, el => copyIdea(idea, entry, el, label)));
        if (idea.archived) {
          tools.append(iconButton("restore", "restore", () => changeIdea(idea, false)));
        } else {
          const edit = button("edit", () => editIdea(idea));
          edit.classList.add("plan-edit");
          actions.append(edit);
        }
        summary.append(tools);
      }
      if (openTask) actions.append(button("open", open));
      entry.append(summary, node("p", idea.body), gallery, actions);
      return entry;
    }
    let visibleRows = new Map();
    const more = button("more", () => { shown += 20; render(); });
    function sameRow(previous, item) {
      if (previous === item) return true;
      const images = previous.attachmentIds || [], next = item.attachmentIds || [];
      return previous.revision === item.revision && previous.archived === item.archived
        && previous.title === item.title && previous.body === item.body && previous.createdAt === item.createdAt
        && images.length === next.length && images.every((id, index) => id === next[index]);
    }
    function render() {
      const query = search.value.trim().toLowerCase();
      const matches = query ? items.filter(item => (item.title + "\n" + item.body).toLowerCase().includes(query)) : items;
      const label = (el, value) => { if (el.textContent !== value) el.textContent = value; };
      if (!phone) {
        label(root.querySelector('[data-msg="count"]'), t(archived ? "archived" : "count"));
        label($("Archive"), t(archived ? "back" : "archived"));
      }
      label($("Count"), String(matches.length));
      const list = $("List");
      const nextRows = new Map(), children = [], chinese = zh();
      if (loadError) children.push(node("small", t("unavailable")), button("retry", refresh));
      if (!matches.length && !loadError && (loading || query || archived))
        children.push(node("small", t(loading ? "loading" : query ? "noMatch" : "emptyArchive")));
      for (const item of matches.slice(0, shown)) {
        let entry = visibleRows.get(item.id);
        if (!entry || entry.chinese !== chinese || !sameRow(entry.item, item)) {
          const el = row(item);
          el.dataset.id = item.id;
          el.open = Boolean(entry?.el.open);
          entry = {item, chinese, el};
        }
        nextRows.set(item.id, entry);
        children.push(entry.el);
      }
      visibleRows = nextRows;
      if (matches.length > shown) { label(more, t("more")); children.push(more); }
      // Keep keyboard focus, selection and the context menu on unchanged refreshes.
      if (children.length === list.childElementCount && children.every((el, i) => el === list.children[i])) return;
      closeMenu();
      list.replaceChildren(...children);
    }
    async function refresh() {
      const ticket = ++generation;
      loading = true; loadError = false; if (!items.length) render();
      try {
        const response = await request(archived ? "mobile/ideas?archived=1" : "mobile/ideas");
        if (!response.ok) throw Error();
        const data = await response.json();
        if (generation === ticket) items = data.ideas.filter(item => item.provenance?.some(source => source.kind === "plan_capture" || (phone && source.kind === "phone_imported")));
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
      attach.title = t("images") + " · " + t("limit");
      attach.setAttribute("aria-label", t("images"));
      $("Latest").title = t("keep");
      previews(); update(); render();
    }
    new MutationObserver(translate).observe(document.documentElement, {attributes: true, attributeFilter: ["lang"]});
    window.addEventListener("focus", () => { if (active && !loading && !locked()) void refresh(); });
    translate();
    return {
      hasDraft: () => locked() || voice.hasDraft || draft() || dialog.open || changing,
      refresh,
      clear() {
        epoch++; generation++; active = loading = loadError = false;
        captureController?.abort(); captureController = pending = null; saving = false;
        archived = false;
        if (dialog.open) dialog.close();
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
        if (!value) closeMenu();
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
