#!/usr/bin/env python3
"""Real paired-phone routes against disposable data; no App or model is used.

The desktop dispatch method is compiled from its source without importing the
production bootstrap. All listeners, images, sessions and databases are fixtures.
"""
import ast
import hashlib
import http.client
import io
import json
from email.message import Message
from http.cookies import SimpleCookie
from pathlib import Path
import socket
import sqlite3
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.parse
import uuid
import zlib

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from document_library import DocumentLibraryService
import phone_companion as phone
from transfer_store import MAX_REQUEST_BYTES, TransferError, read_transfer_request
from workflow_http import workflow_post, workflow_upload_dialogue
from workflow_models import WorkflowModelError
from workflow_service import WorkflowError, WorkflowService

PREFIX = "/api/phone/workflow/"


def request(**values):
    return {"requestId": str(uuid.uuid4()), **values}


def tiny_png():
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data) & 0xffffffff)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 2, 1, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\0\xff\0\0\0\xff\0")) + chunk(b"IEND", b""))


def multipart(fields, files):
    boundary = "console-mobile-route-" + uuid.uuid4().hex
    chunks = []
    for name, value in fields.items():
        chunks.append((f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'
                       + value + "\r\n").encode("utf-8"))
    for name, mime, data in files:
        chunks.extend([(f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="{name}"\r\n'
                        f'Content-Type: {mime}\r\n\r\n').encode("utf-8"), data, b"\r\n"])
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    return b"".join(chunks), "multipart/form-data; boundary=" + boundary


class CachedSubscription:
    """Synthetic cached account catalog; all account mutations are forbidden."""
    def __init__(self):
        self.reads, self.selections = 0, []
        self.status = {"connected": True, "connectionId": "http-fixture-connection",
            "catalogRevision": "http-fixture-catalog", "models": [{"slug": "http-fixture-model", "displayName": "HTTP实际模型"}],
            "status": "ready", "busy": False, "error": None}

    def get_status(self):
        self.reads += 1
        return json.loads(json.dumps(self.status))

    public_status = get_status

    def choice(self):
        return {"provider": "chatgpt_subscription", "connectionId": self.status["connectionId"],
            "catalogRevision": self.status["catalogRevision"], "modelSlug": self.status["models"][0]["slug"]}

    def validate_selection(self, model, catalog, connection):
        self.selections.append((model, catalog, connection))
        selection = {"provider": "chatgpt_subscription", "connectionId": connection,
            "catalogRevision": catalog, "modelSlug": model}
        if not self.status["connected"] or selection != self.choice():
            raise WorkflowError("模拟目录无效，尚未发送。", 409, "subscription_selection_stale")
        return selection

    def begin_signin(self):
        raise AssertionError("Phone must not start account authorization")

    def refresh_catalog(self):
        raise AssertionError("Phone must not refresh the provider catalog")

    def disconnect(self):
        raise AssertionError("Phone must not mutate the account connection")


