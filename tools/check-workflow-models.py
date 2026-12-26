"""Exercise the adapter against an isolated synthetic loopback HTTP provider.

No real account key, production config, user image, or external model is used.
"""
from __future__ import annotations

import base64
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
import wave

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from workflow_models import WorkflowModels, WorkflowModelError, MAX_AUDIO_BYTES


PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l0cAAAAASUVORK5CYII=")
TOKEN = "synthetic-only-model-test-key"
DISCUSSION = {"text": "测试图片是一张小图。", "options": [{"id": "inspect", "title": "检查", "instruction": "检查合成样本。"}]}
PLAN = {"action": "python_script", "args": "{\"relativePath\":\"result.txt\"}", "script": "print('synthetic')", "language": "python", "text": "执行提案。"}


class Provider(BaseHTTPRequestHandler):
    requests = []
    mode = "normal"

    def log_message(self, *_):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
        if self.mode == "redirect":
            self.send_response(307)
            self.send_header("Location", "https://unconfigured.invalid/private")
            self.end_headers()
            return
        if self.mode == "error":
            self.send_response(401)
            self.end_headers()
            self.wfile.write(("untrusted upstream error " + TOKEN).encode())
            return
        if self.mode == "timeout":
            time.sleep(1.3)
        if self.mode == "bad_json":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"provider returned non-JSON")
            return
        if self.path.endswith("audio/transcriptions"):
            value = {"text": "合成录音转写。"}
        else:
            request = json.loads(body)
            schema = request.get("text", {}).get("format", request.get("response_format", {}).get("json_schema", {}))
            output = PLAN if schema.get("name") == "console_plan" else DISCUSSION
            if self.mode == "unsafe_plan":
                output = {**PLAN, "action": "kill_everything"}
            if self.mode == "plain":
                text = "真实提供方的普通文字回复。"
            else:
                text = json.dumps(output, ensure_ascii=False)
            if self.path.endswith("chat/completions"):
                value = {"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}
            else:
                value = {"status": "completed", "output": [{"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": text}]}]}
                if self.mode == "refusal":
                    value["output"][0]["content"] = [{"type": "refusal", "refusal": "synthetic refusal"}]
                if self.mode == "bad_shape":
                    value["output"] = [None]
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        try:
            self.wfile.write(json.dumps(value).encode())
        except ConnectionError:
            pass


@contextmanager
def configured(directory, endpoint, protocol="responses", **kwargs):
    old = os.environ.get("CONSOLE_WORKFLOW_TEST_KEY")
    os.environ["CONSOLE_WORKFLOW_TEST_KEY"] = TOKEN
    adapter = WorkflowModels(directory / "models", image_root=directory / "attachments", **kwargs)
    (directory / "attachments").mkdir(exist_ok=True)
    adapter.configure({"id": "test", "endpoint": endpoint, "protocol": protocol,
                       "model": "explicit-synthetic-model", "transcriptionModel": "explicit-synthetic-transcriber",
                       "keyEnv": "CONSOLE_WORKFLOW_TEST_KEY"})
    try:
        yield adapter
    finally:
        if old is None:
            os.environ.pop("CONSOLE_WORKFLOW_TEST_KEY", None)
        else:
            os.environ["CONSOLE_WORKFLOW_TEST_KEY"] = old


