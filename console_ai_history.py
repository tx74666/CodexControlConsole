"""Private API conversations in the existing local workflow database.

Only the desktop AI dispatcher reaches these actions. Never keep a transaction
or a shared lock open while waiting for a provider.
"""
import base64
from contextlib import closing, contextmanager
import hashlib
import json
import re
import sqlite3
import time
import uuid

import console_ai_files as files
from workflow_models import WorkflowModelError, _dpapi, _error, _plain_path, _text

_WRITE = {"revision", "id", "version"}
FIELDS = {
    "chat-open": {"revision", "id"}, "chat-new": {"revision"},
    "chat-read": {"revision", "id"}, "chat-older": {"revision", "id", "before"},
    "chat-png": {"revision", "id", "seq"},
    "chat-file": {"revision", "id", "file"},
    "chat-attach": _WRITE | {"name", "data"}, "chat-detach": _WRITE | {"file"},
    "chat-delete": _WRITE, "chat-rename": _WRITE | {"title"},
    "chat-archive": {"revision"}, "chat-restore": _WRITE | {"activate"},
    "chat-draft": _WRITE | {"draft"}, "chat-model": _WRITE | {"model", "limit", "effort"},
    "chat-send": _WRITE | {"kind", "prompt"},
    "chat-voice-turn": _WRITE | {"prompt", "answer", "interrupted"},
    "chat-voice-image": _WRITE | {"prompt", "description"},
}
_PAGE = 20
_ARCHIVE_COUNT = 25
_ARCHIVE_BYTES = 256 * 1024 * 1024
_ARCHIVE_TTL = 7 * 24 * 60 * 60 * 1000
# Desktop Responses models listed in /api/docs/guides/tools-image-generation.
# Other chat models can still use the dedicated Images API button.
_TOOL_MODELS = frozenset("""
    chat-latest gpt-5.2 gpt-5.2-pro gpt-5.4 gpt-5.4-mini gpt-5.4-pro gpt-5.5 gpt-5.5-pro
    gpt-5.6-cyber gpt-5.6-luna gpt-5.6-sol gpt-5.6-terra gpt-6-astra gpt-6-cyber
    gpt-6-luna gpt-6-sol gpt-6.1-sol gpt-6.1-terra gpt-6.2-astra gpt-6.2-sol gpt-6.3-astra
""".split())


def _supports_images(model):
    return re.sub(r"-\d{4}-\d{2}-\d{2}$", "", model) in _TOOL_MODELS


def _seal(text):
    return _dpapi(text.encode("utf-8")) if text else b""


def _open(data):
    return _dpapi(data, decrypt=True).decode("utf-8") if data else ""


def _conflict():
    _error("chat_changed", "对话已在其他窗口更改，请重新读取。", 409)


