// OpenAI API Chat audio, scoped to the originating desktop conversation.
window.consoleChatVoice = function ({ root, el, chinese, render, begin, flushDraft, onInput, loadBalance, errorText }) {
  const labels = {
    dictate: ["听写到输入框", "Dictate to composer"], call: ["开始实时语音对话", "Start live voice"],
    allow: ["等待麦克风授权", "Waiting for microphone permission"],
    listening: ["正在听", "Listening"], connecting: ["正在连接语音…", "Connecting voice…"],
    recording: ["正在听写", "Recording"], transcribing: ["正在转文字…", "Transcribing…"],
    thinking: ["正在思考", "Thinking"], speaking: ["正在回答", "Speaking"],
    mute: ["静音", "Mute"], resume: ["取消静音", "Unmute"], muted: ["已静音", "Muted"],
    end: ["挂断", "End"], finish: ["完成", "Done"], cancel: ["取消", "Cancel"],
    saving: ["正在保存", "Saving"], image: ["正在生成图片…", "Generating image…"],
    repo: ["正在查询本地仓库…", "Checking local repository…"],
    audio: ["此浏览器无法使用麦克风，请在本机浏览器打开。", "Microphone unavailable. Open Console in a browser on this PC."],
    permission: ["请允许此页面使用麦克风，再点击重试。", "Allow microphone access for this page and try again."],
    device: ["找不到可用麦克风，请检查输入设备。", "No microphone available. Check your input device."],
    connection: ["语音连接中断，请检查网络后重新连接。", "Voice connection lost. Check your network and reconnect."],
    playback: ["无法播放语音，请检查浏览器的音频权限。", "Playback blocked. Check browser audio permissions."],
    voice_empty: ["没有识别到语音，请再说一次。", "No speech detected. Please try again."],
    voice_format: ["录音格式或大小不支持，请缩短录音。", "Unsupported audio or size. Try a shorter recording."],
    files: ["请先发送或移除附件，或用听写输入。", "Send or remove attachments first, or use dictation."],
    missing: ["未能转写这句话", "Transcript unavailable"],
    cut: ["回答已被打断。", "Reply interrupted."],
    failed: ["语音请求失败，请检查网络和 API 权限。", "Voice request failed. Check your connection and API permissions."],
    tooLong: ["输入框已满，以下是未插入的文字", "Composer full. Text not inserted"],
    unsaved: ["未保存此轮对话，请复制下方文字。", "This turn was not saved. Copy the text below."],
  };
  const t = key => labels[key]?.[chinese() ? 0 : 1] || errorText(key) || labels.failed[chinese() ? 0 : 1];
  let active = null, problem = "", recovery = "", chatId;
  const alive = s => s === active && !s.ending;
  const send = (s, event) => {
    if (alive(s) && s.dc?.readyState === "open") s.dc.send(JSON.stringify(event));
  };
  try {
    const name = localStorage.getItem("console.ai.voice");
    if (Array.from(el.VoiceName.options).some(o => o.value === name)) el.VoiceName.value = name;
  } catch {}
  el.VoiceName.onchange = () => { try { localStorage.setItem("console.ai.voice", el.VoiceName.value); } catch {} };
  function state(s, key) {
    if (s !== active) return;
    s.state = key;
    el.VoiceState.textContent = t(s.muted && key === "listening" ? "muted" : key);
    el.VoiceStop.disabled = s.ending || (!s.live && key !== "recording");
    el.Mute.disabled = !s.stream || s.ending;
  }
  function draw(s) {
    const ctx = el.Wave.getContext("2d"), samples = new Uint8Array(128);
    const born = performance.now();
    let last = 0;
    function paint(now) {
      if (!alive(s)) return;
      s.frame = requestAnimationFrame(paint);
      if (now - last < 42) return;
      last = now;
      const secs = Math.floor((now - born) / 1000);
      el.VoiceTime.textContent = Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
      s.analyser.getByteTimeDomainData(samples);
      ctx.clearRect(0, 0, 150, 52);
      ctx.fillStyle = getComputedStyle(el.Wave).color;
      for (let k = 0; k < 19; k++) {
        const h = Math.min(48, 5 + Math.abs(samples[k * 6] - 128) * 1.6);
        ctx.beginPath(); ctx.roundRect(8 * k, 26 - h / 2, 5, h, 2.5); ctx.fill();
      }
    }
    s.frame = requestAnimationFrame(paint);
  }
  function release(s) {
    clearTimeout(s.timeout);
    cancelAnimationFrame(s.frame);
    s.stream?.getTracks().forEach(track => track.stop());
    if (s.recorder?.state === "recording") s.recorder.stop();
    s.dc?.close();
    s.pc?.close();
    if (s.player) { s.player.pause(); s.player.srcObject = null; }
    s.ctx?.close().catch(() => {});
  }
  function fail(s, key, text = "") {
    if (active !== s) return;
    problem = key;
    recovery = text;
    if (!s.ending) void stop(s);
  }
  async function stop(s, insert = "") {
    if (!alive(s)) return;
    s.ending = true;
    state(s, "saving");
    release(s);
    for (const turn of s.turns) {
      clearTimeout(turn.timer);
      if (!turn.saved && turn.prompt && !turn.tool) {
        if (!turn.stopped) turn.interrupted = true;
        turn.ready = true;
        save(s, turn);
      }
    }
    await s.writes;
    el.VoiceHeard.textContent = el.VoiceSaid.textContent = "";
    active = null;
    render();
    if (insert) {
      const field = el.Prompt;
      if (field.value.length + insert.length > field.maxLength) {
        problem = "tooLong"; recovery = insert; render();
      } else {
        const pos = s.cursor ?? field.value.length;
        field.setRangeText(insert, pos, pos, "end");
        onInput();
        if (!root.hidden) field.focus();
      }
    }
    if (s.billed) void loadBalance();
  }
  function record(s) {
    const mime = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"]
      .find(type => window.MediaRecorder?.isTypeSupported(type));
    if (!mime) throw new Error("voice_format");
    const recorder = s.recorder = new MediaRecorder(s.stream, { mimeType: mime, audioBitsPerSecond: 64000 });
    const chunks = [];
    recorder.onerror = () => fail(s, "device");
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      if (!alive(s)) return;
      state(s, "transcribing");
      clearTimeout(s.timeout);
      s.stream.getTracks().forEach(track => track.stop());
      try {
        const blob = new Blob(chunks, { type: mime });
        if (blob.size < 64) throw new Error("voice_empty");
        if (blob.size > 12 * 1024 * 1024) throw new Error("voice_format");
        const audio = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error("voice_format"));
          reader.onload = () => resolve(reader.result.split(",")[1]);
          reader.readAsDataURL(blob);
        });
        if (!alive(s)) return;
        s.billed = true;
        const result = await s.post("dictate", { audio, mime: mime.split(";")[0] });
        if (alive(s)) await stop(s, result.text);
      } catch (e) { fail(s, e.message); }
    };
    recorder.start(1000);
    state(s, "recording");
    s.timeout = setTimeout(() => { if (alive(s) && recorder.state === "recording") recorder.stop(); }, 10 * 60000);
  }
  function turnFor(s, id) {
    let turn = s.items.get(id);
    if (!turn) {
      turn = { id, prompt: "", text: "", heard: "" };
      s.items.set(id, turn);
      s.turns.push(turn);
    }
    return turn;
  }
  // Transcription and playback finish independently. Serialize writes using
  // the chat version returned by the previous write, even on interruption.
  function save(s, turn) {
    if (!turn.ready || !turn.prompt || turn.saved) return;
    turn.saved = true;
    clearTimeout(turn.timer);
    s.writes = s.writes.then(async () => {
      if (s.writeFailed) return;
      if (turn.tool) {
        if (!alive(s)) return;
        const tool = turn.tool;
        let ok = false;
        try {
          if (turn.missing || turn.interrupted) throw new Error("voice_empty");
          const args = JSON.parse(tool.arguments);
          if (tool.name === "generate_image" && s.images && typeof args.prompt === "string" && args.prompt.trim()) {
            state(s, "image");
            await s.store("voice-image", { prompt: turn.prompt, description: args.prompt });
          } else if (tool.name === "lookup_repository") {
            state(s, "repo");
            await s.store("send", { kind: "voice-repo", prompt: turn.prompt });
          } else throw new Error("failed");
          ok = true;
        } catch (e) {
          problem = e.message; render();
        }
        // Never feed private repository details, paths or generated bytes to the voice session.
        send(s, { type: "conversation.item.create", item: { type: "function_call_output",
          call_id: tool.call_id, output: JSON.stringify({ displayed_in_chat: ok }) } });
        if (alive(s) && s.last === turn && !s.speaking) {
          send(s, { type: "response.create" });
          state(s, "thinking");
        }
      } else if (turn.text || turn.interrupted) {
        await s.store("voice-turn", { prompt: turn.prompt, answer: turn.interrupted ? t("cut") : turn.text,
          interrupted: Boolean(turn.interrupted) });
      }
    }).catch(() => {
      s.writeFailed = true;
      fail(s, "unsaved", turn.prompt + "\n" + turn.text);
    });
  }
  function finish(s, turn, interrupted = false) {
    if (!turn || turn.saved) return;
    turn.interrupted ||= interrupted;
    turn.ready = true;
    if (!turn.prompt && !turn.timer) turn.timer = setTimeout(() => {
      if (!alive(s)) return;
      turn.prompt ||= turn.heard || t("missing");
      turn.missing = !turn.heard;
      save(s, turn);
    }, 8000);
    save(s, turn);
  }
  function event(s, e) {
    if (!alive(s)) return;
    const id = e.response_id || e.response?.id;
    const reply = s.responses.get(id);
    switch (e.type) {
      case "input_audio_buffer.speech_started":
        s.speaking = true;
        if (s.playing && !s.playing.stopped) finish(s, s.playing, true);
        el.VoiceHeard.textContent = el.VoiceSaid.textContent = "";
        state(s, "listening");
        break;
      case "input_audio_buffer.speech_stopped":
        s.speaking = false; state(s, "thinking"); break;
      case "input_audio_buffer.committed":
        s.last = turnFor(s, e.item_id);
        s.queue.push(s.last);
        break;
      case "conversation.item.input_audio_transcription.delta":
      case "conversation.item.input_audio_transcription.completed":
      case "conversation.item.input_audio_transcription.failed": {
        const turn = turnFor(s, e.item_id);
        if (e.type.endsWith(".delta")) turn.heard += e.delta || "";
        else {
          turn.prompt = (e.transcript || turn.heard || "").trim();
          if (!turn.prompt) { turn.missing = true; turn.prompt = t("missing"); }
          save(s, turn);
        }
        if (s.last === turn || s.speaking) el.VoiceHeard.textContent = turn.prompt || turn.heard;
        break;
      }
      case "response.created":
        // A follow-up response to a function result has no new user input.
        s.responses.set(id, s.queue.shift() || { saved: true, text: "" });
        break;
      case "response.output_audio_transcript.delta":
      case "response.output_audio_transcript.done":
        if (!reply || reply.interrupted) break;
        reply.text = e.transcript || reply.text + (e.delta || "");
        el.VoiceSaid.textContent = reply.text;
        el.VoiceSaid.scrollTop = el.VoiceSaid.scrollHeight;
        break;
      case "output_audio_buffer.started":
        s.playing = reply; state(s, "speaking"); break;
      case "output_audio_buffer.stopped":
      case "output_audio_buffer.cleared": {
        const turn = reply || s.playing;
        if (turn) {
          turn.stopped = true;
          turn.interrupted ||= e.type.endsWith("cleared");
          if (turn.done) finish(s, turn);
        }
        if (!s.speaking && (!s.playing || s.playing === turn)) state(s, "listening");
        if (s.playing === turn) s.playing = null;
        break;
      }
      case "response.done": {
        if (!reply) break;
        reply.done = true;
        const output = e.response.output || [];
        if (e.response.status === "failed") return fail(s, "failed");
        if (e.response.status !== "completed") {
          finish(s, reply, true);
          if (!s.speaking) state(s, "listening");
          break;
        }
        reply.tool = output.find(item => item.type === "function_call" && item.status === "completed");
        reply.text ||= output.flatMap(item => item.content || []).map(part => part.transcript || part.text || "").join("");
        if (reply.tool || reply.stopped || !reply.text) finish(s, reply);
        else if (s.playing !== reply) {
          // Some clients deliver the first buffer event just after response.done.
          setTimeout(() => { if (alive(s) && s.playing !== reply) finish(s, reply); }, 1200);
        }
        break;
      }
      case "error": fail(s, "failed"); break;
    }
  }
  async function connect(s) {
    state(s, "connecting");
    const pc = s.pc = new RTCPeerConnection();
    const dc = s.dc = pc.createDataChannel("oai-events");
    const player = s.player = new Audio();
    player.autoplay = true;
    pc.ontrack = e => {
      if (!alive(s)) return;
      player.srcObject = e.streams[0] || new MediaStream([e.track]);
      s.ctx.createMediaStreamSource(player.srcObject).connect(s.analyser);
      player.play().catch(() => { if (alive(s)) fail(s, "playback"); });
    };
    const track = s.stream.getAudioTracks()[0];
    track.enabled = false;
    pc.addTrack(track, s.stream);
    pc.onconnectionstatechange = () => {
      if (alive(s) && ["failed", "closed"].includes(pc.connectionState)) fail(s, "connection");
      if (pc.connectionState === "disconnected") setTimeout(() => {
        if (alive(s) && pc.connectionState === "disconnected") fail(s, "connection");
      }, 6000);
    };
    dc.onclose = dc.onerror = () => { if (alive(s)) fail(s, "connection"); };
    dc.onmessage = e => {
      try { event(s, JSON.parse(e.data)); } catch { fail(s, "connection"); }
    };
    dc.onopen = () => {
      if (!alive(s)) return;
      clearTimeout(s.timeout);
      for (const [prompt, answer] of s.history) {
        for (const [role, type, text] of [["user", "input_text", prompt], ["assistant", "output_text", answer]]) {
          if (text) send(s, { type: "conversation.item.create", item: { type: "message", role, content: [{ type, text }] } });
        }
      }
      track.enabled = !s.muted;
      state(s, "listening");
    };
    s.timeout = setTimeout(() => fail(s, "connection"), 35000);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (!alive(s)) return;
    s.billed = true;
    const result = await s.post("voice-call", { voice: el.VoiceName.value, language: chinese() ? "zh" : "en",
      sdp: offer.sdp, images: s.images });
    if (alive(s)) await pc.setRemoteDescription({ type: "answer", sdp: result.sdp });
  }
  async function start(live) {
    if (active || root.hidden) return;
    problem = recovery = "";
    const s = active = { ...begin(), live, cursor: el.Prompt.selectionEnd || el.Prompt.value.length,
      items: new Map(), responses: new Map(), turns: [], queue: [], writes: Promise.resolve(), state: "allow" };
    el.VoiceSaid.textContent = el.VoiceHeard.textContent = el.VoiceTime.textContent = "";
    render();
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext ||
          (live && !window.RTCPeerConnection)) throw new Error("audio");
      s.ctx = new AudioContext();
      s.ctx.resume().catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false
      });
      if (!alive(s)) { stream.getTracks().forEach(track => track.stop()); return; }
      s.stream = stream;
      stream.getAudioTracks()[0].onended = () => { if (alive(s)) fail(s, "device"); };
      s.analyser = s.ctx.createAnalyser();
      s.analyser.fftSize = 256;
      s.ctx.createMediaStreamSource(stream).connect(s.analyser);
      draw(s);
      await flushDraft();
      if (!alive(s)) return;
      if (live) await connect(s);
      else record(s);
    } catch (e) {
      if (alive(s)) fail(s, e.name === "NotAllowedError" ? "permission" :
        ["NotFoundError", "NotReadableError"].includes(e.name) ? "device" : e.message);
    }
  }
  el.Dictate.onclick = () => void start(false);
  el.VoiceCall.onclick = () => void start(true);
  el.VoiceStop.onclick = () => {
    if (!active) return;
    if (active.live) void stop(active);
    else if (active.recorder?.state === "recording") active.recorder.stop();
  };
  el.VoiceCancel.onclick = () => { if (active) void stop(active); };
  el.Mute.onclick = () => {
    if (!active?.stream) return;
    active.muted = !active.muted;
    active.stream.getAudioTracks()[0].enabled = !active.muted && active.dc?.readyState === "open";
    render();
  };
  function leave() { if (active) void stop(active); }
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", () => { if (document.hidden) leave(); });
  new MutationObserver(() => { if (root.hidden) leave(); }).observe(root, { attributes: true, attributeFilter: ["hidden"] });
  return {
    get active() { return Boolean(active); },
    render(blocked, files, id) {
      if (id !== chatId) {
        chatId = id;
        problem = recovery = "";
      }
      el.Dictate.title = t("dictate");
      el.VoiceCall.title = t(files ? "files" : "call");
      el.Dictate.setAttribute("aria-label", t("dictate"));
      el.VoiceCall.setAttribute("aria-label", t("call"));
      el.Dictate.disabled = blocked;
      el.VoiceCall.disabled = blocked || Boolean(files);
      el.VoiceName.disabled = Boolean(active);
      el.VoiceError.textContent = problem ? t(problem) + (recovery ? "\n" + recovery : "") : "";
      el.WriteBox.hidden = Boolean(active);
      el.VoicePanel.hidden = !active;
      if (!active) return;
      el.Mute.hidden = !active.live;
      el.Mute.textContent = t(active.muted ? "resume" : "mute");
      el.Mute.setAttribute("aria-pressed", String(!!active.muted));
      el.VoiceStop.textContent = t(active.live ? "end" : "finish");
      el.VoiceCancel.textContent = t("cancel");
      el.VoiceCancel.hidden = active.live || active.ending;
      state(active, active.state);
    }
  };
};