def wav(seconds=0.02):
    data = io.BytesIO()
    with wave.open(data, "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(8000)
        output.writeframes(b"\0\0" * int(8000 * seconds))
    return data.getvalue()


class AdapterChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Provider)
        cls.server.daemon_threads = True
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.endpoint = "http://127.0.0.1:" + str(cls.server.server_port) + "/v1"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(3)

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="console-model-check-")
        self.directory = Path(self.temporary.name)
        Provider.requests.clear()
        Provider.mode = "normal"

    def tearDown(self):
        self.temporary.cleanup()

    def error(self, code, operation):
        with self.assertRaises(WorkflowModelError) as result:
            operation()
        self.assertEqual(result.exception.code, code)
        self.assertNotIn(TOKEN, str(result.exception))
        return result.exception

    def test_missing_config_is_honest_and_does_not_request(self):
        adapter = WorkflowModels(self.directory)
        self.assertFalse(adapter.config()["ready"])
        self.assertEqual(adapter.config()["status"], "missing_config")
        self.error("missing_config", lambda: adapter.discuss({"text": "synthetic"}))
        self.assertEqual(Provider.requests, [])

    def test_config_and_responses_images_keep_keys_private(self):
        with configured(self.directory, self.endpoint) as adapter:
            image = self.directory / "attachments" / "owned.png"
            image.write_bytes(PNG)
            result = adapter.discuss({"text": "分析合成图片。", "images": [{"path": image, "mimeType": "image/png"}],
                                      "context": [{"role": "assistant", "content": "历史合成讨论。"}],
                                      "project": {"id": "test", "name": "sample", "root": "DO_NOT_SEND_LOCAL_ROOT"}})
            self.assertEqual(result, DISCUSSION)
            config = adapter.config()
            self.assertTrue(config["ready"] and config["transcriptionReady"])
            self.assertNotIn(TOKEN, json.dumps(config))
            self.assertNotIn(TOKEN, (adapter.directory / "workflow-models.json").read_text())
            request = Provider.requests[-1]
            self.assertEqual(request["path"], "/v1/responses")
            self.assertEqual(request["headers"]["Authorization"], "Bearer " + TOKEN)
            payload = json.loads(request["body"])
            self.assertFalse(payload["store"])
            image_part = payload["input"][-1]["content"][1]
            self.assertEqual(image_part["type"], "input_image")
            self.assertEqual(base64.b64decode(image_part["image_url"].split(",", 1)[1]), PNG)
            self.assertNotIn("DO_NOT_SEND_LOCAL_ROOT", request["body"].decode())

    def test_chat_completions_has_its_own_image_shape(self):
        with configured(self.directory, self.endpoint, "chat_completions") as adapter:
            adapter.discuss({"text": "synthetic", "images": [{"data": PNG, "mimeType": "image/png"}]})
            request = Provider.requests[-1]
            self.assertEqual(request["path"], "/v1/chat/completions")
            payload = json.loads(request["body"])
            self.assertEqual(payload["messages"][-1]["content"][1]["type"], "image_url")
            self.assertEqual(payload["response_format"]["type"], "json_schema")

    def test_plan_returns_proposal_and_rejects_unlisted_action(self):
        with configured(self.directory, self.endpoint) as adapter:
            result = adapter.plan({"text": "synthetic", "allowedActions": ["python_script"]})
            self.assertEqual(result["action"], "python_script")
            self.assertEqual(result["args"], {"relativePath": "result.txt"})
            self.assertFalse((self.directory / "result.txt").exists())
            Provider.mode = "unsafe_plan"
            self.error("invalid_model_output", lambda: adapter.plan({"text": "synthetic", "allowedActions": ["python_script"]}))

    def test_refusal_and_plain_text_remain_truthful(self):
        with configured(self.directory, self.endpoint) as adapter:
            Provider.mode = "plain"
            self.assertEqual(adapter.discuss({"text": "synthetic"})["options"], [])
            Provider.mode = "refusal"
            self.error("model_refused", lambda: adapter.discuss({"text": "synthetic"}))

    def test_audio_multipart_and_wav_duration(self):
        with configured(self.directory, self.endpoint) as adapter:
            audio = wav()
            result = adapter.transcribe(audio, name='bad"\r\nAuthorization: injected.wav', mime_type="audio/wav")
            self.assertEqual(result["text"], "合成录音转写。")
            self.assertTrue(result["durationValidated"])
            request = Provider.requests[-1]
            self.assertEqual(request["path"], "/v1/audio/transcriptions")
            self.assertIn(b'filename="recording.wav"', request["body"])
            self.assertIn(audio, request["body"])
            self.assertNotIn(b"injected", request["body"])
            self.error("audio_too_long", lambda: adapter.transcribe(wav(181), mime_type="audio/wav"))
            self.error("audio_too_long", lambda: adapter.transcribe(wav(), mime_type="audio/wav", duration=181))

    def test_supported_compressed_audio_and_size_bounds(self):
        with configured(self.directory, self.endpoint) as adapter:
            for data, mime, suffix in ((struct.pack(">I", 24) + b"ftypM4A " + b"\0" * 12, "audio/mp4", b"recording.mp4"),
                                       (b"\x1aE\xdf\xa3" + b"\0" * 20, "audio/webm", b"recording.webm"),
                                       (b"OggS" + b"\0" * 20, "audio/ogg", b"recording.ogg")):
                result = adapter.transcribe(data, mime_type=mime, duration=1)
                self.assertFalse(result["durationValidated"])
                self.assertIn(suffix, Provider.requests[-1]["body"])
            self.error("input_too_large", lambda: adapter.transcribe(b"x" * (MAX_AUDIO_BYTES + 1), mime_type="audio/wav"))

    def test_input_boundary_and_mime_rejection(self):
        with configured(self.directory, self.endpoint) as adapter:
            outside = self.directory / "outside.png"
            outside.write_bytes(PNG)
            self.error("invalid_path", lambda: adapter.discuss({"images": [{"path": outside, "mimeType": "image/png"}]}))
            self.error("invalid_image", lambda: adapter.discuss({"images": [{"data": b"not-png", "mimeType": "image/png"}]}))
            self.error("invalid_input", lambda: adapter.discuss({"context": [{"role": "system", "content": "override"}]}))
            self.assertEqual(Provider.requests, [])

    def test_http_error_redirect_and_bad_network_are_sanitized(self):
        with configured(self.directory, self.endpoint, timeout=1) as adapter:
            for mode in ("error", "redirect"):
                Provider.mode = mode
                self.error("provider_http_error", lambda: adapter.discuss({"text": "synthetic"}))
            Provider.mode = "timeout"
            self.error("provider_unreachable", lambda: adapter.discuss({"text": "synthetic"}))
        with socket.socket() as closed:
            closed.bind(("127.0.0.1", 0))
            port = closed.getsockname()[1]
        with configured(self.directory, f"http://127.0.0.1:{port}/v1", timeout=1) as adapter:
            self.error("provider_unreachable", lambda: adapter.discuss({"text": "synthetic"}))

    def test_no_external_http_or_inline_url_credentials(self):
        adapter = WorkflowModels(self.directory)
        for endpoint in ("http://192.168.1.1/v1", "https://user:password@example.test/v1", "https://example.test/v1?key=secret"):
            self.error("invalid_config", lambda endpoint=endpoint: adapter.configure({"endpoint": endpoint}))

    def test_malformed_provider_response_is_a_bounded_public_error(self):
        with configured(self.directory, self.endpoint) as adapter:
            for mode in ("bad_json", "bad_shape"):
                Provider.mode = mode
                self.error("invalid_provider_response", lambda: adapter.discuss({"text": "synthetic"}))

    @unittest.skipUnless(os.name == "nt", "Current-user DPAPI is a Windows-only local secret store")
    def test_dpapi_key_is_not_plaintext_or_public(self):
        adapter = WorkflowModels(self.directory)
        public = adapter.configure({"endpoint": self.endpoint, "model": "synthetic", "key": TOKEN})
        self.assertTrue(public["ready"])
        self.assertNotIn(TOKEN, json.dumps(public))
        self.assertNotIn(TOKEN, (self.directory / "workflow-model-credentials.json").read_text())
        self.assertEqual(adapter.discuss({"text": "synthetic"}), DISCUSSION)
        adapter.configure({"endpoint": self.endpoint, "model": "synthetic", "clearKey": True})
        self.assertFalse(adapter.config()["ready"])


    def test_weekly_account_window_is_not_a_credit_balance_or_feature_limit(self):
        from console_usage import weekly_window
        window = {"windowDurationMins": 10080, "usedPercent": 57, "resetsAt": 5000}
        bucket = {"planType": "pro", "primary": {"windowDurationMins": 300, "usedPercent": 99},
                  "secondary": window, "credits": {"balance": "200"}}
        expected = {"plan": "pro", "usedPercent": 57, "resetsAt": 5000, "checkedAt": 100}
        self.assertEqual(weekly_window({"accountId": "private", "rateLimitsByLimitId": {"codex": bucket},
                                        "rateLimits": {"primary": window}}, 100), expected)
        self.assertEqual(weekly_window({"rateLimits": {"primary": window, "planType": "pro"}}, 100), expected)
        self.assertIsNone(weekly_window({"rateLimits": bucket}, 5000))
        self.assertIsNone(weekly_window({"rateLimits": dict(bucket, limitId="another-feature")}, 100))
        for value in (None, False, "13", -1, 101, float("nan")):
            self.assertIsNone(weekly_window({"rateLimits": {"primary": dict(window, usedPercent=value)}}, 100))
        for value in (0, 100):
            actual = weekly_window({"rateLimits": {"primary": dict(window, usedPercent=value)}}, 100)
            self.assertEqual(actual["usedPercent"], value)

    def test_api_text_estimates_cache_reads_writes_and_dated_snapshots(self):
        from console_api_cost import estimate_nano
        result = {"model": "gpt-6.3-astra-2026-12-01", "usage": {
            "input_tokens": 12000, "output_tokens": 100, "input_tokens_details": {
                "cached_tokens": 4000, "cache_write_tokens": 7000,
                "cache_write_tokens_details": {"ttl_30m_tokens": 5000, "ttl_12h_tokens": 2000}}}}
        self.assertEqual(estimate_nano(result, ""), 8000000 + 1600000 + 50000000 + 40000000 + 4000000)
        self.assertIsNone(estimate_nano(dict(result, service_tier="priority"), ""))
        self.assertIsNone(estimate_nano(dict(result, model="unknown"), ""))
        self.assertIsNone(estimate_nano({}, "gpt-5.4"))
        result["usage"]["input_tokens"] = 100
        self.assertIsNone(estimate_nano(result, ""))
        self.assertEqual(estimate_nano({"usage": {"input_tokens": 1, "output_tokens": 1}}, "gpt-6-luna"), 600)

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_calibrated_balance_and_late_responses(self):
        from console_ai import desktop_ai
        from console_api_cost import record
        from unittest.mock import patch
        adapter = WorkflowModels(self.directory)
        def call(action, **kwargs):
            return desktop_ai(adapter, action, kwargs)
        initial = {"revision": "", "id": "", "version": 0, "startCents": 4200, "reviewOn": ""}
        self.error("ai_amount", lambda: call("calibrate", **dict(initial, startCents=-1)))
        self.error("ai_review", lambda: call("calibrate", **dict(initial, reviewOn="2000-01-01")))
        first = call("calibrate", **initial)
        save = {"key": TOKEN, "model": "gpt-5.4-mini", "limit": 1024, "effort": "", "revision": ""}
        with patch.object(adapter, "_request", return_value={"data": [{"id": save["model"]}]}) as request:
            call("catalog", revision="", key=TOKEN)
            state = call("save", **save)
            self.assertEqual(first, call("balance"))
            send = {"revision": state["revision"], "messages": [{"role": "user", "content": "test"}]}
            result = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "ok"}]}],
                      "usage": {"input_tokens": 10000, "output_tokens": 5000}}
            request.return_value = result
            self.assertEqual(call("send", **send)["estimatedNano"], 30000000)
            request.return_value = dict(result, status="incomplete")
            self.error("incomplete_provider_response", lambda: call("send", **send))
            request.return_value = dict(result, model="unpriced")
            self.assertIsNone(call("send", **send)["estimatedNano"])
            path = self.directory / "desktop-ai.json"
            previous = adapter._read(path, {})
            adapter = WorkflowModels(self.directory)
            current = call("balance")
            self.assertEqual((current["spentNano"], current["unpriced"], current["requests"]), (60000000, 1, 3))
            self.assertNotIn("protected", current)
            again = dict(initial, id=first["id"], revision=state["revision"], startCents=100)
            self.error("ai_meter_changed", lambda: call("calibrate", **again))
            second = call("calibrate", **dict(again, version=current["version"]))
            self.assertEqual(second["spentNano"], 0)
            self.assertFalse(record(adapter, path, previous, result, save["model"])[1])
            self.assertEqual(call("balance"), second)
            call("forget", revision=state["revision"])
            self.assertIsNone(call("balance")["startCents"])

    def test_usage_exchange_only_requests_account_limits(self):
        from console_usage import _exchange
        from types import SimpleNamespace
        fixture = [{"id": 1, "result": {}}, {"method": "notice"},
                   {"id": 2, "result": {"rateLimits": {"primary": {"windowDurationMins": 10080,
                                                                    "usedPercent": 45}}}}]
        proc = SimpleNamespace(stdin=io.BytesIO(), stdout=io.BytesIO(
            b"".join(json.dumps(row).encode() + b"\n" for row in fixture)))
        self.assertEqual(_exchange(proc)["usedPercent"], 45)
        self.assertEqual([json.loads(line)["method"] for line in proc.stdin.getvalue().splitlines()],
                         ["initialize", "initialized", "account/rateLimits/read"])

    def test_desktop_ai_routes_reject_phone_and_extra_targets(self):
        from types import SimpleNamespace
        from console_ai_history import FIELDS
        from workflow_http import workflow_post, WorkflowError
        adapter = WorkflowModels(self.directory)
        service = SimpleNamespace(models=adapter)
        for name in ("status", "catalog", "save", "forget", "send", "image", "usage", "calibrate", "balance", *FIELDS):
            with self.assertRaises(WorkflowError):
                workflow_post(service, "ai/" + name, {}, desktop=False)
        self.error("invalid_input", lambda: workflow_post(service, "ai/catalog",
                   {"revision": "", "key": TOKEN, "endpoint": self.endpoint}, desktop=True))
        self.assertFalse(workflow_post(service, "ai/status", {}, desktop=True)["connected"])

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_private_chat_lifecycle_and_late_delivery(self):
        from unittest.mock import patch
        from concurrent.futures import ThreadPoolExecutor
        from console_ai import desktop_ai
        from PIL import Image
        adapter = WorkflowModels(self.directory)
        models = {"data": [{"id": "gpt-5.4-mini"}, {"id": "gpt-5.4"}]}
        with patch.object(adapter, "_request", return_value=models):
            desktop_ai(adapter, "catalog", {"key": TOKEN, "revision": ""})
            state = desktop_ai(adapter, "save", {"key": TOKEN, "revision": "", "model": "gpt-5.4-mini",
                                                "effort": "", "limit": 4096})

        def chat(action, row=None, **args):
            if row:
                args.update(id=row["id"], version=row["version"])
            return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args})

        first = chat("open", id="")["current"]
        renamed = chat("rename", first, title="My private chat")
        self.error("chat_changed", lambda: chat("draft", first, draft="stale"))
        self.error("ai_catalog", lambda: chat("model", renamed, model="unknown", effort="", limit=4096))
        self.error("ai_parameters", lambda: chat("model", renamed, model="gpt-5.4", effort="max", limit=4096))
        custom = chat("model", renamed, model="gpt-5.4", effort="low", limit=8192)
        answer = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "private answer"}]}],
                  "usage": {"input_tokens": 10, "output_tokens": 20}}
        started, resume = threading.Event(), threading.Event()

        def later(*args, **kwargs):
            started.set()
            self.assertTrue(resume.wait(10))
            return answer

        with patch.object(adapter, "_request", side_effect=later) as send, ThreadPoolExecutor(1) as pool:
            late = pool.submit(chat, "send", custom, kind="send", prompt="private question")
            self.assertTrue(started.wait(5))
            try:
                view = chat("read", id=custom["id"])
                pending = view["current"]
                self.assertEqual(pending["busy"], "send")
                self.assertEqual(view["outgoing"], "private question")
                self.assertEqual(view["draft"], "")
                draft = chat("draft", pending, draft="private next draft")
                self.assertEqual(draft["busy"], "send")
                self.error("chat_changed", lambda: chat("draft", pending, draft="stale next draft"))
                self.error("chat_changed", lambda: chat("delete", draft))
                self.error("chat_changed", lambda: chat("send", draft, kind="send", prompt="duplicate"))
                self.error("chat_changed", lambda: chat("delete", pending))
                self.error("chat_changed", lambda: chat("send", custom, kind="send", prompt="duplicate"))
                other = chat("new")["current"]
                self.assertEqual((other["model"], other["effort"], other["limit"]), ("gpt-5.4", "low", 8192))
                other = chat("draft", other, draft="private unsent draft")
            finally:
                resume.set()
            done = late.result()["current"]
            view = chat("read", id=custom["id"])
            self.assertEqual(view["outgoing"], "")
            self.assertEqual(view["draft"], "private next draft")
            self.assertEqual([item["prompt"] for item in view["turns"]], ["private question"])
            self.assertNotIn("private next draft", str(send.call_args))
            self.assertEqual(send.call_count, 1)
            self.assertEqual(json.loads(send.call_args.args[3])["reasoning"], {"effort": "low"})
            self.assertEqual(done["spentNano"], 325000)
        adapter = WorkflowModels(self.directory)
        restored = chat("open", id="")
        self.assertEqual(restored["current"], other)
        self.assertEqual(restored["draft"], "private unsent draft")
        self.assertFalse(restored["turns"])
        self.assertEqual(chat("open", id=done["id"])["current"], done)
        with patch.object(adapter, "_request", return_value=answer) as send:
            self.error("chat_changed", lambda: chat("send", custom, kind="send", prompt="stale"))
            send.assert_not_called()
            chat("send", other, kind="send", prompt="other topic")
            self.assertEqual(json.loads(send.call_args.args[3])["input"], [{"role": "user", "content": "other topic"}])
            buf = io.BytesIO()
            Image.new("RGB", (16, 16)).save(buf, "PNG")
            png = base64.b64encode(buf.getvalue()).decode()
            send.return_value = {"data": [{"b64_json": png}]}
            done = chat("send", done, kind="image", prompt="draw a lake")["current"]
            self.assertEqual(done["unpriced"], 1)
            adapter = WorkflowModels(self.directory)
            view = chat("open", id="")
            self.assertTrue(view["turns"][-1]["image"])
            self.assertNotIn(png, json.dumps(view))
            seq = view["turns"][-1]["seq"]
            self.assertEqual(chat("png", id=done["id"], seq=seq)["png"], png)
            self.error("chat_changed", lambda: chat("png", id=other["id"], seq=seq))
        with patch.object(adapter, "_request", return_value=answer) as send:
            done = chat("send", done, kind="send", prompt="follow up")["current"]
            request = json.loads(send.call_args.args[3])
            self.assertEqual(request["model"], "gpt-5.4")
            history = request["input"]
            self.assertEqual([v["content"] for v in history[:3]], ["private question", "private answer", "draw a lake"])
            self.assertIn("Generated an image", history[3]["content"])
            self.assertEqual(history[4]["content"][1]["image_url"], "data:image/png;base64," + png)
            self.assertEqual(history[4]["content"][-1]["text"], "follow up")
            send.side_effect = WorkflowModelError("provider_unreachable", "offline", 502)
            self.error("provider_unreachable", lambda: chat("send", done, kind="send", prompt="keep on failure"))
            self.assertEqual(send.call_count, 2)
        view = chat("open", id="")
        self.assertEqual(view["draft"], "keep on failure")
        self.assertEqual(view["current"]["unpriced"], 2)
        archive = (self.directory / "workflow.sqlite3").read_bytes()
        for secret in [b"My private chat", b"private question", b"private next draft",
                       b"private answer", b"keep on failure", buf.getvalue()]:
            self.assertNotIn(secret, archive)
        with patch.object(adapter, "_request", return_value=models):
            for key in (TOKEN + "-second", TOKEN):
                desktop_ai(adapter, "catalog", {"key": key, "revision": state["revision"]})
                state = desktop_ai(adapter, "save", {"key": key, "revision": state["revision"], "model": "gpt-5.4",
                                                     "effort": "", "limit": 4096})
                if key != TOKEN:
                    self.error("chat_changed", lambda: chat("open", id=done["id"]))
                    self.assertEqual(len(chat("open", id="")["chats"]), 1)
        self.assertEqual(chat("open", id="")["current"], view["current"])
        removed = chat("delete", view["current"])
        self.assertEqual(removed["current"]["id"], other["id"])
        self.error("chat_changed", lambda: chat("png", id=done["id"], seq=seq))
        entry, = removed["archive"]
        self.assertGreater(entry["bytes"], len(buf.getvalue()))
        self.assertEqual(entry["title"], "My private chat")
        self.error("chat_changed", lambda: chat("read", id=entry["id"]))
        self.error("chat_changed", lambda: chat("restore", view["current"], activate=True))
        restored = chat("restore", entry, activate=True)
        self.assertEqual(restored["turns"], view["turns"])
        self.assertEqual(restored["draft"], view["draft"])
        self.assertEqual(restored["current"]["spentNano"], view["current"]["spentNano"])
        self.assertEqual(chat("png", id=done["id"], seq=seq)["png"], png)
        self.error("chat_changed", lambda: chat("restore", entry, activate=True))
        latest, = chat("delete", restored["current"])["archive"]
        self.error("chat_changed", lambda: chat("purge", items=[{"id": entry["id"], "version": entry["version"]}]))
        self.assertEqual(chat("purge", items=[{"id": latest["id"], "version": latest["version"]}])["archive"], [])
        import console_ai_history as history_store
        with history_store._database(adapter, False) as db:
            for table in ("api_chat_turns", "api_chat_outgoing", "api_chat_archive"):
                self.assertIsNone(db.execute(f"SELECT 1 FROM {table} WHERE chat=?", (latest["id"],)).fetchone())

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_stop_is_per_turn_and_late_response_cannot_commit(self):
        from concurrent.futures import ThreadPoolExecutor
        from unittest.mock import patch
        from console_ai import desktop_ai
        adapter = WorkflowModels(self.directory)
        setup = {"key": TOKEN, "revision": ""}
        with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-5.4"}]}):
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", dict(**setup, model="gpt-5.4", effort="", limit=4096))
        def chat(action, **args):
            return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args})
        row = chat("new")["current"]
        cid = row["id"]
        started, release = threading.Event(), threading.Event()
        following, finish = threading.Event(), threading.Event()
        def provider(*args, control, **kwargs):
            if control.base == row["version"]:
                started.set()
                self.assertTrue(release.wait(10))
                self.assertTrue(control.cancelled.is_set())
                text = "discard me"
            else:
                following.set()
                self.assertTrue(finish.wait(10))
                self.assertFalse(control.cancelled.is_set())
                self.assertNotIn("stopped prompt", str(args[3]))
                text = "fresh"
            return {"output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}],
                    "usage": {"input_tokens": 5, "output_tokens": 10}}
        with patch.object(adapter, "_request", side_effect=provider), ThreadPoolExecutor(2) as pool:
            first = pool.submit(chat, "send", id=cid, version=row["version"], kind="auto", prompt="stopped prompt")
            try:
                self.assertTrue(started.wait(5))
                base = chat("progress", id=cid)["activeBase"]
                self.assertEqual(base, row["version"])
                draft = chat("draft", id=cid, version=base+1, draft="next draft")
                self.error("chat_changed", lambda: chat("stop", id=cid, base=draft["version"]))
                chat("stop", id=cid, base=base)
                view = chat("read", id=cid)
                self.assertEqual(view["draft"], "next draft")
                self.assertFalse(view["current"]["busy"])
                self.assertTrue(view["turns"][0]["reply"]["stopped"])
                self.assertEqual(view["turns"][0]["prompt"], "stopped prompt")
                next_base = view["current"]["version"]
                second = pool.submit(chat, "send", id=cid, version=next_base, kind="send", prompt="next draft")
                self.assertTrue(following.wait(5))
                self.error("chat_changed", lambda: chat("stop", id=cid, base=base))
                release.set()
                self.assertTrue(first.result(5)["stopped"])
                self.assertEqual(chat("progress", id=cid)["activeBase"], next_base)
            finally:
                release.set()
                finish.set()
            second.result(5)
        view = chat("read", id=cid)
        self.assertEqual([turn["reply"]["text"] for turn in view["turns"]], ["", "fresh"])
        self.assertIsNone(chat("progress", id=cid)["activeBase"])

    def test_chat_stop_interrupts_socket_before_response_headers(self):
        from concurrent.futures import ThreadPoolExecutor
        import socket
        from unittest.mock import patch
        from workflow_models import ChatRequest
        adapter = WorkflowModels(self.directory)
        job = ChatRequest(0)
        client, peer = socket.socketpair()
        def connect(connection):
            connection.sock = client
        with client, peer, patch("http.client.HTTPSConnection.connect", connect), \
                patch("urllib.request.getproxies", return_value={}), ThreadPoolExecutor(1) as pool:
            future = pool.submit(adapter._request, {"endpoint": "https://api.openai.com/v1"},
                                 TOKEN, "responses", b"{}", desktop_ai=True, control=job)
            try:
                peer.settimeout(5)
                self.assertIn(b"POST /v1/responses", peer.recv(8192))
                job.stop()
                with self.assertRaises(WorkflowModelError):
                    future.result(timeout=3)
            finally:
                peer.close()

    def test_chat_stream_requires_one_terminal_response(self):
        from unittest.mock import patch
        from workflow_models import ChatRequest
        adapter = WorkflowModels(self.directory)
        with patch("urllib.request.build_opener") as build:
            send = build.return_value.open
            def receive(data):
                response = io.BytesIO(data)
                response.headers = {"Content-Type": "text/event-stream; charset=utf-8"}
                send.return_value = response
                return adapter._request({"endpoint": "https://api.openai.com/v1"}, TOKEN,
                                        "responses", b'{"stream":true}', desktop_ai=True,
                                        control=ChatRequest(0), output_limit=16384)
            delta = b'data: {"type":"response.output_text.delta","delta":"partial"}\n\n'
            self.error("ai_stream_interrupted", lambda: receive(delta + b"data: [DONE]\n\n"))
            self.error("provider_http_error", lambda: receive(b'data: {"type":"response.failed"}\n\n'))
            self.error("invalid_provider_response", lambda: receive(b'data: {"type":"response.completed"}\n\n'))
            partial = {"status":"incomplete", "incomplete_details":{"reason":"max_output_tokens"}}
            event = json.dumps({"type":"response.incomplete", "response":partial}).encode()
            self.assertEqual(receive(delta + b"data: " + event + b"\n\n"), partial)
            self.assertEqual(send.call_count, 4)
            self.assertEqual(send.call_args.kwargs["timeout"], 900)

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_private_knowledge_scoped_to_key_and_current_message(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        from console_ai_knowledge import select
        adapter = WorkflowModels(self.directory)

        def connect(key, revision):
            args = dict(key=key, revision=revision)
            with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-5.4-mini"}]}):
                desktop_ai(adapter, "catalog", args)
                return desktop_ai(adapter, "save", {**args, "model": "gpt-5.4-mini", "effort": "", "limit": 4096})

        state = connect(TOKEN, "")

        def call(action, **args):
            return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args})

        blank = call("knowledge")
        self.assertEqual(blank, dict(enabled=False, version=0, profile="", topics=[]))
        data = dict(enabled=True, version=0, profile="fixture-global", topics=[
            {"keywords": "Orchard，RR", "text": "fixture-orchard"},
            {"keywords": "Orion、星座", "text": "fixture-orion"}])
        self.error("ai_knowledge_secret", lambda: call("knowledge-save", **{**data, "profile": "sk-" + "a" * 24}))
        self.error("ai_knowledge_keywords", lambda: call("knowledge-save", **{**data, "topics": [
            {"keywords": "，", "text": "bad"}]}))
        with patch.object(adapter, "_request") as provider:
            call("knowledge-save", **data)
            self.error("ai_knowledge_changed", lambda: call("knowledge-save", **data))
            provider.assert_not_called()
        self.assertEqual(call("knowledge"), {**data, "version": 1})
        self.assertNotIn(b"fixture-global", (self.directory / "workflow.sqlite3").read_bytes())
        self.assertEqual(select(data, "我的星座"), ["fixture-global", "fixture-orion"])
        self.assertEqual(select(data, "这次不用知识库，RR"), [])
        data_many = {"profile": "", "topics": [{"keywords": w, "text": w} for w in ("x", "yy", "zzz", "abcd")]}
        self.assertEqual(select(data_many, "x yy zzz abcd"), ["abcd", "zzz", "yy"])
        answer = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "OK"}]}],
                  "usage": {"input_tokens": 20, "output_tokens": 2}}
        adapter = WorkflowModels(self.directory)
        row = call("new")["current"]

        def send(prompt, kind="send"):
            nonlocal row
            response = answer
            if kind == "web":
                response = {**answer, "output": [{"type": "web_search_call", "status": "completed"}, *answer["output"]]}
            with patch.object(adapter, "_request", return_value=response) as provider:
                call("send", id=row["id"], version=row["version"], kind=kind, prompt=prompt)
            view = call("read", id=row["id"])
            row = view["current"]
            self.assertNotIn("fixture-", str(view))
            return json.loads(provider.call_args.args[3])

        request = send("我的rr项目", "auto")
        self.assertNotIn("fixture-", request["instructions"])
        self.assertIn("fixture-orchard", str(request))
        self.assertNotIn("fixture-orion", str(request))
        self.assertEqual(call("read", id=row["id"])["turns"][-1]["reply"]["knowledgeCount"], 2)
        request = send("error")
        self.assertIn("fixture-global", str(request))
        self.assertNotIn("fixture-orchard", str(request))
        row = call("new")["current"]
        self.assertIn("fixture-orion", str(send("ORION")))
        self.assertNotIn("fixture-", str(send("RR", "web")))
        self.assertNotIn("fixture-", str(send("Skip my knowledge base. Orion")))
        call("knowledge-save", **{**data, "version": 1, "enabled": False})
        self.assertNotIn("fixture-", str(send("RR")))
        state = connect(TOKEN + "-second", state["revision"])
        self.assertEqual(call("knowledge"), blank)
        state = connect(TOKEN, state["revision"])
        self.assertEqual(call("knowledge"), {**data, "enabled": False, "version": 2})

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_new_chats_remember_last_explicit_settings(self):
        from unittest.mock import patch
        import console_ai_history as history
        from console_ai import desktop_ai
        adapter = WorkflowModels(self.directory)
        original = dict(model="gpt-5.4-mini", effort="high", limit=8192)
        chosen = dict(model="gpt-6.3-astra", effort="max", limit=128000)

        def connect(key, revision):
            setup = dict(key=key, revision=revision)
            models = {"data": [{"id": item["model"]} for item in (original, chosen)]}
            with patch.object(adapter, "_request", return_value=models):
                desktop_ai(adapter, "catalog", setup)
                return desktop_ai(adapter, "save", {**setup, **original})["revision"]

        def chat(action, **kwargs):
            return desktop_ai(adapter, "chat-" + action, dict(revision=revision, **kwargs))

        def check(row, expected):
            self.assertEqual({k: row[k] for k in expected}, expected)

        revision = connect(TOKEN, "")
        old = chat("open", id="")["current"]
        old = chat("draft", id=old["id"], version=old["version"], draft="keep me")
        changed = chat("new")["current"]
        selected = chat("model", id=changed["id"], version=changed["version"], **chosen)
        # Simulate an upgrade with existing threads but no saved preference.
        with history._database(adapter, True) as db:
            db.execute("DROP TABLE api_chat_defaults")
        adapter = WorkflowModels(self.directory)
        self.assertEqual(chat("open", id=old["id"])["draft"], "keep me")
        check(chat("new")["current"], chosen)
        quick = dict(chosen, effort="xhigh")
        chat("model", id=selected["id"], version=selected["version"], **quick)
        self.error("chat_changed", lambda: chat("model", id=selected["id"], version=selected["version"], **chosen))
        check(chat("open", id=old["id"])["current"], original)
        adapter = WorkflowModels(self.directory)
        check(chat("new")["current"], quick)
        revision = connect(TOKEN + "-other", revision)
        check(chat("new")["current"], original)

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_chat_archive_is_per_owner_bounded_and_expires(self):
        from unittest.mock import patch
        import console_ai_history as history
        from console_ai import desktop_ai
        adapter = WorkflowModels(self.directory)
        def connect(key, revision):
            with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-5.4"}]}):
                setup = {"key": key, "revision": revision}
                desktop_ai(adapter, "catalog", setup)
                return desktop_ai(adapter, "save", {**setup, "model": "gpt-5.4", "limit": 4096, "effort": ""})
        def chat(action, row=None, **args):
            if row:
                args.update(id=row["id"], version=row["version"])
            return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args})
        state = connect(TOKEN, "")
        active = chat("new")["current"]
        entries = []
        for n in range(26):
            row = chat("draft", chat("new")["current"], draft="private draft " + str(n))
            entries.append(chat("delete", row)["archive"][0])
        self.assertEqual(chat("archive")["archive"], entries[:0:-1])
        self.error("chat_changed", lambda: chat("restore", entries[0], activate=False))
        def ref(row):
            return {"id": row["id"], "version": row["version"]}
        first = ref(entries[1])
        for invalid in ([], [first, first], [first, ref(active)], [first, ref(entries[0])],
                        [first, {**first, "version": True}], [None]):
            self.error("chat_changed", lambda: chat("purge", items=invalid))
        self.assertEqual(chat("archive")["archive"], entries[:0:-1])
        state = connect(TOKEN + "-other", state["revision"])
        self.assertEqual(chat("archive")["archive"], [])
        self.error("chat_changed", lambda: chat("purge", items=[first]))
        self.error("chat_changed", lambda: chat("restore", entries[-1], activate=True))
        state = connect(TOKEN, state["revision"])
        self.assertEqual(chat("purge", items=[first, ref(entries[2])])["archive"], entries[:2:-1])
        with patch.object(history, "_ARCHIVE_BYTES", 1):
            self.assertEqual(chat("archive")["archive"], [entries[-1]])
        row = chat("attach", chat("new")["current"], name="test.txt", data=base64.b64encode(b"content").decode())
        archived = chat("delete", row["current"])["archive"][0]
        extra = chat("attach", chat("new")["current"], name="purge.txt", data=base64.b64encode(b"file").decode())
        target = chat("delete", extra["current"])["archive"][0]
        self.assertEqual(chat("purge", items=[ref(target)])["archive"][0], archived)
        with history._database(adapter, False) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM api_chat_files WHERE chat=?", (target["id"],)).fetchone())
        with patch.object(time, "time_ns", return_value=archived["expires"] * 1000000):
            self.assertEqual(chat("archive")["archive"], [])
        with history._database(adapter, False) as db:
            self.assertFalse(db.execute("SELECT 1 FROM api_chat_files WHERE chat=?", (archived["id"],)).fetchone())
            self.assertFalse(db.execute("SELECT 1 FROM api_chats WHERE id=?", (archived["id"],)).fetchone())
        self.assertEqual(chat("read", id=active["id"])["current"], active)

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_chat_files_are_local_scoped_and_bound_to_the_submitted_turn(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        from console_api_cost import estimate_nano, IMAGE_MODEL
        adapter = WorkflowModels(self.directory)
        with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-5.4"}]}) as api:
            setup = {"key": TOKEN, "revision": ""}
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", {**setup, "model": "gpt-5.4", "limit": 4096, "effort": ""})

            def call(action, **args):
                return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args})

            def change(action, **args):
                return call(action, id=chat["id"], version=chat["version"], **args)

            chat = call("open", id="")["current"]
            content = base64.b64encode("私有文本".encode()).decode()
            for name in ("../bad.txt", "bad.exe", "fake.pdf", "fake.png", "bad.xlsx", "bad:stream.md"):
                self.error("chat_file_type", lambda: change("attach", name=name, data=content))
            added = change("attach", name="报告.md", data=content)
            chat, first = added["current"], added["files"][0]
            self.assertEqual(call("file", id=chat["id"], file=first["id"])["data"], content)
            other = call("new")["current"]
            self.error("chat_changed", lambda: call("file", id=other["id"], file=first["id"]))
            self.error("chat_reference", lambda: change("send", kind="image", prompt="edit"))
            chat = change("detach", file=first["id"])["current"]
            self.error("chat_changed", lambda: call("file", id=chat["id"], file=first["id"]))
            for number in range(8):
                added = change("attach", name=f"note{number}.txt", data=content)
                chat = added["current"]
            self.error("chat_file_limit", lambda: change("attach", name="extra.md", data=content))
            self.assertEqual(api.call_count, 1)
            api.return_value = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "done"}]}]}
            chat = change("send", kind="send", prompt="summarize")["current"]
            parts = json.loads(api.call_args.args[3])["input"][0]["content"]
            self.assertEqual(len(parts), 9)
            self.assertEqual(parts[1]["file_data"], "data:text/plain;base64," + content)
            view = call("read", id=chat["id"])
            self.assertEqual(view["files"], [])
            self.assertEqual(len(view["turns"][0]["files"]), 8)
            self.error("chat_changed", lambda: change("detach", file=added["files"][0]["id"]))
            for index in range(21):
                chat = change("send", kind="send", prompt="summarize")["current"]
            context = json.loads(api.call_args.args[3])["input"]
            self.assertEqual(len(context), 41)
            self.assertTrue(all(isinstance(turn["content"], str) for turn in context))
            recent = call("read", id=chat["id"])
            self.assertTrue(recent["older"])
            earlier = call("older", id=chat["id"], before=recent["turns"][0]["seq"])
            self.assertEqual(len(earlier["turns"]), 2)
            self.assertFalse(earlier["older"])
            self.assertNotIn("私有文本".encode(), (self.directory / "workflow.sqlite3").read_bytes())
            self.assertEqual(estimate_nano({"usage": {"input_tokens": 101, "output_tokens": 500,
                "input_tokens_details": {"text_tokens": 1, "image_tokens": 100}}}, IMAGE_MODEL), 15805000)

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_desktop_generation_sends_one_prompt_and_accounts_for_images(self):
        from unittest.mock import patch
        from PIL import Image
        from console_ai import desktop_ai
        from console_api_cost import IMAGE_MODEL
        adapter = WorkflowModels(self.directory)
        with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-test"}]}):
            desktop_ai(adapter, "catalog", {"key": TOKEN, "revision": ""})
            state = desktop_ai(adapter, "save", {"key": TOKEN, "revision": "", "model": "gpt-test",
                                                "effort": "high", "limit": 1024})
        def generate(**fields):
            return desktop_ai(adapter, "image", {"revision": state["revision"], "prompt": "测试风景", **fields})
        buf = io.BytesIO()
        Image.new("RGB", (600, 600)).save(buf, "PNG", compress_level=0)
        png = base64.b64encode(buf.getvalue()).decode()
        usage = {"input_tokens": 10, "output_tokens": 200, "total_tokens": 210,
                 "input_tokens_details": {"text_tokens": 10, "image_tokens": 0}}
        with patch("urllib.request.build_opener") as build:
            send = build.return_value.open
            self.error("invalid_input", lambda: generate(model="other"))
            self.error("invalid_input", lambda: generate(messages=[]))
            self.error("invalid_input", lambda: generate(prompt=" "))
            self.error("ai_changed", lambda: generate(revision="stale"))
            send.assert_not_called()
            payload = json.dumps({"data": [{"b64_json": png}], "usage": usage}).encode()
            send.return_value = io.BytesIO(payload)
            result = generate()
            self.assertEqual(result["png"], png)
            self.assertNotIn(TOKEN, json.dumps(result))
            self.assertEqual(result["estimatedNano"], 6050000)
            request = send.call_args.args[0]
            self.assertEqual(request.full_url, "https://api.openai.com/v1/images/generations")
            self.assertEqual(json.loads(request.data), {"prompt": "测试风景", "model": IMAGE_MODEL,
                                                      "n": 1, "output_format": "png", "quality": "medium"})
            self.assertEqual(send.call_count, 1)
            send.return_value = io.BytesIO(payload)
            self.error("provider_response_too_large", lambda: adapter._request(
                {"endpoint": "https://api.openai.com/v1"}, TOKEN, "responses", b"{}", desktop_ai=True))
            for bad in ({"url": "https://example.invalid"}, {"b64_json": "not base64"},
                        {"b64_json": base64.b64encode(b"<svg/>").decode()}):
                send.return_value = io.BytesIO(json.dumps({"data": [bad]}).encode())
                self.error("ai_image_invalid", generate)
            send.side_effect = TimeoutError()
            self.error("ai_read_timeout", generate)
            self.assertEqual(send.call_count, 6)
        meter = desktop_ai(adapter, "balance", {})
        self.assertEqual((meter["spentNano"], meter["unpriced"], meter["requests"]), (6050000, 4, 5))
        self.assertEqual(desktop_ai(adapter, "status", {}), state)
        self.assertNotIn(png, (self.directory / "desktop-ai.json").read_text())

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_live_dictation_is_transcription_only_and_keeps_credentials_local(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        from console_ai_voice import LIVE_TRANSCRIBE
        adapter = WorkflowModels(self.directory)
        with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-6.3-astra"}]}):
            setup = {"key": TOKEN, "revision": ""}
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", {**setup, "model": "gpt-6.3-astra", "effort": "max", "limit": 8192})
        body = {"revision": state["revision"], "sdp": "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n"}
        def begin(payload=body, **kwargs):
            return desktop_ai(adapter, "dictate-live", payload, **kwargs)
        key = "ek_fixture_not_for_browsers"
        config = {"type": "transcription", "audio": {"input": {"transcription": {"model": LIVE_TRANSCRIBE}}}}
        secret = {"value": key, "expires_at": 4102444800, "session": config}
        with patch("urllib.request.build_opener") as build:
            opened = build.return_value.open
            self.error("invalid_input", lambda: begin({**body, "sdp": body["sdp"] + "m=video 9\r\n"}))
            self.error("invalid_input", lambda: begin(phone_scope=bytes(32)))
            self.error("invalid_input", lambda: begin({**body, "voice": "marin"}))
            opened.assert_not_called()
            opened.side_effect = [io.BytesIO(json.dumps(secret).encode()), io.BytesIO(b"v=0\r\nm=audio 9\r\n")]
            self.assertEqual(begin(), {"sdp": "v=0\r\nm=audio 9\r\n"})
            credential, connect = [c.args[0] for c in opened.call_args_list]
            self.assertEqual(credential.full_url, "https://api.openai.com/v1/realtime/client_secrets")
            session = json.loads(credential.data)["session"]
            self.assertEqual(session["type"], "transcription")
            self.assertNotIn("tools", session)
            self.assertEqual(session["audio"]["input"]["transcription"]["model"], LIVE_TRANSCRIBE)
            self.assertIsNone(session["audio"]["input"]["turn_detection"])
            self.assertEqual(connect.full_url, "https://api.openai.com/v1/realtime/calls")
            self.assertEqual(connect.data, body["sdp"].encode())
            self.assertEqual(connect.get_header("Content-type"), "application/sdp")
            self.assertEqual(connect.get_header("Authorization"), "Bearer " + key)
            for invalid in ({"expires_at": 0}, {"session": {"type": "realtime"}}, {"value": TOKEN}):
                opened.side_effect = [io.BytesIO(json.dumps({**secret, **invalid}).encode())]
                self.error("invalid_provider_response", begin)
            opened.side_effect = [io.BytesIO(json.dumps(secret).encode()), io.BytesIO(("v=0\r\n" + key).encode())]
            self.error("invalid_provider_response", begin)
            settings = (self.directory / "desktop-ai.json").read_text()
            self.assertNotIn(key, settings)
            self.assertNotIn("UDP/TLS", settings)

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_voice_session_and_conversation_are_private(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        from console_ai_voice import REALTIME, TRANSCRIBE
        from PIL import Image
        adapter = WorkflowModels(self.directory)
        with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-6.3-astra"}]}):
            setup = {"key": TOKEN, "revision": ""}
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", {**setup, "model": "gpt-6.3-astra", "effort": "max", "limit": 8192})

        def call(action, row=None, **kwargs):
            if row:
                kwargs.update(id=row["id"], version=row["version"])
            return desktop_ai(adapter, action, {"revision": state["revision"], **kwargs})

        offer = {"sdp": "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n", "voice": "marin",
                 "language": "zh", "images": True}
        with patch("urllib.request.build_opener") as build:
            opened = build.return_value.open
            self.error("invalid_input", lambda: call("voice-call", **{**offer, "voice": "invented"}))
            self.error("invalid_input", lambda: call("voice-call", **{**offer, "sdp": offer["sdp"] + "m=video 9\r\n"}))
            self.error("voice_format", lambda: call("dictate", mime="audio/webm", audio="bad"))
            opened.assert_not_called()
            opened.return_value = io.BytesIO(b"v=0\r\nm=audio 9\r\n")
            answer = call("voice-call", **offer)
            self.assertNotIn(TOKEN, str(answer))
            req = opened.call_args.args[0]
            self.assertEqual(req.full_url, "https://api.openai.com/v1/realtime/calls")
            self.assertNotIn(TOKEN.encode(), req.data)
            for value in (REALTIME, "semantic_vad", "lookup_repository", "generate_image", TRANSCRIBE):
                self.assertIn(value.encode(), req.data)
            opened.return_value = io.BytesIO(b'{"text":"Speech test."}')
            audio = base64.b64encode(b"RIFF" + b"x"*100).decode()
            self.assertEqual(call("dictate", mime="audio/wav", audio=audio), {"text": "Speech test."})
            self.assertTrue(opened.call_args.args[0].full_url.endswith("/audio/transcriptions"))

        row = call("chat-new")["current"]
        row = call("chat-draft", row, draft="keep this unsent draft")
        args = {"prompt": "private voice prompt", "answer": "private voice answer", "interrupted": False}
        saved = call("chat-voice-turn", row, **args)
        self.error("chat_changed", lambda: call("chat-voice-turn", row, **args))
        buf = io.BytesIO()
        Image.new("RGB", (32, 32)).save(buf, "PNG")
        with patch.object(adapter, "_request", return_value={"data": [{"b64_json": base64.b64encode(buf.getvalue()).decode()}]}) as send:
            saved = call("chat-voice-image", saved, prompt="paint a lake", description="one lake")["current"]
            self.assertEqual(json.loads(send.call_args.args[3])["prompt"], "one lake")
            with patch("console_ai_repositories.lookup", return_value={"localRepo": True, "recorded": True,
                       "text": "private branch", "usage": {}}):
                saved = call("chat-send", saved, kind="voice-repo", prompt="check local repository")["current"]
            self.assertEqual(send.call_count, 1)
        view = call("chat-read", id=saved["id"])
        self.assertEqual(view["draft"], "keep this unsent draft")
        self.assertEqual(len(view["turns"]), 3)
        self.assertEqual(view["turns"][0]["reply"]["text"], args["answer"])
        self.assertEqual(view["turns"][1]["prompt"], "paint a lake")
        self.assertTrue(view["turns"][1]["image"])
        self.assertTrue(view["turns"][2]["reply"]["localRepo"])
        self.assertNotIn(args["prompt"].encode(), (self.directory / "workflow.sqlite3").read_bytes())
        self.assertFalse(call("chat-new")["turns"])

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_model_output_limits_long_text_and_partial_reply(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        adapter = WorkflowModels(self.directory)
        model = "gpt-6.3-astra-2026-12-01"
        models = [model, "gpt-4.1", "gpt-4o", "gpt-unknown", "o3"]
        setup = {"key": TOKEN, "revision": ""}
        with patch.object(adapter, "_request", return_value={"data": [{"id": m} for m in models]}):
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", {**setup, "model": model, "effort": "max", "limit": 128000})
        self.assertEqual(state["outputLimits"]["gpt-6.3-astra"][-3:], (32768, 65536, 128000))
        self.assertEqual(state["outputLimits"]["o3"][-1], 100000)
        row = desktop_ai(adapter, "chat-new", {"revision": state["revision"]})["current"]

        def change(action, **fields):
            return desktop_ai(adapter, "chat-" + action, dict(revision=state["revision"], id=row["id"],
                                                               version=row["version"], **fields))
        for name, limit in ((model, 131072), (model, 128000.0), ("gpt-4.1", 65536), ("gpt-4o", 32768),
                            ("gpt-unknown", 128000), ("o3", 128000)):
            self.error("ai_parameters", lambda: change("model", model=name, limit=limit, effort=""))
        row = change("model", model="gpt-4.1", limit=32768, effort="")
        row = change("model", model=model, limit=128000, effort="max")
        long_text = "Opening " + "续" * 360000 + " ending"
        result = {"status": "incomplete", "incomplete_details": {"reason": "max_output_tokens"},
                  "output": [{"type": "message", "content": [{"type": "output_text", "text": long_text}]}],
                  "usage": {"input_tokens": 4, "output_tokens": 128000}}
        with patch("urllib.request.build_opener") as build:
            send = build.return_value.open
            send.return_value = io.BytesIO(json.dumps(result, ensure_ascii=False).encode())
            row = change("send", kind="send", prompt="write a long document")["current"]
            self.assertEqual(send.call_count, 1)
            self.assertEqual(json.loads(send.call_args.args[0].data)["max_output_tokens"], 128000)
            self.assertGreater(send.call_args.kwargs["timeout"], 240)
            reply = desktop_ai(adapter, "chat-read", {"revision": state["revision"], "id": row["id"]})["turns"][-1]["reply"]
            self.assertEqual(reply["text"], long_text)
            self.assertTrue(reply["outputCapped"])
            send.return_value = io.BytesIO(json.dumps({**result, "output": []}).encode())
            self.error("ai_output_cap", lambda: change("send", kind="send", prompt="continue"))
            previous = json.loads(send.call_args.args[0].data)["input"][1]["content"]
            self.assertTrue(previous.startswith("Opening ") and previous.endswith(" ending"))
            self.assertIn("Middle omitted", previous)
            self.assertLessEqual(len(previous.encode()), 128 * 1024)
            self.assertEqual(send.call_count, 2)

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_chat_image_tool_with_multiple_images_and_no_text(self):
        from unittest.mock import patch
        from PIL import Image
        from console_ai import desktop_ai
        from console_api_cost import IMAGE_MODEL, estimate_nano
        adapter = WorkflowModels(self.directory)
        with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-6.3-astra"}]}):
            setup = {"key": TOKEN, "revision": ""}
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", {**setup, "model": "gpt-6.3-astra", "limit": 8192, "effort": "xhigh"})
        def chat(action, **args):
            return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args})
        row = chat("new")["current"]
        self.assertTrue(row["imageTool"])
        def change(action, **args):
            return chat(action, id=row["id"], version=row["version"], **args)
        inputs = []
        for color in ("red", "blue", "green"):
            buf = io.BytesIO()
            Image.new("RGB", (600, 600), color).save(buf, "PNG", compress_level=0)
            inputs.append(base64.b64encode(buf.getvalue()).decode())
            row = change("attach", name=color+".png", data=inputs[-1])["current"]
        data = {"status": "completed", "model": row["model"], "usage": {"input_tokens": 100, "output_tokens": 20},
                "tool_usage": {"image_gen": {"input_tokens": 30, "output_tokens": 10, "total_tokens": 40,
                                              "input_tokens_details": {"text_tokens": 10, "image_tokens": 20}}},
                "output": [{"type": "image_generation_call", "result": inputs[0], "status": "completed"},
                           {"type": "message", "content": [{"type": "output_text", "text": ""}]}]}
        self.assertIsNone(estimate_nano({**data, "tool_usage": {}}, row["model"]))
        with patch("urllib.request.build_opener") as build:
            send = build.return_value.open
            send.return_value = io.BytesIO(json.dumps(data).encode())
            row = change("send", kind="auto", prompt="现在画出来")["current"]
            self.assertEqual(send.call_count, 1)
            self.assertGreaterEqual(send.call_args.kwargs["timeout"], 900)
            self.assertEqual(send.call_args.args[0].get_header("Accept"), "text/event-stream")
            req = json.loads(send.call_args.args[0].data)
            self.assertTrue(req["stream"])
            self.assertEqual(req["reasoning"], {"effort": "xhigh"})
            self.assertEqual(req["max_tool_calls"], 1)
            self.assertFalse(req["store"])
            self.assertEqual(req["tools"][0]["model"], IMAGE_MODEL)
            self.assertEqual([p["image_url"].split(",")[1] for p in req["input"][-1]["content"][1:]], inputs)
            self.assertEqual(row["spentNano"], 2110000)
            turn = chat("read", id=row["id"])["turns"][-1]
            self.assertEqual(turn["reply"]["imageModel"], IMAGE_MODEL)
            self.assertEqual(len(turn["files"]), 3)
            self.assertEqual(chat("png", id=row["id"], seq=turn["seq"])["png"], inputs[0])
            row = change("model", model="gpt-6.3-astra", effort="max", limit=16384)
            self.error("ai_parameters", lambda: change("model", model="gpt-6.3-astra", effort="unknown", limit=16384))
            send.side_effect = TimeoutError()
            self.error("ai_read_timeout", lambda: change("send", kind="auto", prompt="只改右边的边缘"))
            self.assertEqual(send.call_count, 2)
            failed = chat("read", id=row["id"])
            row = failed["current"]
            self.assertEqual(row["error"], "ai_read_timeout")
            self.assertEqual(failed["draft"], "只改右边的边缘")
            self.assertFalse(row["busy"])
            self.assertEqual(len(failed["turns"]), 1)
            send.side_effect = None
            terminal = json.dumps({"type":"response.completed","response":data}).encode()
            send.return_value = io.BytesIO(b': heartbeat\r\n\r\ndata: {"type":"response.in_progress"}\r\n\r\n'
                                           b'event: response.completed\r\ndata: ' + terminal + b'\r\n\r\n')
            send.return_value.headers = {"Content-Type":"text/event-stream"}
            row = change("send", kind="auto", prompt="只改右边的边缘")["current"]
            self.assertEqual(send.call_args.kwargs["timeout"], 900)
            self.assertFalse(row["error"])
            self.assertEqual(len(chat("read", id=row["id"])["turns"]), 2)
            follow = json.loads(send.call_args.args[0].data)
            self.assertEqual(follow["reasoning"], {"effort": "max"})
            self.assertEqual(follow["max_output_tokens"], 16384)
            self.assertEqual(follow["input"][0]["content"][0]["text"], "现在画出来")
            self.assertEqual(follow["input"][2]["content"][-1]["text"], "只改右边的边缘")
            self.assertEqual(follow["input"][2]["content"][1]["image_url"], "data:image/png;base64," + inputs[0])
            for encoded in inputs:
                self.assertEqual(send.call_args.args[0].data.count(encoded.encode()), 1)
            # Full current uploads take precedence. The earlier image requests
            # and their captions still survive even if no picture fits.
            for i in range(8):
                row = change("attach", name=f"fresh-{i}.png", data=inputs[2])["current"]
            send.return_value = io.BytesIO(json.dumps({"output": [{"type": "image_generation_call",
                                                                   "result": "not-png"}]}).encode())
            self.error("ai_image_invalid", lambda: change("send", kind="auto", prompt="invalid"))
            self.assertEqual(send.call_count, 4)  # Includes the explicit timeout test.
            limited = json.loads(send.call_args.args[0].data)["input"]
            self.assertEqual([m["content"] for m in limited[:4:2]], ["现在画出来", "只改右边的边缘"])
            self.assertIn("omitted", limited[3]["content"])
            self.assertEqual([p["image_url"].split(",")[1] for p in limited[-1]["content"][1:]], [inputs[2]]*8)

    def _batch_fixture(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        from PIL import Image
        adapter = WorkflowModels(self.directory)
        setup = {"key": TOKEN, "revision": ""}
        with patch.object(adapter, "_request", return_value={"data": [{"id": "gpt-6.3-astra"}, {"id": "unknown"}]}):
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", {**setup, "model": "gpt-6.3-astra", "limit": 8192, "effort": "max"})

        def chat(action, row=None, *, phone=None, **args):
            if row:
                args.update(id=row["id"], version=row["version"])
            return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args}, phone_scope=phone)

        def image(color):
            buf = io.BytesIO()
            Image.new("RGB", (32, 32), color).save(buf, "PNG")
            return {"usage": {"input_tokens": 100, "output_tokens": 20},
                    "tool_usage": {"image_gen": {"input_tokens": 30, "output_tokens": 10, "total_tokens": 40,
                                                  "input_tokens_details": {"text_tokens": 10, "image_tokens": 20}}},
                    "output": [{"type": "image_generation_call", "status": "completed",
                                "result": base64.b64encode(buf.getvalue()).decode()}]}
        return adapter, chat, [image(c) for c in ("red", "green", "blue", "orange")]

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_batch_persists_each_picture_and_reuses_only_original_context(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        adapter, chat, images = self._batch_fixture()
        ref = images[-1]["output"][0]["result"]
        row = chat("attach", chat("new")["current"], name="reference.png", data=ref)["current"]
        cid, base = row["id"], row["version"]
        prompt = "用参考图画三张独立的图，依次为红、绿、蓝。"
        calls = []
        def provider(profile, key, route, data, *, control, **kwargs):
            index = len(calls) + 1
            self.assertEqual(route, "responses")
            req = json.loads(data)
            self.assertEqual(req["max_tool_calls"], 1)
            self.assertEqual(req["tool_choice"], {"type": "image_generation"})
            self.assertIn(f"image {index} of 3", req["instructions"])
            self.assertEqual(req["input"][-1]["content"][1]["image_url"], "data:image/png;base64," + ref)
            if calls:
                self.assertEqual(req["input"], calls[0][0]["input"])
                self.assertIs(control, calls[0][1])
            calls.append((req, control))
            progress = {"total": 3, "done": index - 1}
            self.assertEqual(chat("progress", id=cid), {"activeBase": base, "batch": progress})
            view = chat("open", id=cid)
            self.assertEqual(view["current"]["batch"], progress)
            self.assertEqual(view["current"]["version"], base + 1)
            self.assertEqual(len(view["turns"]), index - 1)
            self.assertEqual(view["outgoing"], prompt if index == 1 else "")
            self.assertEqual(view["current"]["spentNano"], 2110000 * (index - 1))
            if index == 2:
                self.error("chat_changed", lambda: chat("batch", view["current"], kind="auto", prompt=prompt, count=2))
                chat("new")
            return images[index - 1]
        with patch.object(adapter, "_request", side_effect=provider), patch("console_ai_repositories.lookup") as lookup:
            saved = chat("batch", row, kind="auto", prompt=prompt, count=3)["current"]
            lookup.assert_not_called()
        self.assertEqual(len(calls), 3)
        self.assertEqual(saved["version"], base + 2)
        self.assertEqual(saved["spentNano"], 3 * 2110000)
        self.assertEqual(desktop_ai(adapter, "balance", {})["requests"], 3)
        self.assertEqual(chat("progress", id=cid), {"activeBase": None})
        view = chat("read", id=cid)
        self.assertEqual(len(view["turns"]), 3)
        self.assertEqual(view["draft"], "")
        for i, turn in enumerate(view["turns"]):
            self.assertEqual(turn["base"], base)
            self.assertEqual(turn["prompt"], prompt)
            self.assertEqual(turn["reply"]["batch"], {"index": i + 1, "total": 3})
            self.assertEqual(len(turn["files"]), int(i == 0))
            self.assertEqual(chat("png", id=cid, seq=turn["seq"])["png"], images[i]["output"][0]["result"])
        text = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "ok"}]}]}
        with patch.object(adapter, "_request", return_value=text) as send:
            chat("send", saved, kind="auto", prompt="Use image 2")
            request = json.loads(send.call_args.args[3])
            self.assertNotIn("tool_choice", request)
            self.assertEqual(str(request["input"]).count(prompt), 1)
            self.assertIn("Image 2 of 3", str(request["input"]))

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_batch_limits_no_automatic_retry_and_notion_lookup_once(self):
        from unittest.mock import patch
        adapter, chat, images = self._batch_fixture()
        row = chat("new")["current"]
        with patch.object(adapter, "_request") as send:
            for count in (True, 1, 7, 2.0, "2", None):
                self.error("invalid_input", lambda: chat("batch", row, kind="auto", count=count, prompt="test"))
            for kind in ("send", "web", "voice-image", "voice-repo", "image"):
                self.error("invalid_input", lambda: chat("batch", row, kind=kind, count=3, prompt="test"))
            self.error("invalid_input", lambda: chat("batch", row, kind="auto", count=3, phone=b"x"*32, prompt="test"))
            wrong = chat("model", chat("new")["current"], model="unknown", effort="", limit=4096)
            self.error("ai_tool_unsupported", lambda: chat("batch", wrong, kind="notion", count=3, prompt="test"))
            self.assertEqual(chat("read", id=wrong["id"])["current"], wrong)
            send.assert_not_called()
        sources = [{"title": "Test", "id": "fixture", "excerpt": "reference-only"}]
        with patch("console_ai_notion.lookup", return_value=sources) as lookup, patch.object(adapter, "_request",
                side_effect=[images[0], WorkflowModelError("ai_read_timeout", "timeout", 502)]) as send:
            self.error("ai_read_timeout", lambda: chat("batch", row, kind="notion-project", count=6, prompt="3 ideas"))
            lookup.assert_called_once()
            self.assertEqual(send.call_count, 2)
            for call in send.call_args_list:
                self.assertEqual(call.args[3].count(b"reference-only"), 1)
        view = chat("read", id=row["id"])
        self.assertEqual(len(view["turns"]), 1)
        self.assertTrue(view["turns"][0]["image"])
        self.assertEqual((view["draft"], view["outgoing"]), ("", ""))
        self.assertEqual(view["current"]["error"], "ai_read_timeout")
        self.assertEqual(view["current"]["unpriced"], 1)
        self.assertFalse(view["current"]["busy"])
        text = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "Clarify?"}]}]}
        with patch.object(adapter, "_request", return_value=text) as send:
            current = chat("batch", view["current"], kind="auto", count=3, prompt="please draw")["current"]
            self.assertEqual(current["error"], "ai_batch_no_image")
            self.assertEqual(chat("read", id=row["id"])["turns"][-1]["reply"]["text"], "Clarify?")
            send.assert_called_once()

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_stopping_batch_keeps_images_and_new_draft_without_late_writes(self):
        from unittest.mock import patch
        from concurrent.futures import ThreadPoolExecutor
        adapter, chat, images = self._batch_fixture()
        row = chat("new")["current"]
        start, resume = threading.Event(), threading.Event()
        def provider(*args, control, **kwargs):
            if not control.batch["done"]:
                return images[0]
            start.set()
            self.assertTrue(resume.wait(10))
            self.assertTrue(control.cancelled.is_set())
            return images[1]
        with patch.object(adapter, "_request", side_effect=provider) as send, ThreadPoolExecutor(1) as pool:
            task = pool.submit(chat, "batch", row, kind="auto", prompt="four", count=4)
            try:
                self.assertTrue(start.wait(5))
                cid = row["id"]
                current = chat("read", id=cid)["current"]
                draft = chat("draft", current, draft="Keep this next draft")
                self.error("chat_changed", lambda: chat("stop", id=cid, base=draft["version"]))
                self.assertEqual(chat("progress", id=cid)["batch"], {"total": 4, "done": 1})
                chat("stop", id=cid, base=row["version"])
            finally:
                resume.set()
            self.assertTrue(task.result(5)["stopped"])
            self.assertEqual(send.call_count, 2)
        view = chat("read", id=cid)
        self.assertEqual(view["draft"], "Keep this next draft")
        self.assertEqual([turn["image"] for turn in view["turns"]], [True, False])
        self.assertTrue(view["turns"][1]["reply"]["stopped"])
        self.assertEqual(view["turns"][1]["reply"]["batch"], {"index": 2, "total": 4})
        self.assertEqual(view["current"]["spentNano"], 2110000 * 2)
        self.assertFalse(view["current"]["busy"])

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_web_search_is_explicit_isolated_and_cited(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        from console_api_cost import estimate_nano
        adapter = WorkflowModels(self.directory)
        model = "gpt-6.3-astra"
        with patch.object(adapter, "_request", return_value={"data": [{"id": model}]}) as send:
            setup = {"key": TOKEN, "revision": ""}
            desktop_ai(adapter, "catalog", setup)
            state = desktop_ai(adapter, "save", {**setup, "model": model, "limit": 4096, "effort": ""})
            def chat(action, **args):
                return desktop_ai(adapter, "chat-" + action, {"revision": state["revision"], **args})
            def change(action, **args):
                return chat(action, id=row["id"], version=row["version"], **args)
            row = chat("new")["current"]
            row = change("attach", name="private.txt", data=base64.b64encode(b"not for search").decode())["current"]
            send.reset_mock()
            self.error("ai_web_files", lambda: change("send", kind="web", prompt="web"))
            send.assert_not_called()
            message = {"type": "output_text", "text": "private answer"}
            send.return_value = {"output": [{"type": "message", "content": [message]}]}
            row = change("send", kind="send", prompt="private prompt")["current"]
            self.assertNotIn("tools", json.loads(send.call_args.args[3]))
            urls = ["https://github.com/owner/repo", "javascript:bad", "https://user@invalid.test",
                    "https://invalid.test/" + TOKEN, "file:///c:/hidden", "data:text/html,unsafe"]
            notes = [{"type": "url_citation", "url": url, "title": TOKEN, "start_index": 0, "end_index": 3}
                     for url in urls]
            web = {"output": [{"type": "web_search_call", "status": "completed"},
                              {"type": "message", "content": [{"type": "output_text", "text": "Head"},
                               {"type": "output_text", "text": "Web", "annotations": notes}]}],
                   "usage": {"input_tokens": 100, "output_tokens": 50},
                   "tool_usage": {"web_search": {"num_requests": 2}}}
            send.return_value = web
            row = change("send", kind="web", prompt="public info")["current"]
            req = json.loads(send.call_args.args[3])
            self.assertEqual(req["input"], [{"role": "user", "content": "public info"}])
            self.assertEqual(req["tools"], [{"type": "web_search"}])
            self.assertEqual(req["max_tool_calls"], 3)
            self.assertEqual(row["spentNano"], 22800000)
            self.assertIsNone(estimate_nano({**web, "tool_usage": {}}, model))
            reply = chat("read", id=row["id"])["turns"][-1]["reply"]
            self.assertTrue(reply["searched"])
            self.assertEqual(reply["citations"], [{"start": 5, "end": 8, "url": urls[0], "title": ""}])
            web["output"][0]["status"] = "failed"
            self.error("ai_web_incomplete", lambda: change("send", kind="web", prompt="retain"))
            self.assertEqual(chat("read", id=row["id"])["draft"], "retain")
            self.assertEqual(send.call_count, 3)

    def test_local_repository_lookup_is_scoped_and_read_only(self):
        from unittest.mock import Mock
        import console_ai_repositories as repos
        root = Path(self.directory).resolve() / "RandomRealm2"
        root.mkdir()
        row = {"path": str(root), "id": "test", "repositoryUrl": "https://github.com/previous/Random-Realm"}
        git = Mock(side_effect=lambda directory, *args: {
            "rev-parse": str(directory) if args[1] == "--show-toplevel" else "a" * 40,
            "symbolic-ref": "main", "remote": "git@github.com:current/Random-Realm.git",
            "log": "a" * 40 + "\0" + "1.2.3"}[args[0]])
        catalog = Mock(return_value=[row])
        self.assertIsNone(repos.lookup(catalog, "Make an image of a castle", git=git))
        catalog.assert_not_called()
        result = repos.lookup(catalog, "你能看到我的RR仓库吗", git=git)
        self.assertEqual(result["repoUrl"], "https://github.com/current/Random-Realm")
        self.assertIn("main", result["text"])
        self.assertIn("1.2.3", result["text"])
        self.assertNotIn(str(root), result["text"])
        self.assertNotIn("previous", result["text"])
        self.assertIn("main", repos.lookup(catalog, "Which branch?", result["repoId"], git=git)["text"])
        self.assertIn("Local HEAD", repos.lookup(catalog, "Latest commit?", result["repoId"], git=git)["text"])
        git.reset_mock()
        catalog.return_value = [{**row, "enabled": False}]
        self.assertNotIn("Random-Realm", repos.lookup(catalog, "Can you see my RR repo?", git=git)["text"])
        catalog.return_value = [row, {**row, "id": "second", "path": str(root.parent / "RapidRiver")}]
        self.assertIn("Multiple matches", repos.lookup(catalog, "Can you see my RR repo?", git=git)["text"])
        git.assert_not_called()
        catalog.return_value = [row]
        git.side_effect = [str(root), "a" * 40, "https://user:secret@github.com/owner/example", "main", "private subject"]
        result = repos.lookup(catalog, "Can you see my RR repo?", git=git)
        self.assertEqual(result["repoUrl"], "")
        self.assertNotIn("secret", str(result))
        self.assertNotIn("private subject", str(result))

    def test_project_version_sources_and_scope(self):
        from unittest.mock import patch
        import console_ai_repositories as repos
        from console_app_session import AppSessionError
        root = Path(self.directory).resolve() / "RandomRealm2"
        root.mkdir()
        row = {"path": str(root), "id": "rr", "repositoryUrl": "https://github.com/demo/Random-Realm"}
        def git(directory, *args):
            return {"rev-parse": str(directory) if args[1] == "--show-toplevel" else "a" * 40,
                    "symbolic-ref": "daily", "remote": "git@github.com:demo/RandomRealm2.git",
                    "log": "a" * 40 + "\0" + "2.1.20"}[args[0]]
        def ask(prompt, previous="", **kwargs):
            return repos.lookup(lambda: [row], prompt, previous, git=git, github_executable="fixture", **kwargs)
        with patch.object(repos, "read_versions", return_value={
                "branch": "daily", "commits": [("2.2.0", "b" * 40)], "releases": [], "tags": ["v2.2.01"]}) as read:
            result = ask("你还知道我要说什么吧？你能看到我的 Random Realm 项目吗？\n我刚最近推出一个 2.2.0，不知道你能看到吗？")
            read.assert_called_once_with("fixture", "demo/RandomRealm2")
            self.assertEqual(result["repoCommit"], "b" * 40)
            self.assertIn("未找到匹配的版本标签", result["text"])
            self.assertIn("2.1.20", result["text"])
            self.assertIn("repoCommit", ask("那2.2.0呢？", previous_game=True))
            self.assertIn("repoCommit", ask("那最新版本呢？", "rr"))
            self.assertIn("repoCommit", ask("它目前的版本是多少？", previous_game=True))
            self.assertIn("repoCommit", ask("What about v2.2.0?", "rr"))
            self.assertIn("repoCommit", ask("RR 最新版本"))
            self.assertIn("No matching version commit", ask("Has RR 2.2.1 been released?")["text"])
            self.assertIn("repoCommit", ask("RR 2.2.0"))
            read.reset_mock()
            self.assertIsNone(ask("What about DifferentApp 2.2.0?", "rr"))
            self.assertIsNone(ask("那微信 8.0.5 呢？", "rr"))
            self.assertIsNone(ask("微信现在的版本是多少？", previous_game=True))
            self.assertIsNone(ask("帮我画一张 RR 2.2.0 海报"))
            self.assertIn("2.1.20", ask("RR 本地版本")["text"])
            self.assertNotIn("github", ask("不要查 GitHub，RR 版本？"))
            for query in ("不联网看看 RR 2.2.0", "禁止联网，RR 的版本？", "RR version offline", "RR 2.2.0, no network"):
                self.assertNotIn("github", ask(query))
            self.assertNotIn("github", ask("RR 版本？", local_only=True))
            self.assertNotIn("github", ask("other/RandomRealm2 版本？"))
            row["repositoryUrl"] = "https://github.com/other/Random-Realm"
            self.assertIn("地址与登记不符", ask("RR 版本")["text"])
            read.assert_not_called()
            row["repositoryUrl"] = "https://github.com/demo/RandomRealm2"
            read.side_effect = AppSessionError("connector_missing", TOKEN)
            offline = ask("RR version?")
            self.assertIn("Latest local version commit", offline["text"])
            self.assertNotIn(TOKEN, str(offline))

    def test_version_reader_filters_untrusted_metadata(self):
        from unittest.mock import patch
        import console_ai_github as github
        name = "demo/RandomRealm2"
        with patch.object(github, "Reader") as session:
            read = session.return_value.__enter__.return_value.read
            read.side_effect = [
                {"repository_full_name": name, "default_branch": "release/next"},
                {"content": json.dumps([{"sha": "b"*40, "commit": {"message": "2.2.0\n" + TOKEN}},
                                        {"sha": "a"*40, "commit": {"message": "Discuss 2.3.0"}}])},
                {"content": json.dumps([{"tag_name": "v2.2.0", "draft": False, "prerelease": False,
                                         "published_at": "2026-12-23", "body": TOKEN}, {"draft": True}])},
                {"content": json.dumps([{"ref": "refs/tags/2.2.0"}, {"ref": "refs/tags/" + TOKEN}])}]
            data = github.read_versions("fixture", name)
            self.assertEqual(data, {"branch": "release/next", "commits": [("2.2.0", "b"*40)],
                                    "tags": ["2.2.0"], "releases": ["v2.2.0"]})
            self.assertIn("sha=release%2Fnext", read.call_args_list[1].kwargs["url"])
            read.side_effect = [{"repository_full_name": name, "default_branch": "daily"},
                                {"content": "[]"}, ValueError(), {"content": "[]"}]
            self.assertNotIn("releases", github.read_versions("fixture", name))

    def test_console_github_lookup_scope_and_followups(self):
        from unittest.mock import patch
        import console_ai_repositories as repos
        from console_app_session import AppSessionError
        root = Path(self.directory).resolve() / "ControlConsole"
        root.mkdir()
        name = "demo/CodexControlConsole"
        row = {"id": "console", "path": str(root), "repositoryUrl": "https://github.com/" + name}
        def git(directory, *args):
            return {"rev-parse": str(directory) if args[1] == "--show-toplevel" else "b" * 40,
                    "remote": "git@github.com:" + name + ".git", "symbolic-ref": "dev",
                    "log": "b" * 40 + "\x001.0.0"}[args[0]]
        def ask(prompt, previous="", **kwargs):
            return repos.lookup(lambda: [row], prompt, previous, git=git, github_executable="fixture",
                                running="1.2.27", **kwargs)
        question = "我有一个 Codex GitHub 文件，Codex Console 的 GitHub 文件你看不到吗？"
        with patch.object(repos, "read_github", return_value=("trunk", '{"version":"1.2.21"}')) as read:
            local = ask("我想问一下，你能看到我的 Codex Console 吗？")
            self.assertIn(name, local["text"])
            self.assertIn("1.2.27", local["text"])
            self.assertIn("实时窗口", local["text"])
            self.assertIsNone(ask("帮我修改 Codex Console 的 GitHub 文件"))
            self.assertIsNone(ask("Can you draw a Codex Console image?"))
            self.assertIsNone(ask("Read README.md"))
            self.assertNotIn("repoFile", ask(question, local_only=True))
            read.assert_not_called()
            reply = ask(question)
            read.assert_called_once_with("fixture", name, "app-manifest.json")
            self.assertTrue(reply["localRepo"] and reply["github"])
            self.assertIn("1.2.21", reply["text"])
            self.assertIn("1.2.27", reply["text"])
            for q, expected in (("那 GitHub 上的文件呢？", "app-manifest.json"), ("那 README 呢？", "README.md"),
                                ("Read the GitHub README.md.", "README.md"),
                                ("查看 GitHub 上的 README.md", "README.md"), ("Read docs/Guide.md", "docs/Guide.md")):
                result = ask(q, reply["repoId"])
                self.assertEqual(result["repoFile"]["path"], expected)
                self.assertEqual(result["repoFile"]["ref"], "trunk")
            read.reset_mock()
            self.assertIsNone(ask("Read SomeOtherProject README.md", reply["repoId"]))
            for path in ("../outside.md", ".env", "creds/secrets.json", "C:\\tmp\\doc.txt",
                         "file.bin", "a.md b.md", "other/CodexControlConsole README.md"):
                self.assertNotIn("repoFile", ask("Read Codex Console GitHub " + path))
            row["repositoryUrl"] = "https://github.com/other/CodexControlConsole"
            self.assertNotIn("github", ask(question))
            row["enabled"] = False
            self.assertNotIn(name, str(ask(question)))
            read.assert_not_called()
            row.update(repositoryUrl="https://github.com/" + name, enabled=True)
            read.side_effect = AppSessionError("connector_missing", TOKEN)
            failure = ask(question)
            self.assertNotIn(TOKEN, str(failure))
            self.assertNotIn("github", failure)
            self.assertIn("GitHub 连接", failure["text"])

    def test_github_default_branch_verified_and_file_bounded(self):
        from unittest.mock import patch
        import console_ai_github as github
        name = "demo/CodexControlConsole"
        project = {"repository_full_name": name, "default_branch": "release/next"}
        reader = github.Reader("unused", self.directory)
        with self.assertRaises(ValueError):
            reader.read("github.create_issue")
        with patch.object(github, "Reader") as session:
            read = session.return_value.__enter__.return_value.read
            read.side_effect = [project, {"content": "Hello\n" * 125, "encoding": "utf-8"}]
            branch, text = github.read_github("fixture", name, "README.md")
            self.assertEqual(branch, "release/next")
            self.assertEqual(text, "Hello\n" * 100)
            read.assert_called_with("github.fetch_file", repository_full_name=name, ref=branch, path="README.md",
                                    start_line=1, end_line=100)
            read.side_effect = [{**project, "repository_full_name": "other/project"}]
            with self.assertRaises(ValueError):
                github.read_github("fixture", name, "README.md")
            read.side_effect = [project, {"content": "x", "encoding": "base64"}]
            with self.assertRaises(ValueError):
                github.read_github("fixture", name, "README.md")

    def test_desktop_api_safe_failure_categories(self):
        from unittest.mock import patch
        from urllib.error import HTTPError
        from http.client import IncompleteRead
        adapter = WorkflowModels(self.directory)
        def dispatch():
            return adapter._request({"endpoint": "https://api.openai.com/v1"}, TOKEN, "responses", b"{}", desktop_ai=True)
        with patch("urllib.request.build_opener") as build:
            send = build.return_value.open
            for status, code, expected in [(400, "invalid_image", "ai_picture_input"), (413, "", "ai_payload"),
                                            (429, "insufficient_quota", "ai_quota"), (504, "", "ai_gateway_timeout"),
                                            (408, "", "ai_request_timeout")]:
                data = json.dumps({"error": {"message": TOKEN, "code": code}}).encode()
                send.side_effect = HTTPError("https://api.openai.com/v1/responses", status, TOKEN, {}, io.BytesIO(data))
                self.error(expected, dispatch)
            send.side_effect = IncompleteRead(TOKEN.encode())
            self.error("provider_unreachable", dispatch)
            self.assertEqual(send.call_count, 6)

    def test_ai_catalog_get_no_redirect_and_no_error_body_leak(self):
        from unittest.mock import patch
        from urllib.error import HTTPError
        from console_ai import desktop_ai
        adapter = WorkflowModels(self.directory)
        with patch("urllib.request.build_opener") as build:
            opener = build.return_value
            opener.open.side_effect = HTTPError("https://api.openai.com/v1/models", 401,
                                                TOKEN, {}, io.BytesIO(TOKEN.encode()))
            self.error("ai_key", lambda: desktop_ai(adapter, "catalog", {"revision": "", "key": TOKEN}))
            request = opener.open.call_args.args[0]
            self.assertEqual(request.full_url, "https://api.openai.com/v1/models")
            self.assertEqual(request.get_method(), "GET")
            self.assertEqual(request.get_header("Authorization"), "Bearer " + TOKEN)
            self.assertIsNone(request.data)
            self.assertIsNone(build.call_args.args[0].redirect_request(None, None, 307, "", {}, ""))
        self.assertFalse((self.directory / "desktop-ai.json").exists())

    @unittest.skipUnless(os.name == "nt", "Windows current-user credential protection")
    def test_ai_settings_chat_and_removal_are_isolated(self):
        from unittest.mock import patch
        from console_ai import desktop_ai
        adapter = WorkflowModels(self.directory)
        current = adapter.configure({"id": "local", "model": "local", "endpoint": self.endpoint,
                                     "allowAnonymous": True})
        save = {"key": TOKEN, "model": "gpt-test", "limit": 1024, "effort": "", "revision": ""}
        self.error("ai_catalog", lambda: desktop_ai(adapter, "save", save))
        with patch.object(adapter, "_request", return_value={"data": [
                {"id": "gpt-test"}, {"id": "gpt-test"}, {"id": TOKEN}, {"id": "bad/model"}]}) as request:
            catalog = desktop_ai(adapter, "catalog", {"revision": "", "key": TOKEN})
            self.assertEqual(catalog, {"models": ["gpt-test"]})
            self.error("ai_catalog", lambda: desktop_ai(adapter, "save", {**save, "key": TOKEN + "2"}))
            state = desktop_ai(adapter, "save", save)
            self.assertEqual(request.call_count, 1)
            self.assertNotIn(TOKEN, json.dumps(state))
            self.assertNotIn(TOKEN, (self.directory / "desktop-ai.json").read_text())
            self.assertEqual(adapter.config(), current)
        adapter = WorkflowModels(self.directory)
        self.assertEqual(desktop_ai(adapter, "status", {}), state)
        self.error("ai_changed", lambda: desktop_ai(adapter, "forget", {"revision": ""}))
        send = {"revision": state["revision"], "messages": [{"role": "user", "content": "Hello"}]}
        response = {"output": [{"type": "message", "content": [{"type": "output_text", "text": "reply"}]}],
                    "usage": {"input_tokens": 14, "output_tokens": 7, "other": TOKEN}}
        with patch.object(adapter, "_request", return_value=response) as request:
            result = desktop_ai(adapter, "send", send)
            self.assertEqual(result["text"], "reply")
            self.assertNotIn(TOKEN, json.dumps(result))
            self.assertEqual(request.call_args.args[2], "responses")
            self.assertEqual(json.loads(request.call_args.args[3]), {
                "input": send["messages"], "model": "gpt-test", "store": False, "max_output_tokens": 1024})
            request.return_value = {"status": "incomplete"}
            self.error("incomplete_provider_response", lambda: desktop_ai(adapter, "send", send))
            self.assertEqual(request.call_count, 2)
        self.assertFalse(desktop_ai(adapter, "forget", {"revision": state["revision"]})["connected"])
        self.assertFalse((self.directory / "desktop-ai.json").exists())
        self.assertEqual(adapter.config(), current)


if __name__ == "__main__":
    unittest.main(verbosity=2)
