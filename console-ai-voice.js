// Shared desktop dictation. Only Chat supplies live call controls and conversation storage.
window.consoleChatVoice = function ({ root, el, chinese, render, begin, flushDraft, saveDraft, onInput, loadBalance, errorText, wording, onTranscript }) {
  const labels = {
    dictate: ["听写到输入框", "Dictate to composer"], call: ["开始实时语音对话", "Start live voice"],
    allow: ["等待麦克风授权", "Waiting for microphone permission"],
    listening: ["正在听", "Listening"], connecting: ["正在连接语音…", "Connecting voice…"],
    recording: ["正在听写", "Recording"], transcribing: ["正在转文字…", "Transcribing…"],
    thinking: ["正在思考", "Thinking"], speaking: ["正在回答", "Speaking"],
    mute: ["静音", "Mute"], resume: ["取消静音", "Unmute"], muted: ["已静音", "Muted"],
    end: ["挂断", "End"], finish: ["停止并转为草稿", "Stop and keep as draft"], cancel: ["取消听写", "Cancel dictation"],
    submit: ["转写并发送", "Transcribe and send"],
    retry: ["重新转写到草稿", "Retry as draft"],
    discard: ["丢弃录音", "Discard recording"],
    retained: ["录音暂存在此窗口，切换对话或开始新录音会清除。", "Audio stays in this window until you switch chats or start recording again."],
    background: ["最小化后麦克风会继续工作。", "The microphone stays on when minimized."],
    saving: ["正在保存", "Saving"], image: ["正在生成图片…", "Generating image…"],
    repo: ["正在查询本地仓库…", "Checking local repository…"],
    audio: ["此浏览器无法使用麦克风，请在本机浏览器打开。", "Microphone unavailable. Open Console in a browser on this PC."],
    permission: ["请允许此页面使用麦克风，再点击重试。", "Allow microphone access for this page and try again."],
    device: ["找不到可用麦克风，请检查输入设备。", "No microphone available. Check your input device."],
    connection: ["语音连接中断，请检查网络后重新连接。", "Voice connection lost. Check your network and reconnect."],
    playback: ["无法播放语音，请检查浏览器的音频权限。", "Playback blocked. Check browser audio permissions."],
    voice_empty: ["没有识别到语音，请再说一次。", "No speech detected. Please try again."],
    stream_lost: ["实时听写未完成。可用保留的录音重新转写，可能另行计费。", "Live dictation was incomplete. Retrying the recording may incur another charge."],
    stream_mic: ["实时听写到输入框，录音时发送音频到 OpenAI", "Live dictation to composer, streams audio to OpenAI while recording"],
    voice_format: ["录音格式或大小不支持，请缩短录音。", "Unsupported audio or size. Try a shorter recording."],
    files: ["请先发送或移除附件，或用听写输入。", "Send or remove attachments first, or use dictation."],
    missing: ["未能转写这句话", "Transcript unavailable"],
    cut: ["回答已被打断。", "Reply interrupted."],
    failed: ["语音请求失败，请检查网络和 API 权限。", "Voice request failed. Check your connection and API permissions."],
    tooLong: ["输入框已满，以下是未插入的文字", "Composer full. Text not inserted"],
    unsaved: ["未保存此轮对话，请复制下方文字。", "This turn was not saved. Copy the text below."],
    ...wording,
  };
  const t = key => labels[key]?.[chinese() ? 0 : 1] || errorText(key) || labels.failed[chinese() ? 0 : 1];
  let active = null, problem = "", recovery = "", chatId, retryClip = null;
  const alive = s => s === active && !s.ending;
  const send = (s, event) => {
    if (alive(s) && s.dc?.readyState === "open") s.dc.send(JSON.stringify(event));
  };
  if (el.VoiceName) {
    try {
      const name = localStorage.getItem("console.ai.voice");
      if (Array.from(el.VoiceName.options).some(o => o.value === name)) el.VoiceName.value = name;
    } catch {}
    el.VoiceName.onchange = () => { try { localStorage.setItem("console.ai.voice", el.VoiceName.value); } catch {} };
  }
  function state(s, key) {
    if (s !== active) return;
    const previous = s.state;
    s.state = key;
    el.VoiceState.textContent = t(s.muted && key === "listening" ? "muted" : key);
    el.VoiceStop.disabled = s.ending || (!s.live && key !== "recording");
    el.VoiceSend.disabled = s.live || el.VoiceStop.disabled;
    el.VoicePanel.dataset.state = key;
    if (el.Mute) el.Mute.disabled = !s.stream || s.ending;
    // Refresh the composer's attachment controls only at capture boundaries.
    if (previous !== key && (previous === "recording" || key === "recording" ||
        previous === "connecting" || key === "saving")) render();
  }
  function draw(s) {
    const ctx = el.Wave.getContext("2d"), samples = new Uint8Array(128);
    const born = performance.now();
    let last = 0;
    function paint(now) {
      if (!alive(s) || s.state === "transcribing") return;
      s.frame = requestAnimationFrame(paint);
      if (now - last < 42) return;
      last = now;
      const secs = Math.floor((now - born) / 1000);
      el.VoiceTime.textContent = Math.floor(secs / 60) + ":" + String(secs % 60).padStart(2, "0");
      s.analyser.getByteTimeDomainData(samples);
      const width = Math.max(80, el.Wave.clientWidth * 2);
      if (el.Wave.width !== width) el.Wave.width = width;
      ctx.clearRect(0, 0, width, 52);
      ctx.fillStyle = getComputedStyle(el.Wave).color;
      for (let x = 0; x < width; x += 9) {
        const h = Math.min(48, 5 + Math.abs(samples[Math.floor(x * samples.length / width)] - 128) * 1.6);
        ctx.beginPath(); ctx.roundRect(x, 26 - h / 2, 4, h, 2); ctx.fill();
      }
    }
    s.frame = requestAnimationFrame(paint);
  }
  function release(s) {
    clearTimeout(s.timeout);
    cancelAnimationFrame(s.frame);
    s.preview?.close();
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
    // Draft uploads and saved call turns advance the same chat version.
    if (s.finishAttachments) await s.finishAttachments();
    if (s.live) el.VoiceHeard.textContent = el.VoiceSaid.textContent = "";
    active = null;
    render();
    if (insert && s.valid()) {
      if (onTranscript) return onTranscript(insert, s.cursor, s.sendNow);
      const field = el.Prompt;
      if (field.value.length + insert.length > field.maxLength) {
        problem = "tooLong"; recovery = insert; render();
      } else {
        const pos = s.cursor ?? field.value.length;
        field.setRangeText(insert, pos, pos, "end");
        onInput();
        // Hidden windows throttle timers. Commit dictation immediately and
        // only send on an explicit arrow click in the original conversation.
        if (!s.sendNow || !s.submit()) {
          void saveDraft();
          if (!root.hidden && !document.hidden && document.hasFocus()) field.focus();
        }
      }
    }
    if (s.billed) void loadBalance?.();
  }
  async function transcribe(s, clip) {
    state(s, "transcribing");
    try {
      const audio = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("voice_format"));
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.readAsDataURL(clip);
      });
      if (!alive(s)) return;
      if (!s.valid()) return stop(s);
      s.billed = true;
      const result = await s.post("dictate", { audio, mime: clip.type.split(";")[0] });
      if (!result.text?.trim()) throw new Error("voice_empty");
      if (alive(s)) await stop(s, result.text);
    } catch (e) {
      if (!alive(s)) return;
      if (s.valid() && !["voice_empty", "voice_format"].includes(e.message)) retryClip = clip;
      fail(s, e.message);
    }
  }
  function draftPreview(s, interim = "") {
    if (!el.VoiceDraft) return;
    const original = s?.original || "";
    const split = interim && el.VoiceTail ? s.cursor : original.length;
    const prefix = original.slice(0, split), tail = original.slice(split);
    if (el.VoiceOriginal.textContent === prefix && el.VoiceInterim.textContent === interim &&
        (!el.VoiceTail || el.VoiceTail.textContent === tail)) return;
    const box = el.VoiceDraft;
    const follow = box.hidden || !el.VoiceInterim.textContent ||
      box.scrollHeight - box.clientHeight - box.scrollTop < 18;
    if (el.VoiceOriginal.textContent !== prefix) el.VoiceOriginal.textContent = prefix;
    if (el.VoiceTail && el.VoiceTail.textContent !== tail) el.VoiceTail.textContent = tail;
    el.VoiceInterim.textContent = interim;
    box.hidden = !original && !interim;
    if (follow) {
      box.scrollTop = tail ? box.scrollTop + el.VoiceInterim.getBoundingClientRect().bottom -
        box.getBoundingClientRect().bottom + 12 : box.scrollHeight;
    }
  }
  // A local recorder runs throughout. Queue the opening syllables during
  // signaling, then send mono PCM on the same ordered channel as commit.
  // The transceiver never sends an additional copy of the microphone.
  async function preparePreview(s) {
    if (!s.ctx.audioWorklet || s.ctx.sampleRate !== 24000) return;
    const source = [
      'registerProcessor("dictation", class extends AudioWorkletProcessor {',
      '  constructor() {',
      '    super(); this.frame = new Int16Array(2400); this.used = 0;',
      '    this.port.onmessage = () => { this.done = true; this.flush(); this.port.postMessage(null); };',
      '  }',
      '  flush() {',
      '    if (this.used) this.port.postMessage(this.frame.slice(0, this.used));',
      '    this.used = 0;',
      '  }',
      '  process([channels]) {',
      '    if (this.done) return false;',
      '    for (const x of channels[0] || []) {',
      '      this.frame[this.used++] = Math.max(-32768, Math.min(32767, x * 32768));',
      '      if (this.used === this.frame.length) this.flush();',
      '    }',
      '    return true;',
      '  }',
      '});'
    ].join("\n");
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    try {
      await s.ctx.audioWorklet.addModule(url);
      if (alive(s)) s.canPreview = true;
    } finally { URL.revokeObjectURL(url); }
  }
  async function previewRecording(s) {
    let pc, dc, node, timer, closed = false, opened = false, finishing = false, committed = false;
    let resolveFinal, item, confirmed, final;
    const queued = [];
    function close(text = "") {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      queued.length = 0;
      if (node) { node.port.close(); node.disconnect(); }
      dc?.close(); pc?.close();
      resolveFinal?.(text);
    }
    s.preview = {
      close,
      finish() {
        if (!opened || closed || !s.streamed) { close(); return ""; }
        finishing = true;
        return new Promise(resolve => {
          resolveFinal = resolve;
          timer = setTimeout(() => close(), 12000);
          node.port.postMessage("flush");
        });
      }
    };
    function write(frame) {
      if (!alive(s) || closed || committed || !s.valid()) return close();
      if (!opened) {
        if (queued.length >= 120) return close();
        queued.push(frame);
        return;
      }
      if (dc.bufferedAmount > 1024 * 1024) return close();
      if (frame === null) {
        if (!finishing) return close();
        committed = true;
        dc.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
      } else {
        const audio = btoa(String.fromCharCode(...new Uint8Array(frame.buffer)));
        dc.send(JSON.stringify({ type: "input_audio_buffer.append", audio }));
        s.streamed = true;
      }
    }
    function receive(event) {
      if (closed || !alive(s)) return;
      const { type, item_id: id, delta, transcript } = event;
      if (type === "error" || type === "conversation.item.input_audio_transcription.failed") return close();
      if (type !== "input_audio_buffer.committed" && type !== "conversation.item.input_audio_transcription.delta" &&
          type !== "conversation.item.input_audio_transcription.completed") return;
      if (!id || (item && id !== item)) return close();
      item = id;
      if (type.endsWith(".delta")) {
        if (typeof delta !== "string" || (s.partial || "").length + delta.length > 24000) return close();
        s.partial = (s.partial || "") + delta;
        draftPreview(s, s.partial);
        return;
      }
      if (!committed) return close();
      if (type.endsWith(".committed")) confirmed = true;
      else final = typeof transcript === "string" ? transcript.trim() : "";
      if (confirmed && final !== undefined) close(final);
    }
    try {
      node = new AudioWorkletNode(s.ctx, "dictation", { channelCount: 1, channelCountMode: "explicit" });
      node.onprocessorerror = () => close();
      node.port.onmessage = e => { try { write(e.data); } catch { close(); } };
      s.analyser.connect(node).connect(s.ctx.destination);
      pc = new RTCPeerConnection();
      pc.addTransceiver("audio", { direction: "recvonly" });
      dc = pc.createDataChannel("oai-events");
      dc.onclose = dc.onerror = () => close();
      pc.onconnectionstatechange = () => {
        if (["failed", "closed"].includes(pc.connectionState)) close();
      };
      dc.onmessage = e => { try { receive(JSON.parse(e.data)); } catch { close(); } };
      dc.onopen = () => {
        if (closed || !alive(s)) return;
        clearTimeout(timer);
        opened = true;
        try { for (const frame of queued.splice(0)) write(frame); } catch { close(); }
      };
      timer = setTimeout(() => close(), 12000);
      const offer = await pc.createOffer();
      if (closed) return;
      await pc.setLocalDescription(offer);
      if (closed || !alive(s) || !s.valid()) return close();
      s.billed = true;
      const result = await s.post("dictate-live", { sdp: offer.sdp });
      if (!closed) await pc.setRemoteDescription({ type: "answer", sdp: result.sdp });
    } catch { close(); }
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
      s.stream.getTracks().forEach(track => track.stop());
      const final = s.retainOnly ? "" : await s.preview?.finish();
      if (!alive(s)) return;
      release(s);
      s.stream = s.ctx = null;
      if (final) return stop(s, final);
      const blob = new Blob(chunks, { type: mime });
      chunks.length = 0;
      if (blob.size < 64) return fail(s, "voice_empty");
      if (blob.size > 12 * 1024 * 1024) return fail(s, "voice_format");
      if (s.retainOnly) {
        retryClip = blob;
        return stop(s);
      }
      // Only fall back automatically before the first audio frame was sent.
      // A broken live session must not bill twice or send a partial draft.
      if (s.streamed) {
        if (s.valid()) retryClip = blob;
        return fail(s, "stream_lost", s.partial);
      }
      await transcribe(s, blob);
    };
    recorder.start(1000);
    if (s.canPreview) void previewRecording(s);
    state(s, "recording");
    s.timeout = setTimeout(() => {
      if (!alive(s) || recorder.state !== "recording") return;
      if (s.manualOnly) s.retainOnly = true;
      recorder.stop();
    }, 10 * 60000);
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
  async function start(live, clip = null) {
    if (active || root.hidden || document.hidden) return;
    problem = recovery = "";
    retryClip = null;
    const s = active = { ...begin(), live, original: el.Prompt.value, cursor: el.Prompt.selectionEnd ?? el.Prompt.value.length,
      items: new Map(), responses: new Map(), turns: [], queue: [], writes: Promise.resolve(), state: clip ? "transcribing" : "allow" };
    if (live) el.VoiceSaid.textContent = el.VoiceHeard.textContent = "";
    el.VoiceTime.textContent = "";
    render();
    try {
      if (s.prepare) {
        await s.prepare();
        if (!alive(s)) return;
      }
      if (clip) return transcribe(s, clip);
      if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext ||
          (live && !window.RTCPeerConnection)) throw new Error("audio");
      const preview = !live && el.VoiceDraft && window.RTCPeerConnection?.prototype.addTransceiver && window.AudioWorkletNode;
      try { s.ctx = new AudioContext(preview ? { sampleRate: 24000 } : {}); }
      catch { s.ctx = new AudioContext(); }
      s.ctx.resume().catch(() => {});
      const prepared = preview && preparePreview(s).catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false
      });
      if (!alive(s)) { stream.getTracks().forEach(track => track.stop()); return; }
      s.stream = stream;
      stream.getAudioTracks()[0].onended = () => {
        if (!alive(s) || s.state === "transcribing") return;
        if (s.recorder?.state === "recording") {
          problem = "device";
          s.retainOnly = true;
          finishRecording(false);
        } else fail(s, "device");
      };
      s.analyser = s.ctx.createAnalyser();
      s.analyser.fftSize = 256;
      s.ctx.createMediaStreamSource(stream).connect(s.analyser);
      draw(s);
      if (flushDraft) await flushDraft();
      if (prepared) await prepared;
      if (!alive(s)) return;
      if (live) await connect(s);
      else record(s);
    } catch (e) {
      if (alive(s) && clip) retryClip = clip;
      if (alive(s)) fail(s, e.name === "NotAllowedError" ? "permission" :
        ["NotFoundError", "NotReadableError"].includes(e.name) ? "device" : e.message);
    }
  }
  el.Dictate.onclick = () => void start(false);
  if (el.VoiceCall) el.VoiceCall.onclick = () => void start(true);
  function finishRecording(sendNow) {
    if (!active || active.live || active.ending || active.recorder?.state !== "recording") return;
    if (sendNow && el.VoiceSend.disabled) return;
    active.sendNow = sendNow;
    state(active, "transcribing");
    active.recorder.stop();
  }
  el.VoiceSend.onclick = () => finishRecording(true);
  el.VoiceStop.onclick = () => {
    if (active?.live) void stop(active);
    else finishRecording(false);
  };
  el.VoiceCancel.onclick = () => { if (active) void stop(active); };
  if (el.Mute) el.Mute.onclick = () => {
    if (!active?.stream) return;
    active.muted = !active.muted;
    active.stream.getAudioTracks()[0].enabled = !active.muted && active.dc?.readyState === "open";
    render();
  };
  // Minimizing the window is not a hang-up. Leaving the module releases
  // the microphone, but never discards a clip or a transcription in flight.
  window.addEventListener("pagehide", () => {
    retryClip = null;
    if (active) void stop(active);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && active?.ctx?.state === "suspended") active.ctx.resume().catch(() => {});
  });
  function leave() {
    if (!active || active.ending) return;
    if (active.state === "transcribing") { active.sendNow = false; return; }
    if (active.recorder?.state === "recording") {
      active.retainOnly = true;
      finishRecording(false);
    } else void stop(active);
  }
  new MutationObserver(() => { if (root.hidden) leave(); }).observe(root, { attributes: true, attributeFilter: ["hidden"] });
  return {
    leave,
    keepClip(clip) {
      if (active) return;
      retryClip = clip; problem = recovery = ""; render();
    },
    clear() {
      retryClip = null; problem = recovery = "";
      if (active) void stop(active);
    },
    get active() { return Boolean(active); },
    get recording() { return active?.state === "recording" && !active.ending && active.recorder?.state === "recording"; },
    get inCall() { return !!active?.live && !active.ending && active.dc?.readyState === "open"; },
    get hasDraft() { return Boolean(active || retryClip || recovery); },
    render(blocked, files, id) {
      if (id !== chatId) {
        chatId = id;
        problem = recovery = "";
        retryClip = null;
      }
      el.Dictate.title = t(el.VoiceDraft ? "stream_mic" : "dictate") + " · " + t("background");
      el.Dictate.setAttribute("aria-label", t("dictate"));
      el.Dictate.disabled = blocked || (!el.VoiceCall && !!retryClip);
      if (el.VoiceCall) {
        el.VoiceCall.title = files ? t("files") : t("call") + " · " + t("background");
        el.VoiceCall.setAttribute("aria-label", t("call"));
        el.VoiceCall.disabled = blocked || Boolean(files);
        el.VoiceName.disabled = Boolean(active);
      }
      el.VoiceError.textContent = problem ? t(problem) + (recovery ? "\n" + recovery : "") : "";
      if (retryClip && !active) {
        const retry = document.createElement("button"), discard = document.createElement("button");
        retry.type = discard.type = "button";
        retry.textContent = t("retry");
        retry.disabled = blocked;
        retry.onclick = () => { if (retryClip) void start(false, retryClip); };
        discard.textContent = t("discard");
        discard.onclick = () => { retryClip = null; problem = ""; render(); };
        el.VoiceError.append(problem ? "\n" : "", t("retained"), " ", retry, " ", discard);
      }
      el.WriteBox.hidden = Boolean(active);
      el.VoicePanel.hidden = !active;
      draftPreview(active, active?.partial);
      if (!active) return;
      if (el.Mute) {
        el.Mute.hidden = !active.live;
        el.Mute.textContent = t(active.muted ? "resume" : "mute");
        el.Mute.setAttribute("aria-pressed", String(!!active.muted));
      }
      el.VoicePanel.classList.toggle("dictating", !active.live);
      if (el.VoiceCall) el.VoiceStop.querySelector("span").textContent = active.live ? t("end") : "";
      el.VoiceSend.hidden = active.live;
      for (const [control, key] of [[el.VoiceStop, active.live ? "end" : "finish"], [el.VoiceCancel, "cancel"], [el.VoiceSend, "submit"]]) {
        control.title = t(key);
        control.setAttribute("aria-label", control.title);
      }
      el.VoiceCancel.hidden = active.live || active.ending;
      state(active, active.state);
    }
  };
};
