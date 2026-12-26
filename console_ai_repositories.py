"""Local metadata and explicit, read-only GitHub lookups in desktop API Chat."""
import json
from pathlib import Path
import re
import subprocess

from console_ai_github import read_github, read_versions, readable
from console_app_session import AppSessionError
from console_repository_bindings import ReadOnlyGit, _unredirected, _url
from console_repository_versions import parse_commit_history


_REPO = re.compile(r"仓库|倉庫|代码库|專案|项目|github|\brepo(?:s|sitory|sitories)?\b", re.I)
_DETAIL = re.compile(r"分支|版本|最新提交|提交号|提交哈希|地址|链接|\b(?:branch|commit|version|url|head)\b", re.I)
_LOOKUP = re.compile(r"看[不没得]?[到见見]|读[不得]?到|查不到|查到|找不到|找到|找一下|访问|读取|能看|能读|"
                     r"查询|查看|查一下|看一下|看看|读一下|打开|在哪|有哪|列出|連接|存取|"
                     r"\b(?:access|see|show|find|locate|open|read|list|where|which|check)\b", re.I)
_CONSOLE = re.compile(r"(?<![a-z0-9_])codex\s*(?:control\s*)?(?:console|控制台)(?![a-z0-9_])", re.I)
_FILE = re.compile(r"(?<![a-z0-9_./\\:-])(?:[a-z0-9_./\\:-]+\.[a-z0-9]{1,10}|readme)(?![a-z0-9_/\\:-]|\.\w)", re.I)
_GITHUB = re.compile(r"github|远端|远程仓库|遠端|\bremote\b", re.I)
_LOCAL = re.compile(r"本机|本地|本機|\blocal\b", re.I)
_OWNER_REPO = re.compile(r"(?<![\w./-])(?:https://github\.com/)?([\w-]+/[\w.-]+)(?![\w./-])", re.I | re.ASCII)
_FILE_NOUN = re.compile(r"文件|檔案|源代码|源码|\b(?:files?|source code)\b", re.I)
_NUMBER = re.compile(r"(?<![a-z0-9_./\\-])v?([0-9]{1,9}(?:\.[0-9]{1,9}){1,2})(?![a-z0-9_/-]|\.[a-z0-9])", re.I)
_VERSION = re.compile(r"版本|发[布行]|發[布行]|推出|更新日志|更新日誌|哪一?版|几版|第几版|标签|標籤|\b(?:versions?|releases?|released|tags?|changelog)\b", re.I)
_GAME = re.compile(r"(?<![a-z0-9_])(?:rr|random[\s-]*realm2?|random[\s-]+rope|my game|our game)(?![a-z0-9_])|随机领域|隨機領域|我[们們]?(?:的|这款|這款|这个|這個)(?:游戏|遊戲)", re.I)
_NO_REMOTE = re.compile(r"离线|離線|不联[网網]|不聯網|不上网|不連網|不连网|"
                        r"\b(?:offline|no (?:network|internet|github)|without (?:network|internet))\b|"
                        r"(?:不要|不用|别|別|不查|跳过|无需|禁止|仅查|只查|without|skip|do not|don't|don’t|only use).{0,12}"
                        r"(?:github|远端|遠端|联网|聯網|上网|上網|本地|remote|online|local|network|internet)", re.I)


def version_question(prompt):
    if re.search(r"生图|画|畫|生成|写一|写个|设计|設計|文案|海报|海報|角色|人设|翻译|总结|分析|修改|修复|怎么|如何|"
                 r"\b(?:draw|generate|design|write|create|edit|fix|analyze|translate|summarize|how|portrait|character)\b", prompt, re.I):
        return False
    return bool(_VERSION.search(prompt) or _NUMBER.search(prompt) and (
        _GAME.search(prompt) or _LOOKUP.search(prompt) or _NUMBER.fullmatch(prompt.strip())
        or re.search(r"[?？]|呢|最新|更新|\blatest\b", prompt, re.I)))


def _version_followup(remaining):
    # Permit short references, never silently reuse the last project when a
    # new product name (including a non-Latin name) is still present.
    words = _VERSION.sub(" ", _LOOKUP.sub(" ", remaining))
    words = re.sub(r"\b(?:the|and|a|on|what|about|which|is|it|its|latest|current|now|has|been|yet|that|this|"
                   r"my|of|for|did|you|can|see|check|please|repo|repository|project|number)\b", " ", words, flags=re.I)
    words = re.sub(r"这个项目|这个仓库|该仓库|这个|那个|现在|目前|最新|最近|当前|刚刚|已经|多少|什么|什么样|"
                   r"有没有|有没|是否|哪一个|哪个|可以|能不能|请问|帮我|查查|再查|正式|那|它|的|是|呢|吗|吧|啊|呀|"
                   r"你|有|没|了|在|上|也|号|还|能|到|看|查", " ", words)
    return not re.search(r"[\w-]", words)


