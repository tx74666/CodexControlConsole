"""The scene, not file recency or the editable library, decides what is shown."""
import io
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
