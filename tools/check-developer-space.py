"""The scene, not file recency or the editable library, decides what is shown."""
import io
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from developer_space import ART, CONTENT, SCENE, DeveloperSpace


class SceneTest(unittest.TestCase):
    def write(self, name, data):
        target = self.root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(data, encoding="utf-8")
        return target

    def asset(self, name, guid, body):
        path = f"{CONTENT}/{name}.asset"
        self.write(path + ".meta", "guid: " + guid + "\n")
        return self.write(path, "--- !u!114 &11400000\nMonoBehaviour:\n" + body)

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.write("ProjectSettings/ProjectVersion.txt", "m_EditorVersion: 6000.0\n")
        self.write(SCENE, "--- !u!1001 &124\nPrefabInstance:\n"
                   "      propertyPath: m_Name\n      value: Welcome\n"
                   "      propertyPath: m_Content\n      value: \n"
                   "      objectReference: {fileID: 11400000, guid: " + "a"*32 + ", type: 2}\n")
        self.asset("bound", "a"*32, "  m_Presentation: {fileID: 11400000, guid: " + "b"*32 + ", type: 2}\n")
        self.edition = self.asset("pages", "b"*32,
            "  m_ImagePages:\n  - m_Title: Live\n    m_Image: {fileID: 2800000, guid: " + "c"*32 +
            ", type: 3}\n  m_TextPages:\n  - m_Title: Hello\n    m_ChineseTitle: 欢迎\n    m_Body: Saved text\n")
        self.asset("unrelated", "d"*32, "  m_Title: Obsolete\n")
        self.image = self.root / ART[1] / "fixture.png"
        self.write(str(self.image) + ".meta", "guid: " + "c"*32 + "\n")
        Image.new("RGB", (500, 100), "blue").save(self.image)
        self.reader = DeveloperSpace(self.root)

    def test_saved_revision_and_media(self):
        initial = self.reader.snapshot()
        self.assertTrue(initial["connected"])
        self.assertNotIn("Obsolete", str(initial))
        self.assertNotIn(str(self.root), str(initial))
        self.assertNotIn("guid", json.dumps(initial))
        board, = initial["boards"]
        self.assertEqual(board["texts"][0]["titleZh"], "欢迎")
        query = "id=" + board["pictures"][0]["image"] + "&size="
        self.assertEqual(self.reader.image(query + "full")[0], self.image.read_bytes())
        thumb, mime = self.reader.image(query + "thumb")
        self.assertEqual(mime, "image/png")
        self.assertLessEqual(Image.open(io.BytesIO(thumb)).width, 256)
        self.edition.write_text(self.edition.read_text(encoding="utf-8").replace("Live", "Edited"), encoding="utf-8")
        changed = self.reader.snapshot()
        self.assertNotEqual(initial["revision"], changed["revision"])
        self.assertEqual(changed["boards"][0]["pictures"][0]["title"], "Edited")
        self.image.unlink()
        self.assertEqual(self.reader.snapshot()["missing"], 1)
        with self.assertRaises(ValueError):
            self.reader.image(query + "full")

    def test_member_status_source_and_saved_directory(self):
        source = "3f787b84539f810c8e55cac66f0d7d4b"
        pages = ("  m_SourceReference: https://app.notion.com/p/" + source + "\n"
                 "  m_ImagePages: []\n  m_TextPages:\n"
                 "  - m_Title: Person\n    m_Body: Others\n"
                 "  - m_Title: History\n    m_Body: Past work\n"
                 "  m_Chapters:\n  - m_Id: g\n    m_Title: Others\n"
                 "  - m_Id: person\n    m_ParentId: g\n    m_TextStart: 0\n    m_TextCount: 1\n"
                 "  - m_Id: history\n    m_ParentId: person\n    m_TextStart: 1\n    m_TextCount: 1\n"
                 "  m_HomePages:\n  - m_IsDirectory: 1\n    m_Title: Member Area\n"
                 "    m_Columns:\n    - m_ChapterId: g\n      m_ChildIds: [person]\n")
        edition = self.asset("pages", "b"*32, pages)
        before = self.reader.snapshot()["boards"][0]
        self.assertEqual(before["directory"]["groups"], [])
        self.assertFalse(before["texts"])
        sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
        roster = {"schema": 1, "sourceId": source, "sourceEditedUtc": "2026-12-17T05:19:23Z",
                  "reviewedOn": "2026-12-29", "baseEditionSha256": sha(edition),
                  "baseContentSha256": sha(edition.with_name("bound.asset")),
                  "groups": [{"name": "Others", "nameZh": "其他", "members": [
                      {"id": "f"*32, "name": "Person", "role": "Guest", "info": "", "codes": [],
                       "children": [{"title": "History", "id": "e"*32, "body": "Past work"}]}]}]}
        file = self.write("Tools/DeveloperSpace/MemberArea.json", json.dumps(roster))
        reviewed = self.reader.snapshot()["boards"][0]
        self.assertEqual(before["key"], reviewed["key"])
        self.assertTrue(reviewed["directory"]["pending"])
        self.assertEqual(reviewed["directory"]["groups"][0]["members"][0]["id"], "f"*32)
        self.assertIn("Guest", reviewed["texts"][0]["body"])
        roster["groups"][0]["members"] *= 2
        file.write_text(json.dumps(roster), encoding="utf-8")
        self.assertFalse(self.reader.snapshot()["boards"][0]["directory"]["groups"])
        roster["groups"][0]["members"].pop()
        file.write_text(json.dumps(roster), encoding="utf-8")
        self.asset("pages", "b"*32, pages + "\n")
        self.assertFalse(self.reader.snapshot()["boards"][0]["directory"]["groups"])
        self.asset("pages", "b"*32, pages.replace("Member Area", "Member Area · 2026-12-17"))
        saved = self.reader.snapshot()["boards"][0]["directory"]
        self.assertFalse(saved["pending"])
        self.assertEqual(saved["date"], "2026-12-17")
        self.assertEqual(saved["groups"][0]["members"][0]["children"], [1])

    def test_no_path_access_or_stale_fallback(self):
        self.reader.snapshot()
        for query in ("id=../../secret&size=full", "id=1&id=2&size=full", "path=foo&size=thumb"):
            with self.assertRaises(ValueError):
                self.reader.image(query)
        self.edition.unlink()
        broken = self.reader.snapshot()
        self.assertEqual(broken["skipped"], 1)
        self.assertFalse(broken["connected"])
        self.assertFalse(DeveloperSpace(self.root / "absent").snapshot()["connected"])


if __name__ == "__main__":
    unittest.main()
