"""Isolated stdin bridge for the optional Playwright API Chat tests."""
import base64
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from console_ai import desktop_ai
from workflow_models import WorkflowModels, WorkflowModelError


def run(directory):
    adapter = WorkflowModels(directory)
    sent = []
    image = BytesIO()
    Image.new("RGB", (32, 32), color="#236780").save(image, "PNG")
    png = base64.b64encode(image.getvalue()).decode()

    def provider(profile, key, route, body=None, **_):
        if route == "models":
            return {"data": [{"id": "gpt-6.3-astra"}, {"id": "gpt-5.4-mini"}]}
        payload = json.loads(body)
        sent.append({"route": route, "payload": payload})
        if request.get("hold"):
            # While a synthetic provider is thinking, service draft writes
            # and chat navigation against the very same in-flight request.
            emit({"held": True})
            for line in sys.stdin:
                other = json.loads(line)
                if other["action"] == "resume":
                    break
                respond(other)
        if request.get("fail"):
            raise WorkflowModelError("ai_image_invalid", "fixture", 502)
        if route in ("images/generations", "images/edits"):
            return {"data": [{"b64_json": png}], "usage": {"input_tokens": 12, "output_tokens": 100,
                    "input_tokens_details": {"text_tokens": 12, "image_tokens": 0}}}
        assert route == "responses"
        if payload.get("tools") == [{"type": "web_search"}]:
            first = "🧭 **公开仓库**的版本记录可查看发布页。"
            marker = "([GitHub](https://github.com/tx74666/CodexControlConsole/releases))"
            text = first + marker + "\n也可查看代码。"
            notes = [{"type": "url_citation", "start_index": len(first), "end_index": len(first+marker),
                      "url": "https://github.com/tx74666/CodexControlConsole/releases", "title": "Releases"},
                     {"type": "url_citation", "start_index": len(first+marker)+1, "end_index": len(text),
                      "url": "https://github.com/tx74666/CodexControlConsole", "title": "Repository"},
                     {"type": "url_citation", "url": "javascript:alert(1)", "title": "unsafe"}]
            return {"output": [{"type": "web_search_call", "status": "completed"},
                               {"type": "message", "content": [{"type": "output_text", "text": text,
                                                                "annotations": notes}]}],
                    "usage": {"input_tokens": 100, "output_tokens": 50},
                    "tool_usage": {"web_search": {"num_requests": 1}}}
        if request["reply"] == "fixture-image" and payload.get("tools"):
            return {"output": [{"type": "image_generation_call", "status": "completed", "result": png},
                               {"type": "message", "content": [{"type": "output_text", "text": "A new image"}]}],
                    "usage": {"input_tokens": 100, "output_tokens": 50},
                    "tool_usage": {"image_gen": {"input_tokens": 10, "output_tokens": 80,
                                                  "input_tokens_details": {"text_tokens": 10}}}}
        return {"output": [{"type": "message", "content": [{"type": "output_text", "text": request["reply"]}]}],
                "usage": {"input_tokens": 100, "output_tokens": 200}}

    def emit(response):
        print(json.dumps({"requests": sent, **response}), flush=True)
        sent.clear()

    def respond(message):
        try:
            result = desktop_ai(adapter, message["action"], message["body"])
            response = {"status": 200, "json": result}
        except WorkflowModelError as exc:
            response = {"status": exc.status, "json": {"code": exc.code}}
        emit(response)

    # Fixed metadata only. Never consult the user's real Git settings or repository.
    adapter.desktop_repository_list = lambda: [{"path": str(Path(directory).resolve()),
        "id": "example", "repositoryUrl": "https://github.com/old-owner/Random-Realm"}]
    def git(root, *args):
        return {"rev-parse": str(root) if args[-1] == "--show-toplevel" else "a" * 40,
                "remote": "git@github.com:demo-org/Random-Realm.git", "symbolic-ref": "main",
                "log": "a" * 40 + "\x001.0.0"}[args[0]]
    with patch.object(adapter, "_request", side_effect=provider), patch("console_ai_repositories.ReadOnlyGit", return_value=git):
        key = {"revision": "", "key": "isolated-fixture-only"}
        desktop_ai(adapter, "catalog", key)
        desktop_ai(adapter, "save", {**key, "model": "gpt-6.3-astra", "effort": "", "limit": 4096})
        for line in sys.stdin:
            request = json.loads(line)
            respond(request)


if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    with tempfile.TemporaryDirectory(prefix="console-ai-test-") as isolated:
        run(Path(isolated))
