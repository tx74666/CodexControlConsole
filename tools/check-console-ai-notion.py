"""Read-only desktop Notion lookup regression tests. No accounts or network."""
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import console_ai_notion as notion
from workflow_models import WorkflowModelError

INDEX = "12345678-1234-4123-8888-123456789012"
COPY = "22222222-1234-4123-8888-123456789012"
PRIMARY = "33333333-1234-4123-8888-123456789012"
URL = "https://app.notion.com/p/" + PRIMARY.replace("-", "")


def page(pid, title, text, parent="Random Realm"):
    return {"title": title, "id": pid, "metadata": {"type": "page"}, "text":
            f'<ancestor-path><parent-page title="{parent}"/></ancestor-path><content>\n{text}\n</content>'}


class NotionTests(unittest.TestCase):
    def setUp(self):
        self.reader = Mock()
        self.reader.search.return_value = [(COPY, "Agent.md"), (INDEX, "Agent.md")]
        self.pages = {
            COPY: page(COPY, "Agent.md", "Mira backup.", "Snapshot"),
            INDEX: page(INDEX, "Agent.md", f'''Unrelated private section
| <mention url="{URL}">Parkour</mention> | <mention url="https://app.notion.com/p/{COPY}">Parkour</mention> |
Mira has blue eyes.
<image source="notion-file-block://reference?secret" />
Cosha has purple hair.
Randy is a black cat.
'''),
            PRIMARY: page(PRIMARY, "Parkour", "Jump across the roof."),
        }
        self.reader.fetch.side_effect = self.pages.__getitem__

    def test_scope_and_text_only(self):
        self.assertEqual(notion.Reader.tools, ("notion.search", "notion.fetch"))
        with self.assertRaises(ValueError):
            notion.Reader("unused", ".")._read_tool("notion.notion-update-page", {})
        sources = notion._lookup(self.reader, "读一下Notion再画 Mira、COSHA 和黑猫大王")
        self.reader.search.assert_called_once_with("Agent.md")
        self.assertEqual([s["id"] for s in sources], [INDEX])
        request = {"input": [{"role": "user", "content": [{"type": "input_image"}]}], "instructions": "Draw."}
        notion.include(request, sources)
        self.assertEqual(request["input"][0]["content"][0]["type"], "input_image")
        ref = request["input"][0]["content"][-1]["text"]
        for marker in ("purple hair", "blue eyes", "black cat"):
            self.assertIn(marker, ref)
        for marker in ("private", "backup", "secret", "notion-file-block", INDEX):
            self.assertNotIn(marker, json.dumps(request))
        self.assertNotIn("Mira", request["instructions"])

    def test_directory_and_page_link(self):
        sources = notion._lookup(self.reader, "从 Notion 看看 RR 的跑酷")
        self.assertEqual(sources[-1]["id"], PRIMARY)
        self.reader.reset_mock()
        self.assertEqual(notion._lookup(self.reader, URL + "?pvs=4")[0]["title"], "Parkour")
        self.reader.search.assert_not_called()
        self.reader.fetch.assert_called_once_with(PRIMARY)

    def test_search_and_ambiguity(self):
        self.reader.search.return_value = [(PRIMARY, "Demo")]
        self.assertEqual(notion._lookup(self.reader, '请查 Notion “Demo”')[0]["id"], PRIMARY)
        self.reader.search.assert_called_once_with("Demo")
        self.reader.search.return_value *= 2
        with self.assertRaises(WorkflowModelError) as cm:
            notion._lookup(self.reader, 'Search Notion "Demo"')
        self.assertEqual(cm.exception.code, "ai_notion_ambiguous")

    def test_project_reads_current_page_instead_of_returning_index_titles(self):
        for term, title in (("我的RR是什么游戏？", "Game Intro"), ("RR 做到哪了", "Progress"),
                            ("RandomRealm2 的计划", "Plan"), ("我的游戏有哪些小游戏", "Mini Games")):
            with self.subTest(title=title):
                self.pages[INDEX] = page(INDEX, "Agent.md", f'| <mention url="{URL}">01｜{title}</mention> |')
                live = "\n".join(f"Milestone {i}" for i in range(12)) + "\nlive body"
                self.pages[PRIMARY] = page(PRIMARY, title, live)
                self.reader.reset_mock()
                result = notion._lookup(self.reader, term, project=True)
                self.reader.search.assert_called_once_with("Agent.md")
                self.assertEqual(result[0]["id"], PRIMARY)
                if title != "Mini Games":
                    self.assertEqual(result[0]["excerpt"], live)
                else:
                    self.assertTrue(result[0]["excerpt"].startswith("Milestone 0"))
                self.assertEqual(result[0]["projectTerms"], [title])
                self.pages[PRIMARY] = page(PRIMARY, title, "edited after first reply")
                self.assertIn("edited after", notion._lookup(self.reader, term, project=True)[0]["excerpt"])

    def test_project_followup_reloads_only_canonical_terms(self):
        result = notion._lookup(self.reader, "Mira的发色？", project=True)
        self.assertEqual(result[0]["projectTerms"], ["Mira"])
        self.pages[INDEX] = page(INDEX, "Agent.md", "Mira has new eyes.\nCosha has purple hair.")
        reply = notion._lookup(self.reader, "那她的眼睛呢？", project=True, previous=["Mira", "unsafe title", URL])
        self.assertEqual(reply[0]["excerpt"], "Mira has new eyes.")
        self.assertEqual(reply[0]["projectTerms"], ["Mira"])
        self.assertEqual(notion._lookup(self.reader, "那COSHA呢？", project=True,
                                       previous=["Mira"])[0]["projectTerms"], ["Cosha"])
        self.assertTrue(all(call.args == ("Agent.md",) for call in self.reader.search.call_args_list))

    def test_project_does_not_search_workspace_with_arbitrary_text(self):
        with self.assertRaises(WorkflowModelError) as cm:
            notion._lookup(self.reader, 'private "draft" ' + URL, project=True)
        self.assertEqual(cm.exception.code, "ai_notion_missing")
        self.reader.search.assert_called_once_with("Agent.md")
        self.assertNotIn(PRIMARY, [c.args[0] for c in self.reader.fetch.call_args_list])

    def test_no_fallback_to_backup_or_guess(self):
        self.reader.search.return_value = [(COPY, "Agent.md")]
        with self.assertRaises(WorkflowModelError) as cm:
            notion._lookup(self.reader, "Mira")
        self.assertEqual(cm.exception.code, "ai_notion_index")
        self.reader.search.return_value = [(INDEX, "Agent.md")]
        self.pages[INDEX] = page(INDEX, "Agent.md", "Cosha only")
        with self.assertRaises(WorkflowModelError) as cm:
            notion._lookup(self.reader, "Mira 和 Cosha")
        self.assertEqual(cm.exception.code, "ai_notion_missing")


if __name__ == "__main__":
    unittest.main()
