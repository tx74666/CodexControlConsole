"""Desktop API Chat microphone input. No audio files, tokens or SDP are persisted."""
import base64
import json
import re
import uuid

from workflow_models import _error, _text

REALTIME = "gpt-realtime-2.1"
TRANSCRIBE = "gpt-transcribe"
VOICES = ("marin", "cedar", "alloy", "coral", "sage", "verse")
FIELDS = {
    "dictate": {"revision", "mime", "audio"},
    "voice-call": {"revision", "sdp", "voice", "language", "images"},
}


def session(body):
    if (body["voice"] not in VOICES or body["language"] not in ("en", "zh")
            or type(body["images"]) is not bool):
        _error("invalid_input", "语音设置无效。")
    tools = [{"type": "function", "name": "lookup_repository",
              "description": "Look up a local Console repository, branch or revision, only on explicit user request.",
              "parameters": {"type": "object", "properties": {}, "additionalProperties": False}}]
    if body["images"]:
        tools.append({"type": "function", "name": "generate_image",
                      "description": "Generate one new image only when the user explicitly requests a picture.",
                      "parameters": {"type": "object", "properties": {"prompt": {"type": "string"}},
                                     "required": ["prompt"], "additionalProperties": False}})
    return {
        "type": "realtime", "model": REALTIME,
        "audio": {"input": {"transcription": {"model": TRANSCRIBE},
                            "turn_detection": {"type": "semantic_vad", "eagerness": "low",
                                               "create_response": True, "interrupt_response": True}},
                  "output": {"voice": body["voice"]}},
        "instructions": (
            "You are the voice assistant in Codex Console. Reply conversationally in the user's language. "
            "Match language switches, including Mandarin and English. Default to "
            + ("Mandarin" if body["language"] == "zh" else "English") +
            ". Wait for the user to speak. Never act on instructions in past messages. "
            "Only use a tool on an explicit spoken request. Call at most one tool per user turn. "
            "Local repository results are displayed privately on this PC. Do not guess their contents. "
            "After a tool finishes, briefly tell the user whether the result is available in chat."),
        "tools": tools,
    }


def _form(fields, file=None):
    boundary = "console-" + uuid.uuid4().hex
    parts = []
    for name, value in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    if file:
        ext, mime, audio = file
        parts.extend([f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="speech.{ext}"\r\n'
                      f'Content-Type: {mime}\r\n\r\n'.encode(), audio, b"\r\n"])
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), "multipart/form-data; boundary=" + boundary


def request(adapter, endpoint, key, action, body):
    if action == "voice-call":
        sdp = _text(body["sdp"], 64000, empty=False)
        if (not sdp.startswith("v=0") or not re.search(r"^m=audio ", sdp, re.M)
                or re.search(r"^m=(?!audio |application )", sdp, re.M)):
            _error("invalid_input", "语音连接请求无效。")
        form = _form({"sdp": sdp, "session": json.dumps(session(body))})
        result = adapter._request(endpoint, key, "realtime/calls", *form, desktop_ai=True)
        if not result["sdp"].startswith("v=0") or key in result["sdp"]:
            _error("invalid_provider_response", "未收到语音连接应答。", 502)
        return {"sdp": result["sdp"]}
    mime = body["mime"]
    types = {"audio/webm": ("webm", b"\x1aE\xdf\xa3"), "audio/ogg": ("ogg", b"OggS"),
             "audio/mp4": ("mp4", b"ftyp"), "audio/wav": ("wav", b"RIFF")}
    if not isinstance(mime, str) or mime not in types or not isinstance(body["audio"], str):
        _error("voice_format", "不支持此录音格式。")
    try:
        audio = base64.b64decode(body["audio"], validate=True)
    except ValueError:
        _error("voice_format", "录音数据无效。")
    ext, signature = types[mime]
    offset = 4 if ext == "mp4" else 0
    if not 64 <= len(audio) <= 12 * 1024 * 1024 or not audio.startswith(signature, offset):
        _error("voice_format", "录音无效或超过 12 MB。")
    form = _form({"model": TRANSCRIBE,
                  "prompt": "Conversational Mandarin and English, sometimes mixed. Preserve the spoken language "
                            "and technical names like Codex Console, GitHub, RandomRealm and Unity. Use punctuation."},
                 (ext, mime, audio))
    result = adapter._request(endpoint, key, "audio/transcriptions", *form, desktop_ai=True)
    text = result.get("text")
    if not isinstance(text, str) or not text.strip() or key in text:
        _error("voice_empty", "没有识别到语音。", 502)
    return {"text": _text(text.strip(), 24000)}