@contextmanager
def _database(adapter, write):
    path = _plain_path(adapter.directory / "workflow.sqlite3")
    with closing(sqlite3.connect(path, timeout=5)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        db.execute("""CREATE TABLE IF NOT EXISTS api_chats (
            id TEXT PRIMARY KEY, owner BLOB NOT NULL, version INTEGER NOT NULL,
            opened INTEGER NOT NULL, updated INTEGER NOT NULL,
            title BLOB NOT NULL, draft BLOB NOT NULL, options TEXT NOT NULL,
            spent INTEGER NOT NULL DEFAULT 0, unpriced INTEGER NOT NULL DEFAULT 0,
            pending TEXT NOT NULL DEFAULT '', last_error TEXT NOT NULL DEFAULT '')""")
        db.execute("""CREATE TABLE IF NOT EXISTS api_chat_turns (
            seq INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL,
            created INTEGER NOT NULL, payload BLOB NOT NULL, png BLOB)""")
        db.execute("CREATE INDEX IF NOT EXISTS api_turn_order ON api_chat_turns(chat,seq)")
        db.execute("""CREATE TABLE IF NOT EXISTS api_chat_files (
            id TEXT PRIMARY KEY, chat TEXT NOT NULL, seq INTEGER NOT NULL,
            name BLOB NOT NULL, size INTEGER NOT NULL, content BLOB NOT NULL)""")
        db.execute("CREATE INDEX IF NOT EXISTS api_file_order ON api_chat_files(chat,seq)")
        # Keep the submitted prompt separate from the next, unsent draft.
        db.execute("""CREATE TABLE IF NOT EXISTS api_chat_outgoing (
            chat TEXT PRIMARY KEY, base INTEGER NOT NULL, prompt BLOB NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS api_chat_archive (
            chat TEXT PRIMARY KEY, archived INTEGER NOT NULL, bytes INTEGER NOT NULL, placeholder TEXT)""")
        yield db


def _get(db, owner, chat_id, version=None):
    row = db.execute("""SELECT * FROM api_chats WHERE id=? AND owner=?
                        AND id NOT IN (SELECT chat FROM api_chat_archive)""", (chat_id, owner)).fetchone()
    if not row or version is not None and row["version"] != version:
        _conflict()
    return row


def _archive_size(db, chat_id):
    # SQLite can read BLOB lengths without loading or decrypting the attachments.
    return db.execute("""SELECT length(title) + length(draft) + length(options)
        + coalesce((SELECT sum(length(payload)+coalesce(length(png),0)) FROM api_chat_turns WHERE chat=c.id),0)
        + coalesce((SELECT sum(length(name)+length(content)) FROM api_chat_files WHERE chat=c.id),0)
        + coalesce((SELECT length(prompt) FROM api_chat_outgoing WHERE chat=c.id),0)
        FROM api_chats c WHERE id=?""", (chat_id,)).fetchone()[0]


def _prune_archive(db, owner, now):
    rows = db.execute("""SELECT a.* FROM api_chat_archive a JOIN api_chats c ON c.id=a.chat
                         WHERE c.owner=? ORDER BY a.archived DESC,a.rowid DESC""", (owner,)).fetchall()
    total = 0
    for index, row in enumerate(rows):
        total += row["bytes"]
        # Keep the most recent deletion undoable even if it alone exceeds the target.
        if (row["archived"] + _ARCHIVE_TTL > now and index < _ARCHIVE_COUNT
                and (index == 0 or total <= _ARCHIVE_BYTES)):
            continue
        target = (row["chat"],)
        db.execute("DELETE FROM api_chat_outgoing WHERE chat=?", target)
        db.execute("DELETE FROM api_chat_files WHERE chat=?", target)
        db.execute("DELETE FROM api_chat_turns WHERE chat=?", target)
        db.execute("DELETE FROM api_chat_archive WHERE chat=?", target)
        db.execute("DELETE FROM api_chats WHERE id=?", target)


def _archive(db, owner):
    rows = db.execute("""SELECT c.id,c.title,c.draft,c.version,a.archived,a.bytes
                         FROM api_chat_archive a JOIN api_chats c ON c.id=a.chat
                         WHERE c.owner=? ORDER BY a.archived DESC,a.rowid DESC""", (owner,))
    return [{"id": row["id"], "version": row["version"], "bytes": row["bytes"],
             "expires": row["archived"] + _ARCHIVE_TTL,
             "title": _open(row["title"]) or " ".join(_open(row["draft"]).split())[:48]} for row in rows]


def _summary(row, running):
    pending = row["pending"]
    options = json.loads(row["options"])
    preview = "" if row["title"] else " ".join(_open(row["draft"]).split())[:48]
    return {"id": row["id"], "title": _open(row["title"]), "updated": row["updated"],
            "preview": preview,
            "version": row["version"], "hasDraft": bool(row["draft"]), **options,
            "imageTool": _supports_images(options["model"]),
            "spentNano": row["spent"], "unpriced": row["unpriced"],
            "busy": pending if row["id"] in running else "",
            "error": "uncertain" if pending and row["id"] not in running else row["last_error"]}


def _page(db, chat_id, before=2**63-1):
    rows = db.execute("""SELECT seq,created,payload,png IS NOT NULL AS image FROM api_chat_turns
                         WHERE chat=? AND seq<? ORDER BY seq DESC LIMIT ?""",
                      (chat_id, before, _PAGE + 1)).fetchall()
    return {"older": len(rows) > _PAGE, "turns": [
        {"seq": row["seq"], "created": row["created"], "image": bool(row["image"]),
         "files": files.items(db, chat_id, row["seq"]),
         **json.loads(_open(row["payload"]))} for row in reversed(rows[:_PAGE])]}


def _view(db, owner, running, chat_id, public, *, create=False, activate=True, replacement_for=None):
    if not chat_id and not create:
        last = db.execute("""SELECT id FROM api_chats WHERE owner=?
                            AND id NOT IN (SELECT chat FROM api_chat_archive) ORDER BY opened DESC LIMIT 1""",
                          (owner,)).fetchone()
        chat_id = last["id"] if last else None
    now = time.time_ns()
    if not chat_id:
        chat_id = uuid.uuid4().hex
        options = {k: public[k] for k in ("model", "limit", "effort")}
        db.execute("""INSERT INTO api_chats(id,owner,version,opened,updated,title,draft,options)
                      VALUES(?,?,0,?,?,X'',X'',?)""",
                   (chat_id, owner, now, now // 1000000, json.dumps(options)))
        if replacement_for:
            db.execute("UPDATE api_chat_archive SET placeholder=? WHERE chat=?", (chat_id, replacement_for))
    row = _get(db, owner, chat_id)
    if activate:
        db.execute("UPDATE api_chats SET opened=? WHERE id=?", (now, chat_id))
    outgoing = db.execute("SELECT prompt FROM api_chat_outgoing WHERE chat=?", (chat_id,)).fetchone()
    prompt = _open(outgoing["prompt"]) if outgoing else ""
    draft = _open(row["draft"])
    # An interrupted process cannot resume a paid request. Recover its text.
    if prompt and chat_id not in running and not draft:
        draft, prompt = prompt, ""
    chats = db.execute("""SELECT * FROM api_chats WHERE owner=? AND id NOT IN (SELECT chat FROM api_chat_archive)
                          ORDER BY updated DESC,opened DESC""", (owner,))
    return {"chats": [_summary(item, running) for item in chats], "archive": _archive(db, owner),
            "current": _summary(row, running), "draft": draft, "outgoing": prompt,
            "files": files.items(db, chat_id), **_page(db, chat_id)}


def _context(db, chat_id, prompt):
    # The visible archive is independent of the bounded context sent to OpenAI.
    messages = [{"role": "user", "content": prompt}]
    length = len(prompt.encode())
    # Negative indexes remain stable when earlier turns are prepended, even if
    # two different user turns have identical text.
    current = files.items(db, chat_id)
    attachments = {-1: files.parts(db, chat_id, current)} if current else {}
    generated = {}
    # Re-attaching a prior result is common. Keep every user-supplied file in
    # the current turn, but do not pay for duplicate pixels on earlier turns.
    def image_key(part):
        return hashlib.sha256(part["image_url"].encode("ascii")).digest()

    seen = {image_key(p): f"current user upload {i}"
            for i, p in enumerate(attachments.get(-1, []), 1) if p["type"] == "input_image"}
    previous_repo = None
    remaining = files.TOTAL - sum(item["size"] for item in current)
    slots = files.COUNT - len(current)
    for row in db.execute("""SELECT seq,payload,length(png) AS image_size FROM api_chat_turns WHERE chat=?
                             ORDER BY seq DESC LIMIT 20""", (chat_id,)):
        turn = json.loads(_open(row["payload"]))
        if turn["reply"].get("localRepo"):
            # Repository questions and answers stay local, even on later turns.
            if previous_repo is None and len(messages) == 1:
                previous_repo = turn["reply"].get("repoId", "")
            continue
        answer = turn["reply"].get("text", "")
        # Direct Images calls have no text field. Tool replies often have
        # an empty caption. Reserve space for their outcome and media status.
        reserve = 160 if row["image_size"] else 0
        length += len(turn["prompt"].encode()) + len(answer.encode()) + reserve
        if length > 128 * 1024 or len(answer) + reserve > 100000:
            break
        distance = (len(messages) + 1) // 2
        if row["image_size"]:
            answer = (answer.strip() + "\n[Generated an image.]").lstrip()
            status = "Image omitted due to the context limit."
            if slots and remaining and row["image_size"] <= remaining + 4096:
                encrypted = db.execute("SELECT png FROM api_chat_turns WHERE chat=? AND seq=?",
                                       (chat_id, row["seq"])).fetchone()[0]
                raw = _dpapi(encrypted, decrypt=True)
                part = {"type": "input_image", "detail": "auto",
                        "image_url": "data:image/png;base64," + base64.b64encode(raw).decode("ascii")}
                digest = image_key(part)
                if digest in seen:
                    status = "Same as " + seen[digest] + "."
                elif len(raw) <= remaining:
                    generated[-len(messages)] = part
                    remaining -= len(raw)
                    slots -= 1
                    seen[digest] = f"the result generated {distance} turn(s) ago"
                    status = ""
            if status:
                answer += " [" + status + "]"
        messages[:0] = [{"role": "user", "content": turn["prompt"]}, {"role": "assistant", "content": answer}]
        if not slots or not remaining:
            continue
        prior = files.items(db, chat_id, row["seq"])
        # Keep multi-file comparisons together. Ignore copies already supplied
        # in newer turns, without collapsing duplicates within the same upload.
        parts, size, keys, used = [], 0, {}, 0
        for position, item in enumerate(prior, 1):
            if item["size"] > remaining:
                break
            part = files.parts(db, chat_id, [item])[0]
            if part["type"] == "input_image":
                digest = image_key(part)
                if digest in seen:
                    parts.append({"type": "input_text", "text": f"[Upload {position}: same as {seen[digest]}.]"})
                    continue
                keys[digest] = f"upload {position} from {distance} turn(s) ago"
            if item["size"] > remaining - size or used >= slots:
                break
            parts.append(part)
            size += item["size"]
            used += 1
        else:
            if parts:
                attachments[-len(messages)] = parts
                remaining -= size
                slots -= used
                seen.update(keys)
    return {"messages": messages, "previousRepo": previous_repo,
            "attachments": attachments, "generated": generated}


def _prepare(db, owner, public, action, body, running, validate):
    chat_id = _text(body.get("id", ""), 32)
    now = time.time_ns() // 1000000
    if action in ("chat-open", "chat-new", "chat-archive", "chat-restore"):
        _prune_archive(db, owner, now)
    if action == "chat-archive":
        return {"archive": _archive(db, owner)}
    if action in ("chat-open", "chat-new"):
        return _view(db, owner, running, chat_id, public, create=action == "chat-new")
    if "version" in body and type(body["version"]) is not int:
        _conflict()
    if action == "chat-restore":
        if type(body["activate"]) is not bool or not db.execute("""UPDATE api_chats SET
                updated=?,version=version+1 WHERE id=? AND owner=? AND version=?
                AND id IN (SELECT chat FROM api_chat_archive)""", (now, chat_id, owner, body["version"])).rowcount:
            _conflict()
        if body["activate"]:
            # Only discard the untouched placeholder created for this deletion.
            # Even a draft later erased by its author has a nonzero version.
            db.execute("""DELETE FROM api_chats WHERE owner=? AND version=0 AND
                          id=(SELECT placeholder FROM api_chat_archive WHERE chat=?)""", (owner, chat_id))
        db.execute("DELETE FROM api_chat_archive WHERE chat=?", (chat_id,))
        return _view(db, owner, running, chat_id, public, activate=body["activate"])
    row = _get(db, owner, chat_id, body.get("version"))
    if action == "chat-read":
        return _view(db, owner, running, chat_id, public, activate=False)
    if action == "chat-file":
        return {"data": base64.b64encode(files.read(db, chat_id, body["file"])).decode("ascii")}
    if action in ("chat-older", "chat-png"):
        seq = body.get("seq", body.get("before"))
        if type(seq) is not int or not 0 < seq < 2**63:
            _conflict()
        if action == "chat-older":
            return _page(db, chat_id, seq)
        image = db.execute("SELECT png FROM api_chat_turns WHERE chat=? AND seq=?", (chat_id, seq)).fetchone()
        if not image or not image["png"]:
            _conflict()
        return {"png": base64.b64encode(_dpapi(image["png"], decrypt=True)).decode("ascii")}
    if chat_id in running and action != "chat-draft":
        _conflict()
    if action == "chat-voice-turn":
        from console_ai_voice import REALTIME
        if row["pending"] or type(body["interrupted"]) is not bool:
            _conflict()
        prompt = _text(body["prompt"], 24000, empty=False).strip()
        text = _text(body["answer"], 24000, empty=False).strip()
        reply = {"model": REALTIME, "usage": {}, "text": text, "voice": True,
                 "interrupted": body["interrupted"]}
        payload = _seal(json.dumps({"prompt": prompt, "reply": reply}, ensure_ascii=False))
        db.execute("INSERT INTO api_chat_turns(chat,created,payload) VALUES(?,?,?)", (chat_id, now, payload))
        title = row["title"] or _seal(" ".join(prompt.split())[:48])
        db.execute("UPDATE api_chats SET title=?,updated=?,version=version+1 WHERE id=?", (title, now, chat_id))
        return _summary(_get(db, owner, chat_id), running)
    if action == "chat-delete":
        db.execute("INSERT INTO api_chat_archive(chat,archived,bytes) VALUES(?,?,?)",
                   (chat_id, now, _archive_size(db, chat_id)))
        db.execute("UPDATE api_chats SET version=version+1 WHERE id=?", (chat_id,))
        _prune_archive(db, owner, now)
        return _view(db, owner, running, "", public, replacement_for=chat_id)
    if action == "chat-attach":
        files.add(db, chat_id, body["name"], body["data"])
    elif action == "chat-detach":
        if not db.execute("DELETE FROM api_chat_files WHERE chat=? AND id=? AND seq=0",
                          (chat_id, _text(body["file"], 32))).rowcount:
            _conflict()
    elif action == "chat-draft":
        draft = _text(body["draft"], 24000)
        if chat_id in running:
            db.execute("UPDATE api_chats SET draft=? WHERE id=?", (_seal(draft), chat_id))
        else:
            db.execute("DELETE FROM api_chat_outgoing WHERE chat=?", (chat_id,))
            db.execute("UPDATE api_chats SET draft=?,last_error='',pending='' WHERE id=?", (_seal(draft), chat_id))
    elif action == "chat-rename":
        title = _text(body["title"], 100, empty=False).strip()
        db.execute("UPDATE api_chats SET title=? WHERE id=?", (_seal(title), chat_id))
    elif action == "chat-model":
        options = validate(json.loads(row["options"])["model"])
        db.execute("UPDATE api_chats SET options=? WHERE id=?", (json.dumps(options), chat_id))
    elif action == "chat-send":
        kind = body["kind"]
        options = json.loads(row["options"])
        if kind not in ("send", "auto", "image", "web", "voice-image", "voice-repo"):
            _error("invalid_input", "消息类型无效。")
        if kind == "auto" and not _supports_images(options["model"]):
            _error("ai_tool_unsupported", "当前对话模型不支持对话生图。")
        prompt = _text(body["prompt"], 24000, empty=False).strip()
        if kind.startswith("voice-"):
            if row["pending"] or files.items(db, chat_id):
                _conflict()
            payload = {"prompt": _text(body.get("description", prompt), 24000, empty=False)}
            if kind == "voice-repo":
                last = db.execute("SELECT payload FROM api_chat_turns WHERE chat=? ORDER BY seq DESC LIMIT 1",
                                  (chat_id,)).fetchone()
                if last:
                    payload["previousRepo"] = json.loads(_open(last[0]))["reply"].get("repoId")
        elif kind == "web":
            # Never expose a previous prompt, reply or attachment to web search.
            # Reject current files instead of marking unsent files as submitted.
            if files.items(db, chat_id):
                _error("ai_web_files", "联网搜索仅使用本次输入的文字。")
            payload = {"messages": [{"role": "user", "content": prompt}]}
        elif kind == "image":
            payload = {"prompt": prompt, "images": files.parts(db, chat_id, files.items(db, chat_id), editing=True)}
        else:
            payload = _context(db, chat_id, prompt)
        title = row["title"] or _seal(" ".join(prompt.split())[:48])
        db.execute("INSERT OR REPLACE INTO api_chat_outgoing(chat,base,prompt) VALUES(?,?,?)",
                   (chat_id, row["version"], _seal(prompt)))
        draft = row["draft"] if kind.startswith("voice-") else b""
        db.execute("""UPDATE api_chats SET draft=?,title=?,pending=?,last_error='',
                      updated=?,version=version+1 WHERE id=?""", (draft, title, kind, now, chat_id))
        return options, payload
    db.execute("UPDATE api_chats SET updated=?,version=version+1 WHERE id=?", (now, chat_id))
    summary = _summary(_get(db, owner, chat_id), running)
    if action in ("chat-attach", "chat-detach"):
        return {"current": summary, "files": files.items(db, chat_id)}
    return summary


def _finish(adapter, owner, body, reply, receipt, failure):
    chat_id = body["id"]
    png = None
    if reply:
        record = dict(reply)
        if "png" in record:
            png = _dpapi(base64.b64decode(record.pop("png"), validate=True))
        payload = _seal(json.dumps({"prompt": body["prompt"].strip(), "reply": record}, ensure_ascii=False))
    with adapter._lock, _database(adapter, True) as db:
        row = _get(db, owner, chat_id)
        outgoing = db.execute("SELECT prompt FROM api_chat_outgoing WHERE chat=? AND base=?",
                              (chat_id, body["version"])).fetchone()
        if not outgoing or row["pending"] != body["kind"]:
            _conflict()
        now = time.time_ns() // 1000000
        if reply:
            seq = db.execute("INSERT INTO api_chat_turns(chat,created,payload,png) VALUES(?,?,?,?)",
                             (chat_id, now, payload, png)).lastrowid
            db.execute("UPDATE api_chat_files SET seq=? WHERE chat=? AND seq=0", (seq, chat_id))
        # Only draft saves can advance the version during a call. A failed
        # prompt must never overwrite text already entered for the next turn.
        draft = row["draft"]
        if reply or not draft:
            db.execute("DELETE FROM api_chat_outgoing WHERE chat=?", (chat_id,))
            if not reply:
                draft = outgoing["prompt"]
        cost = receipt.get("cost")
        db.execute("""UPDATE api_chats SET version=version+1,updated=?,pending='',last_error=?,
                      draft=?,spent=spent+?,unpriced=unpriced+? WHERE id=?""",
                   (now, failure, draft, cost or 0,
                    int("cost" in receipt and cost is None), chat_id))
        return _summary(_get(db, owner, chat_id), set())


def handle(adapter, owner, public, action, body, complete, validate):
    # Keep the spoken request as the user's message. Only the image endpoint
    # receives the resolved visual description from the Realtime tool call.
    if action == "chat-voice-image":
        action, body = "chat-send", {**body, "kind": "voice-image"}
    with adapter._lock:
        # A key change in another window invalidates stale actions before dispatch.
        if adapter._read(adapter.directory / "desktop-ai.json", {}).get("revision") != public["revision"]:
            _error("ai_changed", "连接已在其他窗口变更。", 409)
        running = adapter._ai_sending
        with _database(adapter, action not in ("chat-read", "chat-older", "chat-png", "chat-file")) as db:
            result = _prepare(db, owner, public, action, body, running, validate)
        if action != "chat-send":
            return result
        running.add(body["id"])
    try:
        options, payload = result
        receipt = {}
        try:
            reply = complete(body["kind"], options, payload, receipt)
        except WorkflowModelError as exc:
            _finish(adapter, owner, body, None, receipt, exc.code)
            raise
        try:
            summary = _finish(adapter, owner, body, reply, receipt, "")
        except (sqlite3.Error, WorkflowModelError, OSError):
            # Deliver the paid result even if the local write failed. Never resend.
            return {"unsaved": True, "reply": reply}
        # The UI reads the committed turn; PNG bytes are fetched only on demand.
        return {"current": summary, "recorded": reply["recorded"]}
    finally:
        with adapter._lock:
            running.discard(body["id"])
