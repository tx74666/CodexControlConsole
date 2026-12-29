"""Model review storage, local-only API and agent hand-off. Uses disposable files only."""
import base64
import concurrent.futures
import hashlib
import http.client
import io
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import threading
import unittest
import wave
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from model_review import ModelReview, ReviewError

OBJ = b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"


def upload(filename="test.obj", body=OBJ):
    return [{"field": "file", "filename": filename, "data": body}]


def change(model, **fields):
    return {"id": model["id"], "revision": model["revision"], "changes": fields}


def image_bytes(fmt="PNG", dimensions=(3, 2), animated=False):
    from PIL import Image
    out = io.BytesIO()
    with Image.new("RGB", dimensions, "#326998") as img:
        if animated:
            with Image.new("RGB", dimensions, "#865321") as next_img:
                img.save(out, format=fmt, save_all=True, append_images=[next_img], duration=200)
        else:
            img.save(out, format=fmt)
    return out.getvalue()


def voice_payload(item, token="request-1", value=80):
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setparams((1, 1, 8000, 0, "NONE", ""))
        wav.writeframes(bytes([value, 128]) * 400)
    return {"id": item["id"], "requestId": token, "mime": "audio/wav",
            "audio": base64.b64encode(out.getvalue()).decode("ascii")}


class Library(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.library = ModelReview(temp.name)

    def test_identity_and_recovery(self):
        self.assertEqual(self.library.counts(), {})
        item = self.library.add({"group": "Gate"}, upload("../castle.obj"))["model"]
        self.assertEqual(item["filename"], "castle.obj")
        self.assertEqual(item["id"], hashlib.sha256(OBJ).hexdigest())
        saved = self.library.review(change(item, rating=4, notes="颜色\n<size>", status="ready"))["model"]
        self.assertEqual(ModelReview(self.library.root).catalog()["models"], [saved])
        path = self.library.file(item["id"])
        path.write_bytes(b"X" * len(OBJ))
        with self.assertRaisesRegex(ReviewError, "integrity"):
            self.library.review({"id": item["id"], "revision": saved["revision"], "reference": "test"}, receipt=True)
        for _ in range(2):
            self.assertEqual(self.library.add({}, upload("another.obj")), {"duplicate": True, "model": saved})
            self.assertEqual(path.read_bytes(), OBJ)
            path.unlink()
        self.assertRaisesRegex(ReviewError, "file_missing", self.library.file, item["id"])
        different = self.library.add({}, upload("castle.obj", OBJ + b"# v2"))["model"]
        self.assertNotEqual(item["id"], different["id"])
        self.assertEqual(different["status"], "pending")
        self.assertEqual(self.library.counts(), {"pending": 1, "ready": 1})

    def test_parallel_import_and_revision(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as workers:
            results = list(workers.map(lambda _: self.library.add({}, upload()), range(6)))
        self.assertEqual(sum(not r["duplicate"] for r in results), 1)
        row = results[0]["model"]
        update = change(row, rating=3)
        saved = self.library.review(update)
        self.assertEqual(saved, self.library.review(update))
        with self.assertRaisesRegex(ReviewError, "revision_conflict") as conflict:
            self.library.review(change(row, notes="another reviewer"))
        self.assertEqual(conflict.exception.status, 409)

    def test_decisions_and_receipt(self):
        row = self.library.add({}, upload())["model"]
        def receipt(ref):
            return self.library.review({"id": row["id"], "revision": row["revision"], "reference": ref}, receipt=True)
        self.assertRaisesRegex(ReviewError, "invalid_transition", receipt, "early")
        for status in ("ready", "pending", "rejected", "pending", "ready"):
            row = self.library.review(change(row, status=status))["model"]
            self.assertFalse(row["appliedRef"])
        self.assertRaisesRegex(ReviewError, "missing_reference", receipt, " ")
        row = receipt("integration record")["model"]
        self.assertEqual(row["status"], "applied")
        self.assertEqual(row["appliedRef"], "integration record")
        self.assertRaisesRegex(ReviewError, "invalid_transition", self.library.review, change(row, status="ready"))
        self.assertEqual(self.library.review(change(row, notes="OK"))["model"]["status"], "applied")

    def test_validation(self):
        for bad in [b"", b"<html>not a GLB</html>", b"glTF" + bytes(60)]:
            self.assertRaises(ReviewError, self.library.add, {}, upload("broken.glb", bad))
        self.assertRaises(ReviewError, self.library.add, {}, upload("bad.html"))
        self.assertRaises(ReviewError, self.library.add, {}, upload() * 2)
        self.assertRaises(ReviewError, self.library.add, {"status": "ready"}, upload())
        with patch("model_review.MAX_BYTES", len(OBJ)-1):
            self.assertRaisesRegex(ReviewError, "too_large", self.library.add, {}, upload())
        manifest = {"asset": {"version":"2.0"}, "meshes":[{}]}
        for key, field, code in [
            ("buffers", [{"uri":"../asset.bin"}], "external_resource"),
            ("images", [{"uri":"https://test-candidate.invalid"}], "external_resource"),
            ("extensionsRequired", ["KHR_draco_mesh_compression"], "unsupported_compression"),
            ("accessors", [{"count": 12000001}], "too_complex")
        ]:
            body = json.dumps({**manifest, key:field}).encode()
            self.assertRaisesRegex(ReviewError, code, self.library.add, {}, upload("bad.gltf", body))
        row = self.library.add({}, upload())["model"]
        for bad in [{"rating":True}, {"rating":6}, {"rating":-1}, {"status":"applied"}, {"notes":"\x00"},
                    {"id":"../other"}, {"name":" "}, {"appliedRef":"bypass"}, {"notes":"a"*3001}]:
            self.assertRaises(ReviewError, self.library.review, change(row, **bad))
        self.assertRaises(ReviewError, self.library.file, "../test.obj")
        self.assertEqual(self.library.catalog()["models"], [row])

    def test_image_identity_validation_and_export(self):
        for ext, fmt in (("png", "PNG"), ("jpeg", "JPEG"), ("webp", "WEBP")):
            raw = image_bytes(fmt)
            item = self.library.add({}, upload("Test." + ext, raw))["model"]
            self.assertEqual(item["format"], ext)
            self.assertEqual(self.library.file(item["id"], verify=True).read_bytes(), raw)
            self.assertEqual(item["id"], hashlib.sha256(raw).hexdigest())
            self.assertEqual(self.library.review(change(item, rating=5))["model"]["rating"], 5)
        jpg = self.library.add({}, upload("Image.JPG", image_bytes("JPEG")))
        self.assertTrue(jpg["duplicate"])
        self.assertEqual(jpg["model"]["rating"], 5)
        png = image_bytes()
        for invalid in (OBJ, b"<svg/>", png[:-15], image_bytes("JPEG"), image_bytes(animated=True)):
            self.assertRaises(ReviewError, self.library.add, {}, upload("image.png", invalid))
        self.assertRaisesRegex(ReviewError, "image_limit", self.library.add, {},
                               upload("wide.png", image_bytes(dimensions=(8193, 1))))
        with patch("model_review.MAX_IMAGE_BYTES", len(png) - 1):
            self.assertRaisesRegex(ReviewError, "image_limit", self.library.add, {}, upload("a.png", png))
        with patch("model_review.MAX_IMAGE_PIXELS", 5):
            self.assertRaisesRegex(ReviewError, "image_limit", self.library.add, {}, upload("a.png", png))
        self.assertEqual(len(self.library.catalog()["models"]), 3)

    def test_voice_replay_revision_and_integrity(self):
        one = self.library.add({}, upload())["model"]
        two = self.library.add({}, upload("two.png", image_bytes()))["model"]
        payload = voice_payload(one)
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as workers:
            results = list(workers.map(self.library.add_voice, [payload] * 4))
        first = results[0]
        self.assertEqual(results, [first] * 4)
        duplicate = self.library.add_voice(dict(payload, requestId="request-2"))
        self.assertEqual(duplicate, first)
        self.assertRaisesRegex(ReviewError, "request_conflict", self.library.add_voice,
                               dict(payload, id=two["id"]))
        self.assertRaisesRegex(ReviewError, "request_conflict", self.library.add_voice,
                               voice_payload(one, token="request-2", value=79))
        other = self.library.add_voice(voice_payload(one, token="request-3", value=79))
        saved = self.library.review(change(one, notes="门再宽一点", rating=4))["model"]
        self.assertEqual(saved["revision"], 2)
        self.assertEqual(saved["voices"], [first["voice"], other["voice"]])
        self.assertCountEqual(ModelReview(self.library.root).catalog()["models"], [two, saved])
        key = first["voice"]["id"]
        self.assertRaisesRegex(ReviewError, "not_found", self.library.voice, two["id"], key)
        self.assertRaisesRegex(ReviewError, "not_found", self.library.voice, one["id"], "../wrong")
        path, mime = self.library.voice(one["id"], key)
        raw = base64.b64decode(payload["audio"])
        self.assertEqual((path.read_bytes(), mime), (raw, "audio/wav"))
        path.write_bytes(bytes(len(raw)))
        self.assertRaisesRegex(ReviewError, "integrity", self.library.voice, one["id"], key)
        self.assertEqual(self.library.add_voice(payload), first)
        self.assertEqual(path.read_bytes(), raw)

    def test_voice_rejects_malformed_and_missing_parent(self):
        one = self.library.add({}, upload())["model"]
        payload = voice_payload(one)
        for extra in [{"id": "f" * 64}, {"requestId": "../bad.id"}, {"audio": "not valid!!"},
                      {"audio": ""}, {"mime": "text/plain"}, {"mime": "audio/mp4"},
                      {"notes": "don't overwrite"}, {"audio": base64.b64encode(OBJ * 3).decode()}]:
            self.assertRaises(ReviewError, self.library.add_voice, {**payload, **extra})
        with patch("model_review.MAX_VOICE_BYTES", 60):
            self.assertRaisesRegex(ReviewError, "too_large", self.library.add_voice, payload)
        self.assertEqual(self.library.catalog()["models"], [one])


class ConsoleHandoff(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        check = runpy.run_path(str(ROOT / "tools/check-workflow-desktop.py"))["DesktopWorkflowChecks"]
        check.setUpClass()
        cls.addClassCleanup(check.tearDownClass)
        desktop = check.desktop
        assert desktop.MODEL_REVIEW.root.is_relative_to(Path(check.runtime.name))
        class Handler(desktop.ConsoleHandler):
            def log_message(self, *args):
                pass
        cls.desktop = desktop
        cls.server = desktop.ConsoleHTTPServer(("127.0.0.1", 0), Handler)
        cls.addClassCleanup(cls.server.server_close)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.addClassCleanup(cls.server.shutdown)

    def cli(self, *args, ok=True):
        result = subprocess.run([sys.executable, "-B", "-X", "utf8", str(ROOT / "tools/review-models.py"),
                                 "--port", str(self.server.server_port), *args], cwd=ROOT,
                                capture_output=True, encoding="utf-8", timeout=30)
        self.assertEqual(result.returncode == 0, ok, result.stderr)
        if ok:
            return json.loads(result.stdout)

    def status(self, headers, path="", method="GET", body=None):
        client = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        try:
            client.request(method, "/api/randomrealm/model-review" + path, body, headers)
            return client.getresponse().status
        finally:
            client.close()

    def test_boundaries(self):
        safe = {"X-Model-Review":"1"}
        self.assertEqual(self.status({}), 403)
        self.assertEqual(self.status(safe), 200)
        self.assertEqual(self.status({**safe, "Sec-Fetch-Site":"cross-site"}), 403)
        self.assertEqual(self.status({**safe, "Origin":"https://example.invalid"}), 403)
        self.assertEqual(self.status(safe, "/file/../data"), 404)
        self.assertEqual(self.status(safe, "?unexpected=1"), 400)
        self.assertEqual(self.status({}, "/review", "POST", "{}"), 403)
        with patch.object(self.desktop, "_client_address_is_loopback", return_value=False):
            self.assertEqual(self.status(safe), 403)

    def test_cli(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            file = root / "城堡.obj"
            file.write_bytes(OBJ)
            output = root / "out"
            item = self.cli("add", str(file), "--source", "Local", "--license", "Original", "--group", "建筑")[0]["model"]
            self.assertEqual(item["group"], "建筑")
            self.assertEqual(item["filename"], file.name)
            self.assertTrue(self.cli("add", str(file))[0]["duplicate"])
            self.assertEqual(self.cli("list", "--status", "ready"), [])
            self.cli("export", "--output", str(output), ok=False)
            self.assertFalse(output.exists())
            row = self.desktop.MODEL_REVIEW.review(change(item, status="ready", rating=5))["model"]
            self.assertEqual(self.cli("list", "--status", "ready"), [row])
            self.assertEqual(self.cli("export", "--output", str(output), "--id", row["id"])["exported"], 1)
            self.assertEqual((output / (row["id"]+".obj")).read_bytes(), OBJ)
            self.assertEqual(json.loads((output / "shortlist.json").read_text("utf-8"))["models"], [row])
            self.cli("export", "--output", str(output), ok=False)
            self.cli("record-applied", row["id"], "--revision", "1", "--reference", "stale", ok=False)
            result = self.cli("record-applied", row["id"], "--revision", str(row["revision"]), "--reference", "Demo receipt")
            self.assertEqual(result["model"]["status"], "applied")
            self.assertEqual(self.cli("list", "--status", "ready"), [])


    def test_cli_feedback(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "图稿.png"
            path.write_bytes(image_bytes())
            item = self.cli("add", str(path), "--group", "临时", "--source", "tester")[0]["model"]
            key = item["id"]
            payload = voice_payload(item, token="test-cli-audio")
            safe = {"X-Model-Review":"1", "Content-Type":"application/json"}
            self.assertEqual(self.status({}, "/voice", "POST", json.dumps(payload)), 403)
            for _ in range(2):
                self.assertEqual(self.status(safe, "/voice", "POST", json.dumps(payload)), 200)
            self.assertEqual(self.status(safe, "/review", "POST",
                                         json.dumps(change(item, rating=4, notes="测试留言"))), 200)
            voice, = self.cli("list", "--id", key)[0]["voices"]
            self.assertEqual(self.status({}, f"/voice/{key}/{voice['id']}"), 403)
            self.assertEqual(self.status(safe, f"/voice/{key}/{'f' * 64}"), 404)
            output = root / "feedback"
            self.cli("feedback", "--id", "e" * 64, "--output", str(output), ok=False)
            self.assertFalse(output.exists())
            report = self.cli("feedback", "--id", key, "--output", str(output))
            self.assertEqual(report["recordings"], 1)
            manifest = json.loads((output / "feedback.json").read_text("utf-8"))
            self.assertEqual(manifest["models"], self.cli("list", "--id", key))
            self.assertEqual(manifest["models"][0]["notes"], "测试留言")
            self.assertEqual(manifest["models"][0]["rating"], 4)
            self.assertEqual(manifest["models"][0]["voices"], [voice])
            recording = output / manifest["recordings"][voice["id"]]
            self.assertEqual(recording.read_bytes(), base64.b64decode(payload["audio"]))
            self.cli("feedback", "--id", key, "--output", str(output), ok=False)


if __name__ == "__main__":
    unittest.main()