def mentions_project(prompt):
    return bool(_CONSOLE.search(prompt) or _REPO.search(prompt))


def _is_console(row):
    return (Path(row["path"]).name.lower() in ("controlconsole", "codexcontrolconsole")
            or bool(re.search(r"/CodexControlConsole(?:\.git)?/?$", row.get("repositoryUrl") or "", re.I)))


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
    if _is_console(row) and _CONSOLE.search(prompt):
        return len("codexcontrolconsole")
    return max((len(name) for name in _aliases(row)
                if re.search(r"(?<![a-z0-9_])" + re.escape(name) + r"(?![a-z0-9_])", prompt.lower())), default=0)


def _bound(row, url):
    try:
        configured = _url(row.get("repositoryUrl")).casefold()
    except ValueError:
        return False
    # Legacy RR catalog entry. Only the known same-owner rename on the
    # matching local project is eligible for chat reads. Never rewrite publish settings.
    owner, _, slug = configured.rpartition("/")
    return (configured == url.casefold() or
            slug == "random-realm" and Path(row["path"]).name.casefold() == "randomrealm2"
            and url.casefold() == owner + "/randomrealm2")


def _remote(reply, row, url, path, executable, running, zh):
    repo = row["id"]
    if not _bound(row, url):
        return reply("无法核对本机 origin 与 Console 登记的仓库地址，请检查仓库设置。" if zh else
                     "I couldn't match the local origin to the registered GitHub URL. Check the repository settings.", repo)
    name = url.removeprefix("https://github.com/")
    try:
        branch, content = read_github(executable, name, path)
    except AppSessionError:
        return reply(f"本机已找到 **{name}**，但未能连接 GitHub。请检查 Codex 登录和 GitHub 连接。" if zh else
                     f"Found **{name}** locally. Check the Codex sign-in and GitHub connection.", repo, url)
    except (ValueError, OSError, TypeError, KeyError, AttributeError, subprocess.SubprocessError):
        return reply(f"本机已找到 **{name}**，但 GitHub 读取失败。请检查默认分支上的文件路径和仓库权限。" if zh else
                     f"Found **{name}** locally. GitHub read failed. Check access and the file path on the default branch.", repo, url)
    text = (f"已在 GitHub 核实 **{name}**，默认分支为 `{branch}`。" if zh else
            f"Verified **{name}** on GitHub. The default branch is `{branch}`.")
    if path:
        text += (f"已读取 `{path}` 的开头。" if zh else f" I read the start of `{path}`.")
    if _is_console(row) and path == "app-manifest.json":
        try:
            version = json.loads(content)["version"]
            if isinstance(version, str) and re.fullmatch(r"\d+\.\d+\.\d+[\w.-]*", version):
                text += (f"\nGitHub 文件版本为 **{version}**。" if zh else f"\nThe GitHub manifest lists **{version}**.")
                if running:
                    text += (f"本机正在运行 **{running}**。" if zh else f" This PC is running **{running}**.")
        except (ValueError, TypeError, KeyError, RecursionError):
            pass
    result = reply(text, repo, url)
    result["github"] = True
    if path:
        result["repoFile"] = {"path": path, "ref": branch, "content": content}
    return result


