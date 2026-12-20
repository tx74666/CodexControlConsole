"""Read the saved DeveloperSpace scene without launching or writing to Unity."""
import hashlib
import io
import json
import os
import re
import threading
from pathlib import Path
from urllib.parse import parse_qs

import yaml

from dev_room_media import MAX_MEDIA_BYTES, inspect_image
from unity_dev_room_documents import _link_or_reparse, _meta, _path, _read, _workspace


SCENE = "Assets/Scenes/Main/DeveloperSpace.unity"
CONTENT = "Assets/GameData/Builds/DeviceEditor"
ART = ("Assets/Art/Images/UI/DevsRealm", "Assets/Resources/UI/DevsRealm")
GUID = r"[0-9a-f]{32}"
CONTENT_REF = re.compile(
    r"(?:^ +propertyPath: m_Content\n +value: [^\n]*\n +objectReference: |^  m_Content: )"
    r"\{fileID: 11400000, guid: (" + GUID + r"),", re.M)
TEXTURE_REF = re.compile(
    r"^ +propertyPath: m_Texture\n +value: [^\n]*\n +objectReference: "
    r"\{fileID: 2800000, guid: (" + GUID + r"),", re.M)


class _AssetLoader(yaml.BaseLoader):
    # All display fields are strings. Unity references use file IDs as keys.
    def compose_node(self, parent, index):
        if self.check_event(yaml.AliasEvent) or self.peek_event().anchor:
            raise ValueError("Unexpected YAML reference")
        return super().compose_node(parent, index)


def _objects(root, path):
    raw, _ = _read(root, path, 2 * 1024 * 1024)
    parts = re.split(r"^--- !u!114 &(-?\d+)\s*$", raw.decode("utf-8-sig"), flags=re.M)
    objects = {}
    for key, part in zip(parts[1::2], parts[2::2]):
        item = yaml.load(part, Loader=_AssetLoader)["MonoBehaviour"]
        if key in objects or not isinstance(item, dict):
            raise ValueError("Invalid display object")
        objects[key] = item
    return objects


def _stamp(path):
    info = path.stat()
    return info.st_mtime_ns, info.st_size


def _index(root, folder, endings, previous, current):
    """Restrict GUID lookup to the game's display assets, never a project-wide search."""
    result = {}
    try:
        base = _path(root, folder)
    except FileNotFoundError:
        return result
    for directory, children, files in os.walk(base):
        parent = Path(directory)
        children[:] = [name for name in children if not _link_or_reparse(parent / name)]
        for name in files:
            if not name.lower().endswith(endings):
                continue
            path = parent / name
            if _link_or_reparse(path):
                continue
            relative = path.relative_to(root).as_posix()
            stamp = _stamp(path)
            try:
                old = previous.get(relative)
                guid = old[1] if old and old[0] == stamp else _meta(root, relative)[0]
            except (OSError, ValueError):
                continue
            current[relative] = stamp, guid
            result[guid] = relative[:-5] if guid not in result else None
    return result


def _page(item, image):
    return {"title": item.get("m_Title", ""), "titleZh": item.get("m_ChineseTitle", ""),
            "body": item.get("m_Body", ""), "bodyZh": item.get("m_ChineseBody", ""),
            "image": image((item.get("m_Image") or {}).get("guid"))}


def _board(root, paths, guid, name, key, image):
    objects = _objects(root, paths[guid])
    content = objects["11400000"]
    presentation = (content.get("m_Presentation") or {}).get("guid")
    pictures, texts, extras = [], [], []
    if presentation:
        edition = _objects(root, paths[presentation])["11400000"]
        pictures = [_page(p, image) for p in edition["m_ImagePages"]]
        texts = [_page(p, image) for p in edition["m_TextPages"]]
    # Follow only the tabs actually bound to this device, never abandoned revisions.
    for tab in content.get("m_Tabs", []):
        document = objects.get(tab["m_Document"]["fileID"], {})
        for section in document.get("m_Sections", []):
            page = _page(section, image)
            if not presentation:
                texts.append(page)
            elif page["image"]:
                extras.append(page)
    if not pictures and not texts:
        raise ValueError("Empty display")
    return {"key": key, "name": name or content["m_Title"], "pictures": pictures,
            "texts": texts, "art": extras}


