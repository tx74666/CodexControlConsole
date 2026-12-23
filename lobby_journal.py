"""Desktop-only journal drafts and explicit publication to the public text feed."""
import base64
import datetime as dt
import json
import os
import re
import subprocess
import tempfile
import threading
import urllib.error
import urllib.request
import uuid
from pathlib import Path

REPO = "tx74666/RandomRealm-Journal"
REPO_ID = 1506333230
INITIAL_SHA = "0bbe2b4885fb408a89cdb7cb240876e409b9edb8"
LIMIT = 768 * 1024
LOCK = threading.Lock()


class JournalConflict(ValueError):
    pass


def encode(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def validate(entries):
    if not isinstance(entries, list) or len(entries) > 60:
        raise ValueError("最多 60 篇手记。")
    ids = set()
    keys = {"id", "title", "date", "body", "section", "published"}
    for row in entries:
        if (not isinstance(row, dict) or set(row) != keys or type(row["published"]) is not bool
                or not all(isinstance(row[k], str) for k in keys - {"published"})
                or row["section"] not in ("news", "log", "featured")
                or not re.fullmatch("[0-9a-f]{32}", row["id"]) or row["id"] in ids):
            raise ValueError("手记编号、栏目或字段无效。")
        ids.add(row["id"])
        if row["date"] and (not re.fullmatch(r"\d{4}-\d\d-\d\d", row["date"])
                            or dt.date.fromisoformat(row["date"]).isoformat() != row["date"]):
            raise ValueError("日期无效。")
        for key, size in (("title", 80), ("body", 12000)):
            text = row[key]
            if (len(text.encode("utf-16-le")) > 2 * size or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text)
                    or (key == "title" and ("\r" in text or "\n" in text))):
                raise ValueError("标题或正文过长，或含无效字符。")


def public_feed(state):
    articles = []
    for row in state["entries"]:
        if row["published"]:
            if not all(row[key].strip() for key in ("date", "title", "body")):
                raise ValueError("请补全列入清单的标题、日期和正文。")
            articles.append({key: row[key] for key in ("id", "section", "date", "title", "body")})
    raw = encode({"version": 1, "revision": state["revision"], "entries": articles})
    if len(raw) > LIMIT:
        raise ValueError("本次发布超过 768 KiB，请减少篇数或字数。")
    return raw


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def publish(raw, expected):
    # Keep the desktop credential in memory. No user-supplied host, repository or path.
    result = subprocess.run(
        ["git", "-c", "credential.interactive=false", "credential", "fill"],
        input="protocol=https\nhost=github.com\nusername=tx74666\n\n", timeout=10,
        text=True, capture_output=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"})
    auth = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
    if result.returncode or not auth.get("password"):
        raise ValueError("请先在本机 Git 登录手记仓库的发布账号。")
    opener = urllib.request.build_opener(NoRedirect())

    def request(path, data=None):
        req = urllib.request.Request("https://api.github.com/" + path, method="PUT" if data else "GET",
                                     data=encode(data) if data else None, headers={
            "User-Agent": "Codex-Console-Journal", "Authorization": "Bearer " + auth["password"],
            "Content-Type": "application/json", "Accept": "application/vnd.github+json"})
        with opener.open(req, timeout=10) as response:
            return json.load(response)

    path = "repos/" + REPO
    if request("user").get("login") != "tx74666":
        raise ValueError("请检查 GitHub 发布账号。")
    repo = request(path)
    if (repo.get("id") != REPO_ID or repo.get("full_name") != REPO or repo.get("private") is not False
            or repo.get("default_branch") != "main"):
        raise ValueError("公开仓库与手记配置不符，已停止发布。")
    path += "/contents/journal.json"
    remote = request(path + "?ref=main")
    content = base64.b64encode(raw).decode("ascii")
    if remote.get("sha") != expected:
        if remote.get("encoding") == "base64" and "".join(remote["content"].split()) == content:
            return remote["sha"]  # A previous upload succeeded but its acknowledgement was lost.
        raise JournalConflict("公开内容已从别处更改。请核对仓库，未覆盖线上版本。")
    try:
        receipt = request(path, {"message": "Update lobby journal", "branch": "main",
                                 "content": content, "sha": expected})
    except urllib.error.HTTPError as error:
        if error.code in (409, 422):
            raise JournalConflict("发布时线上版本已变更，未覆盖。") from None
        raise
    return receipt["content"]["sha"]


def journal(path: Path, action, payload=None):
    with LOCK:
        if path.exists():
            state = json.loads(path.read_text("utf-8"))
        else:
            state = {"revision": "initial", "entries": [], "lastPublished": "", "sha": INITIAL_SHA}
        validate(state["entries"])
        if action != "load":
            if (not isinstance(payload, dict) or action not in ("save", "publish") or
                    set(payload) != ({"revision", "entries"} if action == "save" else {"revision"})):
                raise ValueError("手记请求无效。")
            if payload["revision"] != state["revision"]:
                raise JournalConflict("本机有较新的草稿，请重新载入。")
            if action == "save":
                validate(payload["entries"])
                state.update(entries=payload["entries"], revision=uuid.uuid4().hex)
            elif state["revision"] == "initial":
                raise ValueError("请先保存草稿。")
            elif state.get("released") != state["revision"]:
                state["sha"] = publish(public_feed(state), state["sha"])
                state.update(released=state["revision"], lastPublished=dt.datetime.now(dt.timezone.utc).isoformat())
            path.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
                temp.write(encode(state))
            os.replace(temp.name, path)
        return {"target": "public", "revision": state["revision"],
                "entries": state["entries"], "lastPublished": state["lastPublished"]}
