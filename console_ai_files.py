"""Bounded local attachment storage for the desktop API chat. No provider uploads here."""
import base64
import io
from pathlib import PurePath
import re
import uuid

from PIL import Image

from workflow_models import _dpapi, _error, _text

MIB = 1024 * 1024
SINGLE, TOTAL, COUNT = 12 * MIB, 20 * MIB, 8
IMAGES = {"png": "PNG", "jpg": "JPEG", "jpeg": "JPEG", "webp": "WEBP", "gif": "GIF"}
DOCUMENTS = {
    "pdf": "application/pdf", "doc": "application/msword", "xls": "application/vnd.ms-excel",
    "ppt": "application/vnd.ms-powerpoint", "rtf": "application/rtf", "csv": "text/csv",
    "tsv": "text/tab-separated-values", "odt": "application/vnd.oasis.opendocument.text",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
TEXT = set(("txt md mdx markdown log json jsonl xml html htm css scss svg yaml yml toml ini cfg conf tex "
            "py pyw js ts tsx jsx mjs cjs vue java kt go rs rb php swift c h cpp cxx hpp cs shader hlsl "
            "glsl sql sh ps1 bat lua r dart srt vtt lrc diff patch asm unity prefab").split())


def _invalid():
    _error("chat_file_type", "文件格式不支持或内容无效。", 415)


def _mime(name):
    ext = PurePath(name).suffix[1:].lower()
    if ext in IMAGES:
        return "image/" + IMAGES[ext].lower()
    if ext in DOCUMENTS:
        return DOCUMENTS[ext]
    if ext in TEXT:
        return "text/plain"
    _invalid()


def validate(name, encoded):
    name = _text(name, 255, empty=False).strip()
    if re.search(r'[\x00-\x1f\\/:*?"<>|\u202a-\u202e\u2066-\u2069]', name) or name in (".", ".."):
        _invalid()
    mime = _mime(name)
    try:
        raw = base64.b64decode(_text(encoded, SINGLE * 4 // 3, empty=False), validate=True)
        if not 0 < len(raw) <= SINGLE:
            _invalid()
        if mime.startswith("image/"):
            with Image.open(io.BytesIO(raw), formats=list(set(IMAGES.values()))) as img:
                if (img.format.lower() != mime[6:] or img.width * img.height > 40_000_000
                        or getattr(img, "is_animated", False)):
                    _invalid()
                img.verify()
        elif mime == "text/plain":
            if b"\0" in raw:
                _invalid()
            raw.decode("utf-8-sig")
        elif mime == "application/pdf" and b"%PDF-" not in raw[:1024]:
            _invalid()
        elif name.lower().endswith((".docx", ".pptx", ".xlsx", ".odt")) and not raw.startswith(b"PK"):
            _invalid()
        elif name.lower().endswith((".doc", ".ppt", ".xls")) and not raw.startswith(b"\xd0\xcf\x11\xe0"):
            _invalid()
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
        _invalid()
    return name, raw


def items(db, chat, seq=0):
    result = []
    for item in db.execute("SELECT id,name,size FROM api_chat_files WHERE chat=? AND seq=? ORDER BY rowid",
                           (chat, seq)):
        name = _dpapi(item["name"], decrypt=True).decode()
        result.append({"id": item["id"], "name": name, "size": item["size"], "mime": _mime(name)})
    return result


def add(db, chat, name, encoded):
    count, size = db.execute("SELECT COUNT(*),COALESCE(SUM(size),0) FROM api_chat_files WHERE chat=? AND seq=0",
                             (chat,)).fetchone()
    name, data = validate(name, encoded)
    if count >= COUNT or size + len(data) > TOTAL:
        _error("chat_file_limit", "附件超出本次限制。", 413)
    db.execute("INSERT INTO api_chat_files(id,chat,seq,name,size,content) VALUES(?,?,0,?,?,?)",
               (uuid.uuid4().hex, chat, _dpapi(name.encode()), len(data), _dpapi(data)))


def read(db, chat, file_id):
    row = db.execute("SELECT content FROM api_chat_files WHERE chat=? AND id=?",
                     (chat, _text(file_id, 32))).fetchone()
    if row is None:
        _error("chat_changed", "附件已移除。", 409)
    return _dpapi(row["content"], decrypt=True)


def parts(db, chat, files, *, editing=False):
    result = []
    for item in files:
        mime, name = item["mime"], item["name"]
        if editing and mime not in ("image/jpeg", "image/png", "image/webp"):
            _error("chat_reference", "使用参考图时只支持 PNG、JPEG 和 WebP。", 415)
        data = read(db, chat, item["id"])
        url = "data:" + mime + ";base64," + base64.b64encode(data).decode("ascii")
        if editing:
            result.append({"image_url": url})
        elif mime.startswith("image/"):
            result.append({"type": "input_image", "image_url": url, "detail": "auto"})
        else:
            # Give non-standard source extensions a portable plain-text name.
            filename = name + ".txt" if mime == "text/plain" and not name.lower().endswith(".txt") else name
            result.append({"type": "input_file", "filename": filename, "file_data": url})
    return result
