// Audio belongs to the selected work. Nothing is uploaded before Save.
(() => {
  "use strict";
  const limit = 8 * 1024 * 1024;
  const mic = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3"/></svg>';
  const formats = { m4a:"mp4", mp4:"mp4", mp3:"mpeg", wav:"wav", ogg:"ogg", webm:"webm" };
  let selected;
  function clear() {
    const previous = selected;
    selected = null;
    previous?.close();
  }

  function show(host, row, options) {
    if (row && selected?.id === row.id && selected.host === host) {
      selected.update(row);
      return;
    }
    clear();
    if (!row) return;
    const {phone, api, zh} = options;
    const label = (cn, en) => zh ? cn : en;
    const headers = phone ? {"X-Codex-Phone":"1"} : {"X-Model-Review":"1"};
    const id = row.id, clips = new Map();
    const direct = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
    let current = row, take, playerUrl, listening = 0;
    host.innerHTML = `
      <div class="mr-voice-bar">
        <button type="button" data-voice="record">${mic}${label("语音留言","Voice note")}</button>
        <button type="button" data-voice="attach">${label("添加录音","Attach audio")}</button>
        <input type="file" hidden accept="audio/*,.wav,.mp3,.ogg,.webm,.m4a,.mp4">
        <button type="button" data-voice="stop" hidden>${label("停止录音","Stop")}</button>
        <button type="button" data-voice="save" hidden>${label("保存留言","Save voice note")}</button>
        <button type="button" data-voice="cancel" hidden>${label("取消","Cancel")}</button>
      </div>
      <small role="status"></small>
      <audio controls playsinline preload="metadata" hidden></audio>
      <div class="mr-voice-list"></div>`;
    const key = name => host.querySelector('[data-voice="' + name + '"]');
    const file = host.querySelector("input"), player = host.querySelector("audio");
    const list = host.querySelector(".mr-voice-list");
    function hint(text) { host.querySelector("small").textContent = text; }
    function buttons() {
      key("record").hidden = key("attach").hidden = list.hidden = !!take;
      key("stop").hidden = take?.recorder?.state !== "recording";
      key("save").hidden = !take?.blob;
      key("save").disabled = !!take?.saving;
      key("cancel").hidden = !take || !!take.saving;
    }
    function releasePlayer() {
      ++listening;
      player.pause();
      player.hidden = true;
      if (playerUrl) {
        player.removeAttribute("src");
        player.load();
        URL.revokeObjectURL(playerUrl);
        playerUrl = null;
      }
    }
    function preview(blob) {
      releasePlayer();
      player.src = playerUrl = URL.createObjectURL(blob);
      player.hidden = false;
    }
    function releaseMic(draft) {
      clearInterval(draft?.timer);
      if (draft?.recorder?.state === "recording") draft.recorder.stop();
      draft?.stream?.getTracks().forEach(track => track.stop());
    }
    function cancel(message = "") {
      const draft = take;
      take = null;
      releaseMic(draft);
      releasePlayer();
      hint(message);
      buttons();
    }
    const active = () => selected?.close === close;
    function close() {
      cancel();
      host.replaceChildren();
    }
    function expired(response) {
      if (phone && response.status === 401 && active()) window.dispatchEvent(new Event("review-auth-lost"));
      if (!response.ok) throw new Error(String(response.status));
    }
    async function play(clip) {
      releasePlayer();
      const ticket = listening;
      hint(label("正在读取录音…","Loading audio…"));
      try {
        const response = await fetch(api + "/voice/" + id + "/" + clip.id, {headers, mode:"same-origin", cache:"no-store"});
        expired(response);
        const blob = await response.blob();
        if (ticket !== listening || !active()) return;
        hint("");
        preview(blob);
        // Some phone browsers require a second tap after the asynchronous download.
        player.play().catch(() => {});
      } catch {
        if (ticket === listening && active()) hint(label("无法读取录音，请再试。","Could not load audio. Try again."));
      }
    }
    function update(next) {
      current = next;
      for (const clip of next.voices || []) {
        if (clips.has(clip.id)) continue;
        clips.set(clip.id, clip);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.dataset.voice = "play";
        btn.textContent = "▷ " + new Date(clip.created).toLocaleString(zh ? "zh-CN" : "en", {
          month:"short", day:"numeric", hour:"2-digit", minute:"2-digit"
        });
        btn.setAttribute("aria-label", label("播放留言 ","Play voice note ") + btn.textContent.slice(2));
        btn.onclick = () => play(clip);
        list.prepend(btn);
      }
      current.voices = [...clips.values()];
    }
    function accept(blob) {
      if (!blob.size || blob.size > limit) return cancel(label("请选用 8 MB 以内的非空录音。","Choose a non-empty audio file up to 8 MB."));
      const format = formats[blob.name?.split(".").pop().toLowerCase()];
      take = {blob, mime:format ? "audio/" + format : blob.type,
        requestId:Array.from(crypto.getRandomValues(new Uint8Array(16)), b=>b.toString(16).padStart(2,"0")).join("")};
      preview(blob);
      buttons();
      hint(label("可以试听，点「保存留言」后电脑才会收到。","Preview first. Save to send this recording to your computer."));
    }
    function dictate() {
      cancel(label("此页面无法直接录音。点键盘上的麦克风口述，文字会自动保存到备注。也可添加录音文件。",
        "Recording unavailable here. Dictate with the keyboard mic to auto-save text in Notes, or attach audio."));
      host.closest("#modelReview")?.querySelector('[data-id="notes"]')?.focus();
    }
    async function record() {
      if (!direct) return dictate();
      releasePlayer();
      const draft = take = {};
      buttons();
      hint(label("请允许使用麦克风。","Allow microphone access."));
      try {
        const stream = draft.stream = await navigator.mediaDevices.getUserMedia({audio:true});
        if (draft !== take) return releaseMic(draft);
        if (document.hidden || host.closest("[hidden]")) return cancel();
        const mimeType = ["audio/mp4","audio/webm;codecs=opus","audio/ogg;codecs=opus"]
          .find(type => MediaRecorder.isTypeSupported?.(type));
        const recorder = draft.recorder = new MediaRecorder(stream, mimeType ? {mimeType} : {});
        const chunks = [];
        let bytes = 0;
        recorder.ondataavailable = ({data}) => {
          if (take !== draft || !data.size) return;
          bytes += data.size;
          if (bytes > limit) return cancel(label("录音超过 8 MB，请缩短后重录。","Recording exceeded 8 MB. Try a shorter note."));
          chunks.push(data);
        };
        recorder.onerror = () => { if (draft === take) dictate(); };
        recorder.onstop = () => {
          if (draft !== take) return;
          releaseMic(draft);
          accept(new Blob(chunks, {type:recorder.mimeType || chunks[0]?.type}));
        };
        recorder.start(1000);
        buttons();
        const started = Date.now();
        const tick = () => {
          const seconds = Math.floor((Date.now() - started) / 1000);
          hint(label("录音中 ","Recording ") + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2,"0") + " / 2:00");
          if (seconds >= 120) releaseMic(draft);
        };
        draft.timer = setInterval(tick, 500);
        tick();
      } catch { if (draft === take) dictate(); }
    }
    async function save() {
      const draft = take;
      if (!draft?.blob || draft.saving) return;
      draft.saving = true;
      buttons();
      hint(label("正在保存…","Saving…"));
      try {
        const audio = await new Promise((resolve,reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.onerror = reject;
          reader.readAsDataURL(draft.blob);
        });
        if (draft !== take) return;
        const response = await fetch(api+"/voice", {
          method:"POST", mode:"same-origin", headers:{...headers, "Content-Type":"application/json"},
          body:JSON.stringify({id, requestId:draft.requestId, mime:draft.mime, audio})
        });
        expired(response);
        const {voice} = await response.json();
        if (take !== draft) return;
        current.voices = [...clips.values(),voice];
        update(current);
        cancel(label("语音留言已保存到电脑。","Voice note saved on your computer."));
      } catch (error) {
        if (take !== draft) return;
        draft.saving = false;
        buttons();
        hint(["400","415"].includes(error.message) ?
          label("录音格式无效，请使用 M4A、MP3、WAV、WebM 或 Ogg。","Use M4A, MP3, WAV, WebM or Ogg.") :
          label("未确认保存，请保持页面打开，连上电脑后重试。","Save unconfirmed. Keep this page open, reconnect and retry."));
      }
    }
    key("record").onclick = record;
    key("attach").onclick = () => file.click();
    key("cancel").onclick = () => cancel();
    key("save").onclick = save;
    key("stop").onclick = () => { releaseMic(take); buttons(); };
    file.onchange = () => {
      const clip = file.files[0];
      file.value = "";
      if (clip && !take) accept(clip);
    };
    selected = {host,id,update,close,busy:()=>!!take, stop:()=>{
      player.pause();
      if (take && !take.blob && !take.stream) cancel();
      else releaseMic(take);
    }};
    update(row);
    buttons();
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) selected?.stop(); });
  window.ReviewVoice = {show,clear,busy:()=>!!selected?.busy(),stop:()=>selected?.stop()};
})();
