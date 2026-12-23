(() => {
  "use strict";
  const root = document.getElementById("consoleAiView");
  if (!root) return;
  const copy = {
    estimate: ["本机估算", "Local estimate"], editBalance: ["校准余额", "Set balance"],
    apiLeft: ["接口预计剩余", "Est. API balance"], ledger: ["用量与余额明细", "Usage and balance details"],
    showUsd: ["点击显示美元余额", "Click to show US dollars"],
    showPct: ["点击显示剩余百分比", "Click to show percentage remaining"],
    sendingHelp: ["发送与计费说明", "Sending & API costs"],
    web: ["联网搜索", "Web search"], searchSend: ["搜索", "Search"],
    searching: ["正在搜索公开网页…", "Searching the web…"],
    notion: ["Notion", "Notion"], stopNotion: ["本次不查 Notion", "Skip Notion this time"],
    readingNotion: ["正在查阅 Notion 并准备回答…", "Consulting Notion and preparing a reply…"],
    notionScope: ["只读查阅，相关文字会随本次消息发给 OpenAI。", "Read only. Relevant text goes to OpenAI with this message."],
    notionSource: ["Notion 来源", "Notion sources"],
    ai_notion_unavailable: ["未能读取 Notion。请检查 Codex 的 Notion 连接和页面权限。", "Could not read Notion. Check the Notion connection in Codex and page access."],
    ai_notion_missing: ["没有找到可用的 Notion 正文。请附上页面链接或用引号标出标题。", "No matching Notion text. Paste a page link or put the title in quotes."],
    ai_notion_index: ["未找到 Random Realm 下的 Agent.md。请贴出 Notion 页面链接。", "Could not locate Agent.md under Random Realm. Paste the Notion page link."],
    ai_notion_ambiguous: ["匹配到多个 Notion 页面。请贴出具体链接或用引号标出完整标题。", "Multiple Notion matches. Paste a link or quote the exact page title."],
    searched: ["已联网搜索", "Searched the web"],
    webScope: ["仅本次联网，仅使用输入框里的文字。搜索服务可能收到查询内容，按用量计费。", "This search uses only the current message. Search providers may receive queries. Usage charges apply."],
    noSources: ["搜索已完成，接口未提供可点击的来源。", "Search completed without linked sources."],
    ai_web_incomplete: ["未确认联网搜索完成。请先核对用量，未自动重发。", "Web search was not confirmed. Check usage before retrying. No automatic retry."],
    ai_web_unsupported: ["当前模型或项目不支持此搜索请求。可更换模型或关闭联网搜索。", "This model or project could not run the search. Change models or turn off web search."],
    ai_web_files: ["联网搜索只用当前文字。请移除附件，或关闭联网搜索后分析附件。", "Web search is text only. Remove files or turn off web search to analyze them."],
    start: ["校准余额", "Starting balance"], spent: ["本机已用", "Local spend"], left: ["预计剩余", "Est. remaining"],
    amount: ["平台当前余额（美元）", "Platform balance (USD)"], date: ["下次核对日期（可选）", "Review date (optional)"],
    apply: ["确认校准", "Confirm balance"], back: ["取消", "Cancel"],
    balanceHelp: ["输入平台显示的余额，保存后从该金额重新累计本页费用。不会充值或更改账单。", "Enter the balance shown on the platform. This restarts the local estimate without changing your bill."],
    scope: ["仅估算本机 API 对话，不含其他应用。", "Local API chats only. Other apps are excluded."],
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
    connection: ["模型与连接", "Model & API"], chat: ["智能对话", "API chats"],
    repoSource: ["本机仓库 · 免费查询", "Local repository · No API charge"],
    githubSource: ["GitHub · 只读查询", "GitHub · Read only"],
    repoPreview: ["预览摘录", "Preview excerpt"],
    repoAttach: ["附到下一条消息", "Attach to next message"],
    repoAttachHint: ["发送消息后，模型才能读到这段摘录。", "The model receives this excerpt when you send your message."],
    repoLink: ["在 GitHub 打开 ↗", "Open on GitHub ↗"],
    repoCommitLink: ["查看提交 ↗", "View commit ↗"],
    tokens: ["词元", "tokens"], provider: ["OpenAI 接口", "OpenAI API"],
    accept: ["确定", "OK"], dismiss: ["取消", "Cancel"], nameChat: ["对话名称", "Chat name"],
    disconnected: ["尚未连接", "Not connected"],
    threads: ["历史对话", "Chats"], findChat: ["搜索对话标题", "Search chat titles"],
    noChats: ["没有匹配的对话", "No matching chats"], untitled: ["新对话", "New chat"],
    rename: ["重命名", "Rename"], remove: ["删除对话", "Delete chat"], draft: ["草稿", "Draft"],
    older: ["加载更早的消息", "Load earlier messages"], total: ["本对话", "This chat"],
    archive: ["归档", "Archive"], archived: ["已移入归档", "Moved to archive"],
    knowledge: ["个人知识库", "Personal knowledge"], knowledgeOn: ["已开启", "On"], knowledgeOff: ["已关闭", "Off"],
    knowledgeUse: ["在聊天中使用", "Use in chats"],
    knowledgeHint: ["偏好按密钥在本机加密保存。开启后，通用背景和最多 3 个匹配主题会随普通消息发给 OpenAI。项目问题可另查 Notion，发送前点输入框中的 Notion 即可跳过本次查阅。请勿填写密钥。",
      "Preferences are encrypted locally per key. When on, regular messages send your profile and up to 3 topics to OpenAI. Project questions can also read Notion. Click Notion in the composer to skip a lookup. Leave out secrets."],
    knowledgeProfile: ["通用背景与偏好", "Profile and preferences"], knowledgeTopics: ["按关键词匹配", "Topics by keyword"],
    knowledgeKeywords: ["关键词或别名，用逗号分隔", "Keywords or aliases, separated by commas"],
    knowledgeText: ["相关资料", "Background"], knowledgeAdd: ["+ 添加主题", "+ Add topic"],
    knowledgeNew: ["新主题", "New topic"], knowledgeRemove: ["移除主题", "Remove topic"],
    knowledgeSave: ["保存", "Save"], knowledgeIncluded: ["已附知识库资料", "Knowledge included"],
    knowledgeInvalid: ["请检查主题关键词和内容是否完整。", "Check the keywords and text for each topic."],
    ai_knowledge_changed: ["其他窗口已修改知识库，请复制未保存的内容后重新打开。", "Knowledge changed elsewhere. Copy unsaved edits before reopening."],
    ai_knowledge_keywords: ["每个主题需填写 1 到 12 个关键词。", "Enter 1 to 12 keywords per topic."],
    ai_knowledge_secret: ["请移除密钥或令牌后再保存。", "Remove keys or tokens before saving."],
    undo: ["撤销", "Undo"], restore: ["恢复", "Restore"], expires: ["到期", "Expires"],
    archiveEmpty: ["暂无归档对话", "No archived chats"],
    clearArchive: ["清空全部", "Clear all"], purge: ["永久删除", "Delete permanently"],
    purgeOne: ["永久删除这条归档对话及其附件？此操作无法撤销。", "Permanently delete this archived chat and its files? This cannot be undone."],
    purgeAll: ["永久删除全部归档对话及其附件？此操作无法撤销。", "Permanently delete all archived chats and their files? This cannot be undone."],
    archivePolicy: ["保留 7 天，最多 25 条。超过 256 MiB 时从最早的开始清理，保留最新一条。", "Kept for 7 days, up to 25 chats. Above 256 MiB, older chats are removed first. The newest is kept."],
    savedDraft: ["草稿已保存", "Draft saved"], savingDraft: ["正在保存草稿…", "Saving draft…"],
    draftFailed: ["草稿未保存，请保留当前页面并重试。", "Draft not saved. Keep this page open and retry."],
    saveAgain: ["重试保存", "Retry save"], reload: ["重新读取对话", "Reload chat"],
    chat_changed: ["另一窗口已更改此对话。请先复制本页草稿，再重新读取。", "This chat changed in another window. Copy your draft before reloading."],
    reloadConfirm: ["重新读取将替换本页未保存的草稿，继续吗？", "Reloading replaces the unsaved draft in this window. Continue?"],
    unsaved: ["回复未能存入历史，请先复制或下载。不要重复发送。", "Reply not saved. Copy or download it before leaving. Do not resend."],
    attach: ["添加附件", "Add files"], drop: ["松开以添加到当前对话", "Drop to attach to this chat"],
    attaching: ["正在保存附件…", "Saving files…"], detach: ["移除附件", "Remove file"],
    imagesReady: ["张图片已添加", "images attached"], imageReady: ["张图片已添加", "image attached"],
    readImages: ["点「发送」可一起分析", "Choose Send to analyze together"],
    uploadCount: ["正在保存第", "Saving file"],
    autoScope: ["「发送」可根据对话生图，每次最多一张。生图工具会增加输入用量，图片另计费。", "Send can generate one image on request. The image tool adds input tokens. Image charges apply."],
    fileHint: ["可拖放文件或粘贴截图 · 最多 8 个，单个 12 MB，合计 20 MB", "Drop files or paste screenshots · 8 files, 12 MB each, 20 MB total"],
    chat_file_limit: ["最多 8 个附件，单个不超过 12 MB，合计不超过 20 MB。", "Up to 8 files, 12 MB each and 20 MB total."],
    chat_file_type: ["文件格式无效。支持静态图片、PDF、Office、UTF-8 文本和代码。", "Use a still image, PDF, Office document, UTF-8 text or code file."],
    fileError: ["未添加", "Not added"],
    saveFile: ["下载附件", "Download file"], reuse: ["用作参考图", "Use as reference"],
    viewFile: ["预览附件", "Preview file"], copyCode: ["复制代码", "Copy code"],
    code: ["代码", "Code"], truncated: ["仅预览文件开头，下载可查看全文。", "Preview truncated. Download to read the entire file."],
    describe: ["请分析所附内容并概括重点。", "Analyze the attachments and summarize the key points."],
    retryFile: ["重新加载图片", "Reload image"], reuseText: ["再次编辑", "Edit prompt"],
    template: ["常用提示", "Prompts"], summarize: ["总结文档", "Summarize"], compare: ["对比文件", "Compare files"],
    analyze: ["分析图片", "Analyze image"], reviewCode: ["检查代码", "Review code"],
    summarizePrompt: ["请概括附件的主要内容，列出关键结论、依据和待办事项。", "Summarize the attachments, including conclusions, evidence and next steps."],
    comparePrompt: ["请对比附件，用表格列出差异、影响及需要核对的地方。", "Compare the attachments in a table with differences, impact and points to verify."],
    analyzePrompt: ["请描述图片中的内容，识别可见文字，并指出值得关注的细节。", "Describe the image, transcribe visible text and point out notable details."],
    reviewCodePrompt: ["请检查这段代码的逻辑和边界情况，指出具体位置并给出修改建议。", "Review the code for logic and edge cases. Identify specific locations and suggest fixes."],
    saved: ["已保存", "Saved"], setup: ["待设置", "Set up"], loading: ["正在读取…", "Loading…"],
    keys: ["管理密钥 ↗", "Manage keys ↗"], key: ["项目密钥", "Project API key"],
    keep: ["留空使用已保存的密钥", "Leave blank to keep saved key"],
    fetch: ["获取模型", "Fetch models"], fetching: ["获取中…", "Fetching…"],
    choose: ["选择模型", "Choose a model"], search: ["搜索模型名称", "Search models"],
    model: ["对话模型", "Chat model"], none: ["没有匹配的模型", "No matching models"],
    more: ["其他模型", "Other models"], text: ["常用文本模型", "Text models"],
    effort: ["推理强度", "Reasoning"], auto: ["模型默认", "Default"], low: ["低", "Low"], medium: ["中", "Medium"], high: ["高", "High"],
    xhigh: ["极高", "XHigh"], max: ["最高", "Max"],
    voice: ["语音音色", "Voice"], interrupted: ["已打断", "Interrupted"],
    voiceHelp: ["最小化后，录音和通话会继续。听写会将录音发给 OpenAI，文字可编辑。实时通话会发送语音和近期聊天文字，自动保存文字记录。语音按 API 计费。", "Recording and calls continue when minimized. Dictation sends audio to OpenAI for editable text. Live calls send audio and recent chat text, and save transcripts. API charges apply."],
    voice_repo: ["请说出要查询的本地仓库名称。", "Please name the local repository to look up."],
    limit: ["输出上限（词元）", "Output cap · tokens"], save: ["保存设置", "Save settings"],
    limitHelp: ["推理和正文共用这个上限。按实际用量计费，回复可能提前结束。", "Reasoning and visible text share this cap. Usage is billed as generated. Replies can finish sooner."],
    outputCapped: ["已达输出上限，回复不完整", "Output cap reached, partial reply"],
    ai_output_cap: ["已达输出上限，未收到正文。请提高上限或拆分问题，未自动重发。", "Output cap reached before any text was returned. Raise the cap or split the task. No automatic retry."],
    cancel: ["撤销修改", "Discard changes"], forget: ["移除密钥", "Remove key"],
    confirm: ["移除本机密钥、连接设置和余额估算？加密历史仍在本机，重新连接相同密钥后可查看。", "Remove this key, settings and balance estimate? Encrypted local history will be available when you reconnect the same key."],
    billing: ["赠额与到期日 ↗", "Credit grants ↗"], usage: ["接口用量 ↗", "API usage ↗"],
    plan: ["订阅用量 ↗", "Plan usage ↗"],
    cost: ["按接口用量计费，赠额用完后可能使用付费余额。", "Billed to your API project. Paid credits may be used when grants run out."],
    newChat: ["新对话", "New chat"], empty: ["今天有什么安排？", "What’s on your mind?"],
    tools: ["添加附件和工具", "Add files and tools"], liveChat: ["实时语音对话", "Live voice"],
    stopWeb: ["关闭联网搜索", "Turn off web search"],
    steps: ["填写密钥，获取模型，选好后保存。", "Enter a key, fetch models, then select one and save."],
    placeholder: ["有问题，尽管问", "Ask anything"], send: ["发送", "Send"],
    history: ["发送时最多包含最近 20 轮对话。附件和生成图合计最多 8 个、20 MB，优先本次上传和最近的图片。", "Send includes up to 20 recent turns. Uploads and generated images share an 8-file, 20 MB limit. Current uploads and recent images take priority."],
    generating: ["正在生成图片…", "GPT Image is creating your picture…"],
    savePng: ["保存 PNG", "Save PNG"],
    copyImage: ["复制图片", "Copy image"], copyText: ["复制原文", "Copy original"],
    copyFailed: ["复制失败，请右键复制图片或保存 PNG。", "Copy failed. Right-click the image to copy or save the PNG."],
    enlarge: ["放大查看", "Enlarge image"], close: ["关闭", "Close"],
    svgSource: ["查看 SVG 源码", "View SVG source"], artwork: ["图片预览", "Image preview"],
    ai_image_request: ["无法生成图片，请检查描述及项目的生图权限。", "Check the prompt and your project's image generation access."],
    ai_image_invalid: ["未收到有效图片，请先核对 API 用量。没有自动重试。", "No valid image received. Check API usage. No automatic retry was made."],
    resetKey: ["替换密钥会重置余额估算并切换到对应的本机历史。继续吗？", "Replacing the key resets the balance estimate and switches to its local history. Continue?"],
    you: ["你", "You"], input: ["输入", "in"], output: ["输出", "out"],
    sending: ["正在发送…", "Sending…"], thinking: ["正在思考…", "Thinking…"],
    nextDraft: ["写下一条，按 Enter 排队发送…", "Write a follow-up and press Enter to queue…"],
    stopReply: ["停止生成", "Stop generating"], stopping: ["正在停止…", "Stopping…"],
    stopped: ["已停止生成，已产生的用量可能计费。", "Generation stopped. Usage so far may be billed."],
    queueNext: ["本轮完成后发送", "Send after this reply"],
    queued: ["已排队，离开此对话后只保留草稿", "Queued. Leaving this chat keeps it as a draft."],
    unqueue: ["取消排队", "Cancel queue"],
    stopFailed: ["没能确认停止，正在核对当前回复。", "Stop not confirmed. Checking the current reply."],
    unanswered: ["未收到回复，可重新编辑上面的问题。", "No reply received. You can edit the message above."],
    saving: ["正在保存…", "Saving…"],
    found: ["已获取模型", "Models found"], done: ["设置已保存", "Settings saved"],
    pending: ["请先保存或撤销修改。", "Save or discard changes before sending."],
    removed: ["已移除此电脑上的连接。", "Connection removed from this PC."],
    ai_key: ["请检查项目密钥。", "Check your project API key."],
    ai_permission: ["当前密钥缺少权限，请核对项目设置。", "Check your project and key permissions."],
    ai_limit: ["请核对 API 余额和速率限制。", "Check API credit balance and rate limits."],
    ai_quota: ["项目可用额度不足，请检查余额和消费上限。", "Project quota exhausted. Check your balance and spending limit."],
    ai_timeout: ["上次请求超时。", "The previous request timed out."],
    ai_connect_timeout: ["连接 API 超时，请检查网络或代理。", "API connection timed out. Check your network or proxy."],
    ai_read_timeout: ["本机等待 API 回复超时。", "Console timed out waiting for the API."],
    ai_request_timeout: ["上游接收请求超时（408）。", "The server timed out receiving the request (408)."],
    ai_gateway_timeout: ["上游网关等待回复超时（504）。", "The upstream gateway timed out (504)."],
    ai_stream_interrupted: ["回复中途断开。", "The response stream was interrupted."],
    keptMessage: ["消息已保留，未自动重发。重试前请核对用量。", "Message kept. No automatic retry. Check usage before resending."],
    provider_unreachable: ["连接失败或中途断开。请检查网络和代理，核对用量后再试。", "Connection failed or was interrupted. Check your network, proxy and usage before retrying."],
    provider_http_error: ["接口服务出错，未自动重发。请先核对用量。", "API service error. Check usage before retrying. No automatic retry."],
    provider_response_too_large: ["接口回复过大，未能载入。请先核对用量。", "API response too large to load. Check usage before retrying."],
    invalid_provider_response: ["未收到可用的模型回复。请先核对用量。", "No usable model reply. Check usage before retrying."],
    ai_payload: ["请求过大，请缩小图片、减少附件或新建对话。", "Request too large. Resize images, remove files or start a new chat."],
    ai_picture_input: ["接口无法读取图片。请检查文件或另存为 PNG 或 JPEG 后重试。", "The API could not read an image. Check your files or export as PNG or JPEG."],
    ai_moderated: ["接口拒绝了这次图片请求，请检查描述和参考图片。", "The API declined this image request. Review the prompt and references."],
    ai_tool_unsupported: ["当前模型或项目不支持对话生图。请切换到支持生图的模型。", "Image generation in chat is unavailable. Choose a model with image generation support."],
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
  const chinese = () => document.documentElement.lang.startsWith("zh");
  const t = name => (copy[name] || copy.failed)[chinese() ? 0 : 1];
  function localized(node, update) {
    node.dataset.aiLocalized = "";
    node.refreshTranslation = update;
    update();
  }
  function message(node, key) {
    if (key) node.dataset.label = key;
    else delete node.dataset.label;
    node.textContent = key ? t(key) : "";
  }
  root.innerHTML = `
    <dialog id="aiQuestion" aria-labelledby="aiQuestionTitle">
      <form method="dialog" novalidate>
        <h2 id="aiQuestionTitle"></h2>
        <div id="aiQuestionDetail" hidden></div>
        <input id="aiChatName" maxlength="100" autocomplete="off" hidden>
        <div class="ai-row">
          <button id="aiDismiss" type="button" class="ghost-button" data-label="dismiss"></button>
          <button id="aiAccept" type="submit" class="ghost-button primary-action" value="accept"></button>
        </div>
      </form>
    </dialog>
    <dialog id="aiKnowledgeEditor" aria-labelledby="aiKnowledgeTitle">
      <form id="aiKnowledgeForm" autocomplete="off" novalidate>
        <div class="ai-row">
          <h2 id="aiKnowledgeTitle" data-label="knowledge"></h2>
          <label><input type="checkbox" id="aiKnowledgeUse"><span data-label="knowledgeUse"></span></label>
        </div>
        <p class="ai-note" data-label="knowledgeHint"></p>
        <div id="aiKnowledgeBody">
          <label for="aiKnowledgeProfile" data-label="knowledgeProfile"></label>
          <textarea id="aiKnowledgeProfile" maxlength="1000" rows="4"></textarea>
          <div class="ai-row"><strong data-label="knowledgeTopics"></strong>
            <button id="aiKnowledgeAdd" type="button" data-label="knowledgeAdd"></button></div>
          <div id="aiKnowledgeTopics"></div>
        </div>
        <div class="ai-row">
          <span id="aiKnowledgeError" role="alert"></span>
          <button type="button" id="aiKnowledgeCancel" class="ghost-button" data-label="dismiss"></button>
          <button type="submit" id="aiKnowledgeSave" class="ghost-button primary-action" data-label="knowledgeSave"></button>
        </div>
      </form>
    </dialog>
    <div id="aiThreadMenu" popover="auto">
      <button id="aiThreadRemove" type="button">
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 5h14M7 5V2.5h6V5M5 5l1 12h8l1-12M8.5 8.5v5M11.5 8.5v5"/>
        </svg><span data-label="remove"></span>
      </button>
    </div>
    <aside class="panel ai-sidebar">
      <div class="ai-row"><h2 data-label="threads"></h2>
        <button type="button" class="ghost-button primary-action" id="aiNew" data-label="newChat"></button></div>
      <input id="aiFilter" type="search" autocomplete="off">
      <div id="aiThreads"></div>
      <div class="ai-row" id="aiUndoBar" hidden>
        <span role="status" data-label="archived"></span>
        <button type="button" id="aiUndo" data-label="undo"></button>
      </div>
      <details id="aiArchive" hidden>
        <summary><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
          <path d="M2 3h16v4H2zM3.5 7v10h13V7M8 10.5h4"/>
        </svg><span data-label="archive"></span><span id="aiArchiveTotal"></span></summary>
        <div id="aiArchiveList"></div>
        <div id="aiArchiveFooter" hidden>
          <p class="ai-note" data-label="archivePolicy"></p>
          <button type="button" id="aiClearArchive" data-label="clearArchive"></button>
        </div>
      </details>
      <button id="aiKnowledge" type="button" aria-haspopup="dialog" hidden>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
          <path d="M10 5Q6 2 2 4v12q4-2 8 1 4-3 8-1V4q-4-2-8 1v12"/>
        </svg><span data-label="knowledge"></span><span id="aiKnowledgeState"></span>
      </button>
      <details id="aiSettings">
      <summary><svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
        <path d="M2.5 6H6m5 0h6.5m-15 8H10m5 0h2.5"/><circle cx="8.5" cy="6" r="2.4"/><circle cx="12.5" cy="14" r="2.4"/>
      </svg><span data-label="connection"></span><span class="ai-chip" id="aiState"></span></summary>
      <div class="ai-connection">
      <details id="aiCredentials">
        <summary><svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="6.5" cy="6.5" r="4"/><path d="m9.5 9.5 7.5 7.5m-4-4 2-2m.5 4.5 2-2"/>
        </svg><span id="aiKeyLabel" data-label="key"></span><span id="aiKeyMask" aria-hidden="true">••••••••</span></summary>
        <input id="aiKey" aria-labelledby="aiKeyLabel" type="password" autocomplete="new-password" autocapitalize="off" spellcheck="false" maxlength="8192">
        <div class="ai-row">
          <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer" data-label="keys"></a>
          <button type="button" id="aiForget" data-label="forget"></button>
        </div>
      </details>
      <div class="ai-model-choice">
        <div class="ai-row"><label for="aiModel" data-label="model"></label><span id="aiCount"></span>
          <button type="button" id="aiFetch"></button>
        </div>
        <input id="aiSearch" type="search" autocomplete="off" hidden>
        <select id="aiModel"></select>
      </div>
      <div class="ai-options">
        <label><span data-label="effort"></span><select id="aiEffort">
          <option value="" data-label="auto"></option><option value="low" data-label="low"></option>
          <option value="medium" data-label="medium"></option><option value="high" data-label="high"></option>
          <option value="xhigh" data-label="xhigh" hidden disabled></option><option value="max" data-label="max" hidden disabled></option>
        </select></label>
        <label><span data-label="limit"></span><select id="aiLimit"></select></label>
      </div>
      <label class="ai-row ai-voice-choice"><span data-label="voice"></span><select id="aiVoiceName">
        <option value="marin">Marin</option><option value="cedar">Cedar</option><option value="alloy">Alloy</option>
        <option value="coral">Coral</option><option value="sage">Sage</option><option value="verse">Verse</option>
      </select></label>
      <div class="ai-row ai-links">
        <button type="button" id="aiCancel" data-label="cancel"></button>
        <button type="button" id="aiRetry" data-label="retry"></button>
        <button type="button" class="ghost-button primary-action" id="aiSave" data-label="save"></button>
      </div>
      </div></details>
    </aside>
    <div class="panel ai-chat" id="aiChat">
      <div class="ai-row ai-heading"><div><h2 id="aiTitle"></h2><div id="aiActive"></div></div>
        <div class="ai-row"><button type="button" id="aiRename" data-label="rename"></button>
          <button type="button" id="aiDelete" data-label="remove"></button></div>
        <div id="aiBudget">
          <button type="button" id="aiUnit" aria-describedby="aiBudgetTip">
            <svg viewBox="0 0 28 28" width="25" height="25" aria-hidden="true">
              <circle cx="14" cy="14" r="11.5" class="ai-track"/>
              <circle cx="14" cy="14" r="11.5" pathLength="100" transform="rotate(-90 14 14)" id="aiRing"/>
              <path d="M14 7.8 20.2 14 14 20.2 7.8 14Z" fill="currentColor"/>
            </svg>
            <span id="aiBudgetValue">—</span>
            <span id="aiAlertDot" hidden aria-hidden="true"></span>
          </button>
          <button type="button" id="aiBreakdown" aria-controls="aiLedger" aria-expanded="false">
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </button>
          <div id="aiBudgetTip" role="tooltip">
            <div class="ai-row"><span data-label="apiLeft"></span><strong id="aiBudgetSummary"></strong></div>
            <div class="ai-note" id="aiUnitHint"></div>
            <div id="aiTipWarning" hidden></div>
          </div>
          <section id="aiLedger" aria-labelledby="aiFundsTitle" hidden>
            <div class="ai-row">
              <h2 id="aiFundsTitle" data-label="provider"></h2>
              <span class="ai-chip" data-label="estimate"></span>
            </div>
            <div class="ai-row ai-total"><span data-label="left"></span><strong id="aiLeft">—</strong></div>
            <progress id="aiSpendBar" max="100" hidden></progress>
            <div class="ai-row ai-stats">
              <span><span data-label="spent"></span> <strong id="aiSpent">—</strong></span>
              <span><span data-label="start"></span> <strong id="aiStart">—</strong></span>
            </div>
            <div class="ai-note"><div data-label="scope"></div><div id="aiReview"></div></div>
            <div id="aiWarning" role="status" hidden></div>
            <div class="ai-row">
              <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener noreferrer" data-label="rateGuide"></a>
              <a href="https://platform.openai.com/usage" target="_blank" rel="noopener noreferrer" data-label="usage"></a>
            </div>
            <div class="ai-row">
              <a href="https://platform.openai.com/settings/organization/billing/credit-grants" target="_blank" rel="noopener noreferrer" data-label="billing"></a>
              <button type="button" class="ghost-button" id="aiAdjust" aria-controls="aiEditor" aria-expanded="false" data-label="editBalance"></button>
            </div>
            <form id="aiEditor" novalidate hidden>
              <p class="ai-note" data-label="balanceHelp"></p>
              <div class="ai-options">
                <label><span data-label="amount"></span><input id="aiAmount" type="text" inputmode="decimal" autocomplete="off" maxlength="9" placeholder="0.00" required></label>
                <label><span data-label="date"></span><input id="aiDate" type="date"></label>
              </div>
              <div class="ai-row"><button type="button" id="aiBack" data-label="back"></button>
                <button type="submit" class="ghost-button primary-action" id="aiApply" data-label="apply"></button></div>
              <span role="alert" id="aiMoneyError"></span>
            </form>
            <details id="aiSubscription">
              <summary><span id="aiPlan">ChatGPT</span> · <span data-label="weekly"></span></summary>
              <div class="ai-weekly">
                <div class="ai-row ai-stats">
                  <span><span data-label="used"></span> <strong id="aiUsed">—</strong></span>
                  <span><span data-label="remaining"></span> <strong id="aiRemaining">—</strong></span>
                </div>
                <progress id="aiMeter" max="100" hidden></progress>
                <div class="ai-row ai-stats"><span data-label="resetAt"></span><strong id="aiReset">—</strong></div>
                <div class="ai-note"><div data-label="source"></div><div id="aiCheck" role="status"></div></div>
                <div class="ai-row">
                  <a href="https://chatgpt.com/settings/usage" target="_blank" rel="noopener noreferrer" data-label="plan"></a>
                  <button type="button" id="aiRefresh" data-label="refresh"></button>
                </div>
              </div>
            </details>
          </section>
        </div>
      </div>
      <div class="ai-body" id="aiBody">
        <div id="aiEmpty"><strong data-label="empty"></strong><span id="aiGuide"></span></div>
        <button id="aiOlder" type="button" data-label="older" hidden></button>
        <div id="aiLog" role="log"></div>
      </div>
      <div class="ai-row"><div id="aiNotice" role="status"></div>
        <button type="button" id="aiReload" data-label="reload" hidden></button>
        <a id="aiTimeoutUsage" href="https://platform.openai.com/usage" target="_blank" rel="noopener noreferrer" data-label="usage" hidden></a></div>
      <div class="ai-compose">
        <div id="aiQueueBar" hidden><span role="status" data-label="queued"></span>
          <button type="button" id="aiUnqueue" data-label="unqueue"></button></div>
        <input id="aiPicker" hidden multiple type="file">
        <div id="aiWriteBox">
          <div id="aiFiles"></div>
          <button type="button" id="aiMore" popovertarget="aiToolbox">
            <svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 12h16M12 4v16"/></svg>
          </button>
          <button type="button" id="aiWebChip" hidden><span data-label="web"></span> ×</button>
          <button type="button" id="aiNotionChip" hidden><span>Notion</span> ×</button>
          <div id="aiMeasure" aria-hidden="true"></div>
          <textarea id="aiPrompt" rows="1" maxlength="24000" autocomplete="off"></textarea>
          <div id="aiVoiceButtons">
            <label id="aiQuickChoice"><span id="aiQuickLabel" aria-hidden="true"></span>
              <select id="aiQuickEffort"></select>
            </label>
            <button type="button" id="aiDictate" disabled>
              <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" aria-hidden="true">
                <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/>
              </svg>
            </button>
            <button type="button" id="aiVoiceCall" disabled>
              <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" aria-hidden="true">
                <path d="M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4"/>
              </svg>
            </button>
            <button type="button" id="aiStop" hidden>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="12" height="12" rx="2"/></svg>
            </button>
            <button type="button" id="aiSend" hidden>
              <svg width="23" height="23" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 20V4M5 11l7-7 7 7"/>
              </svg>
            </button>
          </div>
        </div>
        <section id="aiVoicePanel" hidden>
          <div class="ai-row">
            <button type="button" class="ghost-button" id="aiVoiceCancel">
              <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg>
            </button>
            <canvas id="aiWave" width="150" height="52" aria-hidden="true"></canvas>
            <strong id="aiVoiceState" role="status"></strong><span id="aiVoiceTime"></span>
            <div class="ai-voice-actions">
              <button type="button" class="ghost-button" id="aiMute"></button>
              <button type="button" class="ghost-button" id="aiVoiceStop">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
                <span></span>
              </button>
              <button type="button" class="ghost-button" id="aiVoiceSend"></button>
            </div>
          </div>
          <div id="aiVoiceHeard" dir="auto"></div><div id="aiVoiceSaid" dir="auto"></div>
        </section>
        <div id="aiVoiceError" role="alert"></div>
        <div id="aiToolbox" popover="auto">
            <button type="button" id="aiAttach">
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                <path d="m20 11-8.7 8.7a5.65 5.65 0 0 1-8-8l9-9A4 4 0 0 1 18 8.4l-9 9a2 2 0 0 1-2.8-2.8l8.4-8.4"/>
              </svg><span data-label="attach"></span>
            </button>
            <button type="button" class="ghost-button" id="aiWeb" aria-pressed="false" aria-describedby="aiWebHint">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4">
                <circle cx="10" cy="10" r="8"/><ellipse cx="10" cy="10" rx="3.5" ry="8"/><path d="M2 10h16"/>
              </svg><span data-label="web"></span>
            </button>
            <button type="button" id="aiNotion" aria-pressed="false" aria-describedby="aiWebHint">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
                <rect x="2" y="2" width="16" height="16" rx="3"/><path d="M7 15V5.5l6 9V5"/>
              </svg><span data-label="notion"></span>
            </button>
            <button type="button" id="aiLiveShortcut"><span data-label="liveChat"></span></button>
            <select id="aiTemplates">
              <option value="" data-label="template"></option><option value="summarize" data-label="summarize"></option>
              <option value="compare" data-label="compare"></option><option value="analyze" data-label="analyze"></option>
              <option value="reviewCode" data-label="reviewCode"></option>
            </select>
          <button type="button" id="aiHelp" aria-expanded="false" aria-controls="aiHelpText" data-label="sendingHelp"></button>
          <div class="ai-note" id="aiHelpText" hidden>
            <div data-label="history"></div><div id="aiToolInfo"></div><div data-label="cost"></div>
            <div data-label="voiceHelp"></div>
          </div>
          <div class="ai-note" id="aiFileHint" role="status"></div>
          <div class="ai-note" id="aiDraft" role="status"></div>
        </div>
        <div class="ai-note" id="aiWebHint" hidden></div>
      </div>
      <div class="ai-drop" data-label="drop" hidden id="aiDrop"></div>
    </div>`;
  const el = Object.fromEntries([...root.querySelectorAll("[id]")].map(node => [node.id.slice(2), node]));
  el.VoiceSend.append(el.Send.querySelector("svg").cloneNode(true));
  el.LiveShortcut.prepend(el.VoiceCall.querySelector("svg").cloneNode(true));
  el.WebChip.prepend(el.Web.querySelector("svg").cloneNode(true));
  el.NotionChip.prepend(el.Notion.querySelector("svg").cloneNode(true));
  el.WriteBox.onclick = event => {
    if (event.target === el.WriteBox) el.Prompt.focus({ preventScroll: true });
  };
  const closeTools = () => el.Toolbox.hidePopover();
  function positionTools() {
    if (!el.Toolbox.matches(":popover-open")) return;
    const rect = el.More.getBoundingClientRect();
    const above = rect.top - 16, below = innerHeight - rect.bottom - 16;
    const box = el.Toolbox;
    box.style.maxHeight = Math.max(above, below, 120) + "px";
    box.style.left = Math.max(8, Math.min(rect.left, innerWidth - box.offsetWidth - 8)) + "px";
    box.style.top = Math.max(8, above >= box.offsetHeight || above >= below
      ? rect.top - box.offsetHeight - 8 : rect.bottom + 8) + "px";
  }
  el.Toolbox.ontoggle = positionTools;
  new ResizeObserver(positionTools).observe(el.Toolbox);
  new MutationObserver(() => { if (root.hidden) closeTools(); }).observe(root, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("resize", positionTools);
  window.addEventListener("scroll", positionTools);
  // Measure the compact lane even when the editor spans the full row. Measuring
  // the expanded textarea itself would make near-threshold lines oscillate.
  function fitComposer() {
    if (!el.WriteBox.clientWidth) return;
    const value = el.Prompt.value;
    if (el.Measure.textContent !== value) el.Measure.textContent = value;
    const multiline = value.includes("\n") || el.Measure.scrollWidth > el.Measure.clientWidth;
    el.WriteBox.classList.toggle("multiline", multiline);
    if (!CSS.supports("field-sizing", "content")) {
      el.Prompt.style.height = "auto";
      el.Prompt.style.height = el.Prompt.scrollHeight + "px";
    }
  }
  new ResizeObserver(fitComposer).observe(el.Measure);
  // Follow the latest reply as the composer grows, unless the reader scrolled up.
  let bodyHeight = 0;
  new ResizeObserver(() => {
    if (bodyHeight && el.Body.scrollHeight - el.Body.scrollTop - bodyHeight <= 2) {
      el.Body.scrollTop = el.Body.scrollHeight;
    }
    bodyHeight = el.Body.clientHeight;
  }).observe(el.Body);
  let config, busy = "", notice = "", error = false, ids = [], loaded = false, rejectedNames = "";
  function ask(key, action = "accept", name = null, detail = "") {
    if (el.Question.open) return Promise.resolve(false);
    message(el.QuestionTitle, key);
    el.QuestionDetail.hidden = !detail;
    el.QuestionDetail.textContent = detail;
    el.Accept.classList.toggle("ai-danger", action === "purge");
    message(el.Accept, action);
    el.ChatName.hidden = name === null;
    el.ChatName.value = name || "";
    el.Accept.disabled = name !== null && !el.ChatName.value.trim();
    el.ChatName.oninput = () => { el.Accept.disabled = !el.ChatName.value.trim(); };
    el.Dismiss.onclick = () => el.Question.close("cancel");
    el.Question.returnValue = "";
    return new Promise(resolve => {
      el.Question.onclose = () => {
        const accepted = el.Question.returnValue === "accept";
        const value = el.ChatName.value.trim();
        el.ChatName.value = "";
        resolve(accepted && (name === null || value));
      };
      el.Question.showModal();
      if (name !== null) { el.ChatName.focus(); el.ChatName.select(); }
      else el.Dismiss.focus();
    });
  }
  let weekly = null, reading = false, checked = false, lastRead = 0, expiry;
  function renderUsage() {
    const locale = chinese() ? "zh-CN" : "en-US";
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
  const unitKey = "console.ai.balanceUnit";
  let showDollars = false;
  try { showDollars = localStorage.getItem(unitKey) === "usd"; } catch {}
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
    const remaining = Math.max(0, initial - spent);
    const percent = available && initial > 0 ? 100 * (remaining / initial) : null;
    const percentText = percent === null ? "—" : percent > 0 && percent < 0.1 ? "<0.1%"
      : percent > 99.9 && percent < 100 && spent ? ">99.9%" : Number(percent.toFixed(1)) + "%";
    const amount = available ? dollars(remaining) : "—";
    el.Start.textContent = set ? dollars(initial) : "—";
    el.Spent.textContent = balance && !balanceError ? costLabel(balance.spentNano) : "—";
    el.Left.textContent = amount;
    el.SpendBar.hidden = percent === null;
    el.SpendBar.value = percent ?? 0;
    el.SpendBar.setAttribute("aria-label", t("apiLeft"));
    const low = available && (percent === null || percent <= 10);
    el.SpendBar.classList.toggle("near-limit", low);
    el.Ring.setAttribute("stroke-dasharray", (percent ?? 0) + " 100");
    el.Budget.classList.toggle("near-limit", low);
    const summary = percent === null ? amount : percentText + " · " + amount;
    const hint = percent === null ? t("ledger") : t(showDollars ? "showPct" : "showUsd");
    el.BudgetValue.textContent = !available ? "—"
      : (showDollars || percent === null ? amount : percentText);
    el.BudgetSummary.textContent = summary;
    el.UnitHint.textContent = hint;
    el.Unit.setAttribute("aria-label", t("apiLeft") + " " + summary + " · " + hint);
    el.Breakdown.setAttribute("aria-label", t("ledger"));
    el.Breakdown.title = t("ledger");
    const warnings = [];
    if (balanceError) warnings.push(t("syncFailed"));
    else if (past) warnings.push(t("due"));
    if (balance?.unpriced) warnings.push(balance.unpriced + " " + t("unpriced"));
    el.Warning.textContent = el.TipWarning.textContent = warnings.join(" · ");
    el.AlertDot.hidden = el.Warning.hidden = el.TipWarning.hidden = !warnings.length;
    el.Review.textContent = !balance ? "" : !set ? t("unset") : balance.reviewOn
      ? t("review") + " " + balance.reviewOn : new Date(balance.since * 1000).toLocaleDateString(chinese() ? "zh-CN" : "en-US");
    el.Adjust.disabled = !config || Boolean(busy || savingBalance || readingBalance);
    el.Apply.disabled = el.Back.disabled = el.Amount.disabled = el.Date.disabled = savingBalance || !!busy;
    el.Adjust.setAttribute("aria-expanded", String(!!editing));
    el.Editor.hidden = !editing;
  }
  function setLedger(open) {
    if (!open && savingBalance) return;
    if (!open && editing) closeBalance();
    el.Ledger.hidden = !open;
    el.Breakdown.setAttribute("aria-expanded", String(open));
    if (open) {
      el.Ledger.scrollTop = 0;
      if (!editing && !readingBalance) void loadBalance();
    } else {
      el.Subscription.open = false;
    }
  }
  el.Unit.onclick = () => {
    renderBalance();
    if (el.SpendBar.hidden) return setLedger(true);
    showDollars = !showDollars;
    try { localStorage.setItem(unitKey, showDollars ? "usd" : "percent"); } catch {}
    renderBalance();
  };
  el.Unit.onpointerenter = renderBalance;
  el.Breakdown.onclick = () => setLedger(el.Ledger.hidden);
  el.Help.onclick = () => {
    el.HelpText.hidden = !el.HelpText.hidden;
    el.Help.setAttribute("aria-expanded", String(!el.HelpText.hidden));
  };
  document.addEventListener("pointerdown", event => {
    if (!el.Ledger.hidden && !editing && !el.Budget.contains(event.target)) setLedger(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || el.Ledger.hidden || root.hidden || event.isComposing) return;
    setLedger(false);
    el.Breakdown.focus({ preventScroll: true });
  });
  el.Subscription.ontoggle = () => {
    if (!el.Subscription.open) return;
    if (!checked || Date.now() - lastRead > 60000 || (weekly?.resetsAt && weekly.resetsAt * 1000 <= Date.now()))
      void refreshUsage();
  };
  async function post(action, payload, keepalive = false) {
    const response = await fetch("/api/workflow/ai/" + action, {
      method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), keepalive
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
      const data = await post("balance", {});
      if (ticket === balanceTicket) { balance = data; balanceError = false; }
    } catch { if (ticket === balanceTicket) balanceError = true; }
    finally {
      if (ticket === balanceTicket) { readingBalance = false; renderBalance(); }
    }
  }
  function closeBalance() {
    editing = null; message(el.MoneyError, ""); render();
  }
  el.Back.onclick = closeBalance;
  el.Adjust.onclick = async () => {
    if (editing) return closeBalance();
    await loadBalance();
    if (!balance || balanceError || busy || !config || el.Ledger.hidden) return;
    editing = { id: balance.id, version: balance.version, revision: config.revision };
    el.Amount.value = "";
    el.Date.value = balance.reviewOn && new Date(balance.reviewOn + "T00:00:00") > new Date() ? balance.reviewOn : "";
    render(); el.Amount.focus();
  };
  el.Editor.onsubmit = async event => {
    event.preventDefault();
    if (!editing || savingBalance || busy) return;
    const amount = el.Amount.value.trim();
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(amount)) { message(el.MoneyError, "ai_amount"); return; }
    if (el.Date.validity.badInput) { message(el.MoneyError, "ai_review"); return; }
    savingBalance = true;
    ++balanceTicket; readingBalance = false; render();
    try {
      balance = await post("calibrate", { ...editing, startCents: Math.round(Number(amount) * 100), reviewOn: el.Date.value });
      balanceError = false; closeBalance();
    } catch (e) {
      message(el.MoneyError, Object.hasOwn(copy, e.message) ? e.message : "failed");
      if (e.message === "ai_meter_changed") {
        savingBalance = false;
        await loadBalance();
        if (editing && !balanceError) { editing.id = balance.id; editing.version = balance.version; }
      }
    } finally { savingBalance = false; render(); }
  };
  el.Refresh.onclick = () => { void refreshUsage(); void loadBalance(); };
  let current, chats = [], files = [], savedDraft = "", draftTimer, draftTask, olderThan, refreshTimer;
  const pending = new Map(), recoveries = new Map();
  let queued = null, newestSeq = 0;
  const activeBase = () => pending.get(current?.id)?.base ?? current?.activeBase;
  const atBottom = () => el.Body.scrollHeight - el.Body.scrollTop - el.Body.clientHeight < 16;
  const options = () => current || config;
  const changed = () => Boolean(config && (el.Key.value || options().model !== el.Model.value ||
    options().limit !== Number(el.Limit.value) || options().effort !== el.Effort.value));
  const waiting = (chat = current) => pending.get(chat?.id)?.kind || chat?.busy;
  const fromNotion = kind => kind === "notion" || kind === "notion-project";
  const waitLabel = kind => fromNotion(kind) ? "readingNotion" : kind === "web" ? "searching" : kind === "image" ? "generating" : "thinking";
  const chatTitle = chat => chat.title || pending.get(chat.id)?.prompt.slice(0, 48) || chat.preview || t("untitled");
  let sourceChoice = null, lastProject = false;
  function projectQuestion(prompt) {
    // Keep code and repository requests on the local read-only path.
    if (/(?:版本|发[布行]|發[布行]|推出|更新日志|更新日誌|哪一?版|几版|标签|標籤|\b(?:versions?|releases?|released|tags?|changelog)\b|\bv?\d+\.\d+(?:\.\d+)?\b)/i.test(prompt) &&
        !/画|畫|生成|写一|写个|设计|設計|文案|海报|海報|角色|人设|翻译|总结|分析|修改|修复|怎么|如何|\b(?:draw|generate|design|write|create|edit|fix|analyze|translate|summarize|how|portrait|character)\b/i.test(prompt)) return false;
    if (/仓库|倉庫|代码库|代碼庫|源码|源碼|分支|提交|github|gitlab|\b(?:repo(?:s|sitory|sitories)?|branch|commit|readme|source code)\b|\.(?:cs|py|js|json|ts|cpp|shader)\b/i.test(prompt)) return false;
    if (/\b(?:rr|random[\s-]*realm2?|my game|our game)\b|随机领域|隨機領域|我[们們]?(?:的|这款|這款|这个|這個)(?:游戏|遊戲)|\bc[-\s]?o[-\s]?s[-\s]?h[-\s]?a\b|\bmira\b|米拉|黑[猫貓](?:大王|国王|國王)|\b(?:infinite mirror|escape protocol)\b|无限镜|無限鏡/i.test(prompt)) return true;
    if (/(?:\brandy\b|black cat|黑[猫貓])/i.test(prompt) && /画|畫|头像|頭像|人设|人設|设定|設定|角色|外[观觀]|眼睛|造型|draw|avatar|character|portrait|design/i.test(prompt)) return true;
    if (!lastProject || prompt.length > 160) return false;
    return /^(?:那|还有|還有|再|她|他|它|眼睛|瞳色|发色|髮色|进度|進度|计划|計畫|这个游戏|這個遊戲|这款游戏|這款遊戲|what (?:about|colou?r)|how about|and |her |his |its )/i.test(prompt) &&
      /[发髮]色|头发|頭髮|眼睛|瞳[孔色]|衣服|造型|外[观觀]|设定|設定|角色|头像|頭像|[画畫]|[进進][度展]|[计計][划畫]|下一步|多人|建造|跑酷|冒[险險]|小游戏|小遊戲|剧情|劇情|\b(?:hair|eyes?|outfit|appearance|progress|plans?|next|adventure|parkour|multiplayer|building|story|draw|portrait)\b/i.test(prompt);
  }
  function sourceForTurn() {
    if (sourceChoice !== null) return sourceChoice;
    const prompt = el.Prompt.value.trim();
    const skip = /(?:不用|不要|别|別|不必|无需|無需|不查|不读|不讀|不看|不使用|不参考|跳过|without|skip|do not|don't|don’t|never).{0,18}(?:notion|知识库|知識庫|knowledge base)/i.test(prompt);
    const notion = /https:\/\/(?:[\w-]+\.)*notion\.(?:com|so|site)\//i.test(prompt) ||
      (/\bnotion\b/i.test(prompt) && /看|查|找|搜|读|讀|参[照考]|參[照考]|按|根据|根據|里|裡|上|设定|設定|总结|總結|^notion\s*[:： ]|\b(?:in|from|on|my|read|search|check|find|use|consult|look up)\b/i.test(prompt));
    if (!skip && notion) return "notion";
    if (/^(?:(?:请|請|帮我|幫我|麻烦|麻煩|你)\s*){0,4}(?:联网|聯網|上网|上網|網路|网络)\s*(?:查|搜)/.test(prompt) ||
        /^(?:please\s+)?(?:search (?:the web|online|the internet)|look up online|web search)\b/i.test(prompt)) return "web";
    if (!skip && projectQuestion(prompt)) return "notion-project";
    return "";
  }
  function toggleSource(source) {
    closeTools();
    const active = sourceForTurn();
    sourceChoice = active === source || (source === "notion" && fromNotion(active)) ? "" : source;
    if (notice === "ai_web_unsupported" || notice.startsWith("ai_notion_")) { notice = ""; error = false; }
    render();
    el.Prompt.focus({ preventScroll: true });
  }
  el.Web.onclick = () => toggleSource("web");
  el.Notion.onclick = () => toggleSource("notion");
  el.WebChip.onclick = () => el.Web.click();
  el.NotionChip.onclick = () => el.Notion.click();
  const unflushed = () => !!current && el.Prompt.value !== savedDraft;
  let voice, recent = [];
  const unavailable = () => Boolean(busy || !config || editing || savingBalance || voice?.active);
  const costSummary = chat => (chat.spentNano ? "≈" + costLabel(chat.spentNano) : chat.unpriced ? "—" : "$0.00") +
    (chat.unpriced ? " · " + chat.unpriced + " " + t("unpriced") : "");
  function renderChats() {
    const filter = el.Filter.value.trim().toLowerCase();
    // Keep the same click target when opening a chat redraws the sidebar
    // between the first and second clicks.
    const existing = new Map(Array.from(el.Threads.children, row => [row.dataset.chat, row]));
    const rows = [];
    for (const chat of chats) {
      const title = chatTitle(chat);
      if (!title.toLowerCase().includes(filter)) continue;
      const id = chat.id;
      let button = existing.get(id);
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "ai-thread";
        button.dataset.chat = id;
        button.append(document.createElement("strong"), document.createElement("span"));
        let opening;
        button.onclick = () => {
          if (current?.id !== id && !unavailable()) opening = navigate("open", { id });
        };
        button.ondblclick = async () => {
          await opening;
          if (current?.id === id && button.isConnected) el.Rename.click();
        };
      }
      button.setAttribute("aria-current", String(current?.id === chat.id));
      button.title = title;
      button.firstElementChild.textContent = title;
      const state = waiting(chat);
      const status = state ? t(waitLabel(state)) : chat.hasDraft ? t("draft") : "";
      button.lastElementChild.textContent = [status, chat.model, costSummary(chat)].filter(Boolean).join(" · ");
      button.oncontextmenu = event => {
        event.preventDefault();
        openThreadMenu(chat, button, event);
      };
      button.onkeydown = event => {
        if (event.key === "Delete" && !event.repeat) {
          event.preventDefault();
          removeChat(chat);
        }
      };
      rows.push(button);
    }
    if (rows.length !== existing.size || rows.some((row, i) => el.Threads.children[i] !== row)) {
      el.Threads.replaceChildren(...rows);
    }
    if (!rows.length) el.Threads.textContent = t(config?.connected ? "noChats" : "steps");
  }
  function canRemove(chat) {
    return chat && !unavailable() && !changed() && !waiting(chat) && !recoveries.has(chat.id);
  }
  function openThreadMenu(chat, button, event) {
    const menu = el.ThreadMenu, bounds = button.getBoundingClientRect();
    el.ThreadRemove.disabled = !canRemove(chat);
    el.ThreadRemove.onclick = () => { menu.hidePopover(); removeChat(chat); };
    menu.showPopover();
    const x = event.clientX || bounds.left + 12, y = event.clientY || bounds.bottom;
    menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + "px";
    menu.style.top = Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6)) + "px";
    el.ThreadRemove.focus({ preventScroll: true });
  }
  let archive = [], undoId, undoTimer, archiveRevision = 0;
  function archiveButton(action, title, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ai-" + action;
    button.title = t(action);
    button.setAttribute("aria-label", t(action) + " · " + title);
    button.disabled = unavailable();
    button.innerHTML = action === "restore"
      ? `<svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 3v5h5M3 8a7 7 0 1 1 .7 6"/>
        </svg>`
      : el.ThreadRemove.querySelector("svg").outerHTML;
    button.onclick = onClick;
    return button;
  }
  function renderArchive(items = archive) {
    archive = items;
    archiveRevision++;
    el.Archive.hidden = !config?.connected;
    if (!items.some(item => item.id === undoId)) el.UndoBar.hidden = true;
    const bytes = items.reduce((total, item) => total + item.bytes, 0);
    const size = bytes < 1048576 ? Math.ceil(bytes / 1024) + " KiB" : (bytes / 1048576).toFixed(1) + " MiB";
    el.ArchiveTotal.textContent = items.length ? items.length + " · " + size : "";
    el.ArchiveFooter.hidden = !items.length;
    el.ArchiveList.replaceChildren();
    if (!items.length) el.ArchiveList.append(label("span", "archiveEmpty"));
    for (const item of items) {
      const row = document.createElement("div"), info = document.createElement("div");
      const title = document.createElement("strong"), date = document.createElement("span");
      row.className = "ai-row";
      title.textContent = title.title = chatTitle(item);
      const expiry = new Date(item.expires);
      date.textContent = t("expires") + " " + expiry.toLocaleDateString(chinese() ? "zh-CN" : "en-US",
        { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
      const actions = document.createElement("span");
      actions.className = "ai-archive-actions";
      actions.append(archiveButton("restore", title.textContent, () => restoreChat(item, true)),
        archiveButton("purge", title.textContent, () => purgeArchive([item])));
      info.append(title, date); row.append(info, actions);
      el.ArchiveList.append(row);
    }
  }
  async function refreshArchive() {
    const revision = archiveRevision;
    if (!config?.connected) return;
    try {
      const data = await chatPost("archive");
      if (revision === archiveRevision) renderArchive(data.archive);
    } catch (e) { if (revision === archiveRevision) report(e); }
  }
  el.Archive.ontoggle = () => { if (el.Archive.open) void refreshArchive(); };
  el.ClearArchive.onclick = () => purgeArchive(archive);
  async function purgeArchive(selection) {
    if (unavailable() || !selection.length) return;
    const items = selection.map(({ id, version }) => ({ id, version }));
    const single = items.length === 1;
    const detail = single ? chatTitle(selection[0]) : t("archive") + " · " + el.ArchiveTotal.textContent;
    if (!await ask(single ? "purgeOne" : "purgeAll", "purge", null, detail) || unavailable()) return;
    busy = "purge"; render();
    try {
      const view = await chatPost("purge", { items });
      renderArchive(view.archive);
    } catch (e) { report(e); void refreshArchive(); }
    finally { busy = ""; render(); }
  }
  async function removeChat(chat) {
    if (!canRemove(chat)) return;
    const { id, version } = chat, active = id === current?.id;
    busy = "delete"; render();
    try {
      if (active) await flushDraft();
      const view = await chatPost("delete", active ? identity() : { id, version });
      if (active) {
        el.Filter.value = "";
        show(view);
      } else {
        chats = chats.filter(row => row.id !== id);
        renderChats(); renderArchive(view.archive);
      }
      const item = archive.find(row => row.id === id);
      if (!item) return;
      clearTimeout(undoTimer);
      undoId = id;
      const after = current?.id;
      el.Undo.onclick = () => restoreChat(item, active && current?.id === after);
      el.UndoBar.hidden = false;
      undoTimer = setTimeout(() => { el.UndoBar.hidden = true; }, 8000);
    } catch (e) { report(e); }
    finally { busy = ""; render(); }
  }
  async function restoreChat({ id, version }, activate) {
    if (unavailable()) return;
    if (changed() || waiting() || recoveries.has(current?.id)) activate = false;
    busy = "restore"; render();
    try {
      if (activate) await flushDraft();
      const view = await chatPost("restore", { id, version, activate });
      el.Filter.value = "";
      if (activate) show(view);
      else { updateRow(view.current); renderArchive(view.archive); }
    } catch (e) { report(e); void refreshArchive(); }
    finally { busy = ""; render(); }
  }
  function updateModelOptions(limit = Number(el.Limit.value) || 4096) {
    const family = el.Model.value.replace(/-\d{4}-\d{2}-\d{2}$/, "");
    const known = Object.hasOwn(config?.outputLimits || {}, family);
    const limits = known ? config.outputLimits[family] : config?.defaultLimits;
    if (limits && (family || !el.Limit.options.length)) {
      const maximum = limits.at(-1);
      el.Limit.replaceChildren(...limits.map(value => new Option(
        value.toLocaleString(chinese() ? "zh-CN" : "en-US") + (known && value === maximum ? " · " + t("max") : ""), String(value))));
      el.Limit.value = String(limits.filter(value => value <= limit).at(-1) ?? limits[0]);
    }
    el.Limit.title = t("limitHelp");
    for (const level of ["xhigh", "max"]) {
      const option = el.Effort.querySelector('option[value="' + level + '"]');
      option.disabled = option.hidden = !config?.extraEfforts?.[level]?.includes(family);
    }
    if (family && el.Effort.selectedOptions[0]?.disabled) el.Effort.value = "";
    el.QuickEffort.replaceChildren(...Array.from(el.Effort.options, option => option.cloneNode(true)));
  }
  function showModels(selection, limit) {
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
    updateModelOptions(limit);
    el.Count.textContent = loaded ? visible.length + " / " + ids.length : "";
    el.Search.hidden = !loaded || ids.length < 6;
  }
  function render() {
    renderBalance();
    const connected = config?.connected, dirty = changed(), locked = unavailable(), sending = waiting();
    const blocked = locked || !current || !!sending || recoveries.has(current?.id);
    el.State.textContent = t(connected ? "saved" : config || error ? "setup" : "loading");
    el.State.classList.toggle("ready", Boolean(connected));
    el.Key.placeholder = connected ? t("keep") : "sk-…";
    el.KeyMask.hidden = !connected || !!el.Key.value;
    el.Fetch.textContent = t(busy === "catalog" ? "fetching" : "fetch");
    for (const input of [el.Key, el.Effort, el.Limit, el.Search, el.Forget, el.Cancel]) input.disabled = locked || !!sending;
    el.Fetch.disabled = locked || !!sending || (!el.Key.value.trim() && !connected);
    el.Model.disabled = locked || !!sending || !ids.length;
    el.Save.disabled = locked || !!sending || !dirty || !el.Model.value || (pending.size > 0 && !!el.Key.value);
    el.Save.hidden = !!connected && !dirty;
    el.Forget.disabled = locked || pending.size > 0;
    el.Cancel.hidden = !dirty && !el.Search.value;
    el.Forget.hidden = !connected;
    el.Retry.hidden = Boolean(config || busy || !error);
    el.New.disabled = locked || dirty || !connected;
    el.Knowledge.hidden = !connected;
    el.Knowledge.disabled = locked || dirty || knowledgeLoading;
    el.Undo.disabled = locked;
    for (const button of el.Archive.querySelectorAll("button")) button.disabled = locked;
    el.Delete.disabled = el.Rename.disabled = blocked || dirty;
    el.Older.disabled = locked;
    el.Attach.disabled = el.Templates.disabled = blocked;
    el.Prompt.disabled = !current || (locked && busy !== "refresh" && busy !== "stop") || recoveries.has(current?.id);
    el.Prompt.readOnly = !!queued;
    el.QueueBar.hidden = !queued;
    voice?.render(blocked || dirty || !connected || current?.error === "uncertain", files.length, current?.id);
    el.More.title = t("tools");
    el.More.setAttribute("aria-label", t("tools"));
    el.Toolbox.setAttribute("aria-label", t("tools"));
    el.QuickChoice.title = t("effort");
    el.QuickEffort.setAttribute("aria-label", t("effort"));
    el.QuickEffort.value = current?.effort || "";
    el.QuickEffort.disabled = blocked || dirty;
    el.QuickLabel.textContent = t(current?.effort || "auto");
    const inFlight = !!sending && !sending.startsWith("voice-") && Number.isInteger(activeBase());
    el.Stop.hidden = !inFlight;
    el.Stop.disabled = locked || !inFlight;
    el.Stop.title = t(busy === "stop" ? "stopping" : "stopReply");
    el.Stop.setAttribute("aria-label", el.Stop.title);
    el.Dictate.hidden = !!sending;
    el.Send.hidden = !!queued || (!el.Prompt.value.trim() && !files.length);
    el.VoiceCall.hidden = !!sending || !el.Send.hidden;
    el.LiveShortcut.hidden = !el.VoiceCall.hidden;
    el.LiveShortcut.disabled = el.VoiceCall.disabled;
    el.LiveShortcut.title = el.VoiceCall.title;
    el.Prompt.placeholder = t(sending ? "nextDraft" : "placeholder");
    const source = sourceForTurn(), web = source === "web", notion = fromNotion(source);
    el.Notion.disabled = el.NotionChip.disabled = blocked || dirty;
    el.Notion.setAttribute("aria-pressed", String(notion));
    el.NotionChip.hidden = !notion;
    el.NotionChip.setAttribute("aria-label", t("stopNotion"));
    el.Web.disabled = blocked || dirty;
    el.Web.setAttribute("aria-pressed", String(web));
    el.WebChip.hidden = !web;
    el.WebChip.disabled = el.Web.disabled;
    el.WebChip.setAttribute("aria-label", t("stopWeb"));
    el.WebHint.hidden = !web && !notion;
    el.WebHint.textContent = t(notion ? "notionScope" : files.length ? "ai_web_files" : "webScope");
    el.ToolInfo.textContent = !web && current?.imageTool ? t("autoScope") : "";
    const pictures = files.filter(f => f.mime.startsWith("image/")).length;
    el.FileHint.textContent = pictures
      ? pictures + " " + t(pictures === 1 ? "imageReady" : "imagesReady") + " · " + t("readImages")
      : t("fileHint");
    el.Send.disabled = locked || !current || !!queued || recoveries.has(current?.id) || (!!sending && !inFlight)
      || dirty || (web && !!files.length) || !(el.Prompt.value.trim() || files.length);
    el.Send.title = t(sending ? "queueNext" : web ? "searchSend" : "send");
    el.Send.setAttribute("aria-label", el.Send.title);
    el.Title.textContent = current ? chatTitle(current) : t("chat");
    el.Active.textContent = current ? [current.model, t(current.effort || "auto"), current.limit.toLocaleString(chinese() ? "zh-CN" : "en-US") + " " + t("tokens"),
      t("total") + " " + costSummary(current)].join(" · ") : t(connected ? "loading" : "disconnected");
    el.Guide.textContent = connected ? "" : t("steps");
    el.Empty.hidden = el.Log.childElementCount > 0;
    el.Draft.textContent = !current || error || !(el.Prompt.value || files.length) ? "" : t(unflushed() ? "savingDraft" : "savedDraft");
    const kept = error && current?.error === notice && !current.busy &&
      ["ai_timeout", "ai_connect_timeout", "ai_read_timeout", "ai_request_timeout", "ai_gateway_timeout", "ai_stream_interrupted"].includes(notice);
    el.TimeoutUsage.hidden = !kept || notice === "ai_connect_timeout";
    el.Reload.hidden = kept || !error || !connected;
    el.Reload.textContent = t(notice === "draftFailed" ? "saveAgain" : "reload");
    el.Notice.classList.toggle("is-error", error);
    el.Notice.textContent = notice ? t(notice) : dirty && connected ? t("pending") : "";
    if (kept) el.Notice.append(" " + t("keptMessage"));
    if (notice === "chat_file_type" && rejectedNames) el.Notice.append(" " + t("fileError") + " · " + rejectedNames);
    if (batch && notice === "attaching") el.Notice.textContent = t("uploadCount") + " " + (batch.index + 1) + " / " + batch.queue.length;
    fitComposer();
  }
  function translate() {
    for (const node of root.querySelectorAll("[data-label]")) node.textContent = t(node.dataset.label);
    for (const node of root.querySelectorAll("[data-ai-localized]")) node.refreshTranslation?.();
    for (const [field, name] of [[el.Search, "search"], [el.Prompt, "placeholder"], [el.Filter, "findChat"]]) {
      field.placeholder = t(name); field.setAttribute("aria-label", t(name));
    }
    showModels(el.Model.value);
    el.Templates.setAttribute("aria-label", t("template"));
    el.ChatName.setAttribute("aria-label", t("nameChat"));
    el.ChatName.placeholder = t("nameChat");
    renderChats();
    renderArchive();
    renderUsage();
    render();
  }
  function resetForm() {
    el.Key.value = el.Search.value = "";
    el.Credentials.open = !config?.connected;
    loaded = false;
    ids = [...new Set([options().model, config.model].filter(Boolean))];
    el.Effort.value = options().effort;
    showModels(options().model, options().limit);
  }
  function clearChat() {
    clearTimeout(refreshTimer);
    previews.disconnect();
    for (const img of el.Log.querySelectorAll("img")) URL.revokeObjectURL(img.src);
    el.Log.replaceChildren();
    el.Older.hidden = true;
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
    if (alt) img.alt = alt;
    else localized(img, () => { img.alt = t("artwork"); });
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
          message(status, "copied");
        } catch { message(status, "copyFailed"); }
        timer = setTimeout(() => message(status, ""), 3500);
      };
      save.href = img.src;
      save.download = filename;
      const reuse = label("button", "reuse");
      reuse.type = "button";
      reuse.onclick = () => {
        reuse.closest("dialog")?.close();
        attachFiles([new File([blob], filename, { type: blob.type })]);
      };
      row.className = "ai-picture-actions";
      row.append(copy, save, reuse, status);
      return row;
    }
    const zoom = document.createElement("button");
    zoom.type = "button";
    localized(zoom, () => { zoom.title = t("enlarge"); });
    zoom.setAttribute("aria-haspopup", "dialog");
    zoom.append(img);
    zoom.onclick = () => {
      const dialog = document.createElement("dialog"), close = label("button", "close"), full = img.cloneNode();
      dialog.className = "ai-lightbox";
      if (!alt) localized(full, () => { full.alt = t("artwork"); });
      localized(dialog, () => { dialog.setAttribute("aria-label", t("artwork")); });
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

  // Build a small safe subset of Markdown. Never inject HTML or load remote images.
  function codeBlock(title, text) {
    const pre = document.createElement("pre"), head = document.createElement("div");
    const code = document.createElement("code"), copy = label("button", "copyCode");
    head.className = "ai-row"; head.append(title || label("span", "code"));
    code.textContent = text;
    copy.type = "button";
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(code.textContent); copy.textContent = t("copied"); }
      catch { getSelection().selectAllChildren(code); }
    };
    head.append(copy); pre.append(head, code);
    return pre;
  }
  function formatReply(text) {
    if (text.includes("<svg") || !/```|\*\*|^#{1,4} |^[-*] |`/m.test(text)) return paragraph(text);
    const body = document.createElement("div");
    body.className = "ai-formatted";
    let block = null, lines = [];
    function flushCode() {
      if (block === null) return;
      body.append(codeBlock(block, lines.join("\n")));
      lines = []; block = null;
    }
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*```/.test(line)) {
        if (block === null) block = line.trim().slice(3, 43);
        else flushCode();
      } else if (block !== null) lines.push(line);
      else {
        const row = document.createElement("div");
        if (/^#{1,4} /.test(line)) row.className = "ai-subhead";
        const parts = line.replace(/^#{1,4} /, "").replace(/^[-*] /, "• ").split(/(\*\*[^*]+\*\*|`[^`]+`)/);
        parts.forEach((part, index) => {
          if (index % 2 === 0) row.append(part);
          else {
            const bold = part.startsWith("*"), node = document.createElement(bold ? "b" : "code");
            node.textContent = bold ? part.slice(2, -2) : part.slice(1, -1);
            row.append(node);
          }
        });
        body.append(row);
      }
    }
    flushCode();
    return body;
  }
  function webReply(result) {
    // API offsets count Unicode code points rather than JS UTF-16 code units.
    const text = Array.from(result.text.replace(/\u0001/g, " "));
    const sources = [], chunks = [];
    let cursor = 0;
    const notes = [...result.citations].sort((a, b) => a.end - b.end);
    for (const { start, end, url, title } of notes) {
      let link;
      try { link = new URL(url); } catch { continue; }
      if (!["http:", "https:"].includes(link.protocol) || link.username || link.password) continue;
      const span = text.slice(start, end).join("").trim();
      // Replace a citation marker only. An annotation may cover the actual claim.
      const marker = /^(?:\uE200cite[^\uE201]*\uE201|\[\d+\]|\(?\[[^\]\n]*\]\(https?:\/\/[^\n]+\)\)?)$/u.test(span);
      chunks.push(text.slice(cursor, Math.max(cursor, marker ? start : end)).join(""));
      cursor = Math.max(cursor, end);
      const anchor = document.createElement("a");
      anchor.href = link.href;
      anchor.className = "ai-citation";
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = (sources.length + 1) + " · " + link.hostname.replace(/^www\./, "");
      anchor.title = title || link.href;
      chunks.push("\u0001" + sources.length + "\u0001");
      sources.push(anchor);
    }
    chunks.push(text.slice(cursor).join(""));
    const body = formatReply(chunks.join(""));
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) if (walker.currentNode.data.includes("\u0001")) nodes.push(walker.currentNode);
    for (const node of nodes) node.replaceWith(...node.data.split(/\u0001(\d+)\u0001/).map(
      (part, index) => index % 2 ? sources[Number(part)] : part));
    if (!sources.length) body.append(label("span", "noSources"));
    return body;
  }
  function append(role, body, result, original, target = el.Log) {
    const item = document.createElement("article"), head = document.createElement("div");
    item.className = "ai-message " + role;
    head.className = "ai-row";
    const meta = document.createElement("strong");
    if (!result) {
      meta.dataset.label = "you"; meta.textContent = t("you");
      const edit = label("button", "reuseText");
      edit.type = "button";
      edit.onclick = () => insertPrompt(original);
      head.append(edit);
    }
    else {
      const { input_tokens: input, output_tokens: output } = result.usage;
      if (result.localRepo) message(meta, result.github ? "githubSource" : "repoSource");
      else meta.textContent = [result.model, result.imageModel].filter(Boolean).join(" · ");
      if (result.interrupted) meta.append(" · ", label("span", "interrupted"));
      if (result.outputCapped) meta.append(" · ", label("span", "outputCapped"));
      if (result.searched) meta.append(" · ", label("span", "searched"));
      if (result.knowledgeCount) meta.append(" · ", label("span", "knowledgeIncluded"), " × " + result.knowledgeCount);
      if (Number.isInteger(input) && Number.isInteger(output)) {
        const counter = name => Object.assign(document.createElement("span"), { textContent: t(name) });
        const left = counter("input"), right = counter("output");
        left.dataset.label = "input"; right.dataset.label = "output";
        meta.append(" · " + input + " ", left, " / " + output + " ", right, " ", label("span", "tokens"));
      }
      if (Number.isSafeInteger(result.estimatedNano)) meta.append(" · ≈" + costLabel(result.estimatedNano));
      if (original) {
        const button = label("button", body.querySelector("img") ? "copyText" : "copy");
        button.type = "button";
        button.onclick = async () => {
          try { await navigator.clipboard.writeText(original); button.textContent = t("copied"); }
          catch {
            const live = item.lastElementChild;
            const details = live.querySelector("details");
            if (details) details.open = true;
            const range = document.createRange(); range.selectNodeContents(live);
            getSelection().removeAllRanges(); getSelection().addRange(range);
          }
        };
        head.append(button);
      }
    }
    head.prepend(meta); item.append(head, body);
    if (result?.notionSources?.length) {
      const sources = document.createElement("div");
      sources.className = "ai-notion-sources";
      sources.append(label("span", "notionSource"));
      for (const page of result.notionSources) {
        if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(page.id)) continue;
        const a = document.createElement("a");
        a.href = "https://app.notion.com/p/" + page.id.replaceAll("-", "");
        a.textContent = page.title + " ↗";
        a.target = "_blank"; a.rel = "noopener noreferrer";
        sources.append(a);
      }
      item.append(sources);
    }
    target.append(item);
  }
  // A hint only. A guess must never initiate a billable image request.
  function looksLikeImage(prompt) {
    if (/\b(?:svg|html|xml)\b|代码|代碼|矢量|向量圖/i.test(prompt)) return false;
    return /^(?:(?:请|請|麻烦|幫我|帮我|给我|給我|你|能不能|可以|用\s*GPT\s*Image)\s*)*(?:画|畫|绘制|繪製|生图|生圖|(?:生成|制作|做|创作|创建).{0,36}(?:图|圖|画|畫|照片|海报|海報|壁纸|壁紙))/i.test(prompt)
      || /^(?:please\s+)?(?:draw\b|paint\b|(?:generate|create|make)\b.{0,40}\b(?:image|picture|photo|illustration|poster|wallpaper)\b)/i.test(prompt);
  }
  const chatPost = (action, args = {}, keepalive = false) =>
    post("chat-" + action, { revision: config.revision, ...args }, keepalive);
  const identity = () => ({ id: current.id, version: current.version });
  let knowledgeLoading = false, knowledgeSnapshot = null;
  function knowledgeState(enabled) {
    message(el.KnowledgeState, enabled ? "knowledgeOn" : "knowledgeOff");
  }
  function addTopic(topic) {
    const box = document.createElement("details"), title = document.createElement("summary");
    const keywords = Object.assign(document.createElement("input"), { maxLength: 160, value: topic?.keywords || "" });
    const text = Object.assign(document.createElement("textarea"), { maxLength: 1200, rows: 4, value: topic?.text || "" });
    const name = document.createElement("label"), body = document.createElement("label");
    const remove = label("button", "knowledgeRemove");
    remove.type = "button";
    remove.onclick = () => { box.remove(); el.KnowledgeAdd.disabled = false; };
    const update = () => { title.textContent = keywords.value.trim() || t("knowledgeNew"); };
    localized(title, update);
    keywords.oninput = update;
    name.append(label("span", "knowledgeKeywords"), keywords);
    body.append(label("span", "knowledgeText"), text);
    box.append(title, name, body, remove);
    el.KnowledgeTopics.append(box);
    el.KnowledgeAdd.disabled = el.KnowledgeTopics.childElementCount >= 20;
    if (!topic) { box.open = true; keywords.focus(); }
  }
  el.KnowledgeAdd.onclick = () => addTopic();
  el.Knowledge.onclick = async () => {
    const revision = config.revision;
    knowledgeLoading = true; el.Knowledge.disabled = true;
    try {
      const data = await chatPost("knowledge");
      if (revision !== config?.revision || root.hidden) return;
      knowledgeSnapshot = { revision, version: data.version };
      knowledgeState(data.enabled);
      el.KnowledgeUse.checked = data.enabled;
      el.KnowledgeProfile.value = data.profile;
      el.KnowledgeAdd.disabled = false;
      data.topics.forEach(addTopic);
      message(el.KnowledgeError, "");
      el.KnowledgeEditor.showModal();
      el.KnowledgeBody.scrollTop = 0;
    } catch (e) { report(e); }
    finally { knowledgeLoading = false; render(); }
  };
  el.KnowledgeCancel.onclick = () => el.KnowledgeEditor.close();
  el.KnowledgeEditor.oncancel = event => { if (el.KnowledgeSave.disabled) event.preventDefault(); };
  el.KnowledgeEditor.onclose = () => {
    knowledgeSnapshot = null;
    el.KnowledgeProfile.value = "";
    el.KnowledgeTopics.replaceChildren();
  };
  el.KnowledgeForm.onsubmit = async event => {
    event.preventDefault();
    if (!knowledgeSnapshot || el.KnowledgeSave.disabled) return;
    const topics = [];
    for (const box of el.KnowledgeTopics.children) {
      const keywords = box.querySelector("input"), text = box.querySelector("textarea");
      if (!keywords.value.trim() || !text.value.trim()) {
        box.open = true;
        (keywords.value.trim() ? text : keywords).focus();
        return message(el.KnowledgeError, "knowledgeInvalid");
      }
      topics.push({ keywords: keywords.value, text: text.value });
    }
    el.KnowledgeBody.inert = el.KnowledgeUse.disabled = el.KnowledgeCancel.disabled = el.KnowledgeSave.disabled = true;
    try {
      const saved = await chatPost("knowledge-save", { ...knowledgeSnapshot, enabled: el.KnowledgeUse.checked,
        profile: el.KnowledgeProfile.value, topics });
      knowledgeState(saved.enabled);
      el.KnowledgeEditor.close();
    } catch (e) {
      message(el.KnowledgeError, Object.hasOwn(copy, e.message) ? e.message : "failed");
    } finally {
      el.KnowledgeBody.inert = el.KnowledgeUse.disabled = el.KnowledgeCancel.disabled = el.KnowledgeSave.disabled = false;
    }
  };
  function report(e, fallback = "failed") {
    error = true;
    notice = Object.hasOwn(copy, e.message) ? e.message : fallback;
    render();
  }
  function updateRow(row) {
    chats = [row, ...chats.filter(item => item.id !== row.id)].sort((a, b) => b.updated - a.updated);
    if (current?.id === row.id) current = row;
    renderChats();
  }
  async function flushDraft() {
    clearTimeout(draftTimer);
    if (draftTask) await draftTask;
    if (!unflushed() || busy === "prepare" || busy === "refresh") return;
    if (notice === "chat_changed" || notice === "ai_changed") throw new Error(notice);
    const draft = el.Prompt.value, target = identity();
    const request = pending.get(target.id);
    // chat-send advances the version once when it accepts the request.
    if (request) target.version = Math.max(target.version, request.base + 1);
    draftTask = (async () => {
      const row = await chatPost("draft", { ...target, draft }, new Blob([JSON.stringify(draft)]).size < 62000);
      if (current?.id !== row.id || current.version > row.version) return;
      savedDraft = draft;
      updateRow(row);
      if (notice === "draftFailed") { error = false; notice = ""; }
    })();
    try { await draftTask; }
    finally { draftTask = null; render(); }
  }
  const saveDraft = () => flushDraft().catch(e => report(e, "draftFailed"));
  function onInput() {
    if (!["chat_changed", "ai_changed"].includes(notice)) { notice = ""; error = false; }
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 300);
    render();
  }
  function insertPrompt(text) {
    if (el.Prompt.disabled || el.Prompt.readOnly) return;
    const end = el.Prompt.value.length;
    if (end + text.length + (end ? 1 : 0) > el.Prompt.maxLength) return report(new Error("ai_length"));
    el.Prompt.setRangeText((end ? "\n" : "") + text, end, end, "end");
    el.Prompt.focus();
    onInput();
  }
  window.addEventListener("pagehide", () => { if (unflushed()) void saveDraft(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && unflushed()) void saveDraft(); });

  const bytesOf = value => Uint8Array.fromBase64 ? Uint8Array.fromBase64(value)
    : Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
  function encodeFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = () => reject(new Error("chat_file_type"));
      reader.readAsDataURL(file);
    });
  }
  // Load binary contents only when visible. Revoke all URLs on navigation.
  const previews = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      previews.unobserve(entry.target);
      entry.target.loadPreview();
    }
  }, { rootMargin: "250px" });
  function lazy(node, load) {
    node.loadPreview = async () => {
      try { await load(); }
      catch {
        if (!node.isConnected) return;
        const retry = label("button", "retryFile");
        retry.type = "button"; retry.onclick = node.loadPreview;
        node.replaceChildren(retry);
      }
    };
    previews.observe(node);
  }
  function revoke(node) {
    for (const img of node.querySelectorAll("img")) URL.revokeObjectURL(img.src);
    for (const item of node.querySelectorAll(".ai-file-preview")) previews.unobserve(item);
  }
  async function fileBlob(id, file) {
    const result = await chatPost("file", { id, file: file.id });
    return new Blob([bytesOf(result.data)], { type: file.mime });
  }
  async function previewFile(id, file, source) {
    const blob = await fileBlob(id, file);
    if (!source.isConnected || id !== current?.id) return;
    const url = URL.createObjectURL(blob), link = label("a", "saveFile");
    link.href = url; link.download = file.name;
    const image = file.mime.startsWith("image/");
    if (!image && !file.mime.startsWith("text/")) {
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
      return;
    }
    const dialog = document.createElement("dialog"), close = label("button", "close");
    const bar = document.createElement("div"), title = document.createElement("span");
    dialog.className = "ai-lightbox ai-file-view";
    dialog.setAttribute("aria-label", file.name);
    if (image) {
      const img = new Image();
      img.src = url; img.alt = file.name; img.onclick = () => dialog.close();
      dialog.append(img);
    } else {
      const pre = document.createElement("pre");
      pre.textContent = await blob.slice(0, 65536).text();
      dialog.append(pre);
      if (blob.size > 65536) dialog.append(label("p", "truncated"));
    }
    title.textContent = file.name;
    close.type = "button"; close.className = "ghost-button"; close.onclick = () => dialog.close();
    bar.className = "ai-picture-actions";
    bar.append(title, link, close); dialog.append(bar);
    dialog.onclose = () => { URL.revokeObjectURL(url); dialog.remove(); };
    root.append(dialog); dialog.showModal();
  }
  function chips(items, draft) {
    const group = document.createElement("div"), id = current.id;
    group.className = "ai-chips";
    for (const file of items) {
      const chip = document.createElement("div"), main = document.createElement("button");
      const preview = document.createElement("span"), name = document.createElement("span");
      chip.className = "ai-file";
      main.type = "button";
      const fileAction = /^(?:image|text)\//.test(file.mime) ? "viewFile" : "saveFile";
      localized(main, () => { main.title = file.name + " · " + t(fileAction); });
      name.textContent = file.name;
      preview.className = "ai-file-preview";
      preview.textContent = file.name.split(".").pop().toUpperCase().slice(0, 5);
      if (file.mime.startsWith("image/")) lazy(preview, async () => {
        const blob = await fileBlob(id, file);
        if (!preview.isConnected) return;
        const img = new Image();
        img.src = URL.createObjectURL(blob); img.alt = file.name;
        preview.replaceChildren(img);
      });
      main.append(preview, name);
      main.onclick = async () => {
        try { await previewFile(id, file, main); } catch (e) { report(e); }
      };
      chip.append(main);
      if (draft) {
        const remove = document.createElement("button");
        remove.type = "button"; remove.textContent = "×";
        localized(remove, () => {
          remove.title = t("detach");
          remove.setAttribute("aria-label", t("detach") + " " + file.name);
        });
        remove.onclick = () => changeFiles([], file.id);
        chip.append(remove);
      }
      group.append(chip);
    }
    return group;
  }
  function renderFiles(items) {
    revoke(el.Files);
    files = items;
    el.Files.replaceChildren(...(files.length ? [chips(files, true)] : []));
  }
  let batch = null;
  function attachFiles(incoming) {
    const list = Array.from(incoming);
    if (!list.length || (el.Attach.disabled && !batch)) return;
    rejectedNames = "";
    // Files already accepted by the server are rendered once at the end. Include
    // all queued files in the budget, including the current in-flight upload.
    const combined = [...files, ...(batch?.queue || []), ...list];
    const size = combined.reduce((sum, file) => sum + file.size, 0);
    if (combined.length > 8 || size > 20 * 1048576 || list.some(f => f.size > 12 * 1048576)) {
      if (batch) { batch.overLimit = true; return; }
      return report(new Error("chat_file_limit"));
    }
    if (batch) {
      batch.queue.push(...list);
      render();
      return;
    }
    return changeFiles(list);
  }
  async function changeFiles(list, remove) {
    if (el.Attach.disabled) return;
    if (!remove) batch = { queue: list, index: 0 };
    busy = "files"; notice = "attaching"; error = false; render();
    const rejected = [];
    let accepted;
    try {
      await flushDraft();
      for (const file of remove ? [null] : list) {
        try {
          if (file && !file.size) throw new Error("chat_file_type");
          const result = remove ? await chatPost("detach", { ...identity(), file: remove }) :
            await chatPost("attach", { ...identity(), name: file.name, data: await encodeFile(file) });
          updateRow(result.current);
          accepted = result.files;
        } catch (e) {
          if (!file || e.message !== "chat_file_type") throw e;
          rejected.push(file.name);
        }
        if (batch && ++batch.index < list.length) render();
      }
      notice = batch?.overLimit ? "chat_file_limit" : rejected.length ? "chat_file_type" : "";
      error = !!notice;
    } catch (e) { report(e); }
    finally {
      batch = null;
      if (accepted) renderFiles(accepted);
      rejectedNames = rejected.join(", ");
      busy = ""; render(); el.Prompt.focus({ preventScroll: true });
    }
  }

  function drawPrompt(turn, target = el.Log) {
    const user = document.createElement("div");
    if (turn.files.length) user.append(chips(turn.files, false));
    user.append(paragraph(turn.prompt));
    append("user", user, null, turn.prompt, target);
  }
  function drawOutgoing(turn, status) {
    drawPrompt(turn);
    const line = document.createElement("div");
    line.requestBase = turn.base ?? current.activeBase;
    line.className = status === "unanswered" ? "ai-unanswered" : "ai-thinking";
    line.setAttribute("role", "status");
    line.append(label("span", status));
    el.Log.append(line);
    el.Empty.hidden = true;
    el.Body.scrollTop = el.Body.scrollHeight;
    return line.firstChild;
  }
  function repositorySource(body, result) {
    const commit = result.github && /^[a-f0-9]{40}$/.test(result.repoCommit || "");
    const file = result.repoFile, link = label("a", commit ? "repoCommitLink" : "repoLink");
    link.href = result.repoUrl; link.target = "_blank"; link.rel = "noopener noreferrer";
    if (commit) link.href += "/commit/" + result.repoCommit;
    const actions = document.createElement("div");
    actions.className = "ai-picture-actions";
    actions.append(link);
    if (file && typeof file.content === "string" && file.ref && file.path) {
      const parts = [file.ref, file.path].flatMap(value => value.split("/"));
      if (parts.every(p => p && p !== "." && p !== "..")) {
        link.href += "/blob/" + parts.map(encodeURIComponent).join("/");
      }
      const details = document.createElement("details"), summary = document.createElement("summary");
      details.className = "ai-repo-preview";
      summary.append(label("span", "repoPreview"), " · ", file.path);
      details.append(summary, codeBlock(file.path, file.content));
      details.ontoggle = () => {
        if (details.open && details.isConnected) {
          const gap = actions.getBoundingClientRect().bottom - el.Body.getBoundingClientRect().bottom;
          const room = details.getBoundingClientRect().top - el.Body.getBoundingClientRect().top;
          if (gap > 0 && room > 0) el.Body.scrollTop += Math.min(gap + 12, room);
        }
      };
      body.append(details);
      if (file.content) {
        const attach = label("button", "repoAttach");
        attach.type = "button";
        localized(attach, () => { attach.title = t("repoAttachHint"); });
        attach.onclick = () => attachFiles([new File([file.content], file.path.split("/").pop(), { type: "text/plain" })]);
        actions.append(attach);
      }
    }
    body.append(actions);
    return link.href;
  }
  function drawTurn(turn, target = el.Log, keepPrompt = false) {
    if (!keepPrompt) drawPrompt(turn, target);
    const result = turn.reply, id = current.id;
    if (result.stopped) {
      append("assistant", label("p", "stopped"), result, "", target);
      return;
    }
    if (turn.image || result.png) {
      const holder = document.createElement("div");
      holder.className = "ai-picture-space";
      const body = document.createElement("div");
      body.append(holder);
      if (result.text) body.append(formatReply(result.text));
      append("assistant", body, result, result.text, target);
      lazy(holder, async () => {
        const data = result.png || (await chatPost("png", { id, seq: turn.seq })).png;
        if (!holder.isConnected) return;
        const box = picture(new Blob([bytesOf(data)], { type: "image/png" }), turn.prompt);
        const img = box.querySelector("img");
        try { await img.decode(); }
        catch (e) { revoke(box); throw e; }
        if (!holder.isConnected) { revoke(box); return; }
        const follow = atBottom();
        holder.replaceChildren(box);
        holder.classList.remove("ai-picture-space");
        if (follow && holder.closest("article") === el.Log.lastChild) el.Body.scrollTop = el.Body.scrollHeight;
      });
    } else {
      const body = result.searched ? webReply(result) : formatReply(result.text);
      const links = result.searched ? [...new Set(result.citations.map(c => c.url))] : [];
      if (result.localRepo && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(result.repoUrl)) {
        links.push(repositorySource(body, result));
      }
      append("assistant", body, result, [result.text, ...links].join("\n"), target);
      if (!result.searched && result.text.includes("<svg")) lazy(body, async () => {
        const preview = await previewSvg(result.text).catch(() => null);
        if (!preview) return;
        if (!body.isConnected) { revoke(preview); return; }
        const item = body.closest("article"), button = item.querySelector("[data-label=copy]");
        if (button) { button.dataset.label = "copyText"; button.textContent = t("copyText"); }
        const follow = atBottom();
        body.replaceWith(preview);
        if (follow && item === el.Log.lastChild) el.Body.scrollTop = el.Body.scrollHeight;
      });
    }
  }
  function scheduleRead() {
    clearTimeout(refreshTimer);
    if (!current || pending.has(current.id) || (!current.busy && !el.Log.querySelector(".ai-thinking"))) return;
    const id = current.id, base = activeBase();
    refreshTimer = setTimeout(async () => {
      if (current?.id !== id) return;
      if (unavailable() || changed() || draftTask) return scheduleRead();
      // After reload or switching back, the sending page may be gone. A
      // progress check must never reload images, change focus or scroll.
      if (Number.isInteger(base)) {
        let state;
        try { state = await chatPost("progress", { id }); }
        catch (e) {
          if (current?.id === id && activeBase() === base && !unavailable()) {
            queued = null; report(e, "uncertain");
          }
          return;
        }
        if (current?.id !== id || pending.has(id)) return;
        if (state.activeBase === base || activeBase() !== base || unavailable() || draftTask) return scheduleRead();
      }
      await refreshReply(id);
    }, 2400);
  }
  function show(view, preserveInput = false, refresh = false) {
    const same = refresh && view?.current.id === current?.id &&
      (!newestSeq || view.turns.some(turn => turn.seq === newestSeq));
    const follow = !same || atBottom(), top = el.Body.scrollTop;
    const line = same && el.Log.querySelector(".ai-thinking");
    const additions = same ? view.turns.filter(turn => turn.seq > newestSeq) : view?.turns || [];
    const keepPrompt = line && additions.length && additions[0].base === line.requestBase;
    if (!same) {
      clearChat();
      sourceChoice = null;
      queued = null;
    } else if (line) {
      if (!keepPrompt) {
        const user = line.previousElementSibling;
        revoke(user); user.remove();
      }
      line.remove();
    }
    newestSeq = view?.turns.at(-1)?.seq || 0;
    current = view?.current;
    lastProject = Array.isArray(view?.turns.at(-1)?.reply?.notionProject);
    recent = (view?.turns || []).filter(turn => !turn.reply.localRepo && !turn.reply.interrupted).slice(-6);
    chats = view?.chats || [];
    knowledgeState(view?.knowledgeEnabled);
    renderArchive(view?.archive || []);
    const outgoing = pending.get(current?.id);
    const active = current?.busy || (outgoing && current.version <= outgoing.base);
    savedDraft = active && !current.busy ? "" : view?.draft || "";
    if (!preserveInput && el.Prompt.value !== savedDraft) el.Prompt.value = savedDraft;
    renderFiles(active ? [] : view?.files || []);
    if (!same) {
      olderThan = view?.turns[0]?.seq;
      el.Older.hidden = !view?.older;
    }
    for (const turn of additions) drawTurn(turn, el.Log, keepPrompt && turn === additions[0]);
    const recovery = recoveries.get(current?.id);
    if (recovery) drawTurn(recovery);
    else if (active) drawOutgoing(outgoing || { prompt: view.outgoing || view.draft, files: view.files },
      waitLabel(waiting()));
    else if (view?.outgoing) drawOutgoing({ prompt: view.outgoing, files: [] }, "unanswered");
    notice = recovery ? "unsaved" : current?.error || "";
    if (notice && !Object.hasOwn(copy, notice)) notice = "uncertain";
    error = !!notice;
    renderChats();
    resetForm();
    render();
    el.Body.scrollTop = follow ? el.Body.scrollHeight : top;
    scheduleRead();
  }
  async function refreshReply(id, request, problem, result) {
    busy = "refresh"; render();
    let next;
    try {
      // A draft save can race provider completion. Read the committed version
      // first and preserve newer keystrokes, including an in-progress IME edit.
      if (draftTask) await draftTask.catch(() => {});
      const view = await chatPost("read", { id });
      const typed = unflushed();
      const failed = view.current.error && !view.current.busy;
      const conflict = typed && view.draft !== savedDraft && view.draft !== el.Prompt.value &&
        !(failed && request && view.draft === request.prompt);
      const rejected = request && problem && !view.current.busy && view.current.version === request.base;
      if (rejected) {
        if (typed) view.outgoing = request.prompt;
        else el.Prompt.value = request.original;
      } else if (typed && failed && !view.outgoing && view.draft) {
        view.outgoing = view.draft;
      }
      const last = view.turns.at(-1);
      // A lost local HTTP response is not evidence that the upstream call
      // failed. Follow the same request if it is still running or committed.
      const tracked = request && (view.current.activeBase === request.base || last?.base === request.base);
      if (!view.current.busy) {
        if (queued?.id === id && !problem && !failed && !conflict && !result?.unsaved &&
            last?.base === queued.base && !last.reply.interrupted && queued.text === el.Prompt.value &&
            !root.hidden && !document.hidden) next = queued;
        queued = null;
      }
      show(view, typed || rejected, true);
      if (problem && request && !typed && !view.outgoing) sourceChoice = fromNotion(request.kind) || request.kind === "web" ? request.kind : "";
      if (conflict) report(new Error("chat_changed"));
      else if (problem && !tracked) report(problem, "uncertain");
      if (result?.recorded === false) report(new Error("lost"));
    } catch (e) {
      queued = null;
      if (request) restoreRequest(request);
      report(e, "uncertain");
    } finally {
      busy = ""; render();
      if (next && !error && next.id === current?.id && next.text === el.Prompt.value && !waiting() &&
          !el.Send.disabled && sourceForTurn() === next.source) void send();
      else if (unflushed() && !["chat_changed", "ai_changed", "uncertain"].includes(notice)) void saveDraft();
    }
  }
  function restoreRequest(request) {
    const line = el.Log.querySelector(".ai-thinking");
    if (line) {
      if (!el.Prompt.value) {
        const user = line.previousElementSibling;
        revoke(user); user.remove(); line.remove();
        el.Prompt.value = request.original;
      } else {
        line.className = "ai-unanswered";
        message(line.firstChild, "unanswered");
      }
    }
    renderFiles(request.files);
    sourceChoice = fromNotion(request.kind) || request.kind === "web" ? request.kind : "";
    renderChats();
  }
  async function navigate(action, extra = {}, discard = false) {
    if (unavailable()) return;
    if (!discard && changed()) { el.Settings.open = true; return report(new Error("pending")); }
    if (!discard && recoveries.has(current?.id) && !await ask("unsaved")) return;
    busy = "navigate"; render();
    try {
      if (!discard) await flushDraft();
      if (action === "older") {
        const page = await chatPost("older", { id: current.id, before: olderThan });
        const fragment = document.createDocumentFragment(), height = el.Body.scrollHeight;
        for (const turn of page.turns) drawTurn(turn, fragment);
        el.Log.prepend(fragment);
        olderThan = page.turns[0]?.seq;
        el.Older.hidden = !page.older;
        el.Body.scrollTop += el.Body.scrollHeight - height;
      } else if (action === "rename") {
        updateRow(await chatPost(action, { ...identity(), ...extra }));
      } else {
        const view = await chatPost(action, extra);
        if (action === "new") el.Filter.value = "";
        show(view);
      }
    } catch (e) { report(e); }
    finally { busy = ""; render(); }
  }

  async function send() {
    if (el.Send.disabled) return;
    const prompt = el.Prompt.value.trim() || t("describe");
    const kind = sourceForTurn() || (current.imageTool ? "auto" : "send");
    if (kind !== "web" && !current.imageTool && looksLikeImage(prompt)) return report(new Error("ai_tool_unsupported"));
    if (waiting()) {
      // Queue only by explicit action. The text is persisted as a normal
      // draft; leaving the thread or restarting cannot send it later.
      queued = { id: current.id, base: activeBase(), text: el.Prompt.value, source: sourceForTurn() };
      render();
      return;
    }
    // Paint immediately. The send transaction itself saves the prompt; only
    // an already-running draft write needs to finish before we can dispatch.
    clearTimeout(draftTimer);
    const id = current.id, request = { kind, prompt, original: el.Prompt.value, files, base: current.version };
    pending.set(id, request);
    sourceChoice = null;
    el.Prompt.value = ""; renderFiles([]);
    busy = "prepare"; error = false; notice = "";
    const status = drawOutgoing(request, "sending");
    renderChats(); render();
    try { if (draftTask) await draftTask; }
    catch (e) {
      pending.delete(id); busy = ""; restoreRequest(request); report(e, "draftFailed"); return;
    }
    request.base = current.version;
    status.parentElement.requestBase = request.base;
    savedDraft = ""; busy = "";
    message(status, waitLabel(kind));
    render();
    if (!document.hidden && !root.hidden) el.Prompt.focus({ preventScroll: true });
    let problem, result;
    try {
      result = await chatPost("send", { ...identity(), kind, prompt });
    } catch (e) { problem = e; }
    if (pending.get(id) !== request) return; // Already stopped, possibly followed by another send.
    pending.delete(id);
    if (result?.unsaved) recoveries.set(id, { prompt, files: request.files, reply: result.reply });
    if (result?.current) updateRow(result.current);
    if (current?.id === id && ["chat_changed", "ai_changed"].includes(problem?.message)) {
      queued = null;
      restoreRequest(request); report(problem); return;
    }
    // A different chat may have been opened, with its own draft, while the
    // provider was responding. Only ever refresh the originating conversation.
    if (current?.id === id && !busy) {
      await refreshReply(id, request, problem, result);
    } else {
      renderChats(); render();
      scheduleRead();
    }
    void loadBalance();
  }
  el.Unqueue.onclick = () => {
    queued = null; render(); el.Prompt.focus({ preventScroll: true });
  };
  el.Stop.onclick = async () => {
    if (el.Stop.disabled || el.Stop.hidden) return;
    const id = current.id, base = activeBase();
    queued = null;
    clearTimeout(refreshTimer);
    busy = "stop"; render();
    try {
      // Let an already-started draft write settle. Unsaved keystrokes stay
      // in the editor while the interrupted turn is committed.
      if (draftTask) await draftTask.catch(() => {});
      // A very fast click can reach the server before the send transaction.
      // Retry only the stop for this exact base, never the model request.
      for (const delay of [0, 100, 250, 500]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        try {
          const result = await chatPost("stop", { id, base });
          if (pending.get(id)?.base === base) pending.delete(id);
          updateRow(result.current);
          break;
        } catch (e) {
          if (e.message !== "chat_changed" || pending.get(id)?.base !== base) throw e;
          if (delay === 500) throw new Error("stopFailed");
        }
      }
    } catch (e) {
      if (e.message !== "chat_changed") {
        busy = ""; report(e, "stopFailed"); scheduleRead(); return;
      }
      // A normal reply may have won the race. Reconcile, never resubmit.
    }
    await refreshReply(id);
    void loadBalance();
    el.Prompt.focus({ preventScroll: true });
  };
  async function request(action) {
    if (busy || (!config && action !== "status")) return;
    const payload = action === "status" ? {} : { revision: config.revision };
    if (action === "catalog" || action === "save") payload.key = el.Key.value.trim();
    if (action === "save") {
      if (payload.key && config.connected && !await ask("resetKey")) return;
      Object.assign(payload, { model: el.Model.value, limit: Number(el.Limit.value), effort: el.Effort.value });
    }
    busy = action; error = false; notice = action === "save" ? "saving" : ""; render();
    try {
      if (action !== "status") await flushDraft();
      if (action === "save" && current && !payload.key) {
        const { model, effort, limit } = payload;
        updateRow(await chatPost("model", { ...identity(), model, effort, limit }));
        el.Settings.open = false; notice = "done";
      } else if (action === "catalog") {
        const result = await post(action, payload);
        ids = result.models; loaded = true;
        el.Search.value = ""; showModels(el.Model.value || options().model); notice = "found";
      } else {
        config = await post(action, payload);
        el.Settings.open = !config.connected;
        show(null);
        if (config.connected) show(await chatPost("open", { id: "" }));
        if (action === "forget") notice = "removed";
      }
    } catch (e) { report(e); }
    finally {
      if (action === "save" || action === "forget") void loadBalance();
      busy = ""; render();
    }
  }
  el.Key.oninput = () => {
    loaded = false; ids = !el.Key.value && options().model ? [options().model] : [];
    el.Search.value = ""; showModels(options().model); notice = ""; error = false; render();
  };
  el.Filter.oninput = renderChats;
  el.Search.oninput = () => { showModels(el.Model.value); render(); };
  for (const node of [el.Model, el.Effort, el.Limit]) node.onchange = () => { updateModelOptions(); notice = ""; error = false; render(); };
  el.Fetch.onclick = () => request("catalog");
  el.Save.onclick = () => request("save");
  el.QuickEffort.onchange = async () => {
    const effort = el.QuickEffort.value;
    if (el.QuickEffort.disabled || effort === current?.effort) return;
    busy = "effort"; render();
    try {
      await flushDraft();
      updateRow(await chatPost("model", { ...identity(), model: current.model, limit: current.limit, effort }));
      el.Effort.value = current.effort;
    } catch (e) { report(e); }
    finally { busy = ""; render(); el.Prompt.focus({ preventScroll: true }); }
  };
  el.Forget.onclick = async () => { if (await ask("confirm", "forget")) request("forget"); };
  el.Retry.onclick = () => request("status");
  el.Cancel.onclick = () => { resetForm(); notice = ""; error = false; render(); };
  el.New.onclick = () => navigate("new");
  el.Older.onclick = () => navigate("older");
  el.Reload.onclick = async () => {
    if (notice === "draftFailed") return saveDraft();
    if ((unflushed() || changed()) && !await ask("reloadConfirm", "reload")) return;
    if (notice === "ai_changed" || !current) request("status");
    else navigate("open", { id: notice === "chat_changed" ? "" : current.id }, true);
  };
  el.Delete.onclick = () => removeChat(current);
  el.Rename.onclick = async () => {
    const id = current.id, title = await ask("nameChat", "rename", current.title || current.preview || "");
    if (title && id === current?.id) navigate("rename", { title });
  };
  el.Send.onclick = send;
  el.LiveShortcut.onclick = () => { closeTools(); el.VoiceCall.click(); };
  el.Prompt.oninput = onInput;
  let composing = false;
  el.Prompt.addEventListener("compositionstart", () => { composing = true; });
  el.Prompt.addEventListener("compositionend", () => { composing = false; });
  el.Prompt.addEventListener("blur", () => { composing = false; });
  el.Prompt.onkeydown = event => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey || composing ||
        event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
    event.preventDefault();
    if (!event.repeat && !el.Send.disabled) el.Send.click();
  };
  el.Templates.onchange = () => {
    closeTools();
    if (el.Templates.value) insertPrompt(t(el.Templates.value + "Prompt"));
    el.Templates.value = "";
  };
  el.Attach.onclick = () => { closeTools(); el.Picker.click(); };
  el.Picker.onchange = () => { attachFiles(el.Picker.files); el.Picker.value = ""; };
  document.addEventListener("paste", event => {
    if (root.hidden || (!root.contains(event.target) && !(batch && event.target === document.body)) ||
        event.target.closest("input") || !event.clipboardData?.files.length || (el.Attach.disabled && !batch)) return;
    event.preventDefault();
    attachFiles(event.clipboardData.files);
  });
  for (const type of ["dragenter", "dragover", "drop"]) root.addEventListener(type, event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault(); event.stopPropagation();
    const blocked = el.Attach.disabled && !batch;
    el.Drop.hidden = type === "drop" || blocked;
    if (type === "drop") attachFiles(event.dataTransfer.files);
    else event.dataTransfer.dropEffect = blocked ? "none" : "copy";
  }, true);
  root.addEventListener("dragleave", event => {
    if (!root.contains(event.relatedTarget)) el.Drop.hidden = true;
  });
  let started = false;
  voice = window.consoleChatVoice?.({
    root, el, chinese, render, flushDraft, saveDraft, onInput, loadBalance,
    begin: () => {
      const id = current.id, revision = config.revision;
      const valid = () => current?.id === id && revision === config?.revision;
      return {
        history: recent.map(turn => [turn.prompt.slice(0, 2000), (turn.reply.text || "").slice(0, 3000)]),
        images: true,
        valid,
        submit: () => {
          if (!valid() || root.hidden || el.Send.disabled) return false;
          void send();
          return true;
        },
        post: (action, body) => post(action, { revision, ...body }),
        async store(action, values) {
          if (!valid()) throw new Error("chat_changed");
          const saved = await chatPost(action, { ...identity(), ...values });
          if (!valid() || saved.unsaved) throw new Error("unsaved");
          updateRow(saved.current || saved);
          const view = await chatPost("read", { id });
          if (!valid()) throw new Error("chat_changed");
          show(view);
        }
      };
    },
    errorText: key => Object.hasOwn(copy, key) ? t(key) : ""
  });
  // A paired phone may have added a thread or replied while this view was away.
  let checkingThreads = false;
  async function refreshSharedThreads() {
    const idle = () => !root.hidden && !document.hidden && current && !waiting() &&
      !window.ConsoleAI.hasDraft() && !draftTask && !queued && !el.Question.open;
    if (checkingThreads || !idle()) return;
    const {id, version} = current;
    checkingThreads = true;
    try {
      const view = await chatPost("read", {id});
      if (!idle() || current.id !== id || current.version !== version) return;
      if (view.current.version > version) show(view, false, true);
      else { chats = view.chats; renderChats(); }
    } catch { /* A failed refresh cannot replace an open draft. */ }
    finally { checkingThreads = false; }
  }
  window.addEventListener("focus", () => { if (started) void refreshSharedThreads(); });
  window.ConsoleAI = {
    translate,
    hasDraft: () => Boolean(voice?.hasDraft || busy || el.Question.open || el.KnowledgeEditor.open || pending.size || recoveries.size || editing || savingBalance || changed() || unflushed()),
    activate() {
      if (!readingBalance && !editing) void loadBalance();
      if (!started) { started = true; void request("status"); }
      else void refreshSharedThreads();
    }
  };
  translate();
})();
