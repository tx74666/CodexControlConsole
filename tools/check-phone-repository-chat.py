#!/usr/bin/env python3
"""Paired API chat over loopback. All sessions and repositories are disposable.
The model transport, Git executable and GitHub reader never leave this fixture.
"""
import json
from pathlib import Path
import runpy
import sys
import unittest
from unittest.mock import Mock, patch

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS.parent))
from console_ai import desktop_ai
import console_ai_repositories as repos
from phone_device_store import PhoneDeviceStore
from workflow_models import WorkflowModels

HTTP = runpy.run_path(str(TOOLS / "check-mobile-dialogue-http.py"))
PREFIX = HTTP["PREFIX"] + "assistant/"
NAME = "demo/RandomRealm2"
URL = "https://github.com/" + NAME
SHA = "b" * 40
QUESTION = "能看到 RandomRealm2 最近推出的 2.2.0 吗？"


@unittest.skipUnless(sys.platform == "win32", "Windows account-protected API history")
class PhoneRepositoryChat(unittest.TestCase):
    def setUp(self):
        self.http = HTTP["MobileDialogueHttpChecks"]()
        self.http.setUp()
        self.addCleanup(self.http.tearDown)
        self.host = self.http.companion
        self.adapter = self.http.service.models = WorkflowModels(self.http.root / "private")
        self.repo = (self.http.root / "RandomRealm2").resolve()
        self.repo.mkdir()
        self.catalog = self.adapter.desktop_repository_list = Mock(return_value=[
            {"id": "private-catalog-id", "path": str(self.repo), "repositoryUrl": URL}])
        self.adapter.desktop_github_executable = "fixture"
        self.enterContext(patch.object(repos, "ReadOnlyGit", return_value=self.git))
        self.versions = self.enterContext(patch.object(repos, "read_versions", return_value={
            "branch": "daily", "commits": [("2.2.0", SHA)], "releases": [], "tags": ["v2.2.01"]}))
        self.file = self.enterContext(patch.object(repos, "read_github", return_value=("daily", "PHONE_EXCERPT")))
        self.requests = []
        self.adapter._request = self.provider
        setup = {"revision": "", "key": "fixture-only-key"}
        desktop_ai(self.adapter, "catalog", setup)
        config = desktop_ai(self.adapter, "save", {**setup, "model": "gpt-6.3-astra", "limit": 16384, "effort": "max"})
        self.revision = config["revision"]

    def git(self, directory, *args):
        self.assertEqual(directory, self.repo)
        return {"rev-parse": str(directory) if args[1] == "--show-toplevel" else "a"*40,
                "remote": "git@github.com:" + NAME + ".git", "symbolic-ref": "daily",
                "log": "a"*40 + "\0" + "2.1.20"}[args[0]]

    def provider(self, profile, key, route, body=None, **kwargs):
        if route == "models":
            return {"data": [{"id": "gpt-6.3-astra"}]}
        self.assertEqual(route, "responses")
        self.requests.append(json.loads(body))
        return {"output": [{"type": "message", "content": [{"type": "output_text", "text": "普通回复"}]}],
                "usage": {"input_tokens": 11, "output_tokens": 8}}

    def api(self, action, *, expected=200, cookie=None, **args):
        status, data, _ = self.http.call(PREFIX + action, {"revision": self.revision, **args}, cookie=cookie)
        self.assertEqual(status, expected, data)
        serialized = json.dumps(data)
        for private in ("private-catalog-id", "fixture-only-key", "repoId", "phoneLookup"):
            self.assertNotIn(private, serialized)
        return data

    def send(self, view, prompt, kind="auto"):
        row = next(chat for chat in view["chats"] if chat["id"] == view["id"])
        result = self.api("chat-send", id=row["id"], version=row["version"], prompt=prompt, kind=kind)
        self.assertEqual(result, {"id": row["id"], "recorded": True})
        return self.api("chat-open", id=row["id"])

    def test_version_followup_file_and_ordinary_chat(self):
        self.http.pair()
        view = self.send(self.api("chat-new"), "RandomRealm2 本机版本？", kind="send")
        local = view["turns"][-1]
        self.assertTrue(local["localRepo"])
        self.assertIn("2.1.20", local["text"])
        self.assertNotIn("github", local)
        self.versions.assert_not_called()
        view = self.send(view, QUESTION)
        self.versions.assert_called_once_with("fixture", NAME)
        view = self.send(view, "那 2.2.0 呢？")
        self.assertEqual(self.versions.call_count, 2)
        for turn in view["turns"][-2:]:
            self.assertTrue(turn["localRepo"] and turn["github"])
            self.assertEqual(turn["repoUrl"], URL)
            self.assertEqual(turn["repoCommit"], SHA)
            self.assertIn("2.2.0", turn["text"])
            self.assertIn("2.1.20", turn["text"])
        view = self.send(view, "那 GitHub 上的 README.md 呢？")
        self.file.assert_called_once_with("fixture", NAME, "README.md")
        turn = view["turns"][-1]
        self.assertTrue(turn["localRepo"] and turn["github"])
        self.assertEqual(turn["repoFile"], {"path": "README.md", "ref": "daily", "content": "PHONE_EXCERPT"})
        self.assertEqual(self.requests, [])
        prompt = "给我讲个短笑话"
        ordinary = self.send(view, prompt)["turns"][-1]
        self.assertEqual(ordinary["text"], "普通回复")
        self.assertNotIn("localRepo", ordinary)
        request, = self.requests
        self.assertEqual(request["input"], [{"role": "user", "content": prompt}])
        self.assertNotIn("PHONE_EXCERPT", json.dumps(request))

    def test_dictation_alias_and_desktop_continuation(self):
        self.http.pair()
        view = self.send(self.api("chat-new"), "Random Rope 最近推出的 2.2.0 你能看到吗？")
        self.assertEqual(view["turns"][-1]["repoCommit"], SHA)
        self.file.return_value = ("daily", "DESKTOP_ONLY_EXCERPT")
        cid = view["id"]
        desktop_ai(self.adapter, "chat-send", {"revision": self.revision, "id": cid,
            "version": view["chats"][0]["version"], "kind": "send", "prompt": "Read docs/Guide.md"})
        desktop = desktop_ai(self.adapter, "chat-read", {"revision": self.revision, "id": cid})
        self.assertEqual(desktop["turns"][-1]["reply"]["repoFile"]["content"], "DESKTOP_ONLY_EXCERPT")
        phone = self.api("chat-open", id=cid)
        self.assertTrue(phone["turns"][-1]["github"])
        self.assertNotIn("repoFile", phone["turns"][-1])
        self.assertNotIn("DESKTOP_ONLY_EXCERPT", json.dumps(phone))
        self.assertEqual(self.requests, [])

    def pair_device(self, name):
        code = self.host.renew_pairing()["pairingCode"]
        status, data, headers = self.http.call("/api/phone/pair",
            {"code": code, "remember": True, "deviceName": name}, cookie="")
        self.assertEqual(status, 200, data)
        self.http.cookie = headers["Set-Cookie"].split(";", 1)[0]
        return data["deviceId"]

    def test_shared_desktop_transcript_and_index_without_private_drafts(self):
        self.http.pair()
        def desktop(action, **args):
            return desktop_ai(self.adapter, "chat-" + action, {"revision": self.revision, **args})
        row = desktop("new")["current"]
        cid = row["id"]
        desktop("draft", id=cid, version=row["version"], draft="DESKTOP_DRAFT")
        self.assertFalse(self.api("chat-index")["chats"])
        self.api("chat-open", id=cid, expected=409)
        row = desktop("read", id=cid)["current"]
        desktop("send", id=cid, version=row["version"], kind="send", prompt="Hello from the desktop")
        view = self.api("chat-open", id="")
        self.assertEqual(view["id"], cid)
        self.assertEqual(view["turns"][0]["prompt"], "Hello from the desktop")
        self.assertEqual(self.api("chat-index")["chats"], view["chats"])
        self.assertNotIn("DESKTOP_DRAFT", str(view))
        self.assertNotIn("preview", view["chats"][0])
        self.assertEqual(self.api("chat-older", id=cid, before=view["turns"][0]["seq"])["turns"], [])
        view = self.send(view, "And the phone")
        self.assertEqual(desktop("read", id=cid)["turns"][-1]["prompt"], "And the phone")
        self.assertEqual(desktop("index")["chats"], desktop("read", id=cid)["chats"])
        desktop("draft", id=cid, version=view["chats"][0]["version"], draft="SECRET_EDIT")
        latest = self.api("chat-open", id=cid)
        self.assertTrue(latest["chats"][0]["reserved"])
        self.assertNotIn("SECRET_EDIT", str(latest))
        version = latest["chats"][0]["version"]
        self.api("chat-send", id=cid, version=version, kind="auto", prompt="Do not send", expected=409)
        self.assertEqual(desktop("read", id=cid)["draft"], "SECRET_EDIT")
        desktop("delete", id=cid, version=version)
        self.assertFalse(self.api("chat-index")["chats"])
        self.api("chat-open", id=cid, expected=409)
        self.api("chat-older", id=cid, before=9999, expected=409)
        self.api("chat-png", id=cid, seq=1, expected=409)
        self.api("chat-index", cookie="", expected=401)
        self.assertEqual(len(self.requests), 2)

    def test_unauthorized_unrelated_and_revoked_devices_do_not_query(self):
        self.host.device_store = PhoneDeviceStore(self.http.root / "devices")
        self.host._network_fingerprint = "1"*64
        desktop = desktop_ai(self.adapter, "chat-new", {"revision": self.revision})["current"]
        self.pair_device("first")
        other = self.api("chat-new")["chats"][0]
        device = self.pair_device("second")
        current = self.api("chat-new")["chats"]
        self.assertEqual(len(current), 1)
        for row in (other, desktop):
            self.api("chat-open", expected=409, id=row["id"])
            self.api("chat-send", expected=409, id=row["id"], version=row["version"], kind="send", prompt=QUESTION)
        args = {"id": current[0]["id"], "version": current[0]["version"], "prompt": QUESTION}
        self.api("chat-send", expected=401, cookie="", kind="send", **args)
        for kind in ("voice-repo", "web", "notion-project"):
            self.api("chat-send", expected=409, kind=kind, **args)
        identity = {"id": args["id"], "revision": self.revision}
        saved = desktop_ai(self.adapter, "chat-draft",
                           {**identity, "version": args["version"], "draft": "DESKTOP_DRAFT"})
        args["version"] = saved["version"]
        self.assertNotIn("DESKTOP_DRAFT", json.dumps(self.api("chat-open", id=args["id"])))
        self.api("chat-send", expected=409, kind="auto", **args)
        self.assertEqual(desktop_ai(self.adapter, "chat-read", identity)["draft"], "DESKTOP_DRAFT")
        self.host.forget_devices({"id": device})
        self.api("chat-send", expected=401, kind="send", **args)
        self.catalog.assert_not_called()
        self.versions.assert_not_called()
        self.file.assert_not_called()
        self.assertEqual(self.requests, [])

    def test_disconnect_during_lookup_discards_result(self):
        self.http.pair()
        row = self.api("chat-new")["chats"][0]

        def revoke(*args):
            self.host.logout(self.http.cookie.split("=", 1)[1])
            return "daily", "REVOKED_EXCERPT"

        self.file.side_effect = revoke
        result = self.api("chat-send", expected=401, id=row["id"], version=row["version"],
                          kind="send", prompt="Read RandomRealm2 GitHub README.md")
        self.file.assert_called_once_with("fixture", NAME, "README.md")
        self.assertNotIn("REVOKED_EXCERPT", json.dumps(result))
        desktop = desktop_ai(self.adapter, "chat-read", {"revision": self.revision, "id": row["id"]})
        self.assertEqual(desktop["turns"], [])
        self.assertFalse(desktop["current"]["busy"])
        self.assertEqual(self.requests, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
