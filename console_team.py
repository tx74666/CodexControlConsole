"""Local, on-demand summaries of named Codex chats. No jobs, writes, or polling."""
from contextlib import closing
from datetime import datetime
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
from uuid import UUID

from console_repository_activity import safe_path

LIMIT = 36
WINDOW = 24 * 3600
TAIL = 1536 * 1024
_BLOCK = 64 * 1024
_LINE_LIMIT = 65536
_EXTRA_PER_CHAT = 24 * 1024 * 1024
_EXTRA_PER_SNAPSHOT = 32 * 1024 * 1024
TAGS = {"等交接": "wait", "已交还": "handoff", "可试玩": "test", "待决定": "hold"}
_LOCK = threading.Lock()
_SECRET = re.compile(
    r"(?i)(?:\b(?:password|passwd|secret|api[ _-]?key|access[_ -]?token|authorization|cookie|bearer|private key)\b"
    r"|密[码钥]|令牌|凭据|验证码|口令|sk-[a-z0-9_-]{12}|gh[pousr]_|github_pat_|[a-z0-9_+-]{35,}|[\w.+-]+@[\w.-]+\.\w+)"
)
_PATH = re.compile(r"(?i)(?:https?://|file:/+|[a-z]:[/\\]|\\\\|/(?:home|users|mnt|tmp)/)\S+")
_BOUNDARY = {"turn_started", "task_started", "user_message"}
_ENDED = {"turn_complete", "task_complete", "turn_finished", "turn_aborted"}
_NOTE_EVENTS = _BOUNDARY | _ENDED | {"message", "agent_message"}
_PAYLOAD_TYPE = re.compile(rb'"payload"\s*:\s*\{\s*"type"\s*:\s*"([a-z_]+)"')


def _clean(text, limit):
    if not isinstance(text, str) or _SECRET.search(text):
        return ""
    text = re.sub(r"\[([^\]\n]*)\]\([^\n]*?\)", r"\1", text)
    text = _PATH.sub("…", text)
    text = re.sub(r"[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ue000-\uf8ff]", "", text)
    text = " ".join(text.replace("**", "").replace(chr(96), "").split()).strip(" #|")
    return text if len(text) <= limit else text[:limit - 1] + "…"


def _visible(item):
    p = item.get("payload")
    if not isinstance(p, dict):
        return None
    typ, kind = item.get("type"), p.get("type")
    if typ == "event_msg":
        if kind in _ENDED:
            return "end", ""
        if kind in _BOUNDARY:
            return "start", ""
        if kind != "agent_message":
            return None
        text = p.get("message")
    elif typ == "response_item" and kind == "message":
        if p.get("role") == "user":
            return "start", ""
        if p.get("role") != "assistant" or not isinstance(p.get("content"), list):
            return None
        text = " ".join(c["text"] for c in p["content"] if isinstance(c, dict)
                        and c.get("type") == "output_text" and isinstance(c.get("text"), str))
    else:
        return None
    phase = p.get("phase")
    if phase not in {"commentary", "final", "final_answer"} or not isinstance(text, str):
        return None
    return ("active" if phase == "commentary" else "idle"), _clean(text.split(chr(96) * 3, 1)[0][:640], 205)


class _ScanBudget:
    """Reserve each chat's original window even if one chat has a large tool result."""

    def __init__(self):
        self.remaining = _EXTRA_PER_SNAPSHOT

    def spend(self, count):
        if count > self.remaining:
            raise ValueError("snapshot read limit")
        self.remaining -= count


def _recent_lines(stream, floor, size, budget):
    # Work backwards from a fixed end. Keep only the head of oversized records,
    # even when an image or a compaction spans hundreds of blocks.
    pos, pending = size, b""
    while pos > floor:
        scanned = size - pos
        length = min(_BLOCK, pos - floor, TAIL + _EXTRA_PER_CHAT - scanned)
        if length <= 0:
            raise ValueError("chat read limit")
        extra = length - min(length, max(0, TAIL - scanned))
        if extra:
            budget.spend(extra)
        stream.seek(pos - length)
        chunk = stream.read(length)
        if len(chunk) != length or (pos == size and not chunk.endswith(b"\n")):
            raise ValueError("incomplete tail")
        pos -= length
        end = length
        while (newline := chunk.rfind(b"\n", 0, end)) >= 0:
            raw = (chunk[newline + 1:end] + pending)[:_LINE_LIMIT + 1]
            if raw:
                yield raw
            end, pending = newline, b""
        pending = (chunk[:end] + pending)[:_LINE_LIMIT + 1]
    if pending:
        yield pending


