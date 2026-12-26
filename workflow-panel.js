(() => {
  "use strict";
  const node = (tag, text = "", className = "") => { const el = document.createElement(tag); el.textContent = text; el.className = className; return el; };
  const uuid = () => globalThis.crypto?.randomUUID?.() || "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const n = Math.floor(Math.random() * 16); return (c === "x" ? n : (n & 3) | 8).toString(16); });
  const label = (text, input) => { const el = node("label", "", "workflow-field"); el.append(node("span", text), input); return el; };
  const button = (text, action, className = "") => { const el = node("button", text, `workflow-button ${className}`.trim()); el.type = "button"; el.addEventListener("click", action); return el; };
  const input = (type = "text") => { const el = node("input"); el.type = type; return el; };
  const canonicalUuid = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
  const sha256Text = text => {
    const bytes = new TextEncoder().encode(text), padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64); padded.set(bytes); padded[bytes.length] = 128;
    const view = new DataView(padded.buffer); view.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000)); view.setUint32(padded.length - 4, bytes.length * 8);
    const k = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const hash = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19], words = new Uint32Array(64), rotate = (value, n) => value >>> n | value << 32 - n;
    for (let offset = 0; offset < padded.length; offset += 64) {
      for (let n = 0; n < 16; n++) words[n] = view.getUint32(offset + n * 4);
      for (let n = 16; n < 64; n++) { const a = words[n - 15], b = words[n - 2]; words[n] = words[n - 16] + (rotate(a,7) ^ rotate(a,18) ^ a >>> 3) + words[n - 7] + (rotate(b,17) ^ rotate(b,19) ^ b >>> 10); }
      let [a,b,c,d,e,f,g,h] = hash;
      for (let n = 0; n < 64; n++) { const t1 = (h + (rotate(e,6) ^ rotate(e,11) ^ rotate(e,25)) + (e & f ^ ~e & g) + k[n] + words[n]) >>> 0, t2 = ((rotate(a,2) ^ rotate(a,13) ^ rotate(a,22)) + (a & b ^ a & c ^ b & c)) >>> 0; h=g; g=f; f=e; e=d+t1>>>0; d=c; c=b; b=a; a=t1+t2>>>0; }
      [a,b,c,d,e,f,g,h].forEach((value, n) => { hash[n] = hash[n] + value >>> 0; });
    }
    return hash.map(value => value.toString(16).padStart(8, "0")).join("");
  };
  const textLength = value => Array.from(value).length;
  function select(items) { const el = node("select"); setOptions(el, items); return el; }
  function setOptions(el, items, value = el.value) { el.replaceChildren(); for (const item of items) { const option = node("option", item.name || item.label || item.id); option.value = item.id; el.append(option); } el.value = items.some(item => item.id === value) ? value : items[0]?.id || ""; }
  function blobStore() {
    if (window.PhoneStore) return { get: id => window.PhoneStore.get("settings", id), put: value => window.PhoneStore.put("settings", value), remove: id => window.PhoneStore.remove("settings", id) };
    let opened;
    const database = () => opened ||= new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(new Error("浏览器无法保存待上传图片，请保持此页打开。")); return; }
      const request = indexedDB.open("codex-workflow-drafts-v1", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("drafts", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result); request.onerror = () => { opened = null; reject(request.error); };
    });
    const operation = async (mode, action) => { const db = await database(); return new Promise((resolve, reject) => { const tx = db.transaction("drafts", mode); let value; const request = action(tx.objectStore("drafts")); request.onsuccess = () => { value = request.result; }; tx.oncomplete = () => resolve(value); tx.onerror = tx.onabort = () => reject(tx.error || new Error("草稿保存失败。")); }); };
    return { get: id => operation("readonly", store => store.get(id)), put: value => operation("readwrite", store => store.put(value)), remove: id => operation("readwrite", store => store.delete(id)) };
  }
  function create(root, options = {}) {
    if (!root) return null;
    const phone = Boolean(options.phone), base = options.endpoint || (phone ? "/api/phone/workflow" : "/api/workflow"), key = `codexWorkflow.v1:${base}`, assets = options.assetStore || blobStore();
    let saved;
    try { saved = JSON.parse(localStorage.getItem(key) || "{}"); } catch { saved = {}; }
    const state = { active: false, private: false, generation: 0, sequence: 0, recordId: saved.recordId || "", newDraft: saved.newDraft === true, records: [], detail: null, config: null, discussionChannel: saved.discussionChannel === "model" ? "model" : "app", discussionTargets: saved.discussionTargets || {}, discussionImages: saved.discussionImages || {}, targets: [], targetsError: "", busy: false, polling: false, loadingAssets: false, timer: 0, layout: saved.layout || "image-first", drafts: saved.drafts || {}, pendingCounts: saved.pendingCounts || {}, outbox: saved.outbox || [], appliedTranscripts: saved.appliedTranscripts || [], voiceJobIds: saved.voiceJobIds || [], pending: [], previews: [], selectedText: "", selectedMessageId: "", selectedAttachments: [], review: null, recorder: null, recognition: null, stream: null, recording: false, voiceStarting: false, primaryId: "" };
    state.discussionReceipts = saved.discussionReceipts || {};
    state.primaryId = saved.primaryId || ""; state.lastServerPrimary = saved.lastServerPrimary || "";
    state.selectedAttachments = Array.isArray(saved.selectedAttachments) ? saved.selectedAttachments : [];
    state.selectedText = saved.selectedText || ""; state.selectedMessageId = saved.selectedMessageId || "";
    state.composeProjectId = saved.composeProjectId || "";
    state.task = saved.task || null;
    state.recordViews = saved.recordViews && typeof saved.recordViews === "object" && !Array.isArray(saved.recordViews) ? saved.recordViews : {};
    let fileWrites = 0, reloadSnapshot = "", reloadFiles = "", fileReadFailed = false, draftRevision = 0, workReviewRead = 0, workReadBusy = 0, taskOpenEpoch = 0, activationReload = null, workSourceComposing = false;
    const controllers = new Set(), status = node("p", "", "workflow-notice"); status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite");
    const header = node("div", "", "workflow-header"), title = node("h2", "工作记录"), list = node("div", "", "workflow-records"), history = { generation: 0, loading: false, hasMore: false, cursor: "" }, moreRecords = button("更多历史", () => void loadMoreRecords());
    const refresh = button("刷新", () => void reload()), fresh = button("新记录", () => void newRecord()); header.append(title, fresh, refresh);
    if (!phone) header.append(button("模型与项目设置", () => { if (state.private || !state.active) return; settings.open = true; settings.scrollIntoView?.({ block: "start", behavior: "smooth" }); }));
    const workspace = node("div", "", "workflow-workspace"), imageArea = node("section", "", "workflow-images"), textArea = node("section", "", "workflow-text");
    const image = node("img"); image.alt = "当前工作图片"; const enlarge = button("查看大图", () => openImage(), "workflow-enlarge"), figure = node("div", "", "workflow-main-image"); figure.append(image, enlarge);
    const thumbnails = node("div", "", "workflow-thumbnails"), imageEmpty = node("p", "上传截图或选择已有图片，边看图边说。", "workflow-empty"); imageArea.append(figure, imageEmpty, thumbnails);
    const layout = select([{ id: "image-first", name: "图片优先" }, { id: "split", name: "图片与文字" }, { id: "image-only", name: "只看图片" }, { id: "text", name: "只看文字" }]); layout.value = state.layout;
    const viewTools = node("div", "", "workflow-view-tools"), importInput = input("file"); importInput.accept = "image/*"; importInput.multiple = true; importInput.hidden = true;
    const importButton = button("添加图片", () => importInput.click()), saveImages = button("保存图片到记录", () => void savePictures()), capture = button("截取电脑画面", () => prepareDispatch("截取电脑当前画面，并保存到这条工作记录。", { action: "capture_screen", projectId: state.detail?.record.projectId || state.config?.projects?.[0]?.id })), preview = button("运行指定预览", () => prepareDispatch("运行所选的已授权预览命令，将结果保存到这条工作记录。", { action: "command", projectId: state.detail?.record.projectId || state.config?.projects?.[0]?.id }));
    const computerActions = node("details", "", "workflow-computer-actions"), actionMenu = node("div"), advancedPlan = button("准备方案与高级派工", () => prepareDispatch(draft.value.trim() ? draft.value : state.task?.body || "", { action: "app_plan" })); computerActions.append(node("summary", "电脑动作"), actionMenu); actionMenu.append(capture, preview, advancedPlan); viewTools.append(label("查看", layout), importButton, computerActions, importInput);
    const explanation = node("details", "", "workflow-collapse"), explanationText = node("p"); explanation.append(node("summary", "记录说明"), explanationText);
    const conversation = node("details", "", "workflow-collapse workflow-conversation"), conversationSummary = node("summary", "评价与讨论"), messages = node("div", "", "workflow-messages"), latestOutput = button("最新结果", () => showLatestOutput(), "workflow-latest-output"); conversation.open = !phone; conversation.append(conversationSummary, messages);
    const showOutput = button("查看 Output / 方案", () => { if (!state.active || state.private) return; state.layout = layout.value = "image-first"; conversation.open = true; save(); update(); conversation.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, "workflow-output-entry");
    const jobs = node("div", "", "workflow-jobs"), logs = node("details", "", "workflow-collapse"), logText = node("pre"); logs.append(node("summary", "执行日志"), logText); textArea.append(explanation, conversation, jobs, logs); workspace.append(imageArea, textArea);
    const keyboardDictation = phone && !window.isSecureContext;
    const composer = node("div", "", "workflow-composer"), draft = node("textarea"), composeActions = node("div", "", "workflow-compose-actions"); draft.rows = 1; draft.placeholder = keyboardDictation ? "输入评价，或用键盘听写" : "输入评价，或点麦克风"; draft.setAttribute("aria-label", "评价、讨论或派工内容");
    const mic = button("麦克风", () => void microphone()), discuss = button("讨论", () => { if (state.task) setTaskMode("chat"); else void sendDiscussion(); }, "workflow-primary"), execute = button("交给电脑", () => { if (state.task) setTaskMode("work"); else prepareDispatch(draft.value); }), taskSend = button("发送 Chat", () => { if (!state.task) return; if (state.task.mode === "work") prepareNativeWork(draft.value.trim() ? draft.value : state.task.body); else void sendDiscussion(); }, "workflow-primary");
    draft.addEventListener("compositionstart", () => { workSourceComposing = true; });
    draft.addEventListener("compositionend", () => { workSourceComposing = false; });
    if (keyboardDictation) { mic.title = "点此打开输入框，再点系统键盘的麦克风听写；已有录音可用“录音文件”转写。"; mic.setAttribute("aria-description", mic.title); }
    const taskModes = node("div", "", "workflow-task-modes"); taskModes.setAttribute("role", "group"); taskModes.setAttribute("aria-label", "任务模式"); taskModes.append(node("span", "模式"));
    composeActions.append(mic, discuss, execute, taskSend); const pendingFiles = node("div", "", "workflow-pending"), selected = node("div", "", "workflow-selection"), selectedLabel = node("p"), sendSelection = button("所选文字交给电脑", () => prepareDispatch(state.selectedText, { selectedText: state.selectedText, sourceMessageId: state.selectedMessageId }));
    const composeInput = node("div", "", "workflow-compose-input"), quickAudio = phone ? button("录音文件", () => audioInput.click()) : null; composeInput.append(draft); if (quickAudio) composeInput.append(quickAudio);
    const discussionSettings = node("details", "", "workflow-discussion-settings"), discussionSummary = node("summary"), discussionFields = node("div", "", "workflow-discussion-fields"), discussionChannel = select([{ id: "app", name: "已登录的 App" }, { id: "model", name: "模型服务（可选）" }]), discussionMode = select([{ id: "chatgpt:new", name: "ChatGPT 新聊天" }, { id: "codex:new", name: "本机 Codex 新聊天" }, { id: "codex:existing", name: "已有 Codex 会话" }, { id: "chatgpt:existing", name: "已有 ChatGPT 会话" }]), discussionThread = select([]), discussionName = input(), discussionImages = input("checkbox"), discussionHelp = node("p", "", "workflow-muted"), discussionWarning = node("p", "", "workflow-discussion-warning"); discussionName.maxLength = 120;
    discussionFields.append(label("讨论方式", discussionChannel), label("App 目的地", discussionMode), label("讨论会话", discussionThread), label("新聊天名称", discussionName), label("带上当前图片", discussionImages), discussionHelp); discussionSettings.append(discussionSummary, discussionFields);
    selected.append(selectedLabel, sendSelection, button("取消选择", () => { state.selectedText = ""; update(); })); composer.append(taskModes, selected, pendingFiles, composeInput, discussionSettings, discussionWarning, composeActions);
    const review = node("section", "", "workflow-review"), reviewText = node("textarea"), resultPaths = node("textarea"), computer = input(), project = select([]), action = select([]), command = select([]); computer.readOnly = true; reviewText.rows = 5; resultPaths.rows = 3; resultPaths.placeholder = "renders/preview.png\nrenders/detail.jpg";
    const reviewHeading = node("h3", "确认交给电脑的内容"); review.append(reviewHeading, label("可修改内容", reviewText), label("执行电脑", computer), label("项目", project), label("操作", action), label("已授权命令", command), label("项目内图片路径（每行一条，最多 4 张）", resultPaths));
    const planReview = node("div", "", "workflow-plan-review"), planMode = select([{ id: "codex:new", name: "本机 Codex 新聊天" }, { id: "codex:existing", name: "已有 Codex 会话" }, { id: "chatgpt:existing", name: "已有 ChatGPT 会话" }]), planThread = select([]), planName = input(), planImages = input("checkbox"), planDestination = node("p", "", "workflow-muted"), reviewIssue = node("p", "", "workflow-error"); planName.maxLength = 120; planReview.append(planDestination, label("准备方案的 App", planMode), label("准备方案的会话", planThread), label("准备方案的新聊天名称", planName), label("准备方案时带上图片", planImages), node("p", "只让 App 准备方案，回答回到这条记录。选择方案并再次确认后，电脑才会执行。无需模型 API。", "workflow-muted")); review.append(planReview);
    const scriptReview = node("div", "", "workflow-script-review"), scriptOrigin = node("p", "", "workflow-muted"), scriptAuthorization = node("dl", "", "workflow-script-authorization"), scriptCode = node("details", "", "workflow-script-code"), scriptCodeSummary = node("summary"), scriptCodeText = node("code"), scriptCodePre = node("pre"), scriptIssue = node("p", "", "workflow-error"); scriptCodePre.append(scriptCodeText); scriptCode.append(scriptCodeSummary, scriptCodePre); scriptReview.append(scriptOrigin, scriptAuthorization, scriptCode, node("p", "脚本保持原回答内容。需要改代码时，先继续讨论取得新提案，再单独审核。", "workflow-muted"), scriptIssue);
    const actionReview = node("div", "", "workflow-action-review"), actionOrigin = node("p", "", "workflow-muted"), actionAuthorization = node("dl", "", "workflow-script-authorization"), actionInstruction = node("p", "", "workflow-action-instruction"), actionIssue = node("p", "", "workflow-error"); actionReview.append(actionOrigin, actionInstruction, actionAuthorization, node("p", "操作、命令和图片路径保持原提案。需要调整时，继续讨论准备新方案。", "workflow-muted"), actionIssue);
    const workReview = node("div", "", "workflow-native-work-review"), workBinding = select([]), workMode = select([{ id: "new", name: "新建 Codex 工作聊天" }, { id: "existing", name: "继续此工作区的已有聊天" }]), workThread = select([]), workName = input(), workUpdateBody = input("checkbox"), workAuthorization = node("dl", "", "workflow-script-authorization"), workSource = node("details", "", "workflow-original-answer"), workSourceBody = node("p"); workSource.append(node("summary", "查看这轮 Work 的原任务底稿（只读）"), workSourceBody); workName.maxLength = 120; workReview.append(label("Work 工作区", workBinding), label("Work 会话", workMode), label("工作区已有聊天", workThread), label("新工作聊天名称", workName), label("把完成的新方案写回此任务正文", workUpdateBody), workAuthorization, workSource, node("p", "确认后，电脑已登录的 Codex 会在所选工作区实际修改。输出回到原任务；无需模型 API。", "workflow-muted")); review.append(workReview);
    const workContextStatus = node("p", "", "workflow-muted"), workPoints = node("ul"), workSavedDraft = node("details", "", "workflow-original-answer"), workSavedDraftText = node("p"), workReadAgain = button("重新核对 Work 来源", () => { if (state.review?.nativeWork) void prepareNativeWork(reviewText.value, state.review.context); }); workSavedDraftText.style.whiteSpace = "pre-wrap"; workSavedDraft.append(node("summary", "查看本版已保存执行稿（来源，只读）"), workSavedDraftText); workReview.insertBefore(workContextStatus, workSource); workReview.insertBefore(workReadAgain, workSource); workReview.insertBefore(workPoints, workSource); workReview.insertBefore(workSavedDraft, workSource);
    const reviewContext = node("p", "", "workflow-muted"), confirm = button("确认交给电脑", () => void dispatch(), "workflow-primary"); review.append(scriptReview, actionReview, reviewContext, reviewIssue, confirm, button("取消", () => { workReviewRead++; state.review = null; saveDraft(); update(); }));
    const outbox = node("div", "", "workflow-outbox"), settings = node("details", "", "workflow-collapse workflow-settings"); settings.append(node("summary", phone ? "电脑与模型" : "模型与项目设置"));
    const audioInput = input("file"), importAudio = button("导入录音并转写", () => audioInput.click()), transcriptionSource = select([{ id: "windows_local", name: "电脑本机转写" }, { id: "model", name: "模型服务转写（可选）" }]); transcriptionSource.value = saved.transcriptionSource === "model" ? "model" : "windows_local"; audioInput.accept = ".wav,.mp3,.m4a,.mp4,.webm,.ogg,audio/wav,audio/mpeg,audio/mp4,audio/webm,audio/ogg"; audioInput.hidden = true; audioInput.setAttribute("aria-label", "选择已有录音");
    const modelStatus = node("p"), settingsFields = node("div", "", "workflow-setting-fields"), providerId = input(), endpoint = input("url"), model = input(), transcriptionModel = input(), keyEnv = input(), apiKey = input("password"), anonymous = input("checkbox"), protocol = select([{ id: "responses", name: "Responses" }, { id: "chat_completions", name: "Chat Completions" }]); apiKey.autocomplete = "new-password";
    const permissions = node("div", "", "workflow-permissions"), projectName = input(), projectId = input(), projectPath = input(), allowScripts = input("checkbox"), background = input("checkbox"), commandConfig = node("textarea"); commandConfig.rows = 5; commandConfig.placeholder = '{"commands":[{"id":"preview","name":"指定预览","argv":["C:/完整路径/python.exe","C:/项目/preview.py"]}],"scriptRunners":{"python":["C:/完整路径/python.exe"]}}';
    const schemaHelp = node("details", "", "workflow-collapse"); schemaHelp.append(node("summary", "命令与结果清单格式"), node("p", '脚本可以来自已登录 App 的回复或可选模型服务。App 提案先审核完整代码，再确认执行。JSON 支持 commands（id、name、argv、timeout）与 scriptRunners（python、powershell 的 argv）。运行程序必须填完整路径。命令可用 {jobDir}、{outputDir}、{resultManifest}、{instruction}，也可读取对应 CONSOLE_WORKFLOW_* 环境变量。将图片写入 outputDir，并在 resultManifest 写入 UTF-8 JSON，例如 {"text":"预览完成","files":["preview.png"]}。files 是输出目录内的相对文件名，最多 4 个。'));
    settings.append(modelStatus, label("录音转写方式", transcriptionSource), importAudio, audioInput, node("p", "一次选择一段 WAV、MP3、M4A、MP4、WebM 或 OGG 录音，文件不超过上传限制。默认使用电脑本机转写；先审核文字，再讨论或派工。", "workflow-muted"));
    if (!phone) { settingsFields.append(label("电脑后台接收任务", background), button("保存后台接收设置", () => void configureBackground()), label("提供方 ID", providerId), label("API 地址", endpoint), label("协议", protocol), label("模型", model), label("语音转写模型", transcriptionModel), label("API key 环境变量（可选）", keyEnv), label("API key（只写入，不回显）", apiKey), label("本机服务不需要 API key（仅 loopback）", anonymous), button("保存模型设置", () => void configureModel()), permissions, label("项目 ID（已有 ID 会更新该项目）", projectId), label("项目名称", projectName), label("项目目录", projectPath), label("指定命令与脚本运行程序（JSON；留空保留已有配置）", commandConfig), schemaHelp, label("允许此项目运行生成的脚本（Windows 账户权限）", allowScripts), button("保存项目授权", () => void configureProject())); settings.append(settingsFields); }
    const lightbox = node("div", "", "workflow-lightbox"), fullImage = node("img"); fullImage.alt = "工作图片大图"; lightbox.setAttribute("role", "dialog"); lightbox.setAttribute("aria-label", "查看工作图片大图"); lightbox.append(button("关闭大图", () => { lightbox.hidden = true; }), fullImage); lightbox.hidden = true;
    root.classList.add("workflow-panel"); root.dataset.phone = String(phone); root.replaceChildren(header, list, viewTools, saveImages, status, showOutput, latestOutput, workspace, composer, review, outbox, settings, lightbox);
    const imageMenu = !phone ? node("div", "", "workflow-image-menu") : null;
    const revealCommand = imageMenu && button("", () => void revealAttachment());
    let revealTarget = null;
    if (imageMenu) {
      imageMenu.hidden = true;
      imageMenu.setAttribute("role", "menu");
      revealCommand.setAttribute("role", "menuitem");
      imageMenu.append(revealCommand);
      root.append(imageMenu);
      image.addEventListener("click", openImage);
      image.addEventListener("contextmenu", event => showImageMenu(event, state.detail?.attachments.find(item => item.id === state.primaryId)));
      document.addEventListener("pointerdown", event => { if (!imageMenu.contains(event.target)) closeImageMenu(); });
      document.addEventListener("keydown", event => {
        if (!revealTarget || !["Escape", "Tab"].includes(event.key)) return;
        if (event.key === "Escape") event.preventDefault();
        closeImageMenu(event.key === "Escape");
      });
      window.addEventListener("blur", () => closeImageMenu());
      window.addEventListener("resize", () => closeImageMenu());
    }
    function revealPrimaryImage() {
      if (!phone || !state.active || state.private || state.layout === "text" || image.hidden || !image.src || document.activeElement !== draft) return;
      const bounds = figure.getBoundingClientRect?.(), controls = composer.getBoundingClientRect?.(), top = window.visualViewport?.offsetTop || 0;
      if (!bounds || !controls || bounds.top >= top && bounds.bottom <= controls.top - 6) return;
      imageArea.scrollIntoView?.({ block: "start", behavior: "instant" });
    }
    function updateViewport(event) {
      if (!phone) return;
      const height = window.visualViewport?.height || window.innerHeight;
      if (Number.isFinite(height) && height > 0) root.style.setProperty("--workflow-visible-height", `${Math.round(height)}px`);
      const inset = Math.max(0, (window.innerHeight || height) - height - (window.visualViewport?.offsetTop || 0));
      root.dataset.keyboard = String(inset > 120);
      root.style.setProperty("--workflow-keyboard-inset", `${inset > 120 ? Math.round(inset) : 0}px`);
      fitDraft(); if (event?.type !== "scroll") revealPrimaryImage();
    }
    function fitDraft() {
      if (!phone) return;
      draft.style.height = "44px";
      const height = window.visualViewport?.height || window.innerHeight || 844, maximum = Math.max(44, Math.min(88, height * .2));
      if (draft.value && Number.isFinite(draft.scrollHeight)) draft.style.height = `${Math.min(maximum, Math.max(44, draft.scrollHeight + 2))}px`;
    }
    if (phone) { window.visualViewport?.addEventListener("resize", updateViewport); window.visualViewport?.addEventListener("scroll", updateViewport); draft.addEventListener("focus", revealPrimaryImage); updateViewport(); }
    let noticeRevision = 0, discussionNotice = null, pollNotice = null, unreadTaskOutput = null, targetRefresh = null;
    const handledTaskOutputs = new Set();
    function notice(text, error = false, owner = null) {
      noticeRevision += 1; discussionNotice = owner; pollNotice = null;
      if (status.textContent === text && status.dataset.error === String(error)) return;
      status.textContent = text; status.dataset.error = String(error); options.onStatus?.(text, error);
    }
    function beginNoticeOperation() {
      const clearDiscussion = discussionNotice && status.dataset.error !== "true";
      noticeRevision += 1; discussionNotice = pollNotice = null;
      if (clearDiscussion) notice("");
    }
    function trackDiscussionNotice(result) {
      const job = result?.job;
      const work = job?.kind === "execute" && job.action === "native_work" && job.appDispatch?.sourceType === "workflow_work";
      if (!job?.id || job.recordId !== state.recordId || !work && (job.kind !== "discuss" || job.appDispatch?.sourceType !== "workflow_discussion") || !job.appDispatch.id) return false;
      const owner = { recordId: state.recordId, jobId: job.id, dispatchId: job.appDispatch.id, purpose: job.purpose || "discussion", work };
      discussionNotice = owner;
      if (!syncDiscussionNotice({ record: result.record, jobs: [job], messages: [] })) notice("这一轮讨论已接受，正在核对实际结果。", false, owner);
      return true;
    }
    function syncDiscussionNotice(value) {
      const owner = discussionNotice;
      if (!owner || owner.recordId !== state.recordId || value.record?.id !== owner.recordId) return false;
      const job = value.jobs.find(item => item.id === owner.jobId && item.recordId === owner.recordId && (owner.work ? item.kind === "execute" && item.action === "native_work" : item.kind === "discuss") && item.appDispatch?.id === owner.dispatchId && item.appDispatch.sourceType === (owner.work ? "workflow_work" : "workflow_discussion")), app = job?.appDispatch;
      if (!app) return false;
      let text = "", error = false; const planning = job.purpose === "execution_plan" || owner.purpose === "execution_plan";
      if (owner.work) {
        if (job.status === "waiting") { text = { pending: "Work 已确认，等待电脑 Codex 接收；修改尚未完成。", claimed: "Work 正在送往电脑 Codex；修改尚未完成。", waiting: "电脑 Codex 正在所选工作区处理 Work，输出会回到原任务。", needs_review: `Work 需要核对送达：${app.error || job.error || "暂不重复发送，请核对实际工作聊天。"}` }[app.status] || ""; error = app.status === "needs_review"; }
        else if (job.status === "failed" && job.result?.resolvedByUser === true && app.status === "completed") text = "这一轮 Work 已结束，当前底稿与已回收 Output 保留，可审核下一轮。";
        else if (job.status === "failed" && app.status === "failed") { text = `Work 未送达：${app.error || job.error || "请检查工作区后重试。"}`; error = true; }
        else if (job.status === "succeeded" && app.status === "completed") { const messageId = job.resultMessageId || job.result?.messageId; if (job.result?.executionVerified === true && job.result?.text?.trim() && messageId && value.messages.some(message => message.id === messageId && message.role === "result" && message.text === job.result.text)) { text = "这一轮 Work 的输出已回到原任务，请查看实际修改与结果。"; conversation.open = true; } }
        if (!text) return false; if (status.textContent !== text || status.dataset.error !== String(error)) notice(text, error, owner); return true;
      }
      if (job.status === "waiting") {
        text = planning ? { pending: "准备方案已确认，等待 App 接收；尚未执行电脑操作。", claimed: "正在把准备方案请求送往 App；尚未执行电脑操作。", waiting: "App 正在准备执行方案，回答会回到当前记录；尚未执行电脑操作。", needs_review: `准备方案请求需要核对送达：${app.error || job.error || "暂不重复发送，请核对实际会话。"}` }[app.status] || "" : { pending: "讨论已保存，等待 App 接收。回答会回到当前记录；讨论不会执行项目操作。", claimed: "讨论正在送往 App，回答会回到当前记录。", waiting: "讨论已送达 App，正在等待这一轮回复。", needs_review: `这一轮讨论需要核对送达：${app.error || job.error || "暂不重复发送，请核对实际会话。"}` }[app.status] || "";
        error = app.status === "needs_review";
      } else if (job.status === "failed" && app.status === "failed") {
        text = `${planning ? "准备方案请求" : "这一轮讨论"}未送达：${app.error || job.error || "请检查后重新发送这一轮讨论。"}`; error = true;
      } else if (job.status === "succeeded" && app.status === "completed") {
        const textResult = job.result?.text, messageId = job.resultMessageId || job.result?.messageId;
        if (typeof textResult === "string" && textResult.trim() && typeof messageId === "string" && messageId && value.messages.some(message => message.id === messageId && message.role === "assistant" && message.text === textResult)) { text = planning ? "App 回复已回到当前记录。请选择一个可用方案审核；尚未执行电脑操作。" : "这一轮讨论已完成，回答已回到当前记录。"; if (planning) conversation.open = true; }
      }
      if (!text) return false;
      if (status.textContent !== text || status.dataset.error !== String(error)) notice(text, error, owner);
      return true;
    }
    const draftKey = () => state.recordId || "new", assetKey = (id = state.recordId) => `workflow:${base}:${id || "new"}`;
    function recordView(id = state.recordId, ideaId) {
      const value = Object.hasOwn(state.recordViews, id) ? state.recordViews[id] : null;
      if (!value || typeof value !== "object" || Array.isArray(value) || ideaId && value.ideaId !== ideaId) return null;
      return { ideaId: typeof value.ideaId === "string" ? value.ideaId : "", mode: value.mode === "work" ? "work" : "chat", primaryId: typeof value.primaryId === "string" ? value.primaryId : "", lastServerPrimary: typeof value.lastServerPrimary === "string" ? value.lastServerPrimary : "", selectedAttachments: Array.isArray(value.selectedAttachments) ? [...new Set(value.selectedAttachments.filter(id => typeof id === "string" && id))] : [] };
    }
    function rememberRecordView() {
      if (state.private || !state.recordId || state.detail?.record.id !== state.recordId) return;
      const task = state.task?.recordId === state.recordId ? state.task : null, ideaId = task?.ideaId || state.detail.sourceTask?.ideaId || state.detail.record.sourceIdeaId || "", previous = recordView(state.recordId, ideaId);
      state.recordViews = { ...state.recordViews, [state.recordId]: { ideaId, mode: task ? task.mode === "work" ? "work" : "chat" : previous?.mode || "chat", primaryId: state.primaryId, lastServerPrimary: state.lastServerPrimary || "", selectedAttachments: [...state.selectedAttachments] } };
    }
    function restoreRecordView(value = recordView(), detail) { const imageExists = id => !detail || detail.attachments.some(item => item.id === id && /^image\//.test(item.mimeType || item.mime || item.type || "")); state.primaryId = imageExists(value?.primaryId) ? value?.primaryId || "" : ""; state.lastServerPrimary = value?.lastServerPrimary || ""; state.selectedAttachments = (value?.selectedAttachments || []).filter(imageExists); }
    function savedValue() { return JSON.stringify({ recordId: state.recordId, newDraft: state.newDraft, task: state.task, recordViews: state.recordViews, layout: state.layout, drafts: state.drafts, pendingCounts: state.pendingCounts, outbox: state.outbox, appliedTranscripts: state.appliedTranscripts, voiceJobIds: state.voiceJobIds, discussionChannel: state.discussionChannel, discussionTargets: state.discussionTargets, discussionReceipts: state.discussionReceipts, discussionImages: state.discussionImages, transcriptionSource: transcriptionSource.value, primaryId: state.primaryId, lastServerPrimary: state.lastServerPrimary || "", selectedAttachments: state.selectedAttachments, selectedText: state.selectedText, selectedMessageId: state.selectedMessageId, composeProjectId: project.value || state.composeProjectId }); }
    function save() { try { rememberRecordView(); const value = savedValue(); localStorage.setItem(key, value); if (localStorage.getItem(key) !== value) throw new Error("草稿保存未能核验。"); return true; } catch { notice("文字草稿暂时无法保存，请保持此页打开。", true); return false; } }
    function saveDraft() { if (state.review) state.review = state.review.scriptProposal || state.review.actionProposal || state.review.nativeWork ? { ...state.review, text: reviewText.value } : { ...state.review, text: reviewText.value, ...(state.config ? { paths: resultPaths.value, projectId: project.value, action: action.value, commandId: command.value } : {}) }; state.drafts[draftKey()] = { text: draft.value, review: state.review ? { ...state.review } : null }; return save(); }
    async function persistFiles() { fileWrites++; state.pendingCounts[draftKey()] = state.pending.length; save(); try { await assets.put({ id: assetKey(), files: state.pending.map(item => ({ id: item.id, file: item.file })) }); return true; } catch (error) { notice(error.message || "附件草稿保存失败，请保持此页打开。", true); return false; } finally { fileWrites--; } }
    function restoreDraft() { const value = state.drafts[draftKey()] || {}; draft.value = value.text || ""; state.review = value.review || null; if (state.review) { reviewText.value = state.review.text; fillReview(); } }
    async function restoreFiles() { const ticket = ++state.sequence, id = state.recordId; state.loadingAssets = true; releasePreviews(); state.pending = []; update(); try { const stored = await assets.get(assetKey(id)); if (ticket !== state.sequence || state.private) return; const files = stored?.files || []; if (Object.hasOwn(state.pendingCounts, id || "new") && state.pendingCounts[id || "new"] !== files.length) throw new Error("原附件草稿尚未完整读取，请保持此页打开并重试。"); state.pending = files.map(item => ({ ...item, preview: /^image\//.test(item.file.type) ? URL.createObjectURL(item.file) : "" })); fileReadFailed = false; state.pendingCounts[id || "new"] = state.pending.length; save(); state.previews = state.pending.map(item => item.preview).filter(Boolean); } catch (error) { fileReadFailed = true; notice(error.message || "无法读取图片草稿。", true); } finally { if (ticket === state.sequence) { state.loadingAssets = false; renderPending(); update(); } } }
    function reloadIdle() { return !state.busy && !state.polling && !state.loadingAssets && !history.loading && !state.recording && !state.voiceStarting && !state.voiceFinishing && !fileWrites && !fileReadFailed && !apiKey.value; }
    function fileStamp() { return JSON.stringify({ generation: state.generation, recordId: state.recordId, counts: state.pendingCounts, files: state.pending.map(item => [item.id, item.file.name, item.file.type, item.file.size]) }); }
    function canReload() { try { return Boolean(reloadIdle() && reloadSnapshot && savedValue() === reloadSnapshot && localStorage.getItem(key) === reloadSnapshot && fileStamp() === reloadFiles && draft.value === (state.drafts[draftKey()]?.text || "") && (!state.review || reviewText.value === state.review.text)); } catch { return false; } }
    async function prepareReload() {
      reloadSnapshot = reloadFiles = "";
      if (!reloadIdle() || state.private || (state.pendingCounts[draftKey()] || 0) !== state.pending.length || !saveDraft()) return false;
      if (state.pending.length && !await persistFiles()) return false;
      const snapshot = savedValue(), stamp = fileStamp();
      try {
        for (const [id, count] of Object.entries(state.pendingCounts)) {
          if (!Number.isSafeInteger(count) || count < 0) return false;
          const files = (await assets.get(assetKey(id === "new" ? "" : id)))?.files || [];
          if (!Array.isArray(files) || files.length !== count || files.some(item => !item.id || !item.file?.size || typeof item.file.arrayBuffer !== "function")) return false;
          if (id === draftKey()) for (let index = 0; index < files.length; index++) {
            const original = state.pending[index], stored = files[index];
            if (!original || original.id !== stored.id || original.file.name !== stored.file.name || original.file.type !== stored.file.type || original.file.size !== stored.file.size) return false;
            const left = new Uint8Array(await original.file.arrayBuffer()), right = new Uint8Array(await stored.file.arrayBuffer());
            if (left.length !== right.length || left.some((byte, offset) => byte !== right[offset])) return false;
          }
        }
        if (!reloadIdle() || savedValue() !== snapshot || fileStamp() !== stamp) return false;
        reloadSnapshot = snapshot; reloadFiles = stamp;
        return Boolean(canReload());
      } catch { return false; }
    }
    function releasePreviews() { state.previews.forEach(url => URL.revokeObjectURL(url)); state.previews = []; }
    async function call(path, body) {
      const ticket = state.generation, abort = new AbortController(); controllers.add(abort); const timer = window.setTimeout(() => abort.abort(), body instanceof FormData ? 90000 : 30000), json = body && !(body instanceof FormData);
      try { const response = await fetch(`${base}/${path}`, { method: body ? "POST" : "GET", credentials: "same-origin", mode: "same-origin", cache: "no-store", redirect: "error", signal: abort.signal, headers: { Accept: "application/json", ...(phone ? { "X-Codex-Phone": "1" } : {}), ...(json ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: json ? JSON.stringify(body) : body } : {}) });
        if (ticket !== state.generation) throw Object.assign(new Error("旧连接已取消。"), { cancelled: true }); const result = await response.json(); if (ticket !== state.generation) throw Object.assign(new Error("旧连接已取消。"), { cancelled: true });
        options.onConnectionState?.(response.status !== 401);
        if (!response.ok) { if (response.status === 401) { clear(); options.onAuth?.(); } throw Object.assign(new Error(result.error || `请求失败（${response.status}）。`), { status: response.status, code: result.code, queueAccepted: result.queueAccepted }); } return result;
      } catch (error) { if (ticket !== state.generation) throw Object.assign(error, { cancelled: true }); if (error instanceof TypeError || error.name === "AbortError") options.onConnectionState?.(false); throw error; } finally { controllers.delete(abort); window.clearTimeout(timer); }
    }
    function safeAsset(value) { try { const url = new URL(value, window.location.href); return url.origin === new URL(window.location.href).origin && url.pathname === `${base}/attachment` ? url.href : ""; } catch { return ""; } }
    function detailValue(result) { return result?.record ? { ...result, messages: result.messages || [], attachments: result.attachments || [], jobs: result.jobs || [] } : null; }
    function taskSource() { return state.task && { ideaId: state.task.ideaId, revision: state.task.revision }; }
    function taskIssue(source = taskSource()) { if (!source) return ""; const current = state.detail?.sourceTask; return state.task?.recordId !== state.recordId || state.detail?.record.sourceIdeaId !== source.ideaId || current?.ideaId !== source.ideaId || current.revision !== source.revision ? "任务原文已变化或尚未核对，请回到任务重新打开；草稿会保留。" : ""; }
    function canSwitchTask() { return !state.busy && !state.polling && !state.loadingAssets && !history.loading && !state.recording && !state.voiceStarting && !state.voiceFinishing && !fileWrites && !fileReadFailed && !apiKey.value; }
    function setTaskMode(mode) { if (!state.task || state.busy || state.private || !state.active) return; state.task.mode = mode === "work" ? "work" : "chat"; saveDraft(); update(); }
    async function openTask(value) {
      if (!value || typeof value.ideaId !== "string" || !value.ideaId || !Number.isInteger(value.revision) || value.revision < 0 || value.executionDraft !== undefined && (typeof value.executionDraft !== "string" || textLength(value.executionDraft) > 20000 || !value.executionDraft.trim())) return false;
      value = { ...value };
      const activating = activationReload;
      if (activating ? state.busy || state.recording || state.voiceStarting || state.voiceFinishing || fileWrites || fileReadFailed || apiKey.value : !canSwitchTask()) return false;
      const opening = ++taskOpenEpoch, generation = state.generation;
      if (activating) { const loaded = await activating.promise; if (!loaded || opening !== taskOpenEpoch || generation !== state.generation || activating.generation !== generation || !state.active || state.private) return false; }
      if (opening !== taskOpenEpoch || generation !== state.generation || !canSwitchTask() || !saveDraft()) return false;
      const previous = state.task, oldDraft = draft.value, previousState = Object.fromEntries(["recordId", "newDraft", "task", "recordViews", "detail", "private", "primaryId", "lastServerPrimary", "selectedAttachments", "selectedText", "selectedMessageId", "pending", "previews", "review"].map(name => [name, state[name]])); state.busy = true; update();
      try {
        const result = await operation("task-record", { ideaId: value.ideaId, expectedRevision: value.revision, ...(value.projectId ? { projectId: value.projectId } : {}) }), detail = detailValue(result), source = detail?.sourceTask;
        if (generation !== state.generation || !detail || detail.record.sourceIdeaId !== value.ideaId || source?.ideaId !== value.ideaId || source.revision !== value.revision || value.recordId && detail.record.id !== value.recordId) throw new Error("任务与原工作记录不一致，请刷新任务后重新打开。");
        const sameRecord = state.recordId === detail.record.id, stored = await assets.get(assetKey(detail.record.id)), files = stored?.files || [], replaceFiles = !sameRecord || state.pending.length !== files.length; if (generation !== state.generation) return false; if (Object.hasOwn(state.pendingCounts, detail.record.id) && state.pendingCounts[detail.record.id] !== files.length) throw new Error("原任务的图片草稿尚未完整读取，请稍后重试。");
        const view = recordView(detail.record.id, source.ideaId), mode = value.mode === "work" || value.executionDraft !== undefined ? "work" : previous?.ideaId === source.ideaId && previous.recordId === detail.record.id ? previous.mode : view?.mode;
        invalidateHistory(); state.recordId = detail.record.id; state.newDraft = false; state.task = { ideaId: source.ideaId, recordId: detail.record.id, revision: source.revision, title: source.title || value.title || "任务", body: source.body || "", mode: mode === "work" ? "work" : "chat" }; state.private = false;
        if (!sameRecord) { restoreRecordView(view, detail); state.selectedText = state.selectedMessageId = ""; } if (replaceFiles) { state.pending = files.map(item => ({ ...item, preview: /^image\//.test(item.file.type) ? URL.createObjectURL(item.file) : "" })); state.previews = state.pending.map(item => item.preview).filter(Boolean); } state.pendingCounts[state.recordId] = files.length; fileReadFailed = false; state.review = null; restoreDraft(); state.detail = detail;
        if (!saveDraft()) { if (replaceFiles) state.previews.forEach(url => URL.revokeObjectURL(url)); Object.assign(state, previousState); draft.value = oldDraft; reviewText.value = state.review?.text || ""; fillReview(); renderPending(); renderRecords(); renderDetail(); return false; }
        if (replaceFiles) previousState.previews.forEach(url => URL.revokeObjectURL(url)); applyDetail(detail); renderPending(); renderRecords();
        if (value.executionDraft !== undefined) { state.busy = false; const prepared = await prepareNativeWork(value.executionDraft); if (opening !== taskOpenEpoch || generation !== state.generation || state.task?.ideaId !== value.ideaId || state.task.revision !== value.revision) return false; if (!prepared) return false; }
        update(); return true;
      } catch (error) { if (!error.cancelled) notice(error.message || "任务暂时无法打开，草稿仍保留。", true); return false; }
      finally { if (opening === taskOpenEpoch) { state.busy = false; update(); schedule(); } }
    }
    function clearTask() { if (!canSwitchTask() || !saveDraft()) return false; const previous = state.task; state.task = null; if (!save()) { state.task = previous; update(); return false; } taskOpenEpoch++; workReviewRead++; renderRecords(); renderDetail(); update(); return true; }
    function capturedTaskChat(job, value) {
      const capture = job.chatCapture, result = job.result, source = job.sourceTask;
      if (job.recordId !== value.record.id || job.kind !== "discuss" || job.status !== "succeeded" || job.appDispatch || capture?.sourceType !== "chatgpt_browser_capture" || capture.evidenceSource !== "read_thread" || capture.status !== "completed" || capture.targetKind !== "chatgpt" || source?.ideaId !== value.record.sourceIdeaId || !Number.isInteger(source.revision) || source.revision < 1 || result?.sourceType !== capture.sourceType || result.evidenceSource !== capture.evidenceSource || !/^[a-f0-9]{64}$/.test(capture.sourceSha256 || "")) return null;
      for (const key of ["targetThreadId", "sourceUrl", "turnId", "sourceMessageId", "agentMessageId", "sourceSha256"]) if (typeof capture[key] !== "string" || !capture[key] || result[key] !== capture[key]) return null;
      if (capture.sourceUrl !== `https://chatgpt.com/c/${encodeURIComponent(capture.targetThreadId)}`) return null;
      const id = job.resultMessageId || result.messageId, matches = value.messages.filter(message => message.id === id);
      return typeof result.text === "string" && result.text.trim() && matches.length === 1 && matches[0].role === "assistant" && matches[0].text === result.text ? { id, capture, identity: `${job.id}:capture:${id}` } : null;
    }
    function completedTaskChatOutputs(value) {
      if (!value || !state.task || value.record.id !== state.task.recordId || value.record.sourceIdeaId !== state.task.ideaId) return [];
      return value.jobs.flatMap(job => {
        const captured = capturedTaskChat(job, value); if (captured) return [captured];
        const id = job.resultMessageId || job.result?.messageId, app = job.appDispatch, matches = value.messages.filter(message => message.id === id);
        return job.recordId === value.record.id && job.kind === "discuss" && job.purpose !== "execution_plan" && job.status === "succeeded" && app?.sourceType === "workflow_discussion" && app.status === "completed" && app.id && job.result?.dispatchId === app.id && typeof job.result?.text === "string" && job.result.text.trim() && matches.length === 1 && matches[0].role === "assistant" && matches[0].text === job.result.text ? [{ id, identity: `${job.id}:${app.id}:${id}` }] : [];
      });
    }
    function applyDetail(result) {
      const value = detailValue(result); if (!value || value.record.id !== state.recordId) return;
      const previous = state.detail, knownOutputs = new Set(completedTaskChatOutputs(previous).map(item => item.identity)), currentOutputs = completedTaskChatOutputs(value), freshOutputs = previous?.record.id === value.record.id ? currentOutputs.filter(item => !knownOutputs.has(item.identity) && !handledTaskOutputs.has(`${value.record.id}:${item.identity}`)) : [], wasOutputOpen = conversation.open;
      for (const output of currentOutputs) handledTaskOutputs.add(`${value.record.id}:${output.identity}`);
      state.detail = value;
      const listed = state.records.find(item => item.id === value.record.id), imageCount = value.attachments.filter(item => /^image\//.test(item.mimeType || item.mime || item.type || "")).length;
      if (listed && listed.imageCount !== imageCount) { listed.imageCount = imageCount; renderRecords(); }
      if (state.task && value.record.sourceIdeaId === state.task.ideaId && value.sourceTask?.ideaId === state.task.ideaId && Number.isInteger(value.sourceTask.revision) && value.sourceTask.revision !== state.task.revision) { state.task = { ...state.task, revision: value.sourceTask.revision, title: value.sourceTask.title || state.task.title, body: value.sourceTask.body || "" }; save(); options.onTaskChange?.({ ...state.task }); }
      const receipt = state.discussionReceipts[draftKey()], delivered = receipt && value.jobs.find(job => job.id === receipt.jobId)?.appDispatch, destination = value.record.discussionTarget;
      if (delivered && destination?.threadId && destination.threadId === delivered.targetThreadId && ["waiting", "completed"].includes(delivered.status)) { if (JSON.stringify(state.discussionTargets[draftKey()]) === JSON.stringify(receipt.target)) delete state.discussionTargets[draftKey()]; delete state.discussionReceipts[draftKey()]; save(); }
      const preferred = value.record.primaryAttachmentId; if (preferred && preferred !== state.lastServerPrimary) { state.primaryId = preferred; state.lastServerPrimary = preferred; state.selectedAttachments = []; }
      state.selectedAttachments = state.selectedAttachments.filter(id => value.attachments.some(item => item.id === id && /^image\//.test(item.mimeType || item.mime || item.type || "")));
      if (state.primaryId && !value.attachments.some(item => item.id === state.primaryId && /^image\//.test(item.mimeType || item.mime || item.type || ""))) state.primaryId = "";
      if (state.selectedMessageId && !value.messages.some(item => item.id === state.selectedMessageId && (item.text || item.content || "").includes(state.selectedText))) state.selectedText = state.selectedMessageId = "";
      if (!state.primaryId) state.primaryId = value.attachments.find(item => /^image\//.test(item.mimeType || item.mime || item.type || ""))?.id || "";
      for (const job of value.jobs) if (job.status === "succeeded" && job.result?.text && (state.voiceJobIds.includes(job.id) || [job.kind, job.action, job.type].some(kind => kind === "transcribe")) && !state.appliedTranscripts.includes(job.id)) { draft.value = `${draft.value}${draft.value ? "\n" : ""}${job.result.text}`; state.appliedTranscripts.push(job.id); saveDraft(); notice("语音已转成文字，请检查修改后再讨论或派工。"); }
      if (state.review?.scriptProposal && !state.review.invalidReason && !currentReviewProposal()) { state.review.invalidReason = "提案来源或执行配置已经变化。请回到对应回复，重新打开提案审核。"; saveDraft(); }
      if (state.review?.actionProposal && !state.review.invalidReason && !currentActionProposal()) { state.review.invalidReason = "方案来源或执行配置已经变化。请回到对应回复，重新打开方案审核。"; saveDraft(); }
      rememberRecordView(); syncDiscussionNotice(value); renderDetail();
      const freshOutput = (value.messages || []).map(message => freshOutputs.find(item => item.id === message.id)).filter(Boolean).at(-1);
      if (freshOutput && state.active && !state.private && !document.hidden) {
        unreadTaskOutput = { recordId: value.record.id, messageId: freshOutput.id }; conversation.open = true;
        const selection = window.getSelection?.(), focus = document.activeElement, editing = composer.contains(focus) && ["INPUT", "TEXTAREA", "SELECT"].includes(focus?.tagName) || review.contains(focus), reading = wasOutputOpen || selection && (conversation.contains(selection.anchorNode) || conversation.contains(selection.focusNode));
        const card = [...messages.children].find(item => item.dataset.messageId === freshOutput.id);
        if (card && !reading && !editing && lightbox.hidden && state.layout !== "image-only") { card.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); unreadTaskOutput = null; }
      }
      update();
    }
    async function refreshMissingDiscussionTarget(target, recordId) {
      if (!target?.threadId || state.targets.some(item => item.id === target.threadId && item.kind === target.kind)) return;
      const key = `${recordId}:${target.kind}:${target.threadId}`, now = Date.now();
      if (targetRefresh?.key !== key) targetRefresh = { key, attempts: 0, nextAt: 0 };
      if (targetRefresh.attempts >= 4 || now < targetRefresh.nextAt) return;
      const attempt = ++targetRefresh.attempts; targetRefresh.nextAt = now + ([10000, 30000, 60000][attempt - 1] || Infinity);
      try { const snapshot = await call("incubator/targets"); if (recordId !== state.recordId || targetRefresh?.key !== key) return; state.targets = Array.isArray(snapshot.targets) ? snapshot.targets : []; state.targetsError = state.targets.some(item => item.id === target.threadId && item.kind === target.kind) ? "" : attempt < 4 ? "正在同步这轮已送达的真实会话，请稍候；不会重复发送。" : "这轮真实会话的目录尚未同步，请点刷新后继续；已保存的问题和目标保留。"; }
      catch (error) { if (error.cancelled) throw error; if (recordId === state.recordId && targetRefresh?.key === key) state.targetsError = attempt < 4 ? "会话目录暂时无法读取，稍后会重试；不会重复发送。" : "会话目录暂时无法读取，请点刷新后继续；已保存的问题和目标保留。"; }
      update();
    }
    function schedule() { window.clearTimeout(state.timer); state.timer = state.active && !document.hidden ? window.setTimeout(() => void poll(), 2500) : 0; }
    async function poll() {
      if (!state.active || document.hidden || state.polling || state.busy || !state.recordId) { schedule(); return; }
      state.polling = true; const id = state.recordId; let ticket = noticeRevision;
      try {
        const result = await call(`record?id=${encodeURIComponent(id)}`);
        if (id !== state.recordId) return;
        const recovery = pollNotice?.recordId === id && pollNotice.revision === noticeRevision && ticket === noticeRevision ? pollNotice : null;
        if (recovery) { discussionNotice = recovery.discussion; pollNotice = null; }
        applyDetail(result);
        if (recovery && noticeRevision === ticket && !syncDiscussionNotice(detailValue(result))) notice("连接已恢复，请检查任务实际状态；需要继续或重试的任务请明确操作。");
        ticket = noticeRevision;
        await refreshMissingDiscussionTarget(result.record?.discussionTarget, id);
      } catch (error) {
        if (!error.cancelled && id === state.recordId && ticket === noticeRevision && !state.busy && !(status.dataset.error === "true" && !discussionNotice && !pollNotice)) {
          const discussion = discussionNotice || pollNotice?.discussion || null;
          notice(error instanceof TypeError || error.name === "AbortError" ? "暂时连接不到电脑。已保存记录与已接受任务会保留，恢复连接后请检查实际状态；未送达内容可原请求重试。" : `电脑暂时无法提供任务状态：${error.message || "服务错误"}。已保存记录与已接受任务会保留，重新连接后请检查状态或重试。`, true);
          pollNotice = { recordId: id, revision: noticeRevision, discussion };
        }
      } finally { state.polling = false; schedule(); }
    }
    function invalidateHistory() { history.generation += 1; history.loading = false; }
    async function reload() { if (state.voiceFinishing) await state.voiceFinishing.finished; if (!state.active || state.busy || document.hidden) return false; targetRefresh = null; const ticket = ++history.generation; history.loading = true; update(); try { const config = await call("config"); if (ticket !== history.generation) return false; state.config = config; renderConfig(); try { const snapshot = await call("incubator/targets"); if (ticket !== history.generation) return false; state.targets = Array.isArray(snapshot.targets) ? snapshot.targets : []; state.targetsError = ""; } catch (error) { if (error.cancelled) throw error; state.targetsError = "会话列表暂时无法读取，请刷新后选择已有会话。"; } const result = await call("records"); if (ticket !== history.generation) return false; state.records = result.records || []; history.hasMore = Boolean(result.hasMore); history.cursor = state.records.at(-1)?.id || ""; if (!state.recordId && !state.newDraft && !state.drafts.new?.text && !state.pendingCounts.new && state.records[0]) state.recordId = state.records[0].id; renderRecords(); restoreDraft(); await restoreFiles(); if (ticket !== history.generation) return false; if (state.recordId) await poll(); else renderDetail(); return ticket === history.generation && state.active && !state.private; } catch (error) { if (ticket === history.generation && !error.cancelled) notice(error.message || "无法连接电脑，请重试。", true); return false; } finally { if (ticket === history.generation) { history.loading = false; update(); } } }
    function loadActivatedPanel() { const activation = { generation: state.generation, promise: null }; activation.promise = reload().finally(() => { if (activationReload === activation) activationReload = null; }); activationReload = activation; return activation.promise; }
    function renderRecords() { list.replaceChildren(); for (const record of state.records) { const row = button("", () => void chooseRecord(record.id), "workflow-record"); row.append(node("span", record.title || "工作记录", "workflow-record-title")); if (Number.isSafeInteger(record.imageCount) && record.imageCount > 0) row.append(node("span", ` ${record.imageCount} 张图片`, "workflow-record-media")); row.setAttribute("aria-pressed", String(record.id === state.recordId)); list.append(row); } moreRecords.hidden = !history.hasMore; if (history.hasMore) list.append(moreRecords); }
    async function loadMoreRecords() { if (!state.active || state.private || state.busy || history.loading || !history.hasMore || !history.cursor) return; const ticket = history.generation, before = history.cursor; history.loading = true; update(); try { const result = await call(`records?before=${encodeURIComponent(before)}`); if (ticket !== history.generation) return; const records = result.records || [], known = new Set(state.records.map(item => item.id)); for (const record of records) if (!known.has(record.id)) { known.add(record.id); state.records.push(record); } history.cursor = records.at(-1)?.id || before; history.hasMore = Boolean(result.hasMore && records.length && history.cursor !== before); renderRecords(); notice("已加载更多历史记录。"); } catch (error) { if (ticket === history.generation && !error.cancelled) notice(`历史记录未能加载：${error.message || "连接中断"}。已显示的记录仍保留，请重试。`, true); } finally { if (ticket === history.generation) { history.loading = false; update(); } } }
    async function chooseRecord(id) { if (state.task || state.busy || state.recording || state.voiceStarting || state.voiceFinishing || !saveDraft()) return false; beginNoticeOperation(); invalidateHistory(); state.recordId = id; state.newDraft = false; state.detail = null; restoreRecordView(); state.selectedText = state.selectedMessageId = ""; state.review = null; restoreDraft(); save(); renderRecords(); renderDetail(); await restoreFiles(); await poll(); return true; }
    async function operation(path, payload) { const pending = state.outbox.find(item => { const { requestId, ...old } = item.payload; return item.path === path && JSON.stringify(old) === JSON.stringify(payload); }); if (pending) return deliver(pending); const item = { id: payload.requestId || uuid(), path, payload: { ...payload }, createdAt: Date.now(), ...(path === "app-work/end" ? { ownerRecordId: state.recordId } : {}) }; item.payload.requestId = item.id; state.outbox.push(item); const durable = save(); renderOutbox(); if (!durable && (["app-work", "task-record", "app-work/end"].includes(path) || payload.sourceTask)) throw new Error("请求与草稿尚未可靠保存，未发送。请保持此页打开并恢复存储后原请求重试。"); return deliver(item); }
    const rejectedWorkCodes = new Set(["revision_conflict", "permission_changed", "work_not_authorized", "work_catalog_stale", "task_source_mismatch", "idea_context_changed", "idea_context_too_long", "work_images_too_large", "dispatch_in_progress"]);
    function rejectedWork(item) { return item.path === "app-work" && item.rejected?.queueAccepted === false && rejectedWorkCodes.has(item.rejected.code); }
    async function deliver(item) { if ((["app-work", "task-record", "app-work/end"].includes(item.path) || item.payload.sourceTask) && !save()) throw new Error("请求尚未可靠保存，未发送。请保持此页打开，恢复存储后再试。"); try { const result = await call(item.path, item.payload); state.outbox = state.outbox.filter(entry => entry.id !== item.id); save(); renderOutbox(); return result; } catch (error) { if (!error.cancelled) { item.error = error.message || "连接中断"; if (item.path === "app-work" && error.queueAccepted === false && rejectedWorkCodes.has(error.code) && error.status !== 401) item.rejected = { queueAccepted: false, code: error.code }; save(); renderOutbox(); notice(rejectedWork(item) ? "电脑明确未接受这次 Work。草稿和图片保留，可取消这个未接受请求后重新审核。" : "未确认送达。草稿和请求编号已保留，重试不会重复派工。", true); } throw error; } }
    async function ensureRecord() { if (state.recordId) return state.recordId; const pending = state.outbox.find(item => item.path === "create" && !item.payload.recordId); const result = pending ? await deliver(pending) : await operation("create", { projectId: project.value || state.config?.projects?.[0]?.id || "", title: draft.value.trim().slice(0, 70) || "图片工作记录" });
      await acceptCreated(result); return state.recordId;
    }
    async function acceptCreated(result) { invalidateHistory(); const oldKey = assetKey(""); state.recordId = result.record.id; state.newDraft = false; state.drafts[state.recordId] = state.drafts.new || { text: draft.value }; delete state.drafts.new; if (state.discussionTargets.new) { state.discussionTargets[state.recordId] = state.discussionTargets.new; delete state.discussionTargets.new; } if (state.discussionImages.new !== undefined) { state.discussionImages[state.recordId] = state.discussionImages.new; delete state.discussionImages.new; } state.pendingCounts[state.recordId] = state.pending.length; delete state.pendingCounts.new; state.records = [result.record, ...state.records.filter(record => record.id !== result.record.id)]; renderRecords(); save(); try { await assets.put({ id: assetKey(), files: state.pending.map(item => ({ id: item.id, file: item.file })) }); await assets.remove(oldKey); } catch { notice("记录已保存，图片草稿暂时无法保存，请保持此页打开。", true); } applyDetail(result); }
    async function newRecord() { if (state.task || state.busy || state.recording || state.voiceStarting || state.voiceFinishing || !saveDraft()) return false; beginNoticeOperation(); invalidateHistory(); state.recordId = ""; state.newDraft = true; state.detail = null; state.primaryId = state.lastServerPrimary = ""; state.selectedText = state.selectedMessageId = ""; state.selectedAttachments = []; restoreDraft(); await restoreFiles(); renderDetail(); save(); return true; }
    async function uploadPending(purpose = "images", voiceTicket = state.voiceEpoch || 0) { if (purpose === "transcribe") requireVoiceForeground(voiceTicket); const matches = item => purpose === "transcribe" ? /^audio\//.test(item.file.type) : /^image\//.test(item.file.type); const oldUpload = state.outbox.find(item => item.path === "upload" && item.payload.recordId === state.recordId && (item.payload.purpose || "images") === purpose); if (!state.pending.some(matches) && !oldUpload) return []; await ensureRecord(); if (purpose === "transcribe") requireVoiceForeground(voiceTicket); const existing = state.outbox.find(item => item.path === "upload" && item.payload.recordId === state.recordId && (item.payload.purpose || "images") === purpose), files = existing ? state.pending.filter(item => existing.payload.fileIds.includes(item.id)) : state.pending.filter(matches); if (existing && files.length !== existing.payload.fileIds.length) throw new Error("原请求的文件尚未读取，不能生成新请求。请恢复图片草稿后重试。"); const ids = files.map(item => item.id), entry = existing || { id: uuid(), path: "upload", payload: { recordId: state.recordId, fileIds: ids, purpose }, createdAt: Date.now() }; if (!existing) { state.outbox.push(entry); save(); }
      const data = new FormData(); data.append("requestId", entry.id); data.append("recordId", state.recordId); for (const item of files) data.append("files", item.file, item.file.name || "image.png");
      try { const result = await call("upload", data); const attached = (result.attachments || []).filter(item => !result.uploadedAttachmentIds || result.uploadedAttachmentIds.includes(item.id)); state.outbox = state.outbox.filter(item => item.id !== entry.id); state.pending = state.pending.filter(item => !ids.includes(item.id)); releasePreviews(); state.pending.forEach(item => { item.preview = /^image\//.test(item.file.type) ? URL.createObjectURL(item.file) : ""; }); state.previews = state.pending.map(item => item.preview).filter(Boolean); await persistFiles(); renderPending(); save(); renderOutbox(); if (result.messages || result.jobs) applyDetail(result); else if (state.detail) { state.detail.attachments.push(...attached.filter(item => !state.detail.attachments.some(old => old.id === item.id))); renderDetail(); } if (purpose === "transcribe") requireVoiceForeground(voiceTicket); const remaining = state.pending.some(matches) ? await uploadPending(purpose, voiceTicket) : []; const all = [...attached, ...remaining]; if (purpose !== "transcribe") state.selectedAttachments = all.filter(item => /^image\//.test(item.mimeType || item.mime || item.type || "")).map(item => item.id); return all; } catch (error) { if (!error.cancelled && state.outbox.some(item => item.id === entry.id)) { entry.error = error.message; save(); renderOutbox(); notice("图片尚未确认上传，原文件和请求编号已保存。", true); } throw error; }
    }
    async function savePictures() { if (state.busy || state.recording || !state.pending.some(item => /^image\//.test(item.file.type))) return; beginNoticeOperation(); state.busy = true; update(); try { await uploadPending(); notice("图片已保存到记录，可直接在手机查看。未开始讨论或执行任务。"); } catch (error) { if (!error.cancelled) notice(error.message || "图片未确认送达，请重试。", true); } finally { state.busy = false; update(); schedule(); } }
    function context(extra = {}, preserveImages = false) { const value = { attachmentIds: state.selectedAttachments.length ? [...state.selectedAttachments] : state.primaryId ? [state.primaryId] : [] }; for (const name of ["sourceMessageId", "selectedText", "optionId", "attachmentIds", "referenceIds"]) if (extra[name] !== undefined && extra[name] !== "") value[name] = extra[name]; value.attachmentIds = [...new Set(value.attachmentIds)]; if (!preserveImages) value.attachmentIds = value.attachmentIds.slice(-(state.config?.limits?.maxFiles || 4)); return value; }
    function getWorkSource() {
      if (state.private || state.busy || state.recording || state.voiceStarting || state.voiceFinishing || state.pending.length || state.outbox.length || state.loadingAssets || fileWrites || fileReadFailed || workSourceComposing || state.detail?.record.id !== state.recordId || !state.detail?.revision) return null;
      const attachmentIds = context({}, true).attachmentIds;
      if (attachmentIds.some(id => !state.detail.attachments.some(item => item.id === id && /^image\//.test(item.mimeType)))) return null;
      return { recordId: state.recordId, expectedRevision: Number(state.detail.revision), text: draft.value || state.task?.body || "", attachmentIds: [...attachmentIds] };
    }
    function discussionTarget() { const target = state.discussionTargets[draftKey()] || state.detail?.record.discussionTarget || state.config?.appDiscussion?.defaultTarget || { kind: "codex", mode: "new", threadId: "", name: "Console 图片讨论" }; return { kind: target.kind === "chatgpt" ? "chatgpt" : "codex", mode: target.mode === "existing" ? "existing" : "new", threadId: target.threadId || "", name: typeof target.name === "string" ? target.name : "Console 图片讨论" }; }
    function discussionContext() { return context({ attachmentIds: state.discussionImages[draftKey()] === false ? [] : context().attachmentIds }); }
    function discussionHasImages() { return state.discussionImages[draftKey()] !== false && (discussionContext().attachmentIds.length > 0 || state.pending.some(item => /^image\//.test(item.file.type))); }
    function openDiscussion() { return state.detail?.jobs?.find(job => job.appDispatch && ["pending", "claimed", "waiting", "needs_review"].includes(job.appDispatch.status)); }
    function discussionIssue() {
      if (state.task && taskIssue()) return taskIssue();
      if (!state.task && state.discussionChannel === "model") return state.config?.models?.ready ? "" : "可选模型服务尚未配置；可切回已登录的 App 讨论。";
      if (state.config?.appDiscussion?.enabled === false) return "App 讨论入口暂时不可用，内容仍保留在草稿。";
      if (openDiscussion()) return openDiscussion().appDispatch.status === "needs_review" ? "上次讨论的送达情况需要核对，暂不重复发送。" : "上次讨论正在处理，回复回来后可以继续。";
      if (state.outbox.some(item => item.path === "discuss" && item.payload.recordId === state.recordId && item.payload.appTarget)) return "上一轮讨论尚未确认送达，请先原请求重试。";
      const target = discussionTarget(), known = target.threadId && state.targets.find(item => item.id === target.threadId && item.kind === target.kind);
      if (discussionHasImages() && target.kind === "chatgpt") return "ChatGPT 当前只能接收文字。请取消“带上当前图片”再发送。";
      if (target.mode === "new") return !target.name.trim() ? "请填写新聊天名称。" : "";
      if (!target.threadId || !known) return state.targetsError || "请在讨论对象中选择已有会话。";
      if (discussionHasImages() && target.kind === "chatgpt") return "ChatGPT 当前只能接收文字。请改选本机 Codex，或取消“带上当前图片”再发送。";
      if (discussionHasImages() && known.hostId !== "local") return "当前图片只能交给本机 Codex 会话；请选择本机目标。";
      return "";
    }
    // Target refreshes replace the array. Typing and polling only need to sync the selection.
    const threadLists = new WeakMap();
    function renderThreadOptions(control, target) {
      let list = threadLists.get(control);
      if (!list || list.source !== state.targets || list.kind !== target.kind) {
        const items = [{ id: "", name: "选择已有会话" }];
        for (const item of state.targets) {
          if (item.kind !== target.kind || item.kind === "codex" && item.hostId !== "local") continue;
          items.push({ id: item.id, name: item.name || item.title || item.id });
        }
        list = { source: state.targets, kind: target.kind, items, ids: new Set(items.map(item => item.id)) };
        threadLists.set(control, list);
      }
      // A saved discussion may reference a thread still syncing. Plan review must require a listed target.
      const id = target.threadId || "", listed = list.ids.has(id);
      const missing = control === discussionThread && !listed ? id : "";
      const label = missing ? `${target.name}（待核对）` : "";
      const value = listed ? id : missing;
      if (list.missing !== missing || list.label !== label) {
        setOptions(control, missing ? [...list.items, { id: missing, name: label }] : list.items, value);
        list.missing = missing;
        list.label = label;
      } else if (control.value !== value) control.value = value;
    }
    function renderDiscussion() {
      const target = discussionTarget(), app = Boolean(state.task) || state.discussionChannel !== "model", mode = `${target.kind}:${target.mode}`, known = target.threadId && state.targets.find(item => item.id === target.threadId && item.kind === target.kind);
      discussionChannel.parentElement.hidden = Boolean(state.task); discussionChannel.value = state.task ? "app" : state.discussionChannel; discussionMode.value = mode; discussionName.value = target.name; discussionImages.checked = state.discussionImages[draftKey()] !== false;
      renderThreadOptions(discussionThread, target);
      discussionMode.parentElement.hidden = !app; discussionThread.parentElement.hidden = !app || target.mode !== "existing"; discussionName.parentElement.hidden = !app || target.mode !== "new";
      discussionSummary.textContent = app ? `讨论到 ${target.kind === "chatgpt" ? "ChatGPT" : "Codex"} · ${target.mode === "new" ? `新聊天：${target.name}` : known?.name || known?.title || target.name}${!discussionImages.checked ? " · 仅文字" : ""}` : "讨论到模型服务（可选）";
      discussionHelp.textContent = app ? "只分析与讨论，回答回到当前记录；电脑操作需另行确认派工。" : "使用已配置的模型服务；不会自动切换服务或执行项目操作。";
      discussionWarning.textContent = discussionIssue(); discussionWarning.hidden = !discussionWarning.textContent; transcriptionSource.disabled = state.busy || state.loadingAssets || state.voiceFinishing || state.private || !state.active || state.recording || state.voiceStarting;
    }
    async function sendDiscussion() { if (state.busy || state.private || !state.active || document.hidden || state.recording || state.voiceStarting || state.voiceFinishing || discussionIssue() || (!draft.value.trim() && !state.task?.body?.trim() && !discussionHasImages())) return; const channel = state.task ? "app" : state.discussionChannel, sourceTask = taskSource(), appTarget = discussionTarget(), frozenContext = discussionContext(), withImages = state.discussionImages[draftKey()] !== false, originalDraft = draft.value, originalRevision = draftRevision; beginNoticeOperation(); state.busy = true; update(); const text = originalDraft.trim() ? originalDraft : state.task?.body?.trim() ? state.task.body : "请评价当前图片，并提出可讨论的改进方案。"; try { await ensureRecord(); const uploaded = withImages ? await uploadPending() : [], attachmentIds = [...new Set([...frozenContext.attachmentIds, ...uploaded.filter(item => /^image\//.test(item.mimeType || item.mime || item.type || "")).map(item => item.id)])].slice(-(state.config?.limits?.maxFiles || 4)); if (sourceTask && taskIssue(sourceTask)) throw new Error(taskIssue(sourceTask)); const result = await operation("discuss", { recordId: state.recordId, projectId: project.value || state.detail?.record.projectId, text, context: { ...frozenContext, attachmentIds }, ...(sourceTask ? { sourceTask } : {}), ...(channel === "app" ? { appTarget } : {}) }); if (channel === "app" && result.job?.appDispatch) state.discussionReceipts[draftKey()] = { jobId: result.job.id, target: appTarget }; if (draftRevision === originalRevision && draft.value === originalDraft) draft.value = ""; const beforeSave = noticeRevision; saveDraft(); if (noticeRevision === beforeSave) { if (channel === "app") trackDiscussionNotice(result); else notice("已交给模型服务讨论。讨论不会执行项目操作。"); } await readAccepted(result); } catch (error) { if (!error.cancelled) notice(error.message || "未送达，请重试。", true); } finally { state.busy = false; update(); schedule(); } }
    async function readAccepted(result) { if (result.job) { if (!state.detail) state.detail = { record: result.record, messages: [], attachments: [], jobs: [] }; state.detail.jobs = [result.job, ...state.detail.jobs.filter(job => job.id !== result.job.id)]; renderDetail(); } else applyDetail(result); if (state.recordId && state.active) { const detail = await call(`record?id=${encodeURIComponent(state.recordId)}`); applyDetail(detail); } }
    function prepareDispatch(text, extra = {}) { if (state.task && !extra.action) return prepareNativeWork(text, extra); if (state.busy || state.private || !text.trim()) return; beginNoticeOperation(); state.review = { text, context: context(extra), projectId: extra.projectId || state.detail?.record.projectId || project.value, action: extra.action || "app_plan", commandId: extra.commandId || "", paths: "", appTarget: { ...discussionTarget() }, planImages: state.discussionImages[draftKey()] !== false }; reviewText.value = text; fillReview(); saveDraft(); update(); review.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }
    function exactFields(value, fields) { return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === fields.length && fields.every(name => Object.hasOwn(value, name))); }
    function validIdeaContext(value, source) {
      return exactFields(value, ["ideaId", "revision", "bodySha256", "keyPoints", "savedExecutionDraft"]) && value.ideaId === source?.ideaId && value.revision === source?.revision && /^[a-f0-9]{64}$/.test(value.bodySha256 || "") && Array.isArray(value.keyPoints) && value.keyPoints.length <= 100 && new Set(value.keyPoints.map(point => point?.id)).size === value.keyPoints.length && value.keyPoints.every(point => exactFields(point, ["id", "text", "kind"]) && typeof point.id === "string" && point.id && typeof point.text === "string" && point.text.trim() && textLength(point.text) <= 20000 && ["suggestion", "decision"].includes(point.kind)) && exactFields(value.savedExecutionDraft, ["text", "sha256"]) && typeof value.savedExecutionDraft.text === "string" && textLength(value.savedExecutionDraft.text) <= 20000 && /^[a-f0-9]{64}$/.test(value.savedExecutionDraft.sha256 || "");
    }
    function readingWorkContext(value) { return value?.ideaContextStatus === "loading" && value.reviewReadId === workReadBusy && workReadBusy === workReviewRead && workReadBusy > 0; }
    async function prepareNativeWork(text, extra = {}) {
      if (!state.task || state.busy || state.loadingAssets || state.private || !state.active || document.hidden || state.recording || state.voiceStarting || state.voiceFinishing || !text?.trim() || taskIssue()) return false;
      beginNoticeOperation(); const readId = ++workReviewRead, generation = state.generation, previous = state.review?.nativeWork && state.review.recordId === state.recordId ? state.review : null; workReadBusy = readId; state.task.mode = "work"; const frozen = { nativeWork: true, recordId: state.recordId, text, context: context(extra, true), projectId: state.detail.record.projectId, computerId: state.config?.computer?.id, sourceTask: taskSource(), taskBody: state.task.body, bindingId: previous?.bindingId || "", workspaceAuthorizationSha256: previous?.workspaceAuthorizationSha256 || "", workTarget: previous?.workTarget || { mode: "new", name: state.task.title || "Console Work" }, updateTaskBody: false, reviewReadId: readId, ideaContextStatus: "loading" }; state.review = frozen; reviewText.value = text; fillReview(); const durable = saveDraft(); update(); review.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      const ownsReview = () => readId === workReviewRead && generation === state.generation && state.active && !state.private && state.review?.nativeWork && state.review.reviewReadId === readId && state.recordId === frozen.recordId && state.task?.ideaId === frozen.sourceTask.ideaId && state.task.revision === frozen.sourceTask.revision && state.task.body === frozen.taskBody && state.detail?.record.projectId === frozen.projectId && state.config?.computer?.id === frozen.computerId;
      try {
        if (!durable) throw new Error("执行稿尚未可靠保存，未读取审核来源。请保持此页打开后重试审核。");
        const query = new URLSearchParams({ recordId: frozen.recordId, ideaId: frozen.sourceTask.ideaId, revision: String(frozen.sourceTask.revision) }), result = await call(`app-work-review?${query}`);
        if (!ownsReview()) return false;
        if (!exactFields(result, ["recordId", "sourceTask", "ideaContext", "ideaContextSha256"]) || result.recordId !== frozen.recordId || !exactFields(result.sourceTask, ["ideaId", "revision", "title", "body"]) || result.sourceTask.ideaId !== frozen.sourceTask.ideaId || result.sourceTask.revision !== frozen.sourceTask.revision || typeof result.sourceTask.title !== "string" || result.sourceTask.body !== frozen.taskBody || state.detail?.sourceTask?.body !== frozen.taskBody || !validIdeaContext(result.ideaContext, frozen.sourceTask) || !/^[a-f0-9]{64}$/.test(result.ideaContextSha256 || "")) throw new Error("Work 来源与本次任务版本不一致，未确认修改。执行稿保留，请重新打开原想法审核。");
        state.review = { ...state.review, ideaContextStatus: "ready", ideaContext: JSON.parse(JSON.stringify(result.ideaContext)), ideaContextSha256: result.ideaContextSha256 }; saveDraft(); update(); return true;
      } catch (error) { if (!ownsReview()) return false; state.review = { ...state.review, ideaContextStatus: "failed", ideaContextError: error.message || "Work 来源暂时无法核对，请重试审核；执行稿保留。" }; saveDraft(); update(); if (!error.cancelled) notice(state.review.ideaContextError, true); return false; } finally { if (workReadBusy === readId) workReadBusy = 0; if (ownsReview()) update(); }
    }
    function workBindingValue(id = state.review?.bindingId) { return state.config?.appWork?.bindings?.find(value => value.id === id); }
    function nativeWorkImagesIssue(ids, pending = state.pending) {
      const unique = [...new Set(ids)], files = pending.filter(item => /^image\//.test(item.file.type));
      if (unique.length + files.length > (state.config?.limits?.maxFiles || 4)) return "本轮已选原图与待上传图片合计最多 4 张。请调整选图后再确认，原图、文件与执行稿均保留。";
      let total = files.reduce((sum, item) => sum + item.file.size, 0);
      for (const id of unique) { const asset = state.detail?.attachments.find(item => item.id === id); if (!asset || !Number.isSafeInteger(asset.size) || asset.size <= 0) return "所选原图的实际大小暂时无法核对，请重新读取原记录；图片与执行稿保留。"; total += asset.size; }
      return total > 24 * 1024 ** 2 ? "本轮已选原图与待上传图片总大小超过 24 MB。请调整选图后再确认，原图、文件与执行稿均保留。" : "";
    }
    function nativeWorkIssue() {
      const current = state.review; if (!current?.nativeWork) return "";
      if (!state.task || !current.sourceTask?.ideaId || !Number.isInteger(current.sourceTask.revision) || current.recordId !== state.recordId || current.projectId !== state.detail?.record.projectId || current.computerId !== state.config?.computer?.id || taskIssue(current.sourceTask)) return "任务或电脑已变化，请重新打开原任务审核。";
      if (readingWorkContext(current)) return "正在核对本版长期要点与已保存执行稿，完成后才能确认 Work。";
      if (current.ideaContextStatus !== "ready" || !validIdeaContext(current.ideaContext, current.sourceTask) || !/^[a-f0-9]{64}$/.test(current.ideaContextSha256 || "")) return current.ideaContextError || "此审核尚未核对长期要点与执行稿来源，请重新审核；执行文字保留。";
      if (current.taskBody !== state.task.body || current.taskBody !== state.detail?.sourceTask?.body) return "本版任务底稿已经变化，请重新打开原想法审核。";
      if (!state.config?.appWork?.bindings?.length) return "电脑尚未配置允许 Work 的工作区。请在电脑端选择并授权工作区；Chat 可继续使用。";
      const binding = workBindingValue(); if (!binding) return "请选择本次 Work 的电脑工作区。";
      if (binding.available !== true || binding.allowAppWork !== true || binding.hostId !== "local" || !binding.workspaceProjectId || !binding.workspaceRoot || !binding.allowedRoot) return binding.unavailableReason || "此工作区尚未授权本机 Codex 修改。";
      if (!/^[a-f0-9]{64}$/.test(current.workspaceAuthorizationSha256 || "") || binding.executionAuthorizationSha256 !== current.workspaceAuthorizationSha256) return "工作区授权已经变化，请重新选择并审核。";
      if (openDiscussion() || state.outbox.some(item => ["discuss", "app-work"].includes(item.path) && item.payload.recordId === state.recordId)) return "原任务还有未完成或未确认送达的 App 请求，请先核对。";
      const target = current.workTarget; if (target?.mode === "new") { if (!target.name?.trim()) return "请填写新的工作聊天名称。"; }
      else if (target?.mode !== "existing" || !binding.matchingThreads?.some(item => item.id === target.threadId)) return "请选择已核验属于此工作区的聊天。";
      const source = current.context.sourceMessageId; if (source && (!state.detail || state.detail.messages.filter(message => message.id === source).length !== 1 || current.context.selectedText && !(state.detail.messages.find(message => message.id === source).text || "").includes(current.context.selectedText))) return "原输出或选中文字已变化，请重新选择后审核。";
      if (current.context.attachmentIds.some(id => !state.detail.attachments.some(asset => asset.id === id && /^image\//.test(asset.mimeType || asset.mime || asset.type || "")))) return "原图片已变化，请重新选择后审核。";
      const imagesIssue = nativeWorkImagesIssue(current.context.attachmentIds); if (imagesIssue) return imagesIssue;
      return "";
    }
    function renderNativeWorkReview() {
      const current = state.review; workReview.hidden = !current?.nativeWork; if (!current?.nativeWork) { workSourceBody.textContent = workContextStatus.textContent = workSavedDraftText.textContent = ""; workPoints.replaceChildren(); workAuthorization.replaceChildren(); workBinding.replaceChildren(); workThread.replaceChildren(); workName.value = ""; workUpdateBody.checked = false; return; }
      const bindings = state.config?.appWork?.bindings || [], binding = workBindingValue(); setOptions(workBinding, [{ id: "", name: "选择电脑工作区" }, ...bindings], current.bindingId); workMode.value = current.workTarget?.mode || "new"; workName.value = current.workTarget?.name || ""; setOptions(workThread, [{ id: "", name: "选择工作区已有聊天" }, ...(binding?.matchingThreads || []).map(item => ({ id: item.id, name: item.title }))], current.workTarget?.threadId); workThread.parentElement.hidden = workMode.value !== "existing"; workName.parentElement.hidden = workMode.value !== "new"; workUpdateBody.checked = current.updateTaskBody === true;
      workSourceBody.textContent = current.taskBody || "这一版任务没有正文，仅参考所选图片。"; const fields = [["任务底稿", `${state.task?.title || "原任务"} · 第 ${current.sourceTask?.revision ?? "待核对"} 版`], ["电脑工作区", binding?.name || "待选择"], ["工作目录", binding?.workspaceRoot || "待选择"], ["允许修改的目录", binding?.allowedRoot || "待选择"], ["原图片", current.context.attachmentIds.map(id => state.detail?.attachments.find(asset => asset.id === id)?.name || id).join("\n") || "未选择图片"], ["输出位置", "原任务的 Output / 历史"]]; workAuthorization.replaceChildren(); for (const [name, value] of fields) workAuthorization.append(node("dt", name), node("dd", value));
      const loaded = current.ideaContextStatus === "ready" && validIdeaContext(current.ideaContext, current.sourceTask), reading = readingWorkContext(current); workPoints.replaceChildren(); workSavedDraft.hidden = !loaded; workReadAgain.hidden = loaded || reading; workReadAgain.disabled = state.busy || state.private || !state.active || state.loadingAssets || state.recording || state.voiceStarting || state.voiceFinishing; workContextStatus.textContent = loaded ? `已核对第 ${current.sourceTask.revision} 版的当前长期要点与已保存执行稿。上方可修改内容是本轮最终执行要求，可以与来源稿不同。` : reading ? "正在读取本版来源，暂不能确认修改。" : "来源尚未核对；重新审核会保留执行文字。";
      if (loaded) { for (const point of current.ideaContext.keyPoints) workPoints.append(node("li", `${point.kind === "decision" ? "已确认决定" : "建议"}：${point.text}`)); if (!current.ideaContext.keyPoints.length) workPoints.append(node("li", "本版没有长期要点。")); workSavedDraftText.textContent = current.ideaContext.savedExecutionDraft.text || "本版尚未保存执行稿。"; } else workSavedDraftText.textContent = "";
    }
    function proposalReference(value) { return { sourceMessageId: value.sourceMessageId, blockIndex: value.blockIndex, codeSha256: value.codeSha256, executionAuthorizationSha256: value.executionAuthorizationSha256 }; }
    function checkedProposal(value, messageId) {
      const authorization = value?.executionAuthorization;
      if (!value || value.sourceMessageId !== messageId || !Number.isInteger(value.blockIndex) || value.blockIndex < 0 || !["python", "powershell"].includes(value.language) || typeof value.code !== "string" || !value.code.trim() || !/^[a-f0-9]{64}$/.test(value.codeSha256 || "") || !/^[a-f0-9]{64}$/.test(value.executionAuthorizationSha256 || "") || !Array.isArray(value.attachmentIds) || value.attachmentIds.length > 4 || value.attachmentIds.some(id => typeof id !== "string" || !id) || new Set(value.attachmentIds).size !== value.attachmentIds.length || typeof value.projectId !== "string" || !value.projectId || !authorization || authorization.projectId !== value.projectId || authorization.language !== value.language || typeof authorization.projectName !== "string" || typeof authorization.root !== "string" || !Array.isArray(authorization.runner) || authorization.runner.some(part => typeof part !== "string" || !part) || !Number.isInteger(authorization.timeout) || authorization.timeout < 0 || value.executable === true && authorization.timeout === 0) return null;
      return { ...proposalReference(value), language: value.language, code: value.code, attachmentIds: [...value.attachmentIds], projectId: value.projectId, executionAuthorization: { projectId: authorization.projectId, projectName: authorization.projectName, root: authorization.root, language: authorization.language, runner: [...authorization.runner], timeout: authorization.timeout, allowGeneratedScripts: authorization.allowGeneratedScripts === true, capabilityGranted: authorization.capabilityGranted === true }, executable: value.executable === true && authorization.allowGeneratedScripts === true && authorization.capabilityGranted === true && Boolean(authorization.root) && authorization.runner.length > 0, unavailableReason: typeof value.unavailableReason === "string" ? value.unavailableReason : "" };
    }
    function findProposal(reference) {
      if (!reference || state.detail?.record.id !== state.recordId) return null;
      const source = state.detail.messages.filter(message => message.id === reference.sourceMessageId && message.role === "assistant"); if (source.length !== 1) return null;
      const proposals = (source[0].scriptProposals || []).map(value => checkedProposal(value, source[0].id)).filter(value => value && value.blockIndex === reference.blockIndex);
      return proposals.length === 1 && JSON.stringify(proposalReference(proposals[0])) === JSON.stringify(proposalReference(reference)) ? proposals[0] : null;
    }
    function currentReviewProposal() {
      const current = state.review; if (!current?.scriptProposal || current.recordId !== state.recordId || current.computerId !== state.config?.computer?.id) return null;
      const proposal = findProposal(current.scriptProposal); return proposal && JSON.stringify(proposal) === JSON.stringify(current.scriptPreview) ? proposal : null;
    }
    function scriptReviewIssue() { if (!state.review?.scriptProposal) return ""; if (state.review.invalidReason) return state.review.invalidReason; const proposal = currentReviewProposal(); return !proposal ? "正在核对原回答与执行配置；来源不一致时不能确认。" : !proposal.executable ? proposal.unavailableReason || "这个项目尚未授权运行此脚本。请在电脑端检查项目配置。" : ""; }
    function prepareScript(reference) {
      if (state.busy || state.loadingAssets || state.private || !state.active || document.hidden || state.recording || state.voiceStarting || state.voiceFinishing) return;
      const proposal = findProposal(reference); if (!proposal) { notice("这个提案已变化，请刷新对应回复后重新审核。", true); return; }
      beginNoticeOperation(); state.review = { text: `执行所选 ${proposal.language === "python" ? "Python" : "PowerShell"} 脚本提案 ${proposal.blockIndex + 1}，将说明与成果回到当前记录。`, recordId: state.recordId, computerId: state.config?.computer?.id, projectId: proposal.projectId, action: "generated_script", scriptProposal: proposalReference(proposal), scriptPreview: proposal, context: { sourceMessageId: proposal.sourceMessageId, attachmentIds: [...proposal.attachmentIds] } }; reviewText.value = state.review.text; scriptCode.open = false; fillReview(); saveDraft(); update(); review.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
    const actionNames = { capture_screen: "截取电脑画面", command: "运行已授权命令", result_import: "导入项目图片" };
    function actionReference(value) { return { sourceMessageId: value.sourceMessageId, blockIndex: value.blockIndex, actionSha256: value.actionSha256, executionAuthorizationSha256: value.executionAuthorizationSha256 }; }
    function checkedActionProposal(value, messageId) {
      const authorization = value?.executionAuthorization, paths = value?.args?.paths;
      if (!value || value.sourceMessageId !== messageId || !Number.isInteger(value.blockIndex) || value.blockIndex < 0 || value.version !== 1 || typeof value.label !== "string" || !value.label.trim() || typeof value.instruction !== "string" || !value.instruction.trim() || !actionNames[value.action] || !/^[a-f0-9]{64}$/.test(value.actionSha256 || "") || !/^[a-f0-9]{64}$/.test(value.executionAuthorizationSha256 || "") || !Array.isArray(value.attachmentIds) || value.attachmentIds.length > 4 || value.attachmentIds.some(id => typeof id !== "string" || !id) || new Set(value.attachmentIds).size !== value.attachmentIds.length || typeof value.projectId !== "string" || !value.projectId || !authorization || authorization.projectId !== value.projectId || authorization.action !== value.action || typeof authorization.projectName !== "string" || typeof authorization.root !== "string" || typeof authorization.commandId !== "string" || !Array.isArray(authorization.argv) || authorization.argv.some(part => typeof part !== "string" || !part) || !Number.isInteger(authorization.timeout) || authorization.timeout < 0) return null;
      if (value.action === "command" ? typeof value.commandId !== "string" || !value.commandId || value.commandId !== authorization.commandId || value.args !== undefined : value.commandId !== undefined || authorization.commandId || authorization.argv.length || authorization.timeout !== 0) return null;
      if (value.action === "result_import" ? !value.args || Object.keys(value.args).some(key => key !== "paths") || !validPaths(paths) : value.args !== undefined) return null;
      return { ...actionReference(value), version: 1, label: value.label, instruction: value.instruction, action: value.action, ...(value.action === "command" ? { commandId: value.commandId } : {}), ...(paths ? { args: { paths: [...paths] } } : {}), attachmentIds: [...value.attachmentIds], projectId: value.projectId, executionAuthorization: { projectId: authorization.projectId, projectName: authorization.projectName, root: authorization.root, action: authorization.action, capabilityGranted: authorization.capabilityGranted === true, commandId: authorization.commandId, argv: [...authorization.argv], timeout: authorization.timeout }, executable: value.executable === true && authorization.capabilityGranted === true && Boolean(authorization.root) && (value.action !== "command" || authorization.argv.length > 0 && authorization.timeout > 0), unavailableReason: typeof value.unavailableReason === "string" ? value.unavailableReason : "" };
    }
    function findActionProposal(reference) {
      if (!reference || state.detail?.record.id !== state.recordId) return null;
      const source = state.detail.messages.filter(message => message.id === reference.sourceMessageId && message.role === "assistant"); if (source.length !== 1) return null;
      const proposals = (source[0].actionProposals || []).map(value => checkedActionProposal(value, source[0].id)).filter(value => value && value.blockIndex === reference.blockIndex);
      return proposals.length === 1 && JSON.stringify(actionReference(proposals[0])) === JSON.stringify(actionReference(reference)) ? proposals[0] : null;
    }
    function currentActionProposal() { const current = state.review; if (!current?.actionProposal || current.recordId !== state.recordId || current.computerId !== state.config?.computer?.id) return null; const proposal = findActionProposal(current.actionProposal); return proposal && JSON.stringify(proposal) === JSON.stringify(current.actionPreview) ? proposal : null; }
    function actionReviewIssue() { if (!state.review?.actionProposal) return ""; if (state.review.invalidReason) return state.review.invalidReason; const proposal = currentActionProposal(); return !proposal ? "正在核对原方案与执行配置；来源不一致时不能确认。" : !proposal.executable ? proposal.unavailableReason || "这个项目尚未授权运行此操作。请在电脑端检查项目配置。" : ""; }
    function prepareAction(reference) {
      if (state.busy || state.loadingAssets || state.private || !state.active || document.hidden || state.recording || state.voiceStarting || state.voiceFinishing) return;
      const proposal = findActionProposal(reference); if (!proposal) { notice("这个方案已变化，请刷新对应回复后重新审核。", true); return; }
      beginNoticeOperation(); state.review = { text: proposal.instruction, recordId: state.recordId, computerId: state.config?.computer?.id, projectId: proposal.projectId, actionProposal: actionReference(proposal), actionPreview: proposal, context: { sourceMessageId: proposal.sourceMessageId, attachmentIds: [...proposal.attachmentIds] } }; reviewText.value = state.review.text; fillReview(); saveDraft(); update(); review.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }
    function renderActionReview() {
      const proposal = state.review?.actionPreview; actionReview.hidden = !state.review?.actionProposal;
      if (!proposal || !state.review?.actionProposal) { actionOrigin.textContent = actionInstruction.textContent = actionIssue.textContent = ""; actionAuthorization.replaceChildren(); return; }
      actionOrigin.textContent = `来源：本记录的 App 回复 · 方案 ${proposal.blockIndex + 1} · ${proposal.label}。只执行这一个方案。`; actionInstruction.textContent = proposal.instruction;
      const authorization = proposal.executionAuthorization, assets = proposal.attachmentIds.map(id => state.detail?.attachments.find(asset => asset.id === id)?.name || id), fields = [["原讨论项目", authorization.projectName || proposal.projectId], ["项目目录", authorization.root || "未配置"], ["操作", actionNames[proposal.action]], ["原讨论图片", assets.length ? assets.join("\n") : "这一轮讨论没有图片"]];
      if (proposal.action === "command") fields.push(["已授权命令", proposal.commandId], ["运行程序", authorization.argv.length ? authorization.argv.join("\n") : "未配置"], ["最长运行时间", authorization.timeout ? `${authorization.timeout} 秒` : "未配置"]);
      if (proposal.action === "result_import") fields.push(["项目内图片路径", proposal.args.paths.join("\n")]);
      actionAuthorization.replaceChildren(); for (const [name, value] of fields) actionAuthorization.append(node("dt", name), node("dd", value)); actionIssue.textContent = actionReviewIssue(); actionIssue.hidden = !actionIssue.textContent;
    }
    function renderScriptReview() {
      const proposal = state.review?.scriptPreview; scriptReview.hidden = !state.review?.scriptProposal; project.parentElement.hidden = action.parentElement.hidden = Boolean(state.review?.scriptProposal || state.review?.actionProposal);
      if (!proposal || !state.review?.scriptProposal) { scriptOrigin.textContent = scriptCodeSummary.textContent = scriptCodeText.textContent = scriptIssue.textContent = ""; scriptAuthorization.replaceChildren(); scriptCode.open = false; return; }
      scriptCodeSummary.textContent = `完整脚本 · ${proposal.language === "python" ? "Python" : "PowerShell"} · 只读`; if (scriptCodeText.textContent !== proposal.code) scriptCodeText.textContent = proposal.code;
      scriptOrigin.textContent = `来源：本记录的讨论回复 · 提案 ${proposal.blockIndex + 1}。只运行这一个提案。`;
      const authorization = proposal.executionAuthorization, assets = proposal.attachmentIds.map(id => state.detail?.attachments.find(asset => asset.id === id)?.name || id), fields = [["原讨论项目", authorization.projectName || proposal.projectId], ["项目目录", authorization.root || "未配置"], ["运行程序", authorization.runner.length ? authorization.runner.join("\n") : "未配置"], ["最长运行时间", authorization.timeout ? `${authorization.timeout} 秒` : "未配置"], ["原讨论图片", assets.length ? assets.join("\n") : "这一轮讨论没有图片"]];
      scriptAuthorization.replaceChildren(); for (const [name, value] of fields) scriptAuthorization.append(node("dt", name), node("dd", value)); scriptIssue.textContent = scriptReviewIssue(); scriptIssue.hidden = !scriptIssue.textContent;
    }
    function fillReview() { if (!state.review) return; if (state.review.nativeWork) { renderNativeWorkReview(); return; } if (state.review.scriptProposal || state.review.actionProposal) { renderScriptReview(); renderActionReview(); return; } resultPaths.value = state.review.paths || ""; if (!state.config) return; if (state.review.projectId) project.value = state.review.projectId; renderCommands(); action.value = state.review.action || ""; command.value = state.review.commandId || ""; }
    function validPaths(paths) { return Array.isArray(paths) && paths.length >= 1 && paths.length <= 4 && paths.every(value => typeof value === "string" && value.trim() && !/^(?:[a-z]:|[/\\])/i.test(value) && !value.includes("\0") && !value.split(/[/\\]/).includes("..") && /\.(?:png|jpe?g|gif|webp|heic|heif)$/i.test(value)); }
    function reviewedPaths() { const paths = resultPaths.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean); return validPaths(paths) ? paths : null; }
    function planIssue() {
      if (state.config?.appDiscussion?.enabled === false) return "App 准备方案入口暂时不可用，内容仍保留。";
      if (openDiscussion()) return "上一轮 App 请求仍在处理或需要核对，请先检查实际状态。";
      if (state.outbox.some(item => item.path === "discuss" && item.payload.recordId === state.recordId && item.payload.appTarget)) return "上一轮 App 请求尚未确认送达，请先原请求重试。";
      const target = state.review?.appTarget, known = target && state.targets.find(item => item.id === target.threadId && item.kind === target.kind), withImages = state.review?.planImages !== false && Boolean(state.review?.context?.attachmentIds?.length || state.pending.some(item => /^image\//.test(item.file.type)));
      if (!target || !["codex", "chatgpt"].includes(target.kind) || !["new", "existing"].includes(target.mode)) return "请选择准备方案的 App 目标。";
      if (target.mode === "new") return target.kind !== "codex" ? "ChatGPT 请选择已有会话。" : !target.name?.trim() ? "请填写准备方案的新聊天名称。" : "";
      if (!known || !target.threadId) return state.targetsError || "请选择准备方案的已有会话。";
      if (withImages && target.kind === "chatgpt") return "当前图片只能交给本机 Codex；请选择本机 Codex，或取消“准备方案时带上图片”只发送文字。";
      if (target.kind === "codex" && known.hostId !== "local") return "请选择本机 Codex 会话准备执行方案。";
      return "";
    }
    function normalReviewIssue() {
      if (!project.value) return "请选择这次任务的项目。";
      const current = state.config?.projects?.find(item => item.id === project.value); if (!current) return "这个项目当前不可用，请重新选择。";
      const source = state.review?.context?.sourceMessageId; if (source && (!state.detail || state.detail.messages.filter(message => message.id === source).length !== 1 || state.review.context.selectedText && !(state.detail.messages.find(message => message.id === source).text || "").includes(state.review.context.selectedText))) return "原讨论或选中文字已经变化，请重新选择后审核。";
      if (action.value === "app_plan") return planIssue();
      if (!action.value) return "请选择电脑操作，或让 App 准备执行方案。";
      if (["auto", "generated_script"].includes(action.value) && !state.config?.models?.ready) return "可选模型服务尚未配置。请选择“让 App 准备执行方案”，无需 API。";
      if (action.value !== "auto" && !(current.capabilities || []).includes(action.value) || action.value === "generated_script" && current.allowGeneratedScripts !== true) return "此项目未授权这项操作。请在电脑端核对项目权限。";
      if (action.value === "command" && !current.commands?.some(item => item.id === command.value)) return "请选择已授权命令；固定命令不会自动理解或执行其他建议。";
      if (action.value === "result_import" && !reviewedPaths()) return "请填写 1 至 4 条有效的项目内图片路径。";
      return "";
    }
    function renderPlanReview() {
      const planning = Boolean(state.review && !state.review.scriptProposal && !state.review.actionProposal && !state.review.nativeWork && action.value === "app_plan"); planReview.hidden = !planning;
      if (!planning) return;
      const target = state.review.appTarget || {}, known = target.threadId && state.targets.find(item => item.id === target.threadId && item.kind === target.kind); planMode.value = `${target.kind}:${target.mode}`; planName.value = target.name || ""; planImages.checked = state.review.planImages !== false;
      renderThreadOptions(planThread, target); planThread.parentElement.hidden = target.mode !== "existing"; planName.parentElement.hidden = target.mode !== "new";
      planDestination.textContent = `准备方案到 ${target.kind === "chatgpt" ? "ChatGPT" : "Codex"} · ${target.mode === "new" ? `新聊天：${target.name || "待填写"}` : known?.name || known?.title || "待选择已有会话"}`;
    }
    async function dispatch() {
      if (state.review?.nativeWork) return dispatchNativeWork();
      const script = Boolean(state.review?.scriptProposal), proposal = Boolean(state.review?.actionProposal), planning = !script && !proposal && action.value === "app_plan", paths = !script && !proposal && action.value === "result_import" ? reviewedPaths() : null;
      if (state.busy || state.private || !state.active || document.hidden || state.recording || state.voiceStarting || state.voiceFinishing || !state.review || !reviewText.value.trim() || (script ? scriptReviewIssue() : proposal ? actionReviewIssue() : normalReviewIssue())) return;
      const frozen = JSON.parse(JSON.stringify(state.review)), text = reviewText.value, extra = frozen.context, projectId = project.value, selectedAction = action.value, commandId = command.value; beginNoticeOperation(); state.busy = true; update();
      try {
        let payload;
        if (script) payload = { recordId: frozen.recordId, text, computerId: frozen.computerId, projectId: frozen.projectId, action: "generated_script", scriptProposal: { ...frozen.scriptProposal }, context: { sourceMessageId: extra.sourceMessageId, attachmentIds: [...extra.attachmentIds] } };
        else if (proposal) payload = { recordId: frozen.recordId, text, computerId: frozen.computerId, projectId: frozen.projectId, actionProposal: { ...frozen.actionProposal }, context: { sourceMessageId: extra.sourceMessageId, attachmentIds: [...extra.attachmentIds] } };
        else { await ensureRecord(); const withImages = !planning || frozen.planImages !== false, uploaded = withImages ? await uploadPending() : [], attachmentIds = withImages ? [...new Set([...(extra.attachmentIds || []), ...uploaded.filter(item => /^image\//.test(item.mimeType || item.mime || item.type || "")).map(item => item.id)])].slice(-(state.config?.limits?.maxFiles || 4)) : [], frozenContext = { ...extra, attachmentIds }; if (planning) { state.review = { ...frozen, context: frozenContext }; saveDraft(); } payload = planning ? { recordId: state.recordId, projectId, text, context: frozenContext, purpose: "execution_plan", appTarget: { ...frozen.appTarget } } : { recordId: state.recordId, text, computerId: state.config?.computer?.id, projectId, action: selectedAction, ...(selectedAction === "command" && commandId ? { commandId } : {}), ...(paths ? { args: { paths } } : {}), context: frozenContext }; }
        const result = await operation(planning ? "discuss" : "submit", payload); state.review = null; if (!script && !proposal && text === draft.value) draft.value = ""; if (planning && result.job?.appDispatch) state.discussionReceipts[draftKey()] = { jobId: result.job.id, target: frozen.appTarget }; const beforeSave = noticeRevision; saveDraft(); if (noticeRevision === beforeSave) { if (planning) trackDiscussionNotice(result); else notice("电脑已接受任务。离开手机页面后任务仍会继续。"); } await readAccepted(result);
      } catch (error) { if (!error.cancelled) notice(error.message || "派工未确认送达，请重试。", true); } finally { state.busy = false; update(); schedule(); }
    }
    async function dispatchNativeWork() {
      if (state.busy || state.private || !state.active || document.hidden || state.loadingAssets || state.recording || state.voiceStarting || state.voiceFinishing || !state.review?.nativeWork || !reviewText.value.trim() || nativeWorkIssue()) return;
      const frozen = JSON.parse(JSON.stringify(state.review)), text = reviewText.value, originalDraft = draft.value, originalRevision = draftRevision; beginNoticeOperation(); state.busy = true; update();
      try {
        const uploaded = await uploadPending(), attachmentIds = [...new Set([...frozen.context.attachmentIds, ...uploaded.filter(item => /^image\//.test(item.mimeType || item.mime || item.type || "")).map(item => item.id)])]; state.review = { ...frozen, text, context: { ...frozen.context, attachmentIds } }; saveDraft(); if (nativeWorkIssue()) throw new Error(nativeWorkIssue());
        const result = await operation("app-work", { recordId: frozen.recordId, text, computerId: frozen.computerId, projectId: frozen.projectId, context: state.review.context, sourceTask: { ...frozen.sourceTask }, ideaContextSha256: frozen.ideaContextSha256, bindingId: frozen.bindingId, workspaceAuthorizationSha256: frozen.workspaceAuthorizationSha256, workTarget: { ...frozen.workTarget }, ...(frozen.updateTaskBody === true ? { updateTaskBody: true } : {}) }); state.review = null; if (originalRevision === draftRevision && originalDraft === draft.value && text === originalDraft) draft.value = ""; saveDraft(); trackDiscussionNotice(result); await readAccepted(result);
      } catch (error) { if (!error.cancelled) notice(error.message || "Work 未确认送达，审核内容与原请求仍保留。", true); } finally { state.busy = false; update(); schedule(); }
    }
    function renderPending() { pendingFiles.replaceChildren(); for (const item of state.pending) { const row = node("div", "", "workflow-pending-file"); if (item.preview) { const thumb = node("img"); thumb.src = item.preview; thumb.alt = item.file.name; row.append(thumb); } row.append(node("span", item.file.name || "图片")); if (/^audio\//.test(item.file.type)) row.append(button("上传录音并转写", () => void transcribePending())); row.append(button("移除", () => { if (state.busy) return; if (item.preview) URL.revokeObjectURL(item.preview); state.pending = state.pending.filter(old => old.id !== item.id); void persistFiles(); renderPending(); update(); })); pendingFiles.append(row); } }
    async function queueFiles(files) { if (state.recording || state.voiceStarting || state.voiceFinishing || state.private || !state.active || document.hidden) return; if (state.pending.length + files.length > (state.config?.limits?.maxFiles || 4)) { notice("一次最多保留 4 个待上传文件，请先发送或移除。", true); return; } for (const file of files) { const max = state.config?.limits?.maxFileBytes || 12 * 1024 ** 2; if (!file.size || file.size > max || !/^image\//.test(file.type)) { notice("请选择有效图片，单张不超过上传限制。", true); return; } } for (const file of files) { const preview = URL.createObjectURL(file); state.pending.push({ id: uuid(), file, preview }); state.previews.push(preview); } await persistFiles(); renderPending(); update(); }
    const proposalExpanded = new Set(), proposalScroll = new Map(), messageCards = new Map(), jobCards = new Map();
    function messageDisplay(message) {
      const text = message.text || message.content || ""; if (message.role !== "assistant" || !message.actionProposals?.length && !message.scriptProposals?.length) return { text, folded: false };
      const lines = text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) || [], output = []; let opened = null, body = [], block = [], index = -1, scriptIndex = -1, folded = false;
      for (const line of lines) {
        const bare = line.replace(/[\r\n]+$/, "");
        if (!opened) { const match = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/.exec(bare); if (!match || match[1][0] === "`" && match[2].includes("`")) { output.push(line); continue; } opened = { marker: match[1][0], count: match[1].length, language: match[2].trim().toLowerCase() }; block = [line]; body = []; continue; }
        block.push(line); if (!new RegExp(`^ {0,3}${opened.marker}{${opened.count},}[ \\t]*$`).test(bare)) { body.push(line); continue; }
        const content = body.join(""); let recognized = false;
        if (opened.language === "console-action" && content.trim() && !content.includes("\0")) {
          index++; const proposal = (message.actionProposals || []).map(value => checkedActionProposal(value, message.id)).find(value => value?.blockIndex === index);
          if (proposal && findActionProposal(actionReference(proposal))) try {
            const parsed = JSON.parse(content), expected = { version: 1, label: proposal.label, instruction: proposal.instruction, action: proposal.action, ...(proposal.commandId ? { commandId: proposal.commandId } : {}), ...(proposal.args ? { args: proposal.args } : {}) }, keys = Object.keys(expected);
            const counts = [...content.matchAll(/"(version|label|instruction|action|commandId|args|paths)"\s*:/g)].map(match => match[1]);
            recognized = parsed && !Array.isArray(parsed) && Object.keys(parsed).length === keys.length && keys.every(key => JSON.stringify(parsed[key]) === JSON.stringify(expected[key]) && counts.filter(name => name === key).length === 1) && (!proposal.args || counts.filter(name => name === "paths").length === 1);
          } catch {}
        }
        if (["python", "powershell"].includes(opened.language) && content.trim() && !content.includes("\0")) { scriptIndex++; const proposal = (message.scriptProposals || []).map(value => checkedProposal(value, message.id)).find(value => value?.blockIndex === scriptIndex); recognized = Boolean(proposal && proposal.language === opened.language && proposal.code === content && findProposal(proposalReference(proposal))); }
        if (recognized) { folded = true; output.push("\n"); } else output.push(...block); opened = null; block = body = [];
      }
      if (opened) output.push(...block);
      return { text: folded ? output.join("").trim() || "已准备好下列方案，请选择一个审核。" : text, folded };
    }
    function reconcileCards(container, elements) { for (let index = 0; index < elements.length; index++) if (container.children[index] !== elements[index]) container.insertBefore(elements[index], container.children[index] || null); while (container.children.length > elements.length) container.removeChild(container.children[container.children.length - 1]); }
    function showLatestOutput() {
      if (!state.active || state.private) return;
      const unread = unreadTaskOutput?.recordId === state.recordId ? unreadTaskOutput : null, outputs = (state.detail?.messages || []).filter(message => ["assistant", "result"].includes(message.role) && (message.text || message.content || "").trim()), matches = unread ? outputs.filter(message => message.id === unread.messageId) : [];
      if (unread && (matches.length !== 1 || completedTaskChatOutputs(state.detail).filter(output => output.id === unread.messageId).length !== 1)) return;
      const output = unread ? matches[0] : outputs.at(-1);
      if (!output) return;
      const cards = [...messages.children].filter(card => card.dataset.messageId === output.id); if (cards.length !== 1) return;
      if (state.layout === "image-only") { state.layout = layout.value = "image-first"; save(); }
      conversation.open = true; if (unread) unreadTaskOutput = null; update(); cards[0].scrollIntoView?.({ block: "start", behavior: "smooth" });
    }
    function desktopGuideSource(message) {
      const source = message.guideSource;
      return message.role === "assistant" && source && Object.keys(source).sort().join(",") === "author,clientId,kind,messageId,recordId,requestId,sessionId,sourceGuideChatId,sourceUserMessageId,textSha256"
        && source.kind === "codex_guide" && source.author === "Codex Guide" && source.messageId === message.id && source.recordId === state.recordId && state.detail?.record?.id === state.recordId
        && [source.messageId, source.sessionId, source.recordId, source.sourceUserMessageId].every(value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value))
        && [source.requestId, source.clientId, source.sourceGuideChatId].every(canonicalUuid) && source.textSha256 === sha256Text(message.text || "")
        && (state.detail?.messages || []).filter(item => item.role === "user" && item.id === source.sourceUserMessageId).length === 1
        && (state.detail?.messages || []).filter(item => item.id === message.id).length === 1 ? source : null;
    }
    function answerSource(message) {
      if (desktopGuideSource(message)) return "电脑 · Codex Guide";
      if (message.role !== "assistant" || !message.text?.trim() || state.detail?.record?.id !== state.recordId
          || (state.detail.messages || []).filter(item => item.id === message.id).length !== 1) return "来源未确认";
      const matches = (state.detail.jobs || []).filter(job => job.recordId === state.recordId && job.kind === "discuss"
        && job.status === "succeeded" && job.result?.messageId === message.id && job.result.text === message.text);
      const labels = new Set();
      for (const job of matches) {
        const result = job.result, app = job.appDispatch, completed = app?.status === "completed" && app.id && result.dispatchId === app.id;
        if (completed && result.source === "chatgpt_subscription" && result.terminalEventObserved === true
            && result.terminalStatus === "completed" && result.completionEvidence === "response.completed"
            && result.providerErrorObserved === false && /^resp_[A-Za-z0-9_-]{1,190}$/.test(result.responseId || "")) labels.add("API · ChatGPT");
        const evidence = result.browserEvidence, completion = evidence?.completion;
        const sourceUnit = /^fallback-turn-(\d+):(\d+):user$/.exec(evidence?.sourceUnitKey || ""), answerUnit = /^fallback-turn-(\d+):(\d+):assistant$/.exec(evidence?.assistantUnitKey || "");
        if (completed && result.sourceKind === "browser_dom" && evidence?.source === "browser_dom"
            && Object.keys(evidence).filter(key => key !== "images").sort().join(",") === "answerText,assistantMessageId,assistantUnitKey,completion,conversationUrl,observedAt,profile,promptText,source,sourceUnitKey,sourceUserMessageId"
            && sourceUnit && answerUnit && sourceUnit[1] === answerUnit[1] && Number(answerUnit[2]) > Number(sourceUnit[2])
            && evidence.answerText === message.text && evidence.promptText?.trim()
            && evidence.conversationUrl === `https://chatgpt.com/c/${encodeURIComponent(result.targetThreadId || "")}`
            && result.targetThreadId === app.targetThreadId && canonicalUuid(result.targetThreadId)
            && canonicalUuid(evidence.sourceUserMessageId) && canonicalUuid(evidence.assistantMessageId) && evidence.sourceUserMessageId !== evidence.assistantMessageId
            && typeof evidence.observedAt === "string" && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(evidence.observedAt) && !Number.isNaN(Date.parse(evidence.observedAt))
            && Object.keys(evidence.profile || {}).sort().join(",") === "observedAfter,observedBefore,requestedProfile" && ["fast", "high", "pro"].includes(evidence.profile.requestedProfile)
            && typeof evidence.profile.observedBefore === "string" && Boolean(evidence.profile.observedBefore) && evidence.profile.observedBefore === evidence.profile.observedAfter
            && Object.keys(completion || {}).sort().join(",") === "observedAfterCommit,stopPresent,text"
            && completion?.observedAfterCommit === true && ["Response complete", "回答已完成"].includes(completion.text)
            && [false, null].includes(completion.stopPresent)) labels.add("电脑 · ChatGPT");
        if (capturedTaskChat(job, state.detail)) labels.add("电脑 · ChatGPT");
        if (completed && app.sourceType === "workflow_discussion" && !result.source && !result.sourceKind && !result.browserEvidence
            && ["sourceMessageId", "turnId", "targetThreadId"].every(key => typeof result[key] === "string" && result[key])
            && result.targetThreadId === app.targetThreadId) labels.add("电脑 · 已登录 App");
      }
      return labels.size === 1 ? [...labels][0] : "来源未确认";
    }
    // Attachment URLs are served without caching. Keep loaded images between polls, retry failures.
    let galleryKey;
    function retryGallery() { galleryKey = null; }
    image.addEventListener("error", retryGallery);
    function renderGallery(attachments) {
      const images = attachments.filter(item => /^image\//.test(item.mimeType || item.mime || item.type || ""));
      const key = JSON.stringify([state.recordId, state.primaryId, images]);
      if (galleryKey === key) return;
      galleryKey = key;
      thumbnails.replaceChildren();
      const main = images.find(item => item.id === state.primaryId), url = safeAsset(main?.previewUrl || main?.url);
      image.src = url; image.hidden = !url; enlarge.hidden = !url; imageEmpty.hidden = Boolean(url);
      for (const asset of images) {
        const url = safeAsset(asset.previewUrl || asset.url); if (!url) continue;
        const thumb = node("img"); thumb.addEventListener("error", retryGallery); thumb.src = url; thumb.alt = asset.name || "工作图片";
        const pick = button("", () => { state.primaryId = asset.id; state.selectedAttachments = [asset.id]; save(); renderDetail(); update(); }, "workflow-thumbnail");
        pick.setAttribute("aria-label", `查看并引用 ${asset.name || "图片"}`); pick.setAttribute("aria-pressed", String(asset.id === state.primaryId));
        if (imageMenu) pick.addEventListener("contextmenu", event => showImageMenu(event, asset));
        pick.append(thumb); thumbnails.append(pick);
      }
    }
    function renderDetail() {
      if (revealTarget?.recordId !== state.recordId) closeImageMenu();
      explanationText.textContent = state.task?.body || state.detail?.record.description || state.detail?.record.title || ""; title.textContent = phone ? "工作记录" : state.detail?.record.title || "工作记录"; title.hidden = Boolean(state.task); conversationSummary.textContent = state.task ? "Output · 讨论与修改" : "评价与讨论";
      const attachments = state.detail?.attachments || [];
      renderGallery(attachments);
      const messageNodes = [], currentCards = new Set(), sourceCounts = new Map(), workOutputs = new Map(), capturedOutputs = new Map(); for (const message of state.detail?.messages || []) sourceCounts.set(message.id, (sourceCounts.get(message.id) || 0) + 1); for (const job of state.detail?.jobs || []) { if (job.action === "native_work" && (job.resultMessageId || job.result?.messageId)) workOutputs.set(job.resultMessageId || job.result.messageId, job); const captured = capturedTaskChat(job, state.detail); if (captured) capturedOutputs.set(captured.id, captured.capture); }
      for (const asset of attachments.filter(item => /^audio\//.test(item.mimeType || item.mime || item.type || ""))) messageNodes.push(button(`转写录音：${asset.name || "录音"}`, () => void transcribeAttachment(asset.id)));
      for (const [position, message] of (state.detail?.messages || []).entries()) { const cacheKey = `${state.recordId}:${message.id}${sourceCounts.get(message.id) > 1 ? `:duplicate:${position}` : ""}`, workOutput = workOutputs.get(message.id), capture = capturedOutputs.get(message.id), sourceLabel = answerSource(message), fingerprint = JSON.stringify([message, sourceCounts.get(message.id), Boolean(state.task), workOutput ? workOutput.result?.executionVerified === true : null, capture || null, sourceLabel]), cached = messageCards.get(cacheKey); currentCards.add(cacheKey); if (cached?.fingerprint === fingerprint) { messageNodes.push(cached.card); continue; } const guide = desktopGuideSource(message), card = node("article", "", "workflow-message"), display = messageDisplay(message); card.dataset.messageId = message.id; if (guide) card.dataset.author = "codex_guide"; card.append(node("strong", guide ? "电脑 · Codex Guide · 回复" : workOutput ? workOutput.result?.executionVerified === true ? "Work · 修改结果" : "Work · App 报告（待核验）" : message.role === "assistant" ? `${sourceLabel} · 回复` : { user: message.guideInput?.target === "codex_guide" && message.guideInput.recordId === state.recordId && message.guideInput.sourceUserMessageId === message.id ? "你 · 目标：Codex Guide" : "你", transcript: "语音文字", result: "执行结果" }[message.role] || message.role || "记录"), node("p", display.text)); if (display.folded) { const original = node("details", "", "workflow-original-answer"); original.append(node("summary", "查看完整 App 回答"), node("p", message.text || message.content || "")); card.append(original); }
        if (capture) { const origin = node("a", "查看 ChatGPT 原对话", "workflow-muted"); origin.href = capture.sourceUrl; origin.target = "_blank"; origin.rel = "noopener noreferrer"; card.append(origin); }
        if (["assistant", "result"].includes(message.role)) { card.append(button(state.task ? "整条交 Work 审核" : "整条交给电脑", () => prepareDispatch(message.text || message.content || "", { sourceMessageId: message.id }))); for (const option of message.options || []) card.append(button(`执行方案：${option.label || option.title || option.id}`, () => prepareDispatch(option.instruction || option.text || option.description || option.label || option.title || "", { sourceMessageId: message.id, optionId: option.id, projectId: option.projectId, action: option.action, commandId: option.commandId }), "workflow-option")); }
        if (message.role === "assistant") for (const value of message.scriptProposals || []) {
          const proposal = checkedProposal(value, message.id); if (!proposal || !findProposal(proposalReference(proposal))) continue;
          const identity = `${state.recordId}:${proposal.sourceMessageId}:${proposal.blockIndex}:${proposal.codeSha256}`, details = node("details", "", "workflow-script-proposal"), code = node("code", proposal.code), pre = node("pre"), reason = node("p", proposal.unavailableReason, "workflow-muted"); details.open = proposalExpanded.has(identity); details.addEventListener("toggle", () => { if (details.open) proposalExpanded.add(identity); else proposalExpanded.delete(identity); }); pre.append(code); pre.scrollTop = proposalScroll.get(identity) || 0; pre.addEventListener("scroll", () => proposalScroll.set(identity, pre.scrollTop)); reason.hidden = proposal.executable || !proposal.unavailableReason; details.append(node("summary", `脚本提案 ${proposal.blockIndex + 1} · ${proposal.language === "python" ? "Python" : "PowerShell"}`), node("p", "查看完整代码，审核项目与运行程序后再确认执行。", "workflow-muted"), pre, reason, button("审核并执行", () => prepareScript(proposalReference(proposal)))); card.append(details);
        }
        if (message.role === "assistant") for (const value of message.actionProposals || []) {
          const proposal = checkedActionProposal(value, message.id); if (!proposal || !findActionProposal(actionReference(proposal))) continue;
          const details = node("details", "", "workflow-action-proposal"), identity = `${state.recordId}:action:${proposal.sourceMessageId}:${proposal.blockIndex}:${proposal.actionSha256}`, reason = node("p", proposal.unavailableReason, "workflow-muted"); details.open = proposalExpanded.has(identity); details.addEventListener("toggle", () => { if (details.open) proposalExpanded.add(identity); else proposalExpanded.delete(identity); }); reason.hidden = proposal.executable || !proposal.unavailableReason; details.append(node("summary", `执行方案 ${proposal.blockIndex + 1} · ${proposal.label}`), node("p", proposal.instruction), node("p", `操作：${actionNames[proposal.action]}${proposal.commandId ? ` · ${proposal.commandId}` : ""}`, "workflow-muted"), ...(proposal.args ? [node("p", `项目内图片：\n${proposal.args.paths.join("\n")}`, "workflow-muted")] : []), reason, button("审核这个方案", () => prepareAction(actionReference(proposal)))); card.append(details);
        }
        messageCards.set(cacheKey, { fingerprint, card }); messageNodes.push(card); }
      reconcileCards(messages, messageNodes); for (const cacheKey of messageCards.keys()) if (!currentCards.has(cacheKey)) messageCards.delete(cacheKey);
      const names = { queued: "等待电脑", running: "电脑执行中", succeeded: "完成", failed: "失败", waiting: "等待处理", interrupted: "中断" };
      const appNames = { pending: "等待 App 接收", claimed: "正在送往 App", waiting: "已送达 App，等待回复", needs_review: "需要核对送达", completed: "讨论完成", failed: "讨论未送达" };
      const planNames = { pending: "准备方案 · 等待 App 接收", claimed: "准备方案 · 正在送往 App", waiting: "App 正在准备方案", needs_review: "准备方案 · 需要核对送达", completed: "方案回复已回到记录 · 尚未执行", failed: "准备方案请求未送达" };
      const workNames = { pending: "Work · 等待电脑 Codex 接收", claimed: "Work · 正在送往电脑 Codex", waiting: "Work · 电脑工作区处理中", needs_review: "Work · 需要核对送达或实际修改", completed: "Work · 输出已回到原任务", failed: "Work · 未送达" };
      const jobNodes = [], currentJobs = new Set(), jobCounts = new Map(); for (const job of state.detail?.jobs || []) jobCounts.set(job.id, (jobCounts.get(job.id) || 0) + 1);
      let log = "";
      for (const [position, job] of (state.detail?.jobs || []).entries()) {
        const app = job.appDispatch, planning = job.purpose === "execution_plan", work = job.action === "native_work" && app?.sourceType === "workflow_work", caption = work && job.result?.resolvedByUser === true ? "Work · 已结束本轮，保留当前底稿" : app ? (work ? workNames : planning ? planNames : appNames)[app.status] || names[job.status] || job.status : names[job.status] || job.status, cacheKey = `${state.recordId}:${job.id}${jobCounts.get(job.id) > 1 ? `:duplicate:${position}` : ""}`, fingerprint = JSON.stringify(job), cached = jobCards.get(cacheKey);
        currentJobs.add(cacheKey);
        log += `${job.id} · ${caption}\n${Array.isArray(job.log) ? job.log.join("\n") : job.log || ""}\n`;
        if (cached?.fingerprint === fingerprint) { jobNodes.push(cached.card); continue; }
        const card = node("article", "", "workflow-job"); card.dataset.jobId = job.id; card.dataset.status = job.status; if (app) card.dataset.appStatus = app.status;
        const heading = node("strong", caption); if (app && ["claimed", "waiting"].includes(app.status)) { const progress = node("span", "", "workflow-app-progress"); progress.setAttribute("aria-label", work ? "等待电脑 Codex Work 修改结果" : planning ? "等待 App 准备执行方案" : "等待 App 讨论回复"); heading.append(progress); } card.append(heading);
        const completed = job.status === "succeeded" && (!app || app.status === "completed"), body = completed ? node("details", "", "workflow-job-history") : card;
        if (completed) { body.append(node("summary", "本轮要求与记录")); card.append(body); }
        body.append(node("p", job.text || job.instruction || job.action || "")); if (app) body.append(node("p", `${app.targetKind === "chatgpt" ? "ChatGPT" : "Codex"} · ${app.targetName || "所选会话"}`, "workflow-muted")); if (job.progress) body.append(node("p", String(job.progress))); if (job.error || app?.error) card.append(node("p", job.error || app.error, "workflow-error"));
        if (work) { if (job.result?.appReport) { const report = node("details", "", "workflow-original-answer"); report.append(node("summary", "查看 Work 的完整 App 报告"), node("p", job.result.appReport)); body.append(report); } if (app?.status === "needs_review" && job.result?.executionVerified === false) { card.append(node("p", "实际修改尚未全部核验，请先检查已回收的 Output。保留当前底稿并结束本轮后，可重新审核下一轮 Work；不会重发这一轮。", "workflow-muted")); if (canEndNativeWork(job)) card.append(button("保留当前底稿，结束本轮", () => void endNativeWork(job.id))); } }
        if (app?.status === "failed" && job.status === "failed") card.append(button(work ? "重新审核 Work" : planning ? "重新发送准备方案请求" : "重新发送这一轮讨论", () => work ? prepareNativeWork(job.text || job.instruction || state.task?.body || "") : void retryJob(job.id)));
        else if (!app && !job.chatCapture && ["failed", "interrupted", "waiting"].includes(job.status)) { if (job.action === "command" && !job.actionProposal) card.append(button("重新审核指定命令", () => prepareDispatch(job.text || job.instruction || "请审核这次指定命令任务。", { projectId: job.projectId, action: "command" }))); card.append(button(job.status === "waiting" ? "继续任务" : "重试任务", () => void retryJob(job.id))); }
        jobCards.set(cacheKey, { fingerprint, card }); jobNodes.push(card);
      }
      if (logText.textContent !== log) logText.textContent = log;
      reconcileCards(jobs, jobNodes); for (const cacheKey of jobCards.keys()) if (!currentJobs.has(cacheKey)) jobCards.delete(cacheKey);
    }
    function openImage() { const asset = state.detail?.attachments.find(item => item.id === state.primaryId), url = safeAsset(asset?.url); if (url) { fullImage.src = url; lightbox.hidden = false; } }
    const imageText = (zh, en) => document.documentElement.lang === "en" ? en : zh;
    function closeImageMenu(restoreFocus = false) {
      if (!revealTarget) return;
      const trigger = revealTarget.trigger;
      revealTarget = null;
      imageMenu.hidden = true;
      if (restoreFocus) (trigger.isConnected && trigger !== image ? trigger : enlarge).focus({ preventScroll: true });
    }
    function showImageMenu(event, asset) {
      if (!state.active || state.private || !asset) return;
      event.preventDefault();
      revealTarget = { id: /^[a-f0-9]{32}$/.test(asset.id) && safeAsset(asset.url) ? asset.id : "", recordId: state.recordId, trigger: event.currentTarget };
      imageMenu.setAttribute("aria-label", imageText("图片操作", "Image actions"));
      revealCommand.textContent = imageText("在文件资源管理器中显示", "Reveal in Explorer");
      imageMenu.hidden = false;
      const { width, height } = imageMenu.getBoundingClientRect();
      imageMenu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8))}px`;
      imageMenu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8))}px`;
      revealCommand.focus({ preventScroll: true });
    }
    async function revealAttachment() {
      const target = revealTarget;
      closeImageMenu(true);
      if (!target || !state.active || state.private || target.recordId !== state.recordId) return;
      if (!target.id) { notice(imageText("这张图片没有本机文件。", "This image has no local file."), true); return; }
      try { await call("reveal-attachment", { id: target.id }); }
      catch (error) {
        if (error.cancelled || target.recordId !== state.recordId || !state.active) return;
        const message = error.status === 404
          ? imageText("本机图片文件已移动或不存在。", "The local image has moved or is missing.")
          : error.code === "explorer_unavailable"
            ? imageText("当前环境无法打开 Windows 文件资源管理器。", "Windows File Explorer is unavailable here.")
            : imageText("无法定位这张本机图片。", "Could not locate this local image.");
        notice(message, true);
      }
    }
    function canEndNativeWork(job) { const result = job?.result; return job?.recordId === state.recordId && job.action === "native_work" && job.status === "waiting" && job.appDispatch?.sourceType === "workflow_work" && job.appDispatch.status === "needs_review" && result?.executionVerified === false && Boolean(result.verificationError && result.text?.trim() && result.turnId && result.sourceMessageId); }
    async function endNativeWork(jobId) {
      const job = state.detail?.jobs.find(item => item.id === jobId); if (state.busy || state.private || !state.active || document.hidden || !canEndNativeWork(job)) return;
      beginNoticeOperation(); state.busy = true; update();
      try { const result = await operation("app-work/end", { jobId: job.id, dispatchId: job.appDispatch.id, sourceMessageId: job.result.sourceMessageId, turnId: job.result.turnId }); await readAccepted(result); notice("已保留当前底稿和已回收 Output，并结束本轮。下一轮 Work 仍需单独审核确认。"); }
      catch (error) { if (!error.cancelled) notice(error.message || "结束状态尚未确认，原请求已保留，请核对后重试。", true); }
      finally { state.busy = false; update(); schedule(); }
    }
    async function cancelRejectedWork(item) {
      if (state.busy || state.private || !state.active || document.hidden || !rejectedWork(item) || item.payload.recordId !== state.recordId || !state.outbox.some(entry => entry.id === item.id && rejectedWork(entry))) return;
      const text = state.review?.nativeWork ? reviewText.value : item.payload.text, retainedContext = state.review?.nativeWork ? state.review.context : item.payload.context; state.outbox = state.outbox.filter(entry => entry.id !== item.id); save(); renderOutbox(); notice("电脑未接受的请求已取消。原草稿、图片和审核文字保留，请重新核对底稿与工作区再确认。"); if (state.task && text?.trim()) await prepareNativeWork(text, retainedContext); else update();
    }
    async function retryJob(jobId) { if (state.busy) return; beginNoticeOperation(); state.busy = true; update(); try { const beforeRequest = noticeRevision, result = await operation("retry", { jobId }); if (noticeRevision === beforeRequest || status.dataset.error !== "true") trackDiscussionNotice(result); await readAccepted(result); } catch (error) { if (!error.cancelled) notice(error.message, true); } finally { state.busy = false; update(); schedule(); } }
    function renderOutbox() { outbox.hidden = state.private; outbox.replaceChildren(); for (const item of state.outbox) { if (state.task && (item.path === "task-record" ? item.payload.ideaId !== state.task.ideaId : (item.payload.recordId || item.ownerRecordId) !== state.recordId)) continue; const row = node("div", "", "workflow-unsent"), retry = button("原请求重试", () => void retryOutbox(item)); retry.disabled = state.busy || state.private || !state.active; row.append(node("span", item.path === "task-record" ? "任务记录关联未确认，请重新打开对应任务核对。" : rejectedWork(item) ? "电脑明确未接受 · Work 修改" : `未确认送达 · ${item.path === "app-work" ? "Work 修改" : item.path === "app-work/end" ? "结束本轮 Work" : item.path === "submit" ? "电脑任务" : item.path === "upload" ? "图片" : item.path === "discuss" ? item.payload.purpose === "execution_plan" ? "准备执行方案" : state.task ? "Chat" : "讨论" : "记录"}`)); if (rejectedWork(item)) { const cancel = button("保留草稿，取消未接受请求", () => cancelRejectedWork(item)); cancel.disabled = retry.disabled; row.append(cancel); } else if (item.path !== "task-record") row.append(retry); outbox.append(row); } }
    async function retryOutbox(item) {
      if (state.busy || state.private || !state.active || document.hidden || item.path === "task-record" || rejectedWork(item) || state.task && (item.payload.recordId || item.ownerRecordId) !== state.recordId) return; const voiceTicket = state.voiceEpoch || 0; beginNoticeOperation(); state.busy = true; update();
      try {
        if (item.path === "create" || item.payload.recordId && item.payload.recordId !== state.recordId) { saveDraft(); state.recordId = item.path === "create" ? "" : item.payload.recordId; state.newDraft = item.path === "create"; state.detail = null; restoreDraft(); await restoreFiles(); }
        if (item.path === "upload") { const uploaded = await uploadPending(item.payload.purpose, voiceTicket); if (item.payload.purpose === "transcribe") { const audio = uploaded.find(asset => /^audio\//.test(asset.mimeType || asset.mime || asset.type || "")); if (audio) await requestTranscript(audio.id, voiceTicket); } }
        else {
          const result = await deliver(item);
          if (item.path === "create") await acceptCreated(result);
          else {
            if (["discuss", "submit", "app-work"].includes(item.path)) {
              if (!item.payload.scriptProposal && !item.payload.actionProposal && draft.value === item.payload.text) draft.value = "";
              if (item.path === "discuss" && item.payload.appTarget && result.job?.appDispatch) state.discussionReceipts[draftKey()] = { jobId: result.job.id, target: item.payload.appTarget };
              if (item.path === "submit" && reviewText.value === item.payload.text && (!item.payload.scriptProposal && !item.payload.actionProposal && !state.review?.scriptProposal && !state.review?.actionProposal || state.review?.recordId === item.payload.recordId && (item.payload.scriptProposal && JSON.stringify(state.review.scriptProposal) === JSON.stringify(item.payload.scriptProposal) || item.payload.actionProposal && JSON.stringify(state.review.actionProposal) === JSON.stringify(item.payload.actionProposal)))) state.review = null;
              if (item.path === "discuss" && item.payload.purpose === "execution_plan" && !state.review?.scriptProposal && !state.review?.actionProposal && state.review?.action === "app_plan" && reviewText.value === item.payload.text && state.review.projectId === item.payload.projectId && JSON.stringify(state.review.appTarget) === JSON.stringify(item.payload.appTarget) && JSON.stringify(state.review.context) === JSON.stringify(item.payload.context)) state.review = null;
              if (item.path === "app-work" && state.review?.nativeWork && state.review.recordId === item.payload.recordId && reviewText.value === item.payload.text && state.review.ideaContextSha256 === item.payload.ideaContextSha256 && state.review.bindingId === item.payload.bindingId && state.review.workspaceAuthorizationSha256 === item.payload.workspaceAuthorizationSha256 && JSON.stringify(state.review.workTarget) === JSON.stringify(item.payload.workTarget) && JSON.stringify(state.review.sourceTask) === JSON.stringify(item.payload.sourceTask) && JSON.stringify(state.review.context) === JSON.stringify(item.payload.context) && Boolean(state.review.updateTaskBody) === Boolean(item.payload.updateTaskBody)) state.review = null;
              const beforeSave = noticeRevision; saveDraft(); if ((item.path === "discuss" && item.payload.appTarget || item.path === "app-work") && noticeRevision === beforeSave) trackDiscussionNotice(result);
            }
            await readAccepted(result);
          }
        }
        if (!(item.path === "discuss" && item.payload.appTarget || item.path === "app-work")) notice("已确认送达。");
      } catch (error) { if (!error.cancelled) notice(error.message || "尚未送达，请稍后重试。", true); } finally { state.busy = false; update(); schedule(); }
    }
    function renderConfig() { const config = state.config || {}, models = config.models || {}; modelStatus.textContent = `电脑：${config.computer?.name || "已连接"} · 默认使用已登录的 App 讨论`; modelStatus.textContent += models.ready ? " · 可选模型服务已配置" : " · 可选模型尚未配置"; modelStatus.textContent += config.localTranscription?.available ? " · 本机语音已就绪" : " · 本机语音暂不可用，可使用系统键盘听写"; if (phone) { modelStatus.textContent += ` · 可用项目：${(config.projects || []).map(item => item.name).join("、") || "未授权"}`; }
      computer.value = config.computer?.name || ""; setOptions(project, [{ id: "", name: "选择项目" }, ...(config.projects || [])], project.value || state.composeProjectId); setOptions(action, [{ id: "", name: "选择电脑操作" }, { id: "app_plan", name: "让 App 准备执行方案（无需 API）" }, ...(config.actions || []).map(item => ({ ...item, name: ["auto", "generated_script"].includes(item.id) ? `${item.name}（可选模型${models.ready ? "" : "未配置"}）` : item.name }))]); for (const option of action.children) option.disabled = !models.ready && ["auto", "generated_script"].includes(option.value); renderCommands();
      if (!phone) { background.checked = config.backgroundEnabled === true; const current = (models.providers || []).find(item => item.id === models.selected) || {}; providerId.value = current.id || "default"; endpoint.value = current.endpoint || ""; model.value = current.model || ""; transcriptionModel.value = current.transcriptionModel || ""; keyEnv.value = current.keyEnv || ""; protocol.value = current.protocol || "responses"; anonymous.checked = current.allowAnonymous === true; permissions.replaceChildren(); for (const item of config.projects || []) permissions.append(node("p", `${item.name} · ${(item.capabilities || []).join("、") || "无执行授权"}${item.allowGeneratedScripts ? " · 允许生成脚本（Windows 账户权限）" : ""}`)); } fillReview(); }
    function renderCommands() { state.composeProjectId = project.value; const current = state.config?.projects?.find(item => item.id === project.value); setOptions(command, [{ id: "", name: "选择已授权命令" }, ...(current?.commands || [])]); }
    async function configureModel() { if (phone || state.busy) return; if (anonymous.checked) { try { if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(endpoint.value.trim()).hostname)) throw new Error(); } catch { notice("无 API key 的服务仅允许本机 loopback 地址。", true); return; } } beginNoticeOperation(); state.busy = true; update(); const payload = { id: providerId.value || "default", endpoint: endpoint.value.trim(), protocol: protocol.value, model: model.value.trim(), transcriptionModel: transcriptionModel.value.trim(), keyEnv: keyEnv.value.trim(), allowAnonymous: anonymous.checked === true, ...(apiKey.value ? { key: apiKey.value } : {}) }; try { await (options.configureModel ? options.configureModel(payload) : call("models", payload)); apiKey.value = ""; state.config = await call("config"); renderConfig(); notice("模型设置已保存。"); } catch (error) { if (!error.cancelled) notice(error.message || "模型保存失败。", true); } finally { state.busy = false; update(); } }
    async function configureProject() { if (phone || state.busy || !projectId.value.trim() || !projectPath.value.trim()) return; let advanced = {}; try { if (commandConfig.value.trim()) advanced = JSON.parse(commandConfig.value); if (!advanced || Array.isArray(advanced) || typeof advanced !== "object" || Object.keys(advanced).some(key => !["commands", "scriptRunners"].includes(key))) throw new Error(); } catch { notice("命令 JSON 只接受 commands 与 scriptRunners，请检查格式。", true); return; }
      const previous = state.config?.projects?.find(item => item.id === projectId.value.trim()); if (allowScripts.checked && !previous && !Object.keys(advanced.scriptRunners || {}).length) { notice("请先在 JSON 填写 Python 或 PowerShell 的完整运行程序路径。", true); return; }
      beginNoticeOperation(); state.busy = true; update(); const capabilities = [...new Set([...(previous?.capabilities || ["capture_screen", "result_import"]).filter(item => item !== "generated_script"), ...(allowScripts.checked ? ["generated_script"] : []), ...(advanced.commands?.length ? ["command"] : [])])], projectValue = { id: projectId.value.trim(), name: projectName.value.trim() || projectId.value.trim(), root: projectPath.value.trim(), capabilities, allowGeneratedScripts: allowScripts.checked === true, ...advanced }; try { const payload = { project: projectValue }; await (options.configureProjects ? options.configureProjects(payload) : call("projects", payload)); state.config = await call("config"); renderConfig(); notice("项目授权已保存。"); } catch (error) { if (!error.cancelled) notice(error.message || "项目授权保存失败。", true); } finally { state.busy = false; update(); } }
    async function configureBackground() { if (phone || state.busy) return; beginNoticeOperation(); state.busy = true; update(); try { await call("background", { enabled: background.checked === true }); state.config = await call("config"); renderConfig(); notice("后台接收设置已保存。"); } catch (error) { if (!error.cancelled) notice(error.message, true); } finally { state.busy = false; update(); } }
    let inactiveSaved = false;
    function update() {
      inactiveSaved = false;
      fitDraft(); root.dataset.layout = state.layout; root.dataset.task = String(Boolean(state.task)); renderDiscussion(); const locked = state.busy || state.loadingAssets || state.voiceFinishing || state.private || !state.active, script = Boolean(state.review?.scriptProposal), proposal = Boolean(state.review?.actionProposal), nativeWork = Boolean(state.review?.nativeWork), planning = !script && !proposal && !nativeWork && action.value === "app_plan";
      const taskMode = Boolean(state.task); taskModes.hidden = !taskMode;
      if (taskMode && discuss.parentElement !== taskModes) taskModes.append(discuss, execute);
      else if (!taskMode && discuss.parentElement !== composeActions) { composeActions.insertBefore(discuss, taskSend); composeActions.insertBefore(execute, taskSend); }
      discuss.className = `workflow-button ${taskMode ? "workflow-mode" : "workflow-primary"}`; execute.className = `workflow-button${taskMode ? " workflow-mode" : ""}`;
      list.hidden = fresh.hidden = taskMode; discuss.textContent = state.task ? "Chat" : "讨论"; execute.textContent = state.task ? "Work" : "交给电脑"; discuss.setAttribute("aria-pressed", String(Boolean(state.task) && state.task.mode !== "work")); execute.setAttribute("aria-pressed", String(Boolean(state.task) && state.task.mode === "work")); discuss.dataset.mode = execute.dataset.mode = String(Boolean(state.task)); taskSend.hidden = !state.task; taskSend.textContent = state.task?.mode === "work" ? "审核 Work" : "发送消息"; taskSend.disabled = locked || state.recording || state.voiceStarting || (state.task?.mode === "work" ? !draft.value.trim() && !state.task?.body?.trim() || Boolean(taskIssue()) : Boolean(discussionIssue()) || !draft.value.trim() && !state.task?.body?.trim() && !discussionHasImages()); sendSelection.textContent = state.task ? "所选文字交 Work 审核" : "所选文字交给电脑";
      refresh.disabled = fresh.disabled = importButton.disabled = importAudio.disabled = capture.disabled = preview.disabled = locked || state.recording || state.voiceStarting; advancedPlan.disabled = locked || state.recording || state.voiceStarting || !draft.value.trim() && !state.task?.body?.trim(); if (quickAudio) quickAudio.disabled = importAudio.disabled; refresh.disabled ||= history.loading; moreRecords.disabled = locked || history.loading;
      saveImages.hidden = state.private || !state.pending.some(item => /^image\//.test(item.file.type)); saveImages.disabled = locked || state.recording || saveImages.hidden;
      showOutput.hidden = state.private || state.layout !== "image-only" || !state.detail?.messages?.some(message => ["assistant", "result"].includes(message.role) && (message.text || message.content || "").trim()); showOutput.disabled = locked;
      latestOutput.hidden = state.private || !state.detail?.messages?.some(message => ["assistant", "result"].includes(message.role) && (message.text || message.content || "").trim()); latestOutput.disabled = locked;
      latestOutput.textContent = unreadTaskOutput?.recordId === state.recordId ? "查看新回复" : "最新结果";
      discuss.disabled = locked || state.recording || state.voiceStarting || Boolean(discussionIssue()) || !draft.value.trim() && !discussionHasImages(); discussionChannel.disabled = discussionMode.disabled = discussionThread.disabled = discussionName.disabled = discussionImages.disabled = locked || state.recording || state.voiceStarting; execute.disabled = locked || state.recording || state.voiceStarting || !draft.value.trim(); mic.disabled = locked || state.voiceStarting; mic.textContent = state.recording ? "停止听写／录音" : keyboardDictation ? "键盘听写" : "麦克风";
      if (state.task) discuss.disabled = execute.disabled = locked || state.recording || state.voiceStarting;
      review.hidden = !state.review || state.private; review.dataset.script = String(script); review.dataset.proposal = String(proposal); review.dataset.planning = String(planning); review.dataset.nativeWork = String(nativeWork); renderScriptReview(); renderActionReview(); renderPlanReview(); renderNativeWorkReview(); selected.hidden = !state.selectedText || state.private; selectedLabel.textContent = state.selectedText.slice(0, 300); sendSelection.disabled = locked; command.parentElement.hidden = script || proposal || nativeWork || action.value !== "command"; resultPaths.parentElement.hidden = script || proposal || nativeWork || action.value !== "result_import"; project.parentElement.hidden = action.parentElement.hidden = script || proposal || nativeWork;
      const issue = state.review ? nativeWork ? nativeWorkIssue() : script ? scriptReviewIssue() : proposal ? actionReviewIssue() : normalReviewIssue() : ""; confirm.disabled = locked || state.recording || state.voiceStarting || !reviewText.value.trim() || Boolean(issue); confirm.textContent = nativeWork ? "确认 Work 修改" : planning ? "确认让 App 准备方案" : "确认交给电脑"; reviewHeading.textContent = nativeWork ? "审核 Work 内容与电脑工作区" : planning ? "审核准备方案的内容与目标" : "确认交给电脑的内容"; planMode.disabled = planThread.disabled = planName.disabled = planImages.disabled = workBinding.disabled = workMode.disabled = workThread.disabled = workName.disabled = workUpdateBody.disabled = locked || state.recording || state.voiceStarting; reviewIssue.textContent = !script && !proposal ? issue : ""; reviewIssue.hidden = !reviewIssue.textContent;
      reviewContext.textContent = script || proposal ? `只关联原讨论的 ${state.review.context.attachmentIds.length} 张图片。当前输入、选图与待上传文件会保留；只有确认后才${script ? "运行所选脚本" : "执行所选方案"}。` : action.value === "result_import" ? "选择项目内已存在的图片路径；电脑会校验文件与授权范围。只有确认后才导入。" : planning && state.review?.planImages === false ? "仅发送审核后的文字。已选图片与待上传文件保留；只准备方案，电脑尚未执行。" : `关联已审核图片 ${state.review?.context?.attachmentIds?.length || 0} 张${state.pending.some(item => /^image\//.test(item.file.type)) ? "，另带上当前待上传图片" : ""}${state.review?.context?.sourceMessageId ? " · 来源：所选讨论" : ""}。${planning ? "只准备方案，电脑尚未执行。" : action.value === "command" ? "只运行所选固定命令，不会自动完成其他建议。只有确认后才执行。" : "只有确认后才执行。"}`;
      if (nativeWork) reviewContext.textContent = `同版任务底稿、已核对的当前长期要点与已保存执行稿来源，以及 ${state.review.context.attachmentIds.length} 张已选原图${state.pending.some(item => /^image\//.test(item.file.type)) ? "，另带上当前待上传图片" : ""}将冻结到这轮 Work。${state.review.updateTaskBody ? "完成后可写回原任务正文；有新的编辑时会保留并提示核对。" : "原任务正文保留；修改成果回到 Output。"}只有确认后才送往电脑工作区。`;
      settings.hidden = state.private; workspace.hidden = composer.hidden = state.private; renderOutbox();
    }
    const voiceForeground = ticket => ticket === (state.voiceEpoch || 0) && state.active && !state.private && !document.hidden;
    function requireVoiceForeground(ticket) { if (!voiceForeground(ticket)) throw Object.assign(new Error("录音已保留，回到此页后请手动上传转写。"), { cancelled: true }); }
    function currentVoice(session) { return state.voiceSession === session && session.generation === state.generation && !session.paused && voiceForeground(session.epoch); }
    function releaseVoice(session) { window.clearTimeout(session.timer); if (session.stream && !session.tracksStopped) { session.tracksStopped = true; session.stream.getTracks().forEach(track => track.stop()); } if (state.voiceSession === session) { state.voiceSession = state.recognition = state.recorder = state.stream = null; state.recording = state.voiceStarting = false; } }
    function stopVoice(reason = "manual") {
      const session = state.voiceSession; if (!session) return;
      window.clearTimeout(session.timer); session.paused = reason !== "manual"; session.upload = reason === "manual";
      if (session.recognition) { if (session.paused) { releaseVoice(session); try { (session.recognition.abort || session.recognition.stop)?.call(session.recognition); } catch {} notice("听写已停止，已收到的文字已保留。回到此页后可修改再发送。"); } else { try { session.recognition.stop(); } catch { releaseVoice(session); notice("听写已停止，已收到的文字已保留。", true); } } }
      else if (session.recorder) { if (reason !== "clear") state.voiceFinishing = session; releaseVoice(session); try { if (session.recorder.state !== "inactive") session.recorder.stop(); else void finishRecording(session); } catch { void finishRecording(session); } }
      else releaseVoice(session);
      update();
    }
    async function finishRecording(session) {
      if (session.finalized) return; session.finalized = true; releaseVoice(session);
      try {
        if (session.generation !== state.generation || state.private) return;
        const type = (session.recorder.mimeType || session.mime || "audio/webm").split(";")[0], file = new File(session.chunks, `voice-${uuid()}.${type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm"}`, { type });
        if (!file.size) { notice("没有收到录音内容，请重试或使用系统键盘听写。", true); return; }
        await transcribe(file, { upload: session.upload && voiceForeground(session.epoch), ticket: session.epoch });
      } finally { if (state.voiceFinishing === session) state.voiceFinishing = null; session.resolveFinished(); update(); schedule(); }
    }
    async function microphone() {
      if (state.recording) { stopVoice(); return; } if (state.busy || state.voiceStarting || state.voiceFinishing || state.private || !state.active || document.hidden) return;
      beginNoticeOperation();
      if (!window.isSecureContext) { draft.focus(); notice("本页不能录音，请使用键盘麦克风听写，无需 API；说话时图片仍在上方。"); return; }
      const session = { generation: state.generation, epoch: state.voiceEpoch || 0, recordId: state.recordId, chunks: [], upload: true, paused: false }; session.finished = new Promise(resolve => { session.resolveFinished = resolve; }); state.voiceSession = session;
      const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (Recognition) {
        const recognition = new Recognition(), before = draft.value; let received = false, failed = false; session.recognition = state.recognition = recognition; recognition.lang = options.language || "zh-CN"; recognition.continuous = true; recognition.interimResults = true; state.recording = true;
        recognition.onresult = event => { if (!currentVoice(session) || failed) return; const text = Array.from(event.results).map(result => result[0]?.transcript || "").join(""); if (!text.trim()) return; received = true; draft.value = `${before}${before ? "\n" : ""}${text}`; saveDraft(); update(); };
        recognition.onend = () => { if (!currentVoice(session)) return; releaseVoice(session); update(); if (!failed) notice(received ? "听写结束，请修改后再发送。" : "没有收到听写文字，请重试或使用键盘麦克风。", !received); };
        recognition.onerror = () => { if (!currentVoice(session)) return; failed = true; releaseVoice(session); draft.focus(); update(); notice(received ? "听写已中断，收到的文字已保留，请检查后再发送。" : "没有收到听写文字，此页听写失败，请使用键盘麦克风。", true); };
        try { recognition.start(); session.timer = window.setTimeout(() => { if (currentVoice(session)) stopVoice(); }, 180000); update(); notice("正在听写，图片仍可查看。停止后可修改文字，最多三分钟。"); } catch { failed = true; releaseVoice(session); update(); draft.focus(); notice("无法开始听写，请使用键盘麦克风。", true); } return;
      }
      const Recorder = window.MediaRecorder || globalThis.MediaRecorder;
      if (!navigator.mediaDevices?.getUserMedia || !Recorder) { releaseVoice(session); draft.focus(); notice("本页不能录音，请使用键盘麦克风听写，无需 API；说话时图片仍在上方。"); return; }
      if (state.pending.length >= (state.config?.limits?.maxFiles || 4) || state.pending.some(item => /^audio\//.test(item.file.type))) { releaseVoice(session); notice("已有录音或待上传文件已达到限制，请先上传或移除，再开始录音。", true); return; }
      state.voiceStarting = true; update();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); session.stream = stream; if (!currentVoice(session)) { releaseVoice(session); return; } state.stream = stream;
        session.mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm", "audio/ogg"].find(type => Recorder.isTypeSupported?.(type)); const recorder = session.mime ? new Recorder(stream, { mimeType: session.mime }) : new Recorder(stream); session.recorder = state.recorder = recorder;
        recorder.ondataavailable = event => { if (!session.finalized && event.data?.size) session.chunks.push(event.data); };
        recorder.onstop = () => { if (state.voiceSession === session) state.voiceFinishing = session; void finishRecording(session); };
        recorder.onerror = () => { if (state.voiceSession !== session || session.generation !== state.generation || state.private) return; stopVoice("paused"); notice("录音已中断，已有内容保留为草稿；请检查后手动上传转写。", true); };
        recorder.start(1000); state.recording = true; session.timer = window.setTimeout(() => { if (currentVoice(session) && recorder.state !== "inactive") stopVoice(); }, 180000); notice("正在录音，图片仍可查看。再次点击停止并转写，最多录三分钟。");
      } catch { if (state.voiceSession === session) { releaseVoice(session); update(); draft.focus(); notice("无法使用麦克风，请使用系统键盘听写。", true); } }
      finally { if (state.voiceSession === session) { state.voiceStarting = false; update(); } }
    }
    async function requestTranscript(attachmentId, ticket = state.voiceEpoch || 0) { requireVoiceForeground(ticket); const local = transcriptionSource.value !== "model", result = await operation("transcribe", { recordId: state.recordId, attachmentId, ...(local ? { transcriptionSource: "windows_local" } : {}) }); if (result.job) { state.voiceJobIds.push(result.job.id); save(); } notice(result.job?.status === "waiting" || (local ? state.config?.localTranscription?.available === false : state.config?.models?.transcriptionReady === false) ? local ? "录音已保存，本机语音暂不可用。可使用系统键盘听写，或稍后点“继续任务”；不会自动讨论或执行。" : "录音已保存，所选模型服务转写尚未就绪；可改用本机转写或系统键盘听写。" : local ? "录音已交给电脑本机转写，文字会回到编辑框；不会自动执行。" : "录音已交给所选模型服务转写，文字会回到编辑框；不会自动执行。"); await readAccepted(result); }
    async function transcribeAttachment(attachmentId) { if (state.busy || state.private || !state.active || document.hidden) return; beginNoticeOperation(); state.busy = true; update(); try { await requestTranscript(attachmentId); } catch (error) { if (!error.cancelled) notice(error.message || "转写未送达，请重试。", true); } finally { state.busy = false; update(); schedule(); } }
    function checkedAudio(file) { const types = { wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "audio/mp4", webm: "audio/webm", ogg: "audio/ogg" }, suffix = file?.name?.split(".").pop()?.toLowerCase(), canonical = types[suffix], type = (file?.type || "").toLowerCase().split(";")[0], max = state.config?.limits?.maxFileBytes || 12 * 1024 ** 2; if (!file?.size || file.size > max || !canonical || type && ![canonical, "application/octet-stream", "audio/x-wav", "audio/x-m4a", "video/webm", "video/mp4"].includes(type)) { notice("请选择有效 WAV、MP3、M4A、MP4、WebM 或 OGG 录音，单个文件不超过上传限制。", true); return null; } if (state.pending.length >= (state.config?.limits?.maxFiles || 4)) { notice("待上传文件已达到限制，请先发送或移除。", true); return null; } if (state.pending.some(item => /^audio\//.test(item.file.type))) { notice("已有录音尚未送达，请先上传转写或移除原录音。", true); return null; } return type === canonical && file.type === canonical ? file : new File([file], file.name, { type: canonical }); }
    async function transcribe(file, { upload = true, ticket = state.voiceEpoch || 0 } = {}) { if (state.private || state.busy) return; const audio = checkedAudio(file); if (!audio) return; const generation = state.generation; beginNoticeOperation(); state.busy = true; state.pending.push({ id: uuid(), file: audio, preview: "" }); update(); const durable = await persistFiles(); if (generation !== state.generation || state.private) return; state.busy = false; renderPending(); update(); if (upload && voiceForeground(ticket)) await transcribePending(); else notice(durable ? "录音已保留为草稿，回到此页后请点“上传录音并转写”。" : "录音草稿未能持久保存，请保持此页打开，回到此页后手动上传转写。", !durable); schedule(); }
    async function transcribePending() { if (state.private || state.busy || !state.active || document.hidden || !state.pending.some(item => /^audio\//.test(item.file.type))) return; const ticket = state.voiceEpoch || 0; beginNoticeOperation(); state.busy = true; update(); try { await ensureRecord(); requireVoiceForeground(ticket); const uploaded = await uploadPending("transcribe", ticket), asset = uploaded.find(item => /^audio\//.test(item.mimeType || item.mime || item.type || "")); if (!asset) throw new Error("录音未能保存，请重试。"); await requestTranscript(asset.id, ticket); } catch (error) { if (!error.cancelled) notice(`${error.message || "语音未送达"}。录音已保留，可原请求重试。`, true); else if (!state.private) notice("录音或已上传附件已保留，回到此页后请手动上传或选择附件转写。"); } finally { state.busy = false; update(); schedule(); } }
    audioInput.addEventListener("change", () => { const files = Array.from(audioInput.files || []); audioInput.value = ""; if (state.busy || state.recording || state.voiceStarting || state.voiceFinishing || state.private || !state.active || document.hidden) return; if (files.length !== 1) { if (files.length) notice("一次只导入一段录音，请重新选择。", true); return; } void transcribe(files[0]); });
    discussionChannel.addEventListener("change", () => { if (state.busy) return; state.discussionChannel = discussionChannel.value === "model" ? "model" : "app"; save(); update(); });
    transcriptionSource.addEventListener("change", () => { if (state.busy || state.recording || state.voiceStarting) return; save(); update(); });
    discussionMode.addEventListener("change", () => { if (state.busy) return; const [kind, mode] = discussionMode.value.split(":"); state.discussionTargets[draftKey()] = { kind, mode, threadId: "", name: mode === "new" ? kind === "chatgpt" ? "ChatGPT 新聊天" : "Console 图片讨论" : "" }; save(); update(); });
    discussionThread.addEventListener("change", () => { if (state.busy) return; const previous = discussionTarget(), chosen = state.targets.find(item => item.id === discussionThread.value && item.kind === previous.kind); state.discussionTargets[draftKey()] = { ...previous, threadId: chosen?.id || "", name: chosen?.name || chosen?.title || "" }; save(); update(); });
    discussionName.addEventListener("input", () => { if (state.busy) return; state.discussionTargets[draftKey()] = { ...discussionTarget(), name: discussionName.value }; save(); update(); });
    discussionImages.addEventListener("change", () => { if (state.busy) return; state.discussionImages[draftKey()] = discussionImages.checked; save(); update(); });
    planMode.addEventListener("change", () => { if (state.busy || !state.review || state.review.scriptProposal || state.review.actionProposal) return; const [kind, mode] = planMode.value.split(":"); state.review.appTarget = { kind, mode, threadId: "", name: mode === "new" ? "Console 执行方案" : "" }; saveDraft(); update(); });
    planThread.addEventListener("change", () => { if (state.busy || !state.review || state.review.scriptProposal || state.review.actionProposal) return; const previous = state.review.appTarget || {}, chosen = state.targets.find(item => item.id === planThread.value && item.kind === previous.kind); state.review.appTarget = { ...previous, threadId: chosen?.id || "", name: chosen?.name || chosen?.title || "" }; saveDraft(); update(); });
    planName.addEventListener("input", () => { if (state.busy || !state.review || state.review.scriptProposal || state.review.actionProposal) return; state.review.appTarget = { ...state.review.appTarget, name: planName.value }; saveDraft(); update(); });
    planImages.addEventListener("change", () => { if (state.busy || !state.review || state.review.scriptProposal || state.review.actionProposal) return; state.review.planImages = planImages.checked === true; saveDraft(); update(); });
    workBinding.addEventListener("change", () => { if (state.busy || !state.review?.nativeWork) return; const binding = workBindingValue(workBinding.value); state.review.bindingId = binding?.id || ""; state.review.workspaceAuthorizationSha256 = binding?.executionAuthorizationSha256 || ""; state.review.workTarget = { mode: "new", name: state.task?.title || "Console Work" }; saveDraft(); update(); });
    workMode.addEventListener("change", () => { if (state.busy || !state.review?.nativeWork) return; state.review.workTarget = workMode.value === "existing" ? { mode: "existing", threadId: "" } : { mode: "new", name: state.task?.title || "Console Work" }; saveDraft(); update(); });
    workThread.addEventListener("change", () => { if (state.busy || !state.review?.nativeWork) return; const chosen = workBindingValue()?.matchingThreads?.find(item => item.id === workThread.value); state.review.workTarget = { mode: "existing", threadId: chosen?.id || "" }; saveDraft(); update(); });
    workName.addEventListener("input", () => { if (state.busy || !state.review?.nativeWork) return; state.review.workTarget = { mode: "new", name: workName.value }; saveDraft(); update(); });
    workUpdateBody.addEventListener("change", () => { if (state.busy || !state.review?.nativeWork) return; state.review.updateTaskBody = workUpdateBody.checked === true; saveDraft(); update(); });
    draft.addEventListener("input", () => { draftRevision++; saveDraft(); update(); }); reviewText.addEventListener("input", () => { saveDraft(); update(); }); resultPaths.addEventListener("input", () => { saveDraft(); update(); }); project.addEventListener("change", () => { renderCommands(); saveDraft(); update(); }); action.addEventListener("change", () => { saveDraft(); update(); }); command.addEventListener("change", () => { saveDraft(); update(); }); layout.addEventListener("change", () => { state.layout = layout.value; save(); update(); }); importInput.addEventListener("change", () => { const files = Array.from(importInput.files || []); importInput.value = ""; if (!state.busy) void queueFiles(files); });
    composer.addEventListener("paste", event => { if (state.busy) return; const items = Array.from(event.clipboardData?.items || []).filter(item => item.kind === "file").map(item => item.getAsFile()).filter(Boolean), files = (items.length ? items : Array.from(event.clipboardData?.files || [])).filter(file => /^image\//.test(file.type)); if (files.length) { event.preventDefault(); void queueFiles(files.map((file, index) => file.name ? file : new File([file], `pasted-${index}.png`, { type: file.type }))); } });
    function selectionMessage(value) { let element = value?.nodeType === 3 ? value.parentElement : value; while (element && element !== messages) { if (["INPUT", "TEXTAREA", "BUTTON", "SELECT", "OPTION", "SUMMARY", "AUDIO", "VIDEO"].includes(element.tagName) || element.isContentEditable) return null; if (element.dataset?.messageId) return messages.contains(element) ? element : null; element = element.parentElement; } return null; }
    document.addEventListener("selectionchange", () => { if (state.private) return; const selection = window.getSelection?.(); if (!selection) return; const message = selectionMessage(selection.anchorNode); if (!message || message !== selectionMessage(selection.focusNode)) return; const text = String(selection).trim(); if (!text) return; state.selectedText = text.slice(0, 20000); state.selectedMessageId = message.dataset.messageId; update(); });
    document.addEventListener("visibilitychange", () => { window.clearTimeout(state.timer); state.timer = 0; if (document.hidden) { state.voiceEpoch = (state.voiceEpoch || 0) + 1; if (!state.private) saveDraft(); stopVoice("paused"); } else if (state.active) void poll(); });
    function clear() { if (state.private) return; beginNoticeOperation(); notice(""); invalidateHistory(); history.hasMore = false; saveDraft(); activationReload = null; taskOpenEpoch++; workReviewRead++; state.generation += 1; state.sequence += 1; state.voiceEpoch = (state.voiceEpoch || 0) + 1; state.active = false; state.private = true; controllers.forEach(controller => controller.abort()); controllers.clear(); window.clearTimeout(state.timer); stopVoice("clear"); state.voiceFinishing = null; state.busy = state.recording = state.voiceStarting = false; state.detail = null; state.task = null; state.records = []; state.selectedText = ""; state.review = null; state.pending = []; releasePreviews(); draft.value = reviewText.value = apiKey.value = ""; image.src = fullImage.src = ""; lightbox.hidden = true; list.replaceChildren(); renderDetail(); update(); }
    restoreDraft(); renderPending(); renderDetail(); update();
    function setActive(value) {
      const next = Boolean(value), changed = state.active !== next;
      const idlePause = !phone && !next && !state.private && !activationReload && !workReadBusy && !workSourceComposing && reloadIdle();
      // Only skip a duplicate desktop pause after a verified save and no intervening UI updates.
      if (idlePause && !changed && inactiveSaved && state.drafts[draftKey()]?.text === draft.value
          && (!state.review || state.review.text === reviewText.value)) return;
      state.active = next;
      let saved = false;
      if (next && changed) {
        state.private = false;
        restoreDraft();
        if (state.voiceFinishing) void state.voiceFinishing.finished.then(() => { if (state.active && !state.private) void loadActivatedPanel(); });
        else void loadActivatedPanel();
      } else if (!next) {
        closeImageMenu(); taskOpenEpoch++; activationReload = null; workReviewRead++; state.voiceEpoch = (state.voiceEpoch || 0) + 1;
        if (!state.private) saved = saveDraft();
        window.clearTimeout(state.timer); stopVoice("paused");
      }
      update();
      inactiveSaved = idlePause && saved;
    }
    return { getWorkSource, setActive, refresh: reload, clear, prepareReload, canReload, hasDraft() { return Boolean(apiKey.value || state.busy || state.recording || state.voiceStarting || state.voiceFinishing || state.pending.length || Object.values(state.pendingCounts).some(count => count > 0) || state.outbox.length || Object.values(state.drafts).some(item => item.text?.trim() || item.review)); }, selectRecord: chooseRecord, openTask, clearTask, getTaskContext() { return !state.private && state.task ? { ...state.task } : null; } };
  }
  window.CodexWorkflowPanel = { create };
})();