def _versions(reply, row, url, name, executable, target, local, zh):
    result = reply("", row["id"], url)
    lines = [f"**{name}**" + (f" · {target}" if target else "")]
    hit = None
    def matches(v):
        number = v.lstrip("vV")
        return not target or number == target or target.count(".") == 1 and number.startswith(target + ".")
    data = {}
    if not _bound(row, url):
        lines.append("仓库地址与登记不符，未查询 GitHub。" if zh else
                     "The registered repository does not match origin. GitHub was not queried.")
    else:
        try:
            data = read_versions(executable, name)
        except (AppSessionError, ValueError, OSError, TypeError, KeyError, AttributeError, subprocess.SubprocessError):
            lines.append("未能连接 GitHub，请检查登录和仓库权限。" if zh else
                         "GitHub was unavailable. Check sign-in and repository access.")
    if data:
        result["github"] = True
        branch = data["branch"]
        commits = data.get("commits", [])
        hit = next((c for c in commits if matches(c[0])), None)
        if hit:
            version, sha = hit
            result["repoCommit"] = sha
            lines.append((f"GitHub 的 `{branch}` 分支有 **{version}** 版本提交 `{sha[:10]}`。" if zh else
                          f"GitHub branch `{branch}` has version commit **{version}** at `{sha[:10]}`."))
        elif "commits" in data:
            lines.append((f"`{branch}` 最近 20 条提交中未找到匹配的版本提交。" if zh else
                          f"No matching version commit in the last 20 commits on `{branch}`."))
            if commits:
                version, sha = commits[0]
                result["repoCommit"] = sha
                lines.append(("最近的版本提交 " if zh else "Latest version commit ") +
                             f"**{version}** (`{sha[:10]}`)")
        for key, label in (("releases", "GitHub Release"), ("tags", "Git 标签" if zh else "Git tag")):
            if key not in data:
                continue
            candidates = [v for v in data[key] if matches(v)]
            if candidates:
                value = (max(candidates, key=lambda v: tuple(map(int, v.lstrip("vV").split("."))))
                         if key == "tags" else candidates[0])
                lines.append(f"- {label} · **{value}**")
            else:
                if key == "releases":
                    note = "最近 20 条记录中没找到匹配的正式发布" if zh else "No matching stable release in the last 20 records"
                else:
                    note = "未找到匹配的版本标签" if zh else "No matching version tag found"
                lines.append(f"- {label} · {note}")
        missing = [label for key, label in (("commits", "提交" if zh else "commits"), ("releases", "Releases"),
                   ("tags", "标签" if zh else "tags")) if key not in data]
        if missing:
            lines.append(("未能核实 " if zh else "Could not verify ") + ", ".join(missing))
    if local and result.get("repoCommit") != local["versionCommitSha"]:
        lines.append(("本机最近的版本提交 " if zh else "Latest local version commit ") +
                     f"**{local['version']}** (`{local['versionCommitSha'][:10]}`)")
    result["text"] = "\n".join(lines)
    return result


