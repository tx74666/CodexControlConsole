"""Local answers for explicit repository lookups in desktop API Chat."""
from pathlib import Path
import re
import subprocess

from console_repository_bindings import ReadOnlyGit, _unredirected, _url
from console_repository_versions import parse_commit_history


_REPO = re.compile(r"仓库|倉庫|代码库|專案|项目|github|\brepo(?:s|sitory|sitories)?\b", re.I)
_DETAIL = re.compile(r"分支|版本|最新提交|提交号|提交哈希|地址|链接|\b(?:branch|commit|version|url|head)\b", re.I)
_LOOKUP = re.compile(r"看到|看见|看得到|查到|找到|找一下|访问|读取|能看|查询|查看|查一下|在哪|有哪|列出|"
                     r"能不能看|連接|看見|存取|\b(?:access|see|show|find|locate|read|list|where|which|check)\b", re.I)


def _aliases(row):
    names = {Path(row["path"]).name}
    try:
        names.add(_url(row.get("repositoryUrl", "")).split("/")[-1])
    except ValueError:
        pass
    for name in names:
        if not re.fullmatch(r"[\w.-]{2,100}", name):
            continue
        yield name.lower()
        words = re.findall(r"[A-Z]+(?=[A-Z][a-z]|\b)|[A-Z]?[a-z]+", name)
        if len(words) > 1:
            yield "".join(word[0] for word in words).lower()
            yield " ".join(words).lower()


def _match(row, prompt):
    return max((len(name) for name in _aliases(row)
                if re.search(r"(?<![a-z0-9_])" + re.escape(name) + r"(?![a-z0-9_])", prompt.lower())), default=0)


def lookup(catalog, prompt, previous="", *, git=None):
    """Use configured roots only. Neither user text nor model output becomes a Git argument."""
    if not catalog or len(prompt) > 240 or "\n" in prompt:
        return None
    detail = _DETAIL.search(prompt)
    if not detail and not (_REPO.search(prompt) and _LOOKUP.search(prompt)):
        return None
    if re.search(r"生图|画一|生成|写代码|修复|怎么|如何|解释|为什么|\b(?:draw|generate|explain|write|how|why)\b", prompt, re.I):
        return None
    zh = bool(re.search(r"[\u3400-\u9fff]", prompt))
    def reply(text, repo="", url=""):
        return {"localRepo": True, "repoId": repo, "repoUrl": url, "text": text,
                "usage": {}, "recorded": True}
    try:
        rows = [row for row in catalog() if row.get("enabled", True) and row.get("path") and row.get("id")]
    except (ValueError, OSError, KeyError, TypeError):
        return reply("暂时无法读取 Console 仓库列表。" if zh else "The Console repository list is unavailable.")
    ranked = [(_match(row, prompt), row) for row in rows]
    best = max((score for score, _ in ranked), default=0)
    matches = [row for score, row in ranked if best and score == best]
    referent = re.search(r"这个仓库|这个项目|该仓库|\b(?:this|that) (?:repo|repository)\b", prompt, re.I)
    if not matches and previous and detail and (referent or not _REPO.search(prompt)):
        matches = [row for row in rows if row["id"] == previous]
    if not matches:
        if not (_REPO.search(prompt) and re.search(r"我的|本机|本地|\b(?:my|local)\b", prompt, re.I)):
            return None
        if re.search(r"哪些|列出|\b(?:list|which)\b", prompt, re.I) and rows:
            names = ", ".join(Path(row["path"]).name for row in rows[:25])
            return reply(("本机已启用的仓库有 " if zh else "Enabled local repositories include ") + names)
        return reply("在本机已启用的仓库里没有找到匹配项，请使用完整的仓库名称。" if zh else
                     "No match in enabled local repositories. Try the full repository name.")
    if len(matches) > 1:
        names = ", ".join(Path(row["path"]).name for row in matches[:8])
        return reply(("有多个匹配项，请指定完整名称。" if zh else "Multiple matches. Use the full name. ") + names)
    row, read = matches[0], git or ReadOnlyGit()
    unavailable = ("已在 Console 找到这个项目，但无法核实本机 Git 仓库。" if zh else
                   "I found the Console entry but could not verify its local Git repository.")
    try:
        path = Path(row["path"])
        if not path.is_absolute() or str(path).startswith(("\\\\", "//")):
            return reply(unavailable)
        root = _unredirected(path)
        if Path(read(root, "rev-parse", "--show-toplevel")).resolve() != root:
            return reply(unavailable)
        head = read(root, "rev-parse", "HEAD")
        if not re.fullmatch(r"[a-f0-9]{40,64}", head):
            return reply(unavailable)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError):
        return reply(unavailable)
    url = branch = version = ""
    try:
        # The configured URL can be stale after transferring a repository.
        url = _url(read(root, "remote", "get-url", "--all", "origin"))
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    name = url.removeprefix("https://github.com/") or root.name
    try:
        ref = read(root, "symbolic-ref", "--short", "HEAD")
        if re.fullmatch(r"[\w./-]{1,120}", ref):
            branch = ref
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    if detail and len(_DETAIL.findall(prompt)) == 1:
        topic = detail.group(0).lower()
        if topic in ("分支", "branch") and branch:
            return reply(f"**{name}** 当前在 `{branch}` 分支。" if zh else
                         f"**{name}** is on `{branch}`.", row["id"])
        if topic in ("最新提交", "提交号", "提交哈希", "commit", "head"):
            return reply(f"**{name}** 的本机最新提交是 `{head[:10]}`。" if zh else
                         f"Local HEAD for **{name}** is `{head[:10]}`.", row["id"])
        if topic in ("地址", "链接", "url") and url:
            return reply(url, row["id"], url)
    try:
        log = read(root, "log", "--first-parent", "--max-count=64", "--format=%H%x00%s", "HEAD")
        version = parse_commit_history(head, log)["version"]
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    if detail and len(_DETAIL.findall(prompt)) == 1 and detail.group(0).lower() in ("版本", "version") and version:
        return reply(f"**{name}** 最近的本机版本提交是 **{version}**。" if zh else
                     f"The latest local version commit for **{name}** is **{version}**.", row["id"])
    lines = [f"在本机找到了 **{name}**。" if zh else f"I found **{name}** on this PC."]
    if branch:
        lines.append(("- 当前分支 " if zh else "- Branch ") + branch)
    lines.append(("- 本机最新提交 " if zh else "- Local HEAD ") + head[:10])
    if version:
        lines.append(("- 最近的版本提交 " if zh else "- Latest version commit ") + version)
    lines.append("仅读取了本机 Git 信息，未检查远端更新或源代码。" if zh else
                 "I checked local Git metadata only. Remote changes and source files were not inspected.")
    return reply("\n".join(lines), row["id"], url)
