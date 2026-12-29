"""Synthetic project checks. No user history, HTTP service or scheduled work."""
from io import BytesIO
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import console_team as team


class TeamTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        (self.home / "sessions").mkdir()
        self.db = sqlite3.connect(self.home / "state_5.sqlite")
        self.addCleanup(self.db.close)
        self.db.execute("create table threads(id,rollout_path,name,cwd,updated_at,archived,agent_path)")

    def row(self, name="Team", root="Project", age=2, owner=True, archived=0, sub=None):
        uid = str(uuid4())
        f = self.home / "sessions" / ("rollout-test-" + uid + ".jsonl")
        self.db.execute("insert into threads values(?,?,?,?,?,?,?)",
                        (uid, str(f), name, str(self.home / root), time.time() - age, archived, sub))
        self.db.commit()
        self.event(f, "session_meta", id=uid if owner else str(uuid4()))
        return f

    def event(self, f, typ, **payload):
        with f.open("a", encoding="utf-8") as stream:
            stream.write(json.dumps({"timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                                     "type": typ, "payload": payload}) + "\n")

    def read(self, **kw):
        return team.snapshot(home=self.home, **kw)["items"]

    def test_visibility_and_latest_turn(self):
        f = self.row()
        self.event(f, "event_msg", type="agent_message", message="【可试玩】First test", phase="final_answer")
        self.event(f, "event_msg", type="task_complete")
        self.assertEqual(self.read()[0]["tag"], "test")
        self.event(f, "event_msg", type="task_started")
        self.event(f, "response_item", type="message", role="user", content=[{"type":"input_text","text":"hidden"}])
        self.event(f, "response_item", type="reasoning", summary="hidden")
        self.event(f, "response_item", type="function_call_output", output="hidden")
        self.assertEqual(self.read()[0]["note"], "")
        self.event(f, "response_item", type="message", role="assistant", phase="commentary",
                   content=[{"type":"output_text","text":"【等交接】Editing tiles"}])
        self.event(f, "event_msg", type="token_count", message="hidden")
        r = self.read()[0]
        self.assertEqual((r["state"], r["tag"], r["note"]), ("active", "wait", "Editing tiles"))
        self.assertNotIn(str(self.home), str(r))
        self.event(f, "event_msg", type="agent_message", message="password=hidden", phase="final_answer")
        self.assertEqual(self.read()[0]["note"], "")

    def test_project_and_window(self):
        self.row("A")
        self.row("B", "Other")
        self.row("C", age=86420)
        self.row("D", archived=1)
        self.row("E", sub="/root/a")
        self.row(None)
        self.assertEqual(len(self.read()), 2)
        self.assertEqual([r["name"] for r in self.read(current=self.home / "Project")], ["A"])

    def test_scope_and_partial(self):
        f = self.row(owner=False)
        self.event(f, "event_msg", type="agent_message", message="should not escape", phase="final")
        self.row("Truncated").open("ab").close()
        self.row("tail").write_bytes(b"{")
        self.assertEqual(sum(r["state"] == "unknown" for r in self.read()), 2)
        self.assertNotIn("should not escape", str(self.read()))
        self.assertTrue(team.snapshot(home=self.home)["partial"])
        self.assertNotIn("user", team._clean("https://example.invalid/user", 100))
        self.assertFalse(team._clean("secret = 123", 100))

    def test_missing_history(self):
        self.assertEqual(team.snapshot(home=self.home/"missing")["error"], "unavailable")

    def test_progress_behind_large_tool_output_and_compaction(self):
        f = self.row()
        self.event(f, "event_msg", type="agent_message", phase="commentary", message="【等交接】Ready for review")
        self.event(f, "response_item", type="custom_tool_call_output", output="x" * (team.TAIL + 100))
        self.event(f, "event_msg", type="item_completed", item={"type":"message", "text":"x" * 80000})
        self.event(f, "compacted", replacement_history=["not visible" * 12000])
        r = self.read()[0]
        self.assertEqual((r["state"], r["tag"], r["note"]), ("active", "wait", "Ready for review"))
        self.event(f, "event_msg", type="task_complete")
        self.assertEqual(self.read()[0]["state"], "idle")
        self.event(f, "event_msg", type="task_started")
        self.event(f, "response_item", type="function_call_output", output="y" * (team.TAIL + 100))
        r = self.read()[0]
        self.assertEqual((r["state"], r["tag"], r["note"]), ("active", "", ""))

    def test_oversized_user_and_unfinished_records_never_revive_old_progress(self):
        f = self.row()
        self.event(f, "event_msg", type="agent_message", phase="commentary", message="Old note")
        self.event(f, "response_item", type="message", role="user", content=["x" * 80000])
        result = team.snapshot(home=self.home)
        self.assertTrue(result["partial"])
        self.assertEqual(result["items"][0]["note"], "")
        self.event(f, "event_msg", type="agent_message", phase="commentary", message="Later note")
        with f.open("ab") as out:
            out.write(b'{"partial":')
        self.assertEqual(self.read()[0]["state"], "unknown")
        self.assertEqual(self.read()[0]["note"], "")

    def test_reverse_reader_keeps_utf8_and_stops_at_latest_note(self):
        f = self.row()
        self.event(f, "event_msg", type="agent_message", phase="commentary", message="最新进展")
        with patch.object(team, "_BLOCK", 7):
            self.assertEqual(self.read()[0]["note"], "最新进展")
        payload = "一行\n第二行\n短行\n".encode()
        for block in range(1, len(payload) + 1):
            with patch.object(team, "_BLOCK", block):
                lines = team._recent_lines(BytesIO(payload), 0, len(payload), team._ScanBudget())
                self.assertEqual(list(lines), payload.splitlines()[::-1])
        payload = b"z" * (2 * team.TAIL) + b"\nlatest\n"
        budget = team._ScanBudget()
        lines = team._recent_lines(BytesIO(payload), 0, len(payload), budget)
        self.assertEqual(next(lines), b"latest")
        self.assertEqual(budget.remaining, team._EXTRA_PER_SNAPSHOT)

    def test_budget_does_not_starve_other_chats(self):
        for name in ("A", "B"):
            f = self.row(name)
            self.event(f, "event_msg", type="agent_message", phase="commentary", message="Current")
            self.event(f, "response_item", type="function_call_output", output="x" * 1100)
        f = self.row("C")
        self.event(f, "event_msg", type="agent_message", phase="commentary", message="Small")
        with patch.multiple(team, TAIL=1024, _BLOCK=512, _EXTRA_PER_SNAPSHOT=512):
            result = team.snapshot(home=self.home)
            self.assertTrue(result["partial"])
            self.assertCountEqual([x["note"] for x in result["items"]], ["Current", "", "Small"])
        with patch.multiple(team, TAIL=1024, _BLOCK=512, _EXTRA_PER_CHAT=16):
            self.assertCountEqual([x["note"] for x in self.read()], ["", "", "Small"])


if __name__ == "__main__":
    unittest.main()
