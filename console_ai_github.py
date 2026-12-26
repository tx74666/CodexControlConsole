"""Read one registered GitHub project through the signed-in desktop Codex CLI."""
import json
import re
import tempfile
from urllib.parse import quote

from console_app_session import AppSessionError, CodexAppSession
from console_ai_files import TEXT
from console_repository_versions import parse_commit_history


class Reader(CodexAppSession):
    client = "console_chat_github"
    connector = "connector_76869538009648d5b282a4bb21c3d157"
    tools = ("github.get_repo", "github.fetch_file", "github.fetch")

    def read(self, name, **arguments):
        if name not in self.tools:
            raise ValueError("unsupported_tool")
        value = self._call("mcpServer/tool/call", {
            "threadId": self.thread_id, "server": "codex_apps", "tool": name, "arguments": arguments})
        if not isinstance(value, dict) or value.get("isError"):
            raise ValueError("github_error")
        if isinstance(value.get("structuredContent"), dict):
            return value["structuredContent"]
        for block in value.get("content", []):
            if isinstance(block, dict) and block.get("type") == "text":
                parsed = json.loads(block["text"])
                if isinstance(parsed, dict):
                    return parsed
        raise ValueError("invalid_github_response")


def readable(path):
    # A literal, relative text-file path only. No secrets, dotfiles or ref syntax.
    parts = path.split("/")
    return (0 < len(path) <= 180 and len(parts) <= 12
            and all(re.fullmatch(r"[\w-][\w.-]*", part) and not part.endswith(".") for part in parts)
            and not re.search(r"(?:^|[/_.-])(?:secrets?|credentials?|passwords?|tokens?|private[-_]?key|env)(?:$|[/_.-])", path, re.I)
            and parts[-1].rpartition(".")[2].lower() in TEXT)


def _branch(rpc, name):
    project = rpc.read("github.get_repo", repository_full_name=name)
    branch = project["default_branch"]
    if (project["repository_full_name"].casefold() != name.casefold()
            or not re.fullmatch(r"[\w.-]+(?:/[\w.-]+)*", branch)
            or any(p in (".", "..") for p in branch.split("/"))):
        raise ValueError("github_identity")
    return branch


def _target(executable, name):
    if not executable:
        raise AppSessionError("connector_missing", "GitHub")
    if not re.fullmatch(r"[\w-][\w.-]*/[\w-][\w.-]*", name):
        raise ValueError("invalid_github_target")


def read_github(executable, name, path):
    """Return the verified default branch and a bounded plain-text preview, if requested."""
    _target(executable, name)
    if path and not readable(path):
        raise ValueError("invalid_github_target")
    with tempfile.TemporaryDirectory(prefix="console-github-") as cwd, Reader(executable, cwd, timeout=25) as rpc:
        branch = _branch(rpc, name)
        if not path:
            return branch, ""
        result = rpc.read("github.fetch_file", repository_full_name=name, path=path,
                          ref=branch, start_line=1, end_line=100)
        content = result["content"]
        if (not isinstance(content, str) or "\0" in content or result.get("git_lfs_pointer")
                or result.get("encoding") not in ("utf-8", "utf8", "text", None)):
            raise ValueError("github_file_format")
        return branch, "".join(content[:10000].splitlines(keepends=True)[:100])


def read_versions(executable, name):
    """Return only version identifiers and hashes. Never expose raw messages or release notes."""
    _target(executable, name)
    with tempfile.TemporaryDirectory(prefix="console-versions-") as cwd, Reader(executable, cwd, timeout=15) as rpc:
        # The first tool call also starts the signed-in GitHub connector. Give
        # it a cold-start allowance, then keep the normal per-read timeout.
        rpc.timeout = 35
        branch = _branch(rpc, name)
        rpc.timeout = 15
        result = {"branch": branch}
        for key, endpoint in (
            ("commits", "commits?per_page=20&sha=" + quote(branch, safe="")),
            ("releases", "releases?per_page=20"),
            ("tags", "git/matching-refs/tags/"),
        ):
            try:
                url = f"https://api.github.com/repos/{name}/{endpoint}"
                raw = rpc.read("github.fetch", url=url)["content"]
                rows = json.loads(raw) if isinstance(raw, str) and len(raw) <= 1000000 else None
                if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
                    continue
                if key == "commits":
                    commits = []
                    for row in rows[:20]:
                        sha = row["sha"]
                        if not re.fullmatch("[a-f0-9]{40}", sha):
                            continue
                        subject = row["commit"]["message"].partition("\n")[0]
                        try:
                            version = parse_commit_history(sha, sha + "\0" + subject)["version"]
                        except ValueError:
                            continue
                        commits.append((version, sha))
                    result[key] = commits
                else:
                    if key == "tags":
                        names = [r["ref"][10:] for r in rows if r["ref"].startswith("refs/tags/")]
                    else:
                        names = [r["tag_name"] for r in rows if r.get("draft") is False
                                 and r.get("published_at") and r.get("prerelease") is False]
                    result[key] = [v for v in names if re.fullmatch(r"[vV]?[0-9]{1,9}(?:\.[0-9]{1,9}){1,2}", v)]
            except AppSessionError:
                break  # Preserve completed reads without retrying a stalled connection.
            except (ValueError, TypeError, KeyError, AttributeError, RecursionError):
                continue
        return result
