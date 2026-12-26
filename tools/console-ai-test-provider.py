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
        ordinal = len(sent)
        if request.get("hold") and ordinal == request.get("holdAt", 1):
            # While a synthetic provider is thinking, service draft writes
            # and chat navigation against the very same in-flight request.
            emit({"held": True})
            for line in sys.stdin:
                other = json.loads(line)
                if other["action"] == "resume":
                    break
                respond(other)
        if request.get("failAt") == ordinal:
            raise WorkflowModelError("ai_read_timeout", "fixture", 502)
        if request.get("fail") == "timeout":
            raise WorkflowModelError("ai_read_timeout", "fixture", 502)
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
    console = Path(directory).resolve() / "ControlConsole"
    console.mkdir()
    game = Path(directory).resolve() / "RandomRealm2"
    game.mkdir()
    adapter.desktop_console_version = "1.2.27"
    adapter.desktop_github_executable = "fixture"
    adapter.desktop_repository_list = lambda: [
        {"path": str(game), "id": "example", "repositoryUrl": "https://github.com/demo-org/Random-Realm"},
        {"path": str(console), "id": "console", "repositoryUrl": "https://github.com/demo-org/CodexControlConsole"}]
    def git(root, *args):
        remote = "CodexControlConsole" if root == console else "Random-Realm"
        return {"rev-parse": str(root) if args[-1] == "--show-toplevel" else "a" * 40,
                "remote": f"git@github.com:demo-org/{remote}.git", "symbolic-ref": "main",
                "log": "a" * 40 + "\x001.0.0"}[args[0]]
    def github(exe, name, path):
        assert exe == "fixture" and name == "demo-org/CodexControlConsole"
        return "trunk", {"app-manifest.json": '{"version":"1.2.21"}',
                         "README.md": '<img src=x onerror=alert(1)>private-excerpt'}[path]
    def notion_lookup(_, prompt, *, project=False, previous=()):
        if "absent" in prompt:
            raise WorkflowModelError("ai_notion_missing", "no matching text", 404)
        source = {"title": "Agent.md", "id": "12345678-1234-4321-8000-123456789012", "excerpt": "reference-only-data"}
        if project:
            source["projectTerms"] = ["Mira"]
            if prompt == "那她的眼睛呢？" and previous != ["Mira"]:
                raise WorkflowModelError("ai_notion_missing", "missing follow-up", 404)
        return [source]
    with patch.object(adapter, "_request", side_effect=provider), patch("console_ai_repositories.ReadOnlyGit", return_value=git), \
            patch("console_ai_repositories.read_versions", return_value={
                "branch": "daily", "commits": [("2.2.0", "b" * 40)], "releases": [], "tags": []}), \
            patch("console_ai_repositories.read_github", side_effect=github), \
            patch("console_ai_notion.lookup", side_effect=notion_lookup):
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
