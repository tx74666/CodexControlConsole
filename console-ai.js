(() => {
  "use strict";
  const root = document.getElementById("consoleAiView");
  if (!root) return;
  const copy = {
    estimate: ["本机估算", "Local estimate"], editBalance: ["校准余额", "Set balance"],
    start: ["校准余额", "Starting balance"], spent: ["本机已用", "Local spend"], left: ["预计剩余", "Est. remaining"],
    amount: ["平台当前余额（美元）", "Platform balance (USD)"], date: ["下次核对日期（可选）", "Review date (optional)"],
    apply: ["确认校准", "Confirm balance"], back: ["取消", "Cancel"],
    balanceHelp: ["输入平台显示的余额，保存后从该金额重新累计本页费用。不会充值或更改账单。", "Enter the balance shown on the platform. This restarts the local estimate without changing your bill."],
    scope: ["仅估算本页对话，不含其他应用。", "This tab only. Other apps are excluded."],
    unpriced: ["笔未计入，请核对平台", "unpriced · check platform"], review: ["核对日期", "Review"],
    due: ["已到核对日期，请重新校准。", "Review due. Update the starting balance."],
    unset: ["请按平台余额校准。", "Enter your current platform balance."],
    syncFailed: ["无法读取本机统计。", "Could not read local usage."],
    ai_amount: ["请填写有效美元金额，最多两位小数。", "Enter a USD amount with up to two decimal places."],
    ai_review: ["请选择未来日期。", "Select a future date."],
    ai_meter_changed: ["用量已变化，请重新核对后保存。", "Usage changed. Check your balance before saving again."],
    lost: ["本次费用未能记入统计，请核对余额。", "This charge could not be recorded. Check your balance."],
    rateGuide: ["标准价格 ↗", "Standard rates ↗"],
    weekly: ["每周额度", "Weekly allowance"], used: ["已用", "Used"], remaining: ["剩余", "Remaining"],
    resetAt: ["下次重置 · 本地时间", "Resets · local time"], refresh: ["刷新", "Refresh"],
    source: ["来自本机 Codex 登录账号的每周额度，API 另计。", "Weekly allowance for the account signed in to Codex. API usage is separate."],
    checked: ["更新于", "Updated"], noUsage: ["暂时无法读取，请检查 Codex 登录或查看订阅用量。", "Unavailable. Check your Codex sign-in or open Plan usage."],
    connection: ["API 连接", "API connection"], chat: ["API 对话", "API chat"],
    saved: ["已保存", "Saved"], setup: ["待设置", "Set up"], loading: ["正在读取…", "Loading…"],
    intro: ["使用领取赠额的组织下的项目密钥。由当前 Windows 用户加密保存。", "Use a project key from the organization with the grant. Windows encrypts it for your user account."],
    keys: ["管理密钥 ↗", "Manage keys ↗"], key: ["项目 API Key", "Project API key"],
    keep: ["留空使用已保存的密钥", "Leave blank to keep saved key"],
    fetch: ["获取模型", "Fetch models"], fetching: ["获取中…", "Fetching…"],
    choose: ["选择模型", "Choose a model"], search: ["搜索模型名称", "Search models"],
    model: ["对话模型", "Chat model"], none: ["没有匹配的模型", "No matching models"],
    help: ["这里选择文字对话模型。生成图片请用输入框下方的「GPT 生图」。", "Select a model for text chat. Use GPT Image below the prompt to generate a picture."],
    more: ["其他模型", "Other models"], text: ["常用文本模型", "Text models"],
    effort: ["推理强度", "Reasoning"], auto: ["模型默认", "Default"], low: ["低", "Low"], medium: ["中", "Medium"], high: ["高", "High"],
    limit: ["输出上限 · tokens", "Output cap · tokens"], save: ["保存设置", "Save settings"],
    cancel: ["撤销修改", "Discard changes"], forget: ["移除密钥", "Remove key"],
    confirm: ["移除此电脑上 AI 标签保存的密钥、模型设置、费用估算和本页对话？不会撤销平台上的密钥。", "Remove the saved AI key, settings, local estimate and current conversation from this PC? The key will still exist on OpenAI."],
    billing: ["赠额与到期日 ↗", "Credit grants ↗"], usage: ["API 用量 ↗", "API usage ↗"],
    plan: ["订阅用量 ↗", "Plan usage ↗"],
    cost: ["按 API 计费。赠额用完后可能使用付费余额。", "Billed to your API project. Paid credits may be used when grants run out."],
    newChat: ["新对话", "New chat"], empty: ["在这里使用 OpenAI API", "Use the OpenAI API here"],
    steps: ["填写密钥，获取模型，选好后保存。", "Enter a key, fetch models, then select one and save."],
    ready: ["输入消息或描述想生成的图片。", "Write a message or describe an image."],
    placeholder: ["输入消息或图片描述…", "Write a message or describe an image…"], send: ["发送文字", "Send text"],
    history: ["文字聊天包含前文。刷新后清空，请先保存图片。", "Chat includes earlier text. Save images before reloading."],
    image: ["GPT 生图", "GPT Image"], generating: ["GPT Image 正在生成图片…", "GPT Image is creating your picture…"],
    imageScope: ["仅发送当前描述，生成一张 PNG，单独计费", "Current prompt only · one PNG · billed separately"],
    chooseImage: ["点「GPT 生图」直接生成图片。当前还未发送。", "Choose GPT Image to generate a picture. Nothing has been sent yet."],
    textOnly: ["仍发文字", "Send as text"], savePng: ["保存 PNG", "Save PNG"],
    copyImage: ["复制图片", "Copy image"], copyText: ["复制原文", "Copy original"],
    copyFailed: ["复制失败，请右键复制图片或保存 PNG。", "Copy failed. Right-click the image to copy or save the PNG."],
    enlarge: ["放大查看", "Enlarge image"], close: ["关闭", "Close"],
    svgSource: ["查看 SVG 源码", "View SVG source"], artwork: ["图片预览", "Image preview"],
    ai_image_request: ["无法生成图片，请检查描述及项目的生图权限。", "Check the prompt and your project's image generation access."],
    ai_image_invalid: ["未收到有效图片，请先核对 API 用量。没有自动重试。", "No valid image received. Check API usage. No automatic retry was made."],
    reset: ["清空本页对话？未发送的草稿将保留。", "Clear this conversation? Your unsent draft will stay."],
    resetKey: ["替换密钥会重置本地费用估算并清空对话。继续吗？", "Replacing a key resets local spend and clears the chat. Continue?"],
    you: ["你", "You"], input: ["输入", "in"], output: ["输出", "out"],
    sending: ["等待 API 回复…", "Waiting for the API…"], saving: ["正在保存…", "Saving…"],
    found: ["已获取模型", "Models found"], done: ["设置已保存", "Settings saved"],
    pending: ["请先保存或撤销修改。", "Save or discard changes before sending."],
    removed: ["已移除此电脑上的连接。", "Connection removed from this PC."],
    ai_key: ["请检查项目 API Key。", "Check your project API key."],
    ai_permission: ["当前密钥缺少权限，请核对项目设置。", "Check your project and key permissions."],
    ai_limit: ["请核对 API 余额和速率限制。", "Check API credit balance and rate limits."],
    ai_parameters: ["模型或规格不支持。请使用默认推理强度或换一个文本模型。", "Unsupported model or settings. Try default reasoning or a different text model."],
    ai_model: ["当前项目无法使用此模型。", "This model is unavailable for this project."],
    ai_catalog: ["请重新获取模型并选择。", "Fetch models again and choose one."],
    ai_empty: ["项目未返回模型。", "No models returned for this project."],
    ai_changed: ["其他窗口已修改设置，请刷新后重试。", "Settings changed in another window. Reload before trying again."],
    ai_length: ["对话过长，请缩短消息或开始新对话。", "Shorten the message or start a new chat."],
    incomplete_provider_response: ["回答未完成。请检查用量并考虑调高输出上限。", "Incomplete reply. Check usage and consider raising the output cap."],
    model_refused: ["模型拒绝了本次请求。", "The model declined this request."],
    failed: ["操作失败，请检查连接与权限。", "Request failed. Check your connection and permissions."],
    uncertain: ["未收到完整回复，请先核对用量。没有自动重发。", "No complete reply. Check usage before retrying. No automatic retry was made."],
    retry: ["重新读取", "Reload settings"], copy: ["复制", "Copy"], copied: ["已复制", "Copied"]
  };
  const t = name => (copy[name] || copy.failed)[document.documentElement.lang.startsWith("zh") ? 0 : 1];
  root.innerHTML = `
    <div class="ai-dashboard">
    <section class="panel ai-usage" aria-labelledby="aiPlan">
      <div class="ai-row">
        <div class="ai-plan-heading"><h2 id="aiPlan">ChatGPT</h2><span class="ai-chip" data-label="weekly"></span></div>
        <div class="ai-plan-controls">
          <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer" data-label="plan"></a>
          <button type="button" class="ghost-button" id="aiRefresh" data-label="refresh"></button>
        </div>
      </div>
      <div class="ai-usage-stats" aria-live="polite">
        <div><strong id="aiUsed">—</strong><span data-label="used"></span></div>
        <div><strong id="aiRemaining">—</strong><span data-label="remaining"></span></div>
        <div><strong id="aiReset">—</strong><span data-label="resetAt"></span></div>
      </div>
      <progress id="aiMeter" max="100" hidden></progress>
      <div class="ai-row ai-note"><span data-label="source"></span><span id="aiCheck" role="status"></span></div>
    </section>
    <section class="panel ai-usage ai-funds" aria-labelledby="aiFundsTitle">
      <div class="ai-row">
        <div class="ai-plan-heading"><h2 id="aiFundsTitle">OpenAI API</h2><span class="ai-chip" data-label="estimate"></span></div>
        <div class="ai-plan-controls">
          <a href="https://platform.openai.com/settings/organization/billing/credit-grants" target="_blank" rel="noopener noreferrer" data-label="billing"></a>
          <button type="button" class="ghost-button" id="aiAdjust" aria-controls="aiEditor" aria-expanded="false" data-label="editBalance"></button>
        </div>
      </div>
      <div class="ai-usage-stats" aria-live="polite">
        <div><strong id="aiSpent">—</strong><span data-label="spent"></span></div>
        <div><strong id="aiLeft">—</strong><span data-label="left"></span></div>
        <div><strong id="aiStart">—</strong><span data-label="start"></span></div>
      </div>
      <progress id="aiSpendBar" max="100" hidden></progress>
      <div class="ai-row ai-note"><span data-label="scope"></span><span id="aiReview"></span></div>
      <div id="aiWarning" role="status" hidden></div>
      <form id="aiEditor" hidden>
        <p class="ai-note" data-label="balanceHelp"></p>
        <div class="ai-options">
          <label><span data-label="amount"></span><input id="aiAmount" type="text" inputmode="decimal" autocomplete="off" maxlength="9" placeholder="0.00" required></label>
          <label><span data-label="date"></span><input id="aiDate" type="date"></label>
        </div>
        <div class="ai-row"><button type="button" id="aiBack" data-label="back"></button>
          <button type="submit" class="ghost-button primary-action" id="aiApply" data-label="apply"></button></div>
        <span role="alert" id="aiMoneyError"></span>
      </form>
    </section>
    </div>
    <aside class="panel ai-connection">
      <div class="ai-row"><h2 data-label="connection"></h2><span class="ai-chip" id="aiState"></span></div>
      <div class="ai-row"><label for="aiKey" data-label="key"></label>
        <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer" data-label="keys"></a></div>
      <div class="ai-row ai-key-row">
        <input id="aiKey" type="password" autocomplete="new-password" autocapitalize="off" spellcheck="false" maxlength="8192">
        <button type="button" class="ghost-button" id="aiFetch"></button>
      </div>
      <p class="ai-note" data-label="intro"></p>
      <div class="ai-row"><label for="aiModel" data-label="model"></label><span id="aiCount"></span></div>
      <input id="aiSearch" type="search" autocomplete="off" hidden>
      <select id="aiModel"></select>
      <p class="ai-note" data-label="help"></p>
      <div class="ai-options">
        <label><span data-label="effort"></span><select id="aiEffort">
          <option value="" data-label="auto"></option><option value="low" data-label="low"></option>
          <option value="medium" data-label="medium"></option><option value="high" data-label="high"></option>
        </select></label>
        <label><span data-label="limit"></span><select id="aiLimit">
          <option>1024</option><option selected>4096</option><option>8192</option><option>16384</option>
        </select></label>
      </div>
      <button type="button" class="ghost-button primary-action" id="aiSave" data-label="save"></button>
      <div class="ai-row ai-links">
        <button type="button" id="aiCancel" data-label="cancel"></button>
        <button type="button" id="aiForget" data-label="forget"></button>
        <button type="button" id="aiRetry" data-label="retry"></button>
      </div>
      <div class="ai-links ai-billing">
        <strong>OpenAI API</strong>
        <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener noreferrer" data-label="rateGuide"></a>
        <a href="https://platform.openai.com/usage" target="_blank" rel="noopener noreferrer" data-label="usage"></a>
      </div>
    </aside>
    <div class="panel ai-chat">
      <div class="ai-row"><div><h2 data-label="chat"></h2><div id="aiActive"></div></div>
        <button type="button" class="ghost-button" id="aiNew" data-label="newChat"></button></div>
      <div class="ai-body">
        <div id="aiEmpty"><strong data-label="empty"></strong><span id="aiGuide"></span></div>
        <div id="aiLog" role="log"></div>
      </div>
      <div id="aiNotice" role="status"></div>
      <div class="ai-compose">
        <textarea id="aiPrompt" rows="3" maxlength="24000" autocomplete="off"></textarea>
        <div class="ai-row ai-actions">
          <div class="ai-note"><div data-label="history"></div><div id="aiImageInfo"></div></div>
          <div class="ai-row">
            <button type="button" class="ghost-button" id="aiImage" aria-describedby="aiImageInfo" data-label="image"></button>
            <button type="button" class="ghost-button primary-action" id="aiSend"></button>
          </div>
        </div>
      </div>
      <p class="ai-note" data-label="cost"></p>
    </div>`;
  const el = Object.fromEntries([...root.querySelectorAll("[id]")].map(node => [node.id.slice(2), node]));
  let config, busy = "", notice = "", error = false, ids = [], loaded = false;
  let weekly = null, reading = false, checked = false, lastRead = 0, expiry;
  function renderUsage() {
    const locale = document.documentElement.lang.startsWith("zh") ? "zh-CN" : "en-US";
    const format = (value, options) => new Date(value * 1000).toLocaleString(locale, { hour12: false, ...options });
    const valid = weekly && (!weekly.resetsAt || weekly.resetsAt * 1000 > Date.now());
    const used = valid ? weekly.usedPercent : null;
    el.Plan.textContent = "ChatGPT" + (valid && weekly.plan ? " " + weekly.plan[0].toUpperCase() + weekly.plan.slice(1) : "");
    el.Used.textContent = valid ? used + "%" : "—";
    el.Remaining.textContent = valid ? Math.round((100 - used) * 100) / 100 + "%" : "—";
    el.Meter.hidden = !valid;
    el.Meter.value = used ?? 0;
    el.Meter.setAttribute("aria-label", t("weekly") + " · " + t("used"));
    el.Meter.classList.toggle("near-limit", used >= 90);
    el.Reset.textContent = valid && weekly.resetsAt
      ? format(weekly.resetsAt, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";
    el.Check.textContent = reading || !checked ? t("loading") : !valid ? t("noUsage")
      : t("checked") + " " + format(weekly.checkedAt, { hour: "2-digit", minute: "2-digit" });
    el.Refresh.disabled = reading;
  }
  async function refreshUsage() {
    if (reading) return;
    reading = true;
    renderUsage();
    try {
      const response = await fetch("/api/workflow/ai/usage", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
        cache: "no-store", mode: "same-origin", redirect: "error", signal: AbortSignal.timeout(22000)
      });
      const result = response.ok ? await response.json() : null;
      weekly = Number.isFinite(result?.weekly?.usedPercent) ? result.weekly : null;
    } catch { weekly = null; }
    finally {
      checked = true; reading = false; lastRead = Date.now();
      clearTimeout(expiry);
      if (weekly?.resetsAt) expiry = setTimeout(renderUsage, Math.max(0, weekly.resetsAt * 1000 - lastRead + 100));
      renderUsage();
    }
  }
  let balance = null, readingBalance = false, editing = null, savingBalance = false, balanceError = false;
  let balanceTicket = 0;
  const dollars = value => "$" + value.toFixed(2);
  function costLabel(nano) {
    if (nano > 0 && nano < 1000) return "<$0.000001";
    return "$" + (nano / 1e9).toFixed(nano > 0 && nano < 1e7 ? 6 : 2);
  }
  function renderBalance() {
    const set = Number.isInteger(balance?.startCents);
    const past = balance?.reviewOn && Date.now() >= new Date(balance.reviewOn + "T00:00:00").getTime();
    const available = set && !past && !balanceError;
    const initial = set ? balance.startCents / 100 : 0;
    const spent = (balance?.spentNano || 0) / 1e9;
    el.Start.textContent = set ? dollars(initial) : "—";
    el.Spent.textContent = balance && !balanceError ? costLabel(balance.spentNano) : "—";
    el.Left.textContent = available ? dollars(Math.max(0, initial - spent)) : "—";
    el.SpendBar.hidden = !available || !initial;
    el.SpendBar.value = initial ? Math.min(100, 100 * spent / initial) : 0;
    el.SpendBar.setAttribute("aria-label", "OpenAI API · " + t("spent"));
    el.SpendBar.classList.toggle("near-limit", el.SpendBar.value >= 90);
    const warnings = [];
    if (balanceError) warnings.push(t("syncFailed"));
    else if (past) warnings.push(t("due"));
    if (balance?.unpriced) warnings.push(balance.unpriced + " " + t("unpriced"));
    el.Warning.textContent = warnings.join(" · ");
    el.Warning.hidden = !warnings.length;
    el.Review.textContent = !balance ? "" : !set ? t("unset") : balance.reviewOn
      ? t("review") + " " + balance.reviewOn : new Date(balance.since * 1000).toLocaleDateString();
    el.Adjust.disabled = !config || Boolean(busy || savingBalance || readingBalance);
    el.Apply.disabled = el.Back.disabled = el.Amount.disabled = el.Date.disabled = savingBalance || !!busy;
    el.Adjust.setAttribute("aria-expanded", String(!!editing));
    el.Editor.hidden = !editing;
  }
  async function balanceRequest(action, payload) {
    const response = await fetch("/api/workflow/ai/" + action, {
      method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.code);
    return data;
  }
  async function loadBalance() {
    if (savingBalance) return;
    const ticket = ++balanceTicket;
    readingBalance = true;
    try {
      const data = await balanceRequest("balance", {});
      if (ticket === balanceTicket) { balance = data; balanceError = false; }
    } catch { if (ticket === balanceTicket) balanceError = true; }
    finally {
      if (ticket === balanceTicket) { readingBalance = false; renderBalance(); }
    }
  }
  function closeBalance() {
    editing = null; el.MoneyError.textContent = ""; render();
  }
  el.Back.onclick = closeBalance;
  el.Adjust.onclick = async () => {
    if (editing) return closeBalance();
    await loadBalance();
    if (!balance || balanceError || busy || !config) return;
    editing = { id: balance.id, version: balance.version, revision: config.revision };
    el.Amount.value = "";
    el.Date.value = balance.reviewOn && new Date(balance.reviewOn + "T00:00:00") > new Date() ? balance.reviewOn : "";
    render(); el.Amount.focus();
  };
  el.Editor.onsubmit = async event => {
    event.preventDefault();
    if (!editing || savingBalance || busy) return;
    const amount = el.Amount.value.trim();
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount)) { el.MoneyError.textContent = t("ai_amount"); return; }
    savingBalance = true;
    ++balanceTicket; readingBalance = false; render();
    try {
      balance = await balanceRequest("calibrate", { ...editing, startCents: Math.round(Number(amount) * 100), reviewOn: el.Date.value });
      balanceError = false; closeBalance();
    } catch (e) {
      el.MoneyError.textContent = t(e.message);
      if (e.message === "ai_meter_changed") {
        savingBalance = false;
        await loadBalance();
        if (editing && !balanceError) { editing.id = balance.id; editing.version = balance.version; }
      }
    } finally { savingBalance = false; render(); }
  };
  el.Refresh.onclick = () => { void refreshUsage(); void loadBalance(); };
  const messages = [];
  const changed = () => Boolean(config && (el.Key.value || config.model !== el.Model.value ||
    config.limit !== Number(el.Limit.value) || config.effort !== el.Effort.value));
  function showModels(selection) {
    const query = el.Search.value.trim().toLowerCase();
    const visible = ids.filter(id => id.toLowerCase().includes(query));
    const groups = ["text", "more"].map(label => Object.assign(document.createElement("optgroup"), { label: t(label) }));
    for (const id of visible) {
      const likely = /^(gpt-\d|o\d|chatgpt-)/i.test(id) && !/audio|transcrib|realtime|tts|image|search|codex/i.test(id);
      groups[likely ? 0 : 1].append(new Option(id, id));
    }
    el.Model.replaceChildren(new Option(t(visible.length || !ids.length ? "choose" : "none"), ""),
      ...groups.filter(group => group.childElementCount));
    el.Model.value = visible.includes(selection) ? selection : "";
    el.Count.textContent = loaded ? visible.length + " / " + ids.length : "";
    el.Search.hidden = !loaded || ids.length < 6;
  }
  function render() {
    renderBalance();
    const connected = config?.connected, dirty = changed(), locked = Boolean(busy || !config || editing || savingBalance);
    el.State.textContent = t(connected ? "saved" : config || error ? "setup" : "loading");
    el.State.classList.toggle("ready", Boolean(connected));
    el.Key.placeholder = connected ? t("keep") : "sk-…";
    el.Fetch.textContent = t(busy === "catalog" ? "fetching" : "fetch");
    for (const input of [el.Key, el.Effort, el.Limit, el.Search, el.Forget, el.Cancel]) input.disabled = locked;
    el.Fetch.disabled = locked || (!el.Key.value.trim() && !connected);
    el.Model.disabled = locked || !ids.length;
    el.Save.disabled = locked || !dirty || !el.Model.value;
    el.Cancel.hidden = !dirty && !el.Search.value;
    el.Forget.hidden = !connected;
    el.Retry.hidden = Boolean(config || busy || !error);
    el.New.disabled = locked || !el.Log.childElementCount;
    el.Prompt.disabled = busy === "send" || busy === "image";
    el.Image.disabled = el.Send.disabled = locked || !connected || dirty || !el.Prompt.value.trim();
    el.Send.textContent = t(notice === "chooseImage" ? "textOnly" : "send");
    const preferImage = busy === "image" || looksLikeImage(el.Prompt.value.trim());
    el.Image.classList.toggle("primary-action", preferImage);
    el.Send.classList.toggle("primary-action", !preferImage);
    el.ImageInfo.textContent = connected ? config.imageModel + " · " + t("imageScope") : "";
    el.Active.textContent = connected ? [config.model, t(config.effort || "auto"), config.limit + " tokens"].join(" · ") : "OpenAI · Responses API";
    el.Guide.textContent = t(connected ? "ready" : "steps");
    el.Empty.hidden = el.Log.childElementCount > 0;
    el.Notice.classList.toggle("is-error", error);
    el.Notice.textContent = notice ? t(notice) : dirty && connected ? t("pending") : "";
  }
  function translate() {
    for (const node of root.querySelectorAll("[data-label]")) node.textContent = t(node.dataset.label);
    for (const [field, name] of [[el.Search, "search"], [el.Prompt, "placeholder"]]) {
      field.placeholder = t(name); field.setAttribute("aria-label", t(name));
    }
    showModels(el.Model.value);
    renderUsage();
    render();
  }
  function resetForm() {
    el.Key.value = el.Search.value = "";
    loaded = false;
    ids = config.model ? [config.model] : [];
    el.Effort.value = config.effort;
    el.Limit.value = String(config.limit);
    showModels(config.model);
  }
  function clearChat() {
    messages.length = 0;
    for (const img of el.Log.querySelectorAll("img")) URL.revokeObjectURL(img.src);
    el.Log.replaceChildren();
  }
  function label(tag, name) {
    const node = document.createElement(tag);
    node.dataset.label = name;
    node.textContent = t(name);
    return node;
  }
  function picture(blob, alt) {
    const box = document.createElement("div"), img = new Image();
    box.className = "ai-picture";
    img.alt = alt || t("artwork");
    img.src = URL.createObjectURL(blob);
    const filename = "console-" + Date.now() + ".png";
    function controls() {
      const row = document.createElement("div"), copy = label("button", "copyImage"), save = label("a", "savePng");
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      let timer;
      copy.type = "button";
      copy.onclick = async () => {
        clearTimeout(timer);
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          status.textContent = t("copied");
        } catch { status.textContent = t("copyFailed"); }
        timer = setTimeout(() => { status.textContent = ""; }, 3500);
      };
      save.href = img.src;
      save.download = filename;
      row.className = "ai-picture-actions";
      row.append(copy, save, status);
      return row;
    }
    const zoom = document.createElement("button");
    zoom.type = "button";
    zoom.title = t("enlarge");
    zoom.setAttribute("aria-haspopup", "dialog");
    zoom.append(img);
    zoom.onclick = () => {
      const dialog = document.createElement("dialog"), close = label("button", "close"), full = img.cloneNode();
      dialog.className = "ai-lightbox";
      dialog.setAttribute("aria-label", t("artwork"));
      close.type = "button";
      close.className = "ghost-button";
      close.onclick = full.onclick = () => dialog.close();
      dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
      dialog.onclose = () => dialog.remove();
      const bar = controls();
      bar.append(close);
      dialog.append(full, bar);
      root.append(dialog);
      dialog.showModal();
    };
    box.append(zoom, controls());
    return box;
  }
  const paragraph = text => Object.assign(document.createElement("p"), { textContent: text });

  async function previewSvg(content) {
    // Decode a standalone drawing as an isolated image. Never insert model markup
    // into the live document or expose an executable SVG download.
    const start = content.search(/<svg[\s>]/), end = content.indexOf("</svg>", start);
    if (start < 0 || end < 0 || end - start > 100000) return null;
    const source = content.slice(start, end + 6);
    if (/<[!?](?!\-\-)|<(?:script|foreignObject|image|animate\w*|set|style)\b|\son\w+\s*=/i.test(source)) return null;
    const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
    if (svg.localName !== "svg" || svg.namespaceURI !== "http://www.w3.org/2000/svg" ||
        svg.querySelector("parsererror") || svg.querySelectorAll("*").length > 2000) return null;
    for (const node of [svg, ...svg.querySelectorAll("*")]) {
      if (node.namespaceURI !== svg.namespaceURI) return null;
      for (const attr of node.attributes) {
        if (attr.localName === "href" && !attr.value.startsWith("#")) return null;
      }
    }
    const view = svg.viewBox.baseVal;
    const width = view.width || svg.width.baseVal.value, height = view.height || svg.height.baseVal.value;
    if (!(width > 0 && height > 0)) return null;
    const scale = Math.min(2, 2048 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    svg.setAttribute("width", canvas.width);
    svg.setAttribute("height", canvas.height);
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }));
    try {
      await image.decode();
      canvas.getContext("2d").drawImage(image, 0, 0);
      const png = await new Promise(resolve => canvas.toBlob(resolve));
      if (!png) return null;
      let before = content.slice(0, start), after = content.slice(end + 6);
      if (/(?:^|\n)\s*```(?:svg|xml)?\s*$/i.test(before) && /^\s*```/.test(after)) {
        before = before.slice(0, before.lastIndexOf("```"));
        after = after.slice(after.indexOf("```") + 3);
      }
      const body = document.createElement("div"), details = document.createElement("details");
      details.append(label("summary", "svgSource"), paragraph(source));
      if (before.trim()) body.append(paragraph(before.trim()));
      body.append(picture(png, svg.getAttribute("aria-label")), details);
      if (after.trim()) body.append(paragraph(after.trim()));
      return body;
    } finally { URL.revokeObjectURL(image.src); }
  }

  function append(role, body, result, original) {
    const item = document.createElement("article"), head = document.createElement("div");
    item.className = "ai-message " + role;
    head.className = "ai-row";
    const meta = document.createElement("strong");
    if (!result) { meta.dataset.label = "you"; meta.textContent = t("you"); }
    else {
      const { input_tokens: input, output_tokens: output } = result.usage;
      meta.textContent = result.model;
      if (Number.isInteger(input) && Number.isInteger(output)) {
        const counter = name => Object.assign(document.createElement("span"), { textContent: t(name) });
        const left = counter("input"), right = counter("output");
        left.dataset.label = "input"; right.dataset.label = "output";
        meta.append(" · " + input + " ", left, " / " + output + " ", right, " tokens");
      }
      if (Number.isSafeInteger(result.estimatedNano)) meta.append(" · ≈" + costLabel(result.estimatedNano));
      if (original) {
        const button = label("button", body.querySelector("img") ? "copyText" : "copy");
        button.type = "button";
        button.onclick = async () => {
          try { await navigator.clipboard.writeText(original); button.textContent = t("copied"); }
          catch {
            const details = body.querySelector("details");
            if (details) details.open = true;
            const range = document.createRange(); range.selectNodeContents(body);
            getSelection().removeAllRanges(); getSelection().addRange(range);
          }
        };
        head.append(button);
      }
    }
    head.prepend(meta); item.append(head, body); el.Log.append(item);
    const img = body.querySelector("img");
    if (img) img.onload = () => {
      if (el.Log.lastChild === item) el.Log.parentElement.scrollTop = el.Log.parentElement.scrollHeight;
    };
    el.Log.parentElement.scrollTop = el.Log.parentElement.scrollHeight;
  }
  // A hint only. A guess must never initiate a billable image request.
  function looksLikeImage(prompt) {
    if (/\b(?:svg|html|xml)\b|代码|代碼|矢量|向量圖/i.test(prompt)) return false;
    return /^(?:(?:请|請|麻烦|幫我|帮我|给我|給我|你|能不能|可以|用\s*GPT\s*Image)\s*)*(?:画|畫|绘制|繪製|生图|生圖|(?:生成|制作|做|创作|创建).{0,36}(?:图|圖|画|畫|照片|海报|海報|壁纸|壁紙))/i.test(prompt)
      || /^(?:please\s+)?(?:draw\b|paint\b|(?:generate|create|make)\b.{0,40}\b(?:image|picture|photo|illustration|poster|wallpaper)\b)/i.test(prompt);
  }
  async function request(action) {
    if (busy || (!config && action !== "status")) return;
    const payload = action === "status" ? {} : { revision: config.revision };
    if (action === "catalog" || action === "save") payload.key = el.Key.value.trim();
    if (action === "save") {
      if (payload.key && (el.Log.childElementCount || config.connected) && !confirm(t("resetKey"))) return;
      Object.assign(payload, { model: el.Model.value, limit: Number(el.Limit.value), effort: el.Effort.value });
    }
    const sending = action === "send" || action === "image";
    const prompt = el.Prompt.value.trim();
    if (sending) {
      if (el.Send.disabled) return;
      if (action === "image") payload.prompt = prompt;
      else if (notice !== "chooseImage" && looksLikeImage(prompt)) {
        notice = "chooseImage"; error = false; render(); return;
      } else payload.messages = [...messages, { role: "user", content: prompt }];
      if (payload.messages?.length > 41 || new Blob([JSON.stringify(payload)]).size > 128 * 1024) {
        notice = "ai_length"; error = true; render(); return;
      }
    }
    busy = action; error = false;
    notice = ({ send: "sending", image: "generating", save: "saving", catalog: "fetching" })[action] || "";
    render();
    try {
      const response = await fetch("/api/workflow/ai/" + action, {
        method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.code);
      notice = "";
      if (action === "catalog") {
        ids = result.models; loaded = true;
        el.Search.value = ""; showModels(el.Model.value || config.model); notice = "found";
      } else if (sending) {
        let body;
        if (action === "image") {
          const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(result.png)
            : Uint8Array.from(atob(result.png), ch => ch.charCodeAt(0));
          body = picture(new Blob([bytes], { type: "image/png" }), prompt);
          try { await body.querySelector("img").decode(); }
          catch {
            URL.revokeObjectURL(body.querySelector("img").src);
            throw new Error("ai_image_invalid");
          }
        } else {
          body = await previewSvg(result.text).catch(() => null) || paragraph(result.text);
          messages.push(payload.messages.at(-1), { role: "assistant", content: result.text });
        }
        append("user", paragraph(prompt));
        append("assistant", body, result, result.text);
        if (result.recorded === false) { notice = "lost"; error = true; }
        el.Prompt.value = "";
      } else {
        if (action === "forget" || payload.key) clearChat();
        config = result;
        if (action === "save") {
          el.Key.value = ""; el.Search.value = ""; showModels(config.model);
          notice = "done";
        } else {
          resetForm();
          if (action === "forget") notice = "removed";
        }
      }
    } catch (e) {
      error = true;
      notice = Object.hasOwn(copy, e.message) ? e.message : sending ? "uncertain" : "failed";
    } finally {
      if (sending || action === "save" || action === "forget") await loadBalance();
      busy = ""; render();
      if (sending && !root.hidden) el.Prompt.focus({ preventScroll: true });
    }
  }
  el.Key.oninput = () => { loaded = false; ids = !el.Key.value && config.model ? [config.model] : [];
    el.Search.value = ""; showModels(config.model); notice = ""; error = false; render(); };
  el.Search.oninput = () => { showModels(el.Model.value); render(); };
  for (const node of [el.Model, el.Effort, el.Limit]) node.onchange = () => { notice = ""; error = false; render(); };
  el.Fetch.onclick = () => request("catalog");
  el.Save.onclick = () => request("save");
  el.Forget.onclick = () => { if (confirm(t("confirm"))) request("forget"); };
  el.Retry.onclick = () => request("status");
  el.Cancel.onclick = () => { resetForm(); notice = ""; error = false; render(); };
  el.New.onclick = () => { if (confirm(t("reset"))) { clearChat(); notice = ""; error = false; render(); } };
  el.Send.onclick = () => request("send");
  el.Image.onclick = () => request("image");
  el.Prompt.oninput = () => { if (notice === "chooseImage") notice = ""; render(); };
  el.Prompt.onkeydown = event => {
    if (event.ctrlKey && event.key === "Enter" && !event.isComposing && !event.repeat) el.Send.click();
  };
  let started = false;
  window.ConsoleAI = {
    translate,
    hasDraft: () => Boolean(busy || editing || savingBalance || changed() || el.Prompt.value || el.Log.childElementCount),
    activate() {
      if (!readingBalance && !editing) void loadBalance();
      if (!started) { started = true; void request("status"); }
      if (!checked || Date.now() - lastRead > 60000 || (weekly?.resetsAt && weekly.resetsAt * 1000 <= Date.now())) void refreshUsage();
    }
  };
  translate();
})();