def lookup(catalog, prompt, previous="", *, git=None, github_executable=None, running="", local_only=False,
           previous_game=False):
    """Use configured roots only. Neither user text nor model output becomes a Git argument."""
    if not catalog or len(prompt) > 480:
        return None
    version_query = version_question(prompt)
    if not version_query and (len(prompt) > 240 or "\n" in prompt):
        return None
    detail = _DETAIL.search(prompt)
    console = _CONSOLE.search(prompt)
    clean = _NUMBER.sub(" ", prompt)
    files = [m.group() for m in _FILE.finditer(clean) if m.group().lower() != "github.com"]
    github = _GITHUB.search(prompt)
    lookup_requested = _LOOKUP.search(prompt)
    wants_file = files or _FILE_NOUN.search(prompt)
    file_question = (files or github and wants_file) and (previous or console or github) and (
        re.search(r"呢|[?？]|\bwhat about\b", prompt, re.I) or files and prompt.strip() == files[0])
    if not (version_query or detail or file_question or lookup_requested and (mentions_project(prompt) or files)):
        return None
    if re.search(r"生图|画一|生成|写代码|修复|修改|怎么|如何|解释|分析|\b(?:draw|generate|explain|write|edit|how|analyze)\b", prompt, re.I):
        return None
    zh = bool(re.search(r"[\u3400-\u9fff]", prompt))
    def reply(text, repo="", url=""):
        return {"localRepo": True, "repoId": repo, "repoUrl": url, "text": text,
                "usage": {}, "recorded": True}
    try:
        rows = [row for row in catalog() if row.get("enabled", True) and row.get("path") and row.get("id")]
    except (ValueError, OSError, KeyError, TypeError):
        return reply("暂时无法读取 Console 仓库列表。" if zh else "The Console repository list is unavailable.")
    # A filename or folder inside a path isn't a project alias.
    project_prompt = _FILE.sub("", clean)
    # A real project called Random Rope takes priority over a dictation alias.
    if version_query and _GAME.search(project_prompt) and any(
            Path(row["path"]).name.casefold() == "randomrealm2" for row in rows):
        if not (re.search(r"\brandom[\s-]+rope\b", project_prompt, re.I)
                and any(_match(row, "Random Rope") > 2 for row in rows)):
            project_prompt += " RandomRealm2"
    ranked = [(_match(row, project_prompt), row) for row in rows]
    best = max((score for score, _ in ranked), default=0)
    matches = [row for score, row in ranked if best and score == best]
    referent = re.search(r"这个仓库|这个项目|该仓库|\b(?:this|that) (?:repo|repository)\b", prompt, re.I)
    # A version follow-up may also refer to the previous game's Notion lookup.
    # An unknown project or an explicitly disabled Console must not inherit it.
    remaining = _GITHUB.sub("", project_prompt)
    follow_up = referent or not _REPO.search(remaining)
    if version_query and not matches:
        follow_up = follow_up and _version_followup(remaining)
        if previous_game and follow_up and not previous:
            matches = [r for r in rows if Path(r["path"]).name.lower() == "randomrealm2"]
    if wants_file and not referent:
        remaining = _LOOKUP.sub("", _FILE_NOUN.sub("", remaining))
        remaining = re.sub(r"\b(?:the|a|my|me|please|on|from|and|what|about|can|you|could|its|also|now|next)\b", "", remaining, flags=re.I)
        follow_up = follow_up and not re.search(r"[A-Za-z0-9_-]", remaining)
    if not matches and previous and not console and (detail or files or github or version_query) and follow_up:
        matches = [row for row in rows if row["id"] == previous]
    if not matches:
        if not (console or _REPO.search(prompt) and re.search(r"我的|本机|本地|\b(?:my|local)\b", prompt, re.I)):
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
    explicit = [target for target in _OWNER_REPO.findall(prompt) if target not in files]
    if any(target.removesuffix(".git").casefold() != name.casefold() for target in explicit):
        return reply("请指定已在 Console 登记的仓库全名。" if zh else
                     "Specify the full repository name registered in Console.")
    remote_version = (version_query and not wants_file and not local_only and not _LOCAL.search(prompt)
                      and not _NO_REMOTE.search(prompt) and not re.search(r"地址|链接|\burl\b", prompt, re.I))
    if not remote_version and not local_only and not _NO_REMOTE.search(prompt) and (
            wants_file or github and not re.search(r"地址|链接|\burl\b", prompt, re.I)):
        if _LOCAL.search(prompt) and not github:
            return reply("只能核对本机 Git 信息。读取文件请指定 GitHub 路径，或附上本机文件。" if zh else
                         "I can check local Git metadata. Specify a GitHub path or attach a local file to read it.", row["id"], url)
        path = files[0] if files else ""
        if path.lower() in ("readme", "readme.md"):
            path = "README.md"
        if (len(files) > 1 or path and not readable(path)
                or not path and re.search(r"[/\\]|\.[a-zA-Z]", _OWNER_REPO.sub("", prompt))):
            return reply("请一次指定一个仓库内的普通文本文件，例如 README.md。" if zh else
                         "Specify one relative text file at a time, such as README.md.", row["id"], url)
        if not path and _is_console(row):
            path = "app-manifest.json"
        elif not path and wants_file:
            path = "README.md"
        return _remote(reply, row, url, path, github_executable, running, zh)
    try:
        ref = read(root, "symbolic-ref", "--short", "HEAD")
        if re.fullmatch(r"[\w./-]{1,120}", ref):
            branch = ref
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    if not remote_version and detail and len(_DETAIL.findall(prompt)) == 1:
        topic = detail.group(0).lower()
        if topic in ("分支", "branch") and branch:
            return reply(f"**{name}** 当前在 `{branch}` 分支。" if zh else
                         f"**{name}** is on `{branch}`.", row["id"])
        if topic in ("最新提交", "提交号", "提交哈希", "commit", "head"):
            return reply(f"**{name}** 的本机最新提交是 `{head[:10]}`。" if zh else
                         f"Local HEAD for **{name}** is `{head[:10]}`.", row["id"])
        if topic in ("地址", "链接", "url") and url:
            return reply(url, row["id"], url)
    local = None
    try:
        log = read(root, "log", "--first-parent", "--max-count=64", "--format=%H%x00%s", "HEAD")
        local = parse_commit_history(head, log)
        version = local["version"]
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    if remote_version:
        number = _NUMBER.search(prompt)
        return _versions(reply, row, url, name, github_executable, number[1] if number else "", local, zh)
    if detail and len(_DETAIL.findall(prompt)) == 1 and detail.group(0).lower() in ("版本", "version") and version:
        return reply(f"**{name}** 最近的本机版本提交是 **{version}**。" if zh else
                     f"The latest local version commit for **{name}** is **{version}**.", row["id"])
    lines = [f"在本机找到了 **{name}**。" if zh else f"I found **{name}** on this PC."]
    if _is_console(row) and running:
        lines.append((f"- 本机正在运行 Codex Console **{running}**" if zh else f"- Running Codex Console **{running}**"))
    if branch:
        lines.append(("- 当前分支 " if zh else "- Branch ") + branch)
    lines.append(("- 本机最新提交 " if zh else "- Local HEAD ") + head[:10])
    if version:
        lines.append(("- 最近的版本提交 " if zh else "- Latest version commit ") + version)
    if _is_console(row):
        lines.append("这里能核对项目，无法看到实时窗口。可继续问「查看 GitHub 上的 README.md」。" if zh else
                     "I can check the project but can't see your live window. Try “Read README.md”.")
    else:
        lines.append("仅读取了本机 Git 信息，未检查远端更新或源代码。" if zh else
                     "I checked local Git metadata only. Remote changes and source files were not inspected.")
    return reply("\n".join(lines), row["id"], url)