def _read_note(home, ident, raw_path, now, *, budget=None):
    folder = home / "sessions"
    path = Path(raw_path.removeprefix("\\\\?\\"))
    if not path.is_absolute() or ".." in path.parts or not path.is_relative_to(folder):
        raise ValueError("outside session directory")
    if not path.name.endswith(str(UUID(ident)) + ".jsonl") or not path.name.startswith("rollout-"):
        raise ValueError("unrecognized session")
    path = safe_path(path)
    if not path.is_relative_to(folder):
        raise ValueError("unexpected session location")
    with path.open("rb") as stream:
        size = os.fstat(stream.fileno()).st_size
        line = stream.readline(65536)
        meta = json.loads(line)
        if meta.get("type") != "session_meta" or meta["payload"].get("id") != ident:
            raise ValueError("owner mismatch")
        lines = _recent_lines(stream, len(line), size, budget or _ScanBudget())
        return _latest_note(lines, now)


def _latest_note(lines, now):
    ended = False
    for raw in lines:
        # Skip large embedded assets and tool transcripts before JSON decoding.
        if not any(k in raw[:165] for k in (b'"event_msg"', b'"response_item"')):
            continue
        if len(raw) > _LINE_LIMIT:
            # Tool receipts can contain nested messages. Only the outer event
            # type decides whether skipping one could cross a turn boundary.
            kind = _PAYLOAD_TYPE.search(raw[:260])
            if kind and kind[1].decode("ascii") not in _NOTE_EVENTS:
                continue
            raise ValueError("oversized message or turn boundary")
        if not any(k in raw[:260] for k in (b'message"', b'"task_', b'"turn_')):
            continue
        event = json.loads(raw)
        visible = _visible(event)
        if visible is None:
            continue
        state, note = visible
        if state == "end":
            ended = True
            continue
        if state == "start":
            return ("idle" if ended else "active"), "", "", 0
        stamp = int(datetime.fromisoformat(event["timestamp"].replace("Z", "+00:00")).timestamp())
        if stamp < now - WINDOW or stamp > now + 60:
            return "recent", "", "", 0
        if ended:
            state = "idle"
        tag = ""
        for label, value in TAGS.items():
            if note.startswith("【" + label + "】"):
                tag = value
                note = note[len(label) + 2:].strip()
                break
        return state, note, tag, stamp
    return ("idle" if ended else "recent"), "", "", 0


def _records(home, now, current):
    paths = [p for p in home.glob("state_*.sqlite") if re.fullmatch(r"state_\d+\.sqlite", p.name)]
    if not paths:
        raise ValueError("no state")
    p = safe_path(max(paths, key=lambda f: int(f.stem.split("_")[-1])))
    with closing(sqlite3.connect(p.as_uri() + "?mode=ro", uri=True, timeout=.35)) as db:
        db.execute("PRAGMA query_only=ON")
        where = " AND cwd COLLATE NOCASE IN (?,?)" if current else ""
        args = [now - WINDOW, now + 60] + ([str(current), "\\\\?\\" + str(current)] if current else []) + [LIMIT + 1]
        return db.execute("""SELECT id,rollout_path,name,cwd,updated_at FROM threads
            WHERE archived=0 AND agent_path IS NULL AND updated_at BETWEEN ? AND ?
            AND name IS NOT NULL AND trim(name) <> ''""" + where +
            " ORDER BY updated_at DESC LIMIT ?", args).fetchall()


def snapshot(*, home=None, current=None):
    now = int(time.time())
    result = {"capturedAt": now, "items": [], "partial": False}
    if not _LOCK.acquire(blocking=False):
        return {**result, "error": "busy"}
    try:
        home = safe_path(home or Path.home() / ".codex")
        records = _records(home, now, current)
        result["partial"] = len(records) > LIMIT
        budget = _ScanBudget()
        for ident, path, title, cwd, updated in records[:LIMIT]:
            name = _clean(title, 40)
            if not name or not cwd:
                continue
            project = _clean(Path(cwd).name, 48) or "—"
            try:
                state, note, tag, stamp = _read_note(home, ident, path, now, budget=budget)
            except (OSError, TypeError, KeyError, ValueError, AttributeError, OverflowError, RecursionError):
                state, note, tag, stamp = "unknown", "", "", 0
                result["partial"] = True
            if state == "active" and updated < now - 600:
                state = "recent"
            result["items"].append(dict(name=name, project=project, state=state, note=note,
                                        tag=tag, at=stamp or int(updated)))
        return result
    except (sqlite3.Error, ValueError, OSError, TypeError):
        return {**result, "error": "unavailable"}
    finally:
        _LOCK.release()


if __name__ == "__main__":
    import argparse
    import sys
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--here", required=True, action="store_true", help="Only the current project")
    parser.parse_args()
    board = snapshot(current=Path.cwd())
    if board.get("error"):
        raise SystemExit("Team status unavailable")
    if not sys.stdout.isatty():
        sys.stdout.reconfigure(encoding="utf-8")
    labels = {v: k for k, v in TAGS.items()}
    for row in board["items"]:
        at = datetime.fromtimestamp(row["at"]).strftime("%m-%d %H:%M")
        print(f'{at} {row["name"]} [{labels.get(row["tag"], row["state"])}] {row["note"]}')
    if board["partial"]:
        print("(partial)")