class MobileDialogueHttpChecks(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="console-mobile-http-")
        self.root = Path(self.temporary.name)
        self.service = WorkflowService(self.root / "private", computer_id="isolated-mobile-http",
            projects=[{"id": "fixture", "name": "Isolated fixture", "root": str(self.root), "capabilities": ["result_import"]}],
            recover_jobs=False)
        self.documents = DocumentLibraryService(self.root / "documents.json")
        self.companion = phone.PhoneCompanionService(self.documents, lambda: {"plan": {"groups": []}},
            self.root, "1.0.fixture", workflow_service=self.service, computer_id="isolated-mobile-http",
            interface_getter=lambda: [{"address": "127.0.0.1", "name": "Fixture loopback"}])
        original = phone.is_lan_address
        self.policy = patch.object(phone, "is_lan_address", lambda value: value == "127.0.0.1" or original(value))
        self.policy.start()
        with socket.socket() as holder:
            holder.bind(("127.0.0.1", 0))
            self.port = holder.getsockname()[1]
        self.companion.start("127.0.0.1", self.port)
        self.host, self.cookie = f"127.0.0.1:{self.port}", ""
        self.origin = "http://" + self.host
        self.client_id = uuid.uuid4().hex
        self.png = tiny_png()

    def tearDown(self):
        self.companion.stop()
        self.service.shutdown()
        self.policy.stop()
        self.temporary.cleanup()

    def call(self, path, body=None, *, raw=None, headers=None, cookie=None):
        values = {"Host": self.host, "Origin": self.origin, "X-Codex-Phone": "1", "Content-Type": "application/json"}
        active_cookie = self.cookie if cookie is None else cookie
        if active_cookie:
            values["Cookie"] = active_cookie
        values.update(headers or {})
        values = {name: value for name, value in values.items() if value is not None}
        payload = raw if raw is not None else json.dumps(body or {}, ensure_ascii=False).encode("utf-8")
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=4)
        try:
            connection.request("POST", path, payload, values)
            response = connection.getresponse()
            return response.status, json.loads(response.read()), dict(response.getheaders())
        finally:
            connection.close()

    def get(self, path, *, headers=None, cookie=None):
        values = {"Host": self.host, "Origin": self.origin, "X-Codex-Phone": "1"}
        active_cookie = self.cookie if cookie is None else cookie
        if active_cookie:
            values["Cookie"] = active_cookie
        values.update(headers or {})
        values = {name: value for name, value in values.items() if value is not None}
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=4)
        try:
            connection.request("GET", path, headers=values)
            response = connection.getresponse()
            return response.status, json.loads(response.read()), dict(response.getheaders())
        finally:
            connection.close()

    def pair(self):
        status, data, headers = self.call("/api/phone/pair", {"code": self.companion.state(False)["pairingCode"]})
        self.assertEqual(status, 200, data)
        parsed = SimpleCookie()
        parsed.load(headers["Set-Cookie"])
        self.cookie = "; ".join(f"{name}={entry.value}" for name, entry in parsed.items())

    def open(self):
        status, data, _ = self.call(PREFIX + "mobile/dialogue/open", request(clientId=self.client_id))
        self.assertEqual(status, 200, data)
        return data["session"]

    def fields(self, session, **extra):
        return {"requestId": str(uuid.uuid4()), "recordId": session["recordId"], "text": json.dumps({
            "clientId": self.client_id, "sessionId": session["id"], "expectedRevision": session["revision"]}), **extra}

    def upload(self, fields, files=None, **options):
        payload, content_type = multipart(fields, files if files is not None else [("原图.png", "image/png", self.png)])
        headers = {"Content-Type": content_type, **options.pop("headers", {})}
        return self.call(PREFIX + "mobile/dialogue/upload", raw=payload, headers=headers, **options)

    def counts(self):
        with self.service._db() as db:
            return {name: db.execute("SELECT COUNT(*) FROM " + name).fetchone()[0]
                    for name in ("attachments", "messages", "jobs", "idea_dispatches")}

    def snapshot(self):
        with self.service._db() as db:
            return {table: [tuple(row) for row in db.execute("SELECT * FROM " + table + " ORDER BY rowid")]
                for table in ("settings", "requests", "records", "attachments", "messages", "jobs", "idea_dispatches")}

    @staticmethod
    def completion_receipt(selection, text="HTTP订阅完成回答"):
        return {"ok": True, "status": "completed", "output": text,
            "requestedModel": selection["modelSlug"], "actualModel": selection["modelSlug"],
            "responseId": "resp_http_fixture_" + uuid.uuid4().hex,
            "terminalEventObserved": True, "terminalStatus": "completed", "responseCompleted": True,
            "completionEvidence": "response.completed", "completionSource": "completed_stream_deltas",
            "providerErrorObserved": False}

    def claim_subscription(self, sent, selection):
        identifier = sent["job"]["appDispatch"]["id"]
        claim = self.service.subscription_claim(identifier, selection)
        self.service.subscription_send_intent(identifier, claim["claimToken"], selection)
        return identifier, claim

    def events(self, session, *, headers=None, method="GET", cursor=""):
        params = urllib.parse.urlencode({"clientId": session["clientId"], "sessionId": session["id"], "cursor": cursor})
        values = {"Host": self.host, "Origin": self.origin, "X-Codex-Phone": "1"}
        if self.cookie:
            values["Cookie"] = self.cookie
        values.update(headers or {})
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        connection.request(method, PREFIX + "mobile/dialogue/events?" + params, headers=values)
        response = connection.getresponse()
        self.addCleanup(connection.close)
        self.addCleanup(response.close)
        return response

    def event(self, response):
        lines = []
        for _ in range(6):
            line = response.readline()
            self.assertTrue(line, "Result subscription unexpectedly ended")
            if line == b"\n":
                break
            lines.append(line.decode("utf-8").rstrip("\n"))
        return {"event": next(line[7:] for line in lines if line.startswith("event: ")),
            "data": json.loads(next(line[6:] for line in lines if line.startswith("data: ")))}

    def test_subscription_status_is_paired_same_origin_cache_only_without_workflow_writes(self):
        adapter = self.service.subscription = CachedSubscription()
        before = self.snapshot()
        self.assertEqual(self.get(PREFIX + "subscription/status")[0], 401)
        self.assertEqual(adapter.reads, 0)
        self.pair()
        for headers in ({"Origin": "https://other.invalid"}, {"Sec-Fetch-Site": "cross-site"}, {"Origin": "null"}):
            self.assertEqual(self.get(PREFIX + "subscription/status", headers=headers)[0], 403)
        self.assertEqual(adapter.reads, 0)
        with patch.object(http.client.HTTPSConnection, "connect", side_effect=AssertionError("Cached GET cannot contact OpenAI")):
            for _ in range(2):
                status, data, headers = self.get(PREFIX + "subscription/status")
                self.assertEqual(status, 200, data)
                self.assertEqual(data, adapter.status)
                self.assertEqual(set(data), {"connected", "connectionId", "catalogRevision", "models", "status", "busy", "error"})
                self.assertNotIn("Access-Control-Allow-Origin", headers)
            self.assertEqual(self.get(PREFIX + "subscription/status?refresh=1")[0], 400)
        self.assertEqual(adapter.reads, 2)
        self.assertEqual(adapter.selections, [])
        self.assertEqual(self.snapshot(), before)

    def test_phone_subscription_mutation_routes_are_rejected_before_any_account_operation(self):
        adapter = self.service.subscription = CachedSubscription()
        self.pair()
        before = self.snapshot()
        with patch.object(http.client.HTTPSConnection, "connect", side_effect=AssertionError("Phone mutations cannot contact OpenAI")):
            for action in ("signin", "models", "disconnect"):
                status, _, headers = self.call(PREFIX + "subscription/" + action, {})
                self.assertEqual(status, 404, action)
                self.assertNotIn("Access-Control-Allow-Origin", headers)
        self.assertEqual(adapter.reads, 0)
        self.assertEqual(adapter.selections, [])
        self.assertEqual(self.snapshot(), before)

    def test_subscription_pure_image_send_freezes_real_model_and_completed_callback_pushes_original_answer(self):
        adapter = self.service.subscription = CachedSubscription()
        self.pair()
        session = self.open()
        status, uploaded, _ = self.upload(self.fields(session))
        self.assertEqual(status, 200, uploaded)
        session, image_id = uploaded["session"], uploaded["uploadedAttachmentIds"][0]
        response = self.events(session)
        self.assertEqual(self.event(response)["event"], "dialogue.ready")
        selection = adapter.choice()
        body = request(clientId=session["clientId"], sessionId=session["id"], expectedRevision=session["revision"],
            text="", attachmentIds=[image_id], requestedProfile="pro", chatTransport="chatgpt_subscription", subscription=selection)
        with patch.object(http.client.HTTPSConnection, "connect", side_effect=AssertionError("Fixture must never infer")):
            status, sent, _ = self.call(PREFIX + "mobile/dialogue/send", body)
            self.assertEqual(status, 200, sent)
            accepted = self.event(response)
            self.assertEqual((accepted["event"], accepted["data"]["recordId"]), ("dialogue.result", session["recordId"]))
            self.assertEqual(sent["job"]["subscriptionPhase"], "accepted")
            identifier, claim = self.claim_subscription(sent, selection)
            self.assertEqual(claim["text"], "")
            self.assertEqual(claim["subscription"], selection)
            frozen = claim["frozen"]
            self.assertEqual(frozen["subscription"], selection)
            self.assertEqual(frozen["chatTransport"], "chatgpt_subscription")
            self.assertEqual(frozen["mobileDialogue"]["id"], session["id"])
            self.assertEqual(frozen["images"][0]["id"], image_id)
            self.assertEqual(frozen["images"][0]["originalSha256"], hashlib.sha256(self.png).hexdigest())
            descriptor, actual_bytes = claim["imageBytes"][0]
            self.assertEqual(descriptor["id"], image_id)
            self.assertEqual(actual_bytes, self.png)
            receipt = self.completion_receipt(selection)
            completed = self.service.subscription_complete(identifier, claim["claimToken"], receipt)
            self.assertFalse(completed["duplicate"])
            for _ in range(5):
                pushed = self.event(response)
                if pushed["data"]["status"] == "succeeded":
                    break
            self.assertEqual(pushed["data"]["status"], "succeeded")
            self.assertEqual(pushed["data"]["jobId"], sent["job"]["id"])
            self.assertEqual(pushed["data"]["recordId"], session["recordId"])
            self.assertNotIn(receipt["output"], json.dumps(pushed, ensure_ascii=False))
            status, current, _ = self.get(PREFIX + "mobile/dialogue?clientId=" + session["clientId"])
            self.assertEqual(status, 200, current)
            self.assertEqual(current["detail"]["messages"][0]["attachmentIds"], [image_id])
            self.assertEqual(current["detail"]["messages"][-1]["text"], receipt["output"])
            self.assertEqual(current["detail"]["jobs"][-1]["result"]["actualModel"], selection["modelSlug"])
            before = self.snapshot()
            self.assertTrue(self.service.subscription_complete(identifier, claim["claimToken"], receipt)["duplicate"])
            self.assertTrue(self.call(PREFIX + "mobile/dialogue/send", body)[1]["duplicate"])
            self.assertEqual(self.snapshot(), before)
        self.assertEqual(self.counts(), {"attachments": 1, "messages": 2, "jobs": 1, "idea_dispatches": 1})
        status, _, _ = self.call(PREFIX + "mobile/dialogue/clear", request(clientId=session["clientId"],
            sessionId=session["id"], expectedRevision=current["session"]["revision"]))
        self.assertEqual(status, 200)
        self.assertEqual(response.readline(), b"")

    def test_late_subscription_answer_after_leaving_and_clearing_a_never_updates_b(self):
        adapter = self.service.subscription = CachedSubscription()
        self.pair()
        a = self.open()
        selection = adapter.choice()
        status, sent, _ = self.call(PREFIX + "mobile/dialogue/send", request(clientId=a["clientId"], sessionId=a["id"],
            expectedRevision=a["revision"], text="A独立订阅问题", attachmentIds=[], requestedProfile="high",
            chatTransport="chatgpt_subscription", subscription=selection))
        self.assertEqual(status, 200, sent)
        identifier, claim = self.claim_subscription(sent, selection)
        status, cleared, _ = self.call(PREFIX + "mobile/dialogue/clear", request(clientId=a["clientId"], sessionId=a["id"],
            expectedRevision=sent["session"]["revision"]))
        self.assertEqual(status, 200, cleared)
        b = cleared["session"]
        self.assertNotEqual((a["id"], a["recordId"]), (b["id"], b["recordId"]))
        stream_b = self.events(b)
        ready_b = self.event(stream_b)
        self.assertEqual(ready_b["data"]["recordId"], b["recordId"])
        status, drafted, _ = self.call(PREFIX + "mobile/dialogue/draft", request(clientId=b["clientId"], sessionId=b["id"],
            expectedRevision=b["revision"], text="B仍未发送的草稿", attachmentIds=[], requestedProfile="high", chatTransport="browser_chat"))
        self.assertEqual(status, 200, drafted)
        receipt = self.completion_receipt(selection, "A迟到但完整的真实回答")
        with patch.object(http.client.HTTPSConnection, "connect", side_effect=AssertionError("Late callback must never infer")):
            self.service.subscription_complete(identifier, claim["claimToken"], receipt)
            self.assertEqual(self.get(PREFIX + "mobile/dialogue?clientId=" + b["clientId"], cookie="")[0], 401)
            status, current, _ = self.get(PREFIX + "mobile/dialogue?clientId=" + b["clientId"])
        self.assertEqual(status, 200, current)
        self.assertEqual(current["session"]["id"], b["id"])
        self.assertEqual(current["session"]["draft"]["text"], "B仍未发送的草稿")
        self.assertEqual(current["detail"]["messages"], [])
        self.assertEqual(current["resultCursor"], ready_b["data"]["cursor"])
        original = self.service.detail(a["recordId"])
        self.assertEqual(original["messages"][-1]["text"], receipt["output"])
        self.assertEqual(original["jobs"][-1]["result"]["subscription"], selection)
        self.assertEqual(self.counts()["jobs"], 1)
        self.assertEqual(self.counts()["idea_dispatches"], 1)
        self.service.mobile_dialogue_clear(request(clientId=b["clientId"], sessionId=b["id"], expectedRevision=current["session"]["revision"]))
        self.assertEqual(stream_b.readline(), b"")

    def test_result_stream_preserves_paired_origin_and_get_only_boundary(self):
        self.pair()
        session, before = self.open(), self.counts()
        for headers, expected in (({"Cookie": ""}, 401), ({"Origin": "https://other.invalid"}, 403),
                ({"Sec-Fetch-Site": "cross-site"}, 403)):
            response = self.events(session, headers=headers)
            self.assertEqual(response.status, expected)
            self.assertNotEqual(response.getheader("Content-Type"), "text/event-stream; charset=utf-8")
            response.read()
        self.assertEqual(self.events(session, method="HEAD").status, 405)
        foreign = {**session, "clientId": str(uuid.uuid4())}
        response = self.events(foreign)
        self.assertEqual(response.status, 403)
        response.read()
        self.assertEqual(self.counts(), before)

    def test_completion_pushes_exact_result_without_another_request_or_send(self):
        self.pair()
        session = self.open()
        response = self.events(session)
        self.assertEqual(response.status, 200)
        self.assertEqual(response.getheader("Cache-Control"), "no-store")
        self.assertIsNone(response.getheader("Content-Length"))
        ready = self.event(response)
        self.assertEqual(ready["event"], "dialogue.ready")
        self.assertEqual(set(ready["data"]), {"clientId", "sessionId", "recordId", "cursor", "jobId", "status"})
        status, sent, _ = self.call(PREFIX + "mobile/dialogue/send", request(clientId=session["clientId"],
            sessionId=session["id"], expectedRevision=session["revision"], text="隔离 HTTP 问题", attachmentIds=[], requestedProfile="high"))
        self.assertEqual(status, 200, sent)
        first = self.event(response)
        self.assertEqual(first["event"], "dialogue.result")
        dispatch_id = sent["job"]["appDispatch"]["id"]
        claimed = self.service.incubator_claim(request(id=dispatch_id))["dispatch"]
        self.service.incubator_attach_result(request(id=dispatch_id, claimToken=claimed["claimToken"],
            status="completed", targetThreadId=str(uuid.uuid4()), result={"text": "隔离测试的完成回答",
                "sourceMessageId": str(uuid.uuid4()), "turnId": str(uuid.uuid4())}))
        for _ in range(3):
            complete = self.event(response)
            if complete["data"]["status"] == "succeeded":
                break
        self.assertEqual(complete["data"]["status"], "succeeded")
        self.assertEqual(complete["data"]["recordId"], session["recordId"])
        self.assertNotIn("隔离测试的完成回答", json.dumps(complete, ensure_ascii=False))
        current = self.service.mobile_dialogue_get("clientId=" + session["clientId"])
        self.assertIn("隔离测试的完成回答", str(current["detail"]["messages"]))
        self.assertEqual(self.counts()["idea_dispatches"], 1)
        self.assertEqual(self.counts()["jobs"], 1)
        self.service.mobile_dialogue_clear(request(clientId=session["clientId"], sessionId=session["id"],
            expectedRevision=current["session"]["revision"]))
        self.assertEqual(response.readline(), b"")

    def test_clear_ends_old_stream_and_event_connections_leave_normal_slots(self):
        self.pair()
        session = self.open()
        streams = [self.events(session) for _ in range(4)]
        for response in streams:
            self.assertEqual(response.status, 200)
            self.assertEqual(self.event(response)["event"], "dialogue.ready")
        extra = self.events(session)
        self.assertEqual(extra.status, 429)
        extra.read()
        status, cleared, _ = self.call(PREFIX + "mobile/dialogue/clear", request(clientId=session["clientId"],
            sessionId=session["id"], expectedRevision=session["revision"]))
        self.assertEqual(status, 200, cleared)
        for response in streams:
            self.assertEqual(response.readline(), b"")
        reopened = self.events(cleared["session"])
        self.assertEqual(reopened.status, 200)
        self.assertEqual(self.event(reopened)["data"]["sessionId"], cleared["session"]["id"])
        self.service.mobile_dialogue_clear(request(clientId=cleared["session"]["clientId"],
            sessionId=cleared["session"]["id"], expectedRevision=cleared["session"]["revision"]))
        self.assertEqual(reopened.readline(), b"")

    def idea(self, text):
        return self.service.incubator_create(request(title=text, body=text, stage="thinking"))["idea"]

    def test_unpaired_and_wrong_origin_header_reject_before_reading_or_writing(self):
        before = self.counts()
        for action in ("mobile/dialogue/upload", "mobile/idea/split", "mobile/idea/merge"):
            self.assertEqual(self.call(PREFIX + action)[0], 401)
        self.pair()
        for action in ("mobile/dialogue/upload", "mobile/idea/split", "mobile/idea/merge"):
            for headers in ({"Origin": None}, {"Origin": "https://other.invalid"}, {"X-Codex-Phone": None}, {"X-Codex-Phone": "0"}, {"Sec-Fetch-Site": "cross-site"}):
                status, _, response_headers = self.call(PREFIX + action, headers=headers)
                self.assertEqual(status, 403, (action, headers))
                self.assertNotIn("Access-Control-Allow-Origin", response_headers)
        self.assertEqual(self.counts(), before)

    def test_paired_plan_and_api_are_scoped(self):
        from console_ai import desktop_ai
        from workflow_models import WorkflowModels
        adapter = self.service.models = WorkflowModels(self.root / "private")
        model = "gpt-6.3-astra"
        key = "synthetic-project-secret"
        with patch.object(adapter, "_request", return_value={"data":[{"id":model}]}):
            desktop_ai(adapter, "catalog", {"key":key,"revision":""})
            config = desktop_ai(adapter, "save", {"key":key,"revision":"","model":model,"effort":"max","limit":16384})
        revision = config["revision"]
        private = desktop_ai(adapter, "chat-new", {"revision":revision})["current"]["id"]
        def api(action, **data):
            return self.call(PREFIX + "assistant/" + action, data)[:2]
        self.assertEqual(api("status")[0], 401)
        self.assertEqual(self.call(PREFIX+"plan/capture")[0], 401)
        self.pair()
        raw, mime = multipart(request(text="手机计划"), [("a.png","image/png",self.png)])
        def capture():
            return self.call(PREFIX+"plan/capture", raw=raw, headers={"Content-Type":mime})[:2]
        code, receipt = capture()
        self.assertEqual(code, 200, receipt)
        self.assertEqual(receipt["idea"]["id"], capture()[1]["idea"]["id"])
        self.assertEqual(len(receipt["idea"]["attachmentIds"]), 1)
        self.assertEqual(self.service.mobile_ideas("")["ideas"][0]["id"], receipt["idea"]["id"])
        self.assertEqual(api("forget",revision=revision)[0],404)
        self.assertEqual(api("status")[1]["revision"],revision)
        self.assertEqual(api("chat-open",revision=revision,id=private)[0],409)
        code, view = api("chat-new", revision=revision)
        self.assertEqual(code,200,view)
        self.assertNotIn(private,json.dumps(view))
        self.assertNotIn(key,json.dumps(view))
        cid = view["id"]
        args = dict(id=cid,revision=revision,version=0,prompt="你好",kind="auto")
        reply = {"output":[{"type":"message","content":[{"type":"output_text","text":"手机回复"}]}],
                 "usage":{"input_tokens":100,"output_tokens":5}}
        with patch.object(adapter, "_request", return_value=reply) as send:
            self.assertEqual(api("chat-send", **{**args,"kind":"notion"})[0],409)
            self.assertEqual(api("chat-send", **args)[0],200)
            self.assertEqual(api("chat-send", **args)[0],409)
            self.assertEqual(send.call_count,1)
            read = desktop_ai(adapter,"chat-read",{"id":cid,"revision":revision})
            self.assertEqual(read["turns"][0]["reply"]["text"],"手机回复")
            desktop_ai(adapter,"chat-send",{**args,"prompt":"电脑续问","version":read["current"]["version"]})
        self.assertEqual(api("chat-open",id=cid,revision=revision)[1]["turns"][-1]["prompt"],"电脑续问")
        self.companion.renew_pairing()
        self.pair()
        self.assertEqual(api("chat-open",id=cid,revision=revision)[0],409)

    def test_upload_is_session_scoped_deduplicated_and_does_not_send(self):
        self.pair()
        session = self.open()
        fields, before = self.fields(session), self.counts()
        status, first, headers = self.upload(fields)
        self.assertEqual(status, 200, first)
        self.assertEqual(first["session"]["id"], session["id"])
        self.assertGreater(first["session"]["revision"], session["revision"])
        self.assertEqual(first["session"]["draft"]["attachmentIds"], [])
        self.assertEqual(len(first["uploadedAttachmentIds"]), 1)
        self.assertTrue(first["detail"]["attachments"][0]["url"].startswith(PREFIX + "attachment?"))
        self.assertNotIn("Access-Control-Allow-Origin", headers)
        status, duplicate, _ = self.upload(fields)
        self.assertEqual(status, 200, duplicate)
        self.assertEqual(duplicate["uploadedAttachmentIds"], first["uploadedAttachmentIds"])
        self.assertEqual(self.counts(), {**before, "attachments": before["attachments"] + 1})

    def test_expired_pairing_is_rechecked_after_multipart_before_any_write(self):
        self.pair()
        session, before = self.open(), self.counts()
        original, checked = self.companion.session, []
        def expires_during_upload(*args, **kwargs):
            checked.append(True)
            if len(checked) >= 2:
                raise phone.PhoneRequestError("Fixture pairing expired during upload", 401)
            return original(*args, **kwargs)
        with patch.object(self.companion, "session", expires_during_upload):
            self.assertEqual(self.upload(self.fields(session))[0], 401)
        self.assertEqual(len(checked), 2)
        self.assertEqual(self.counts(), before)

    def test_upload_stale_revision_cleared_session_and_unknown_fields_do_not_write(self):
        self.pair()
        session = self.open()
        self.assertEqual(self.upload(self.fields(session))[0], 200)
        before = self.counts()
        status, rejected, _ = self.upload(self.fields(session))
        self.assertEqual((status, rejected["code"]), (409, "revision_conflict"))
        current = self.service.mobile_dialogue_get("clientId=" + self.client_id)["session"]
        status, cleared, _ = self.call(PREFIX + "mobile/dialogue/clear", request(clientId=self.client_id,
            sessionId=current["id"], expectedRevision=current["revision"]))
        self.assertEqual(status, 200, cleared)
        status, rejected, _ = self.upload(self.fields(current))
        self.assertEqual((status, rejected["code"]), (409, "dialogue_changed"))
        self.assertEqual(self.upload(self.fields(cleared["session"], unsupported="no"))[0], 400)
        self.assertEqual(self.counts(), before)

    def test_multipart_and_json_keep_existing_request_bounds(self):
        self.pair()
        session = self.open()
        before = self.counts()
        self.assertEqual(self.upload(self.fields(session), headers={"Content-Length": str(MAX_REQUEST_BYTES + 1)})[0], 413)
        self.assertEqual(self.upload(self.fields(session), files=[(f"{i}.png", "image/png", self.png) for i in range(5)])[0], 413)
        self.assertEqual(self.call(PREFIX + "mobile/dialogue/upload", self.fields(session))[0], 415)
        for action in ("mobile/idea/split", "mobile/idea/merge"):
            self.assertEqual(self.call(PREFIX + action, {"oversized": "a" * (128 * 1024)})[0], 413)
            self.assertEqual(self.call(PREFIX + action + "?unexpected=1")[0], 400)
        self.assertEqual(self.counts(), before)

    def test_split_merge_preserve_sources_deduplication_and_reject_stale_versions(self):
        self.pair()
        first, second = self.idea("裙子物理与手动"), self.idea("手机想法")
        before = self.counts()
        split = request(id=first["id"], expectedRevision=first["revision"], start=0, end=2, title="分出的想法")
        status, created, _ = self.call(PREFIX + "mobile/idea/split", split)
        self.assertEqual(status, 200, created)
        self.assertEqual(created["idea"]["body"], first["body"][:2])
        self.assertEqual(self.call(PREFIX + "mobile/idea/split", split)[1]["idea"]["id"], created["idea"]["id"])
        rejected = {**split, "requestId": str(uuid.uuid4()), "expectedRevision": first["revision"] + 1}
        self.assertEqual(self.call(PREFIX + "mobile/idea/split", rejected)[0], 409)
        merge = request(firstId=first["id"], firstRevision=first["revision"], secondId=second["id"],
                        secondRevision=second["revision"], title="合并后的想法")
        status, combined, _ = self.call(PREFIX + "mobile/idea/merge", merge)
        self.assertEqual(status, 200, combined)
        self.assertEqual(combined["idea"]["body"], first["body"] + "\n\n" + second["body"])
        self.assertEqual(self.call(PREFIX + "mobile/idea/merge", merge)[1]["idea"]["id"], combined["idea"]["id"])
        self.assertEqual(self.call(PREFIX + "mobile/idea/merge", {**merge, "requestId": str(uuid.uuid4()), "secondRevision": second["revision"] + 1})[0], 409)
        with self.service._db() as db:
            self.assertEqual(self.service._idea(db, first["id"])["body"], first["body"])
            self.assertEqual(self.service._idea(db, second["id"])["body"], second["body"])
        self.assertEqual(self.counts(), before)

    def test_desktop_source_dispatches_the_same_bounded_multipart_and_json_contracts(self):
        tree = ast.parse((ROOT / "world_console.py").read_text(encoding="utf-8"))
        handler = next(item for item in tree.body if isinstance(item, ast.ClassDef) and item.name == "ConsoleHandler")
        method = next(item for item in handler.body if isinstance(item, ast.FunctionDef) and item.name == "_dispatch_POST")
        namespace = {"urllib": urllib, "sqlite3": sqlite3, "WorkflowError": WorkflowError,
            "WorkflowModelError": WorkflowModelError, "TransferError": TransferError, "RequestBodyError": WorkflowError,
            "WORKFLOW_SERVICE": self.service, "read_transfer_request": read_transfer_request,
            "workflow_post": workflow_post, "workflow_upload_dialogue": workflow_upload_dialogue}
        exec(compile(ast.Module(body=[method], type_ignores=[]), "world_console.py", "exec"), namespace)
        class Handler:
            def require_trusted_post_context(self): return True
            def require_local_request(self): return True
            def send_json(self, value, status=200): self.result = (status, value)
            def read_json_body(self, max_bytes):
                assert max_bytes == 128 * 1024
                return self.body
        session = self.service.mobile_dialogue_open(request(clientId=self.client_id))["session"]
        raw, content_type = multipart(self.fields(session), [("original.png", "image/png", self.png)])
        target = Handler()
        target.path, target.rfile, target.headers = "/api/workflow/mobile/dialogue/upload", io.BytesIO(raw), Message()
        target.headers["Content-Type"], target.headers["Content-Length"] = content_type, str(len(raw))
        namespace["_dispatch_POST"](target)
        self.assertEqual(target.result[0], 200, target.result)
        self.assertTrue(target.result[1]["detail"]["attachments"][0]["url"].startswith("/api/workflow/attachment?"))
        for action in ("mobile/idea/split", "mobile/idea/merge"):
            target.path, target.body = "/api/workflow/" + action, {}
            namespace["_dispatch_POST"](target)
            self.assertEqual(target.result[0], 400)


if __name__ == "__main__":
    unittest.main(verbosity=2)
