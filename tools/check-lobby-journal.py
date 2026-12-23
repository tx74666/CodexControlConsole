"""Offline lobby journal regression tests. No real credentials, network or user files."""
import base64
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import lobby_journal as journal


def article(number=1, **changes):
    row = dict(id=f"{number:032x}", section="news", date="2026-12-22",
               title="Welcome", body="第一段。\n\nSecond paragraph 🌏", published=True)
    return {**row, **changes}


class JournalTests(unittest.TestCase):
    def setUp(self):
        self.file = Path(self.enterContext(tempfile.TemporaryDirectory())) / "nested" / "draft.json"
        self.enterContext(patch("socket.create_connection", side_effect=AssertionError("Network forbidden")))
        self.enterContext(patch("subprocess.Popen", side_effect=AssertionError("Process forbidden")))
        self.git = self.enterContext(patch("subprocess.run", return_value=Mock(
            stdout="password=test-only\n", returncode=0)))
        self.http = self.enterContext(patch("urllib.request.build_opener"))
        self.http.return_value.open.side_effect = self.request
        self.login = "tx74666"
        self.repo = dict(id=1506333230, full_name="tx74666/RandomRealm-Journal",
                         private=False, default_branch="main")
        self.remote = dict(sha=journal.INITIAL_SHA, encoding="base64", content="")
        self.puts = []
        self.error = None

    def request(self, req, timeout):
        self.assertGreater(timeout, 0)
        self.assertEqual(req.get_header("Authorization"), "Bearer test-only")
        root = "https://api.github.com/repos/tx74666/RandomRealm-Journal"
        path = root + "/contents/journal.json"
        if req.get_method() == "GET":
            reply = {"https://api.github.com/user": {"login": self.login}, root: self.repo,
                     path + "?ref=main": self.remote}[req.full_url]
        else:
            self.assertEqual((req.get_method(), req.full_url), ("PUT", path))
            data = json.loads(req.data)
            self.assertEqual(data["branch"], "main")
            self.assertEqual(data["sha"], self.remote["sha"])
            self.puts.append(data)
            if self.error:
                raise self.error
            self.remote.update(sha=f"{len(self.puts):040x}", content=data["content"])
            reply = {"content": {"sha": self.remote["sha"]}}
        return io.BytesIO(json.dumps(reply).encode())

    def save(self, entries, revision="initial"):
        return journal.journal(self.file, "save", dict(entries=entries, revision=revision))["revision"]

    def publish(self, revision):
        return journal.journal(self.file, "publish", {"revision": revision})

    def test_save_round_trip_is_local_only(self):
        initial = journal.journal(self.file, "load")
        self.assertEqual(initial["entries"], [])
        self.assertFalse(self.file.exists())
        with self.assertRaises(ValueError):
            self.publish(initial["revision"])
        rows = [article(), article(2, published=False, title="", body="", date="")]
        rev = self.save(rows)
        self.assertNotEqual(rev, initial["revision"])
        state = journal.journal(self.file, "load")
        self.assertEqual((state["entries"], state["revision"], state["lastPublished"]), (rows, rev, ""))
        self.git.assert_not_called()
        self.http.assert_not_called()

    def test_invalid_save_never_replaces_drafts(self):
        rev = self.save([article(title="🌏" * 40, body="文" * 12000)])
        before = self.file.read_bytes()
        for rows in (None, [article(), article()], [article(i) for i in range(61)],
                     [article(id="invalid")], [article(published=1)], [article(section="other")],
                     [article(date="2026-02-29")], [article(date="20261222")],
                     [article(title="line\nbreak")], [article(body="x\x00y")],
                     [article(title="🌏" * 40 + "x")], [article(body="x" * 12001)],
                     [article(body=9)], [article(extra=True)], [{}]):
            with self.subTest(case=str(rows)[:60]), self.assertRaises(ValueError):
                self.save(rows, rev)
            self.assertEqual(self.file.read_bytes(), before)
        self.git.assert_not_called()

    def test_public_projection_and_next_sha(self):
        rows = [article(section="featured"), article(2, title="private draft", published=False),
                article(3, section="log"), article(4)]
        rev = self.save(rows)
        published = self.publish(rev)
        self.assertTrue(published["lastPublished"])
        self.assertEqual(self.publish(rev), published)
        self.assertEqual(len(self.puts), 1)
        self.assertEqual(self.git.call_count, 1)
        raw = base64.b64decode(self.puts[0]["content"], validate=True)
        public = [{k: v for k, v in row.items() if k != "published"} for row in rows if row["published"]]
        self.assertEqual(json.loads(raw), dict(version=1, revision=rev, entries=public))
        self.assertNotIn(b"private draft", raw)
        self.assertEqual(journal.journal(self.file, "load")["entries"], rows)
        sha = self.remote["sha"]
        self.publish(self.save([article(5)], rev))
        self.assertEqual(self.puts[1]["sha"], sha)

    def test_incomplete_and_oversized_feed_fail_before_auth(self):
        rev = "initial"
        for rows in ([article(body=" ")], [article(title="")], [article(date="")],
                     [article(i, body="文" * 12000) for i in range(23)]):
            rev = self.save(rows, rev)
            with self.assertRaises(ValueError):
                self.publish(rev)
        self.git.assert_not_called()
        self.http.assert_not_called()

    def test_stale_tab_and_publish_override_are_rejected(self):
        first = self.save([article()])
        latest = self.save([article(2)], first)
        before = self.file.read_bytes()
        with self.assertRaises(journal.JournalConflict):
            self.save([], first)
        with self.assertRaises(journal.JournalConflict):
            self.publish(first)
        with self.assertRaises(ValueError):
            journal.journal(self.file, "publish", {"revision": latest, "entries": []})
        self.assertEqual(self.file.read_bytes(), before)
        self.git.assert_not_called()

    def test_wrong_identity_or_repository_never_writes(self):
        rev = self.save([article()])
        self.login = "someone-else"
        with self.assertRaises(ValueError):
            self.publish(rev)
        self.login = "tx74666"
        for field, value in (("id", 0), ("private", True), ("default_branch", "other"), ("full_name", "other")):
            with patch.dict(self.repo, {field: value}), self.assertRaises(ValueError):
                self.publish(rev)
        self.assertEqual(self.puts, [])

    def test_remote_conflicts_leave_saved_revision_intact(self):
        rev = self.save([article()])
        before = self.file.read_bytes()
        with patch.dict(self.remote, sha="f" * 40), self.assertRaises(journal.JournalConflict):
            self.publish(rev)
        self.assertEqual(self.puts, [])
        for code in (409, 422):
            self.error = HTTPError("test", code, "Conflict", {}, None)
            with self.assertRaises(journal.JournalConflict):
                self.publish(rev)
            self.assertEqual(self.file.read_bytes(), before)

    def test_lost_acknowledgement_reconciles_without_second_put(self):
        rev = self.save([article()])
        before = self.file.read_bytes()
        self.error = TimeoutError()
        with self.assertRaises(TimeoutError):
            self.publish(rev)
        self.assertEqual(self.file.read_bytes(), before)
        self.remote.update(sha="a" * 40, content="\n".join(self.puts[0]["content"][i:i+60]
                           for i in range(0, len(self.puts[0]["content"]), 60)))
        self.assertTrue(self.publish(rev)["lastPublished"])
        self.assertEqual(len(self.puts), 1)
        self.assertEqual(json.loads(self.file.read_bytes())["sha"], self.remote["sha"])


if __name__ == "__main__":
    unittest.main()