class DeveloperSpace:
    def __init__(self, workspace):
        self.workspace = workspace
        self._metadata = {}
        self._images = {}
        self._lock = threading.Lock()
        self._decode = threading.Semaphore(2)

    def snapshot(self):
        with self._lock:
            try:
                return self._snapshot()
            except (OSError, ValueError, yaml.YAMLError, RecursionError):
                self._images = {}
                return {"connected": False, "boards": []}

    def _snapshot(self):
        root = _workspace(self.workspace)
        raw, _ = _read(root, SCENE, 24 * 1024 * 1024)
        scene = raw.decode("utf-8-sig").replace("\r\n", "\n")
        metadata = {}
        paths = _index(root, CONTENT, (".asset.meta",), self._metadata, metadata)
        textures = {}
        for folder in ART:
            for guid, path in _index(root, folder, (".png.meta", ".jpg.meta", ".jpeg.meta"),
                                     self._metadata, metadata).items():
                textures[guid] = path if guid not in textures else None
        self._metadata = metadata
        images, resolved, boards, gallery = {}, {}, [], []
        skipped = 0

        def image(guid):
            if not guid:
                return ""
            if guid not in resolved:
                relative = textures.get(guid)
                token = "missing"
                if relative:
                    try:
                        stamp = _stamp(_path(root, relative))
                        if 0 < stamp[1] <= MAX_MEDIA_BYTES:
                            token = hashlib.sha256(f"{guid}:{relative}:{stamp}".encode()).hexdigest()
                            images[token] = (root, relative, stamp)
                    except (ValueError, OSError):
                        pass
                resolved[guid] = token
            return resolved[guid]

        blocks = re.split(r"^--- !u!\d+ &(-?\d+).*$", scene, flags=re.M)
        for key, block in zip(blocks[1::2], blocks[2::2]):
            ref = CONTENT_REF.search(block)
            if not ref and "Image Exhibit Shell" not in block:
                continue
            for texture in TEXTURE_REF.findall(block):
                token = image(texture)
                if token not in gallery:
                    gallery.append(token)
            if not ref:
                continue
            name = re.search(r"propertyPath: m_Name\n +value: ([^\n]*)", block)
            try:
                boards.append(_board(root, paths, ref[1], name[1] if name else "", key, image))
            except (KeyError, TypeError, AttributeError, OSError, ValueError, yaml.YAMLError, RecursionError):
                skipped += 1
        boards.sort(key=lambda board: board["name"] != "Welcome")
        self._images = images
        result = {"connected": bool(boards), "boards": boards, "gallery": gallery,
                  "skipped": skipped, "missing": list(resolved.values()).count("missing")}
        result["revision"] = hashlib.sha256(json.dumps(result).encode()).hexdigest()
        return result

    def image(self, query):
        params = parse_qs(query, strict_parsing=True, keep_blank_values=True, max_num_fields=2)
        if set(params) != {"id", "size"} or params["size"] not in (["thumb"], ["full"]):
            raise ValueError("Invalid image request")
        with self._lock:
            record = self._images.get(params["id"][0])
        if not record:
            raise ValueError("Unknown image")
        root, relative, stamp = record
        with self._decode:
            if _stamp(_path(root, relative)) != stamp:
                raise ValueError("Image changed")
            raw, _ = _read(root, relative, MAX_MEDIA_BYTES)
            info = inspect_image(raw)
            if params["size"] == ["full"]:
                return raw, info["mimeType"]
            from PIL import Image
            with Image.open(io.BytesIO(raw)) as source:
                source.thumbnail((256, 160))
                output = io.BytesIO()
                source.convert("RGBA").save(output, format="PNG")
                return output.getvalue(), "image/png"
