"""Local model and image candidates. Reviews never change a game project."""
import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import struct
import tempfile
import time


MAX_BYTES = 64 * 1024 * 1024
MAX_MANIFEST = 12 * 1024 * 1024
IMAGE_FORMATS = {"png": "PNG", "jpg": "JPEG", "jpeg": "JPEG", "webp": "WEBP"}
FORMATS = {"glb", "gltf", "fbx", "obj", "stl", *IMAGE_FORMATS}
MAX_IMAGE_BYTES = 24 * 1024 * 1024
MAX_IMAGE_PIXELS = 24_000_000
MAX_VOICE_BYTES = 8 * 1024 * 1024
VOICE_FORMATS = {"audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a",
                 "audio/mpeg": "mp3", "audio/wav": "wav"}
TEXT_FIELDS = {"name": 120, "group": 100, "source": 1000, "license": 300, "notes": 3000}
STATUS = {"pending", "ready", "rejected"}


class ReviewError(ValueError):
    def __init__(self, code, status=400):
        super().__init__(code)
        self.status = status


def _text(value, limit, multiline=False):
    if not isinstance(value, str) or len(value) > limit or re.search(
            r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]" if multiline else r"[\x00-\x1f\ud800-\udfff]", value):
        raise ReviewError("invalid_text")
    return value if multiline else value.strip()


def _fields(data, *, importing=False):
    allowed = set(TEXT_FIELDS) if importing else set(TEXT_FIELDS) | {"status", "rating"}
    if not isinstance(data, dict) or not data.keys() <= allowed:
        raise ReviewError("invalid_fields")
    result = {}
    for key, value in data.items():
        if key == "rating":
            if type(value) is not int or not 0 <= value <= 5:
                raise ReviewError("invalid_rating")
        elif key == "status":
            if not isinstance(value, str) or value not in STATUS:
                raise ReviewError("invalid_status")
        else:
            value = _text(value, TEXT_FIELDS[key], key == "notes")
            if key == "name" and not value:
                raise ReviewError("missing_name")
        result[key] = value
    return result


def _validate_gltf(raw, binary):
    if binary:
        if len(raw) < 20:
            raise ReviewError("invalid_model")
        magic, version, length, size, chunk = struct.unpack_from("<4sIII4s", raw)
        if (magic != b"glTF" or version != 2 or length != len(raw) or chunk != b"JSON"
                or size > MAX_MANIFEST or 20 + size > length or size % 4):
            raise ReviewError("invalid_model")
        raw = raw[20:20 + size]
    try:
        doc = json.loads(raw.decode("utf-8-sig"))
        if (not isinstance(doc, dict) or doc["asset"]["version"] != "2.0" or
                not isinstance(doc["meshes"], list) or not doc["meshes"]):
            raise ReviewError("invalid_model")
        for item in [*doc.get("images", []), *doc.get("buffers", [])]:
            if "uri" in item and not item["uri"].lower().startswith("data:"):
                raise ReviewError("external_resource")
            if item.get("byteLength", 0) > MAX_BYTES:
                raise ReviewError("too_large", 413)
        if set(doc.get("extensionsRequired", [])) & {"KHR_draco_mesh_compression", "KHR_texture_basisu"}:
            raise ReviewError("unsupported_compression")
        if len(doc.get("nodes", [])) > 50000 or any(a["count"] > 12000000 for a in doc.get("accessors", [])):
            raise ReviewError("too_complex", 413)
    except (AttributeError, TypeError, KeyError, RecursionError, UnicodeError, json.JSONDecodeError) as exc:
        raise ReviewError("invalid_model") from exc


def _validate_image(ext, raw):
    from PIL import Image
    if len(raw) > MAX_IMAGE_BYTES:
        raise ReviewError("image_limit", 413)
    fmt = IMAGE_FORMATS[ext]
    try:
        # Limit the decoder to the declared raster format. Validate dimensions
        # before allocating pixel buffers, then reject truncated images too.
        with Image.open(io.BytesIO(raw), formats=(fmt,)) as image:
            if image.format != fmt or getattr(image, "n_frames", 1) != 1:
                raise ReviewError("invalid_image")
            if max(image.size) > 8192 or image.width * image.height > MAX_IMAGE_PIXELS:
                raise ReviewError("image_limit", 413)
            image.verify()
        with Image.open(io.BytesIO(raw), formats=(fmt,)) as image:
            image.load()
    except ReviewError:
        raise
    except Image.DecompressionBombError as exc:
        raise ReviewError("image_limit", 413) from exc
    except (OSError, ValueError, SyntaxError, EOFError, struct.error, OverflowError) as exc:
        raise ReviewError("invalid_image") from exc


def _voice_upload(payload):
    if not isinstance(payload, dict) or set(payload) != {"id", "requestId", "mime", "audio"}:
        raise ReviewError("invalid_fields")
    token, mime, encoded = payload["requestId"], payload["mime"], payload["audio"]
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9_-]{8,128}", token):
        raise ReviewError("invalid_request")
    if not isinstance(mime, str) or not isinstance(encoded, str):
        raise ReviewError("invalid_audio")
    mime = mime.partition(";")[0].strip().lower()
    mime = {"audio/x-m4a": "audio/mp4", "audio/m4a": "audio/mp4", "audio/x-wav": "audio/wav",
            "audio/mp3": "audio/mpeg"}.get(mime, mime)
    if mime not in VOICE_FORMATS:
        raise ReviewError("unsupported_format", 415)
    if len(encoded) > (MAX_VOICE_BYTES + 2) // 3 * 4:
        raise ReviewError("too_large", 413)
    try:
        raw = base64.b64decode(encoded, validate=True)
    except ValueError as exc:
        raise ReviewError("invalid_audio") from exc
    if len(raw) > MAX_VOICE_BYTES:
        raise ReviewError("too_large", 413)
    valid = (mime == "audio/webm" and raw.startswith(b"\x1aE\xdf\xa3") and b"webm" in raw[:128]
             or mime == "audio/ogg" and raw.startswith(b"OggS")
             or mime == "audio/mp4" and raw[4:8] == b"ftyp"
             or mime == "audio/wav" and raw.startswith(b"RIFF") and raw[8:12] == b"WAVE"
             or mime == "audio/mpeg" and (raw.startswith(b"ID3") or raw[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2")))
    if len(raw) < 64 or not valid:
        raise ReviewError("invalid_audio")
    return token, mime, raw


def _validate_model(ext, raw):
    if ext not in FORMATS:
        raise ReviewError("unsupported_format", 415)
    if not raw:
        raise ReviewError("invalid_model")
    if len(raw) > MAX_BYTES:
        raise ReviewError("too_large", 413)
    if ext in IMAGE_FORMATS:
        _validate_image(ext, raw)
    elif ext in ("glb", "gltf"):
        _validate_gltf(raw, ext == "glb")
    elif ext == "obj":
        if not (re.search(rb"(?m)^[ \t]*v[ \t]+", raw) and re.search(rb"(?m)^[ \t]*f[ \t]+", raw)):
            raise ReviewError("invalid_model")
    elif ext == "fbx":
        if not (raw.startswith(b"Kaydara FBX Binary  \x00\x1a\x00") or b"FBXHeaderExtension:" in raw[:4096]):
            raise ReviewError("invalid_model")
    elif ext == "stl":
        if not (len(raw) > 84 and len(raw) == 84 + struct.unpack_from("<I", raw, 80)[0] * 50
                or raw[:256].lstrip().startswith(b"solid") and b"facet" in raw and b"endsolid" in raw):
            raise ReviewError("invalid_model")


def _identifier(value):
    if not isinstance(value, str) or not re.fullmatch("[a-f0-9]{64}", value):
        raise ReviewError("not_found", 404)
    return value


class ModelReview:
    """Immutable content-addressed files, independent revisions per candidate."""

    def __init__(self, directory):
        self.root = Path(directory)
        self.files = self.root / "objects"

    @contextlib.contextmanager
    def _db(self):
        self.files.mkdir(parents=True, exist_ok=True)
        with contextlib.closing(sqlite3.connect(self.root / "library.sqlite3", timeout=6)) as conn, conn:
            conn.row_factory = sqlite3.Row
            conn.execute("""CREATE TABLE IF NOT EXISTS models (
                id TEXT PRIMARY KEY, filename TEXT NOT NULL, format TEXT NOT NULL, bytes INTEGER NOT NULL,
                name TEXT NOT NULL, "group" TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '',
                license TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending',
                rating INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
                created INTEGER NOT NULL, updated INTEGER NOT NULL, appliedRef TEXT NOT NULL DEFAULT '')""")
            # Voice notes are append-only. Their receipts never race a star or
            # text edit by incrementing the candidate's optimistic revision.
            conn.execute("""CREATE TABLE IF NOT EXISTS voice_notes (
                model_id TEXT NOT NULL, id TEXT NOT NULL, created INTEGER NOT NULL,
                mime TEXT NOT NULL, bytes INTEGER NOT NULL, PRIMARY KEY(model_id, id))""")
            conn.execute("""CREATE TABLE IF NOT EXISTS voice_requests (
                request_id TEXT PRIMARY KEY, model_id TEXT NOT NULL, voice_id TEXT NOT NULL)""")
            yield conn

    def catalog(self):
        with self._db() as conn:
            conn.execute("BEGIN")
            rows = {r["id"]: dict(r, voices=[]) for r in conn.execute("SELECT * FROM models ORDER BY created DESC, id")}
            for note in conn.execute("SELECT * FROM voice_notes ORDER BY created, rowid"):
                if note["model_id"] in rows:
                    rows[note["model_id"]]["voices"].append(self._voice_metadata(note))
            return {"models": list(rows.values()), "maxBytes": MAX_BYTES,
                    "maxImageBytes": MAX_IMAGE_BYTES, "maxVoiceBytes": MAX_VOICE_BYTES}

    def counts(self):
        if not (self.root / "library.sqlite3").exists():
            return {}
        with self._db() as conn:
            return dict(conn.execute("SELECT status, COUNT(*) FROM models GROUP BY status"))

    @staticmethod
    def _voice_metadata(row):
        return {field: row[field] for field in ("id", "created", "mime", "bytes")}

    @staticmethod
    def _get(conn, key):
        row = conn.execute("SELECT * FROM models WHERE id=?", (_identifier(key),)).fetchone()
        if not row:
            raise ReviewError("not_found", 404)
        notes = conn.execute("SELECT * FROM voice_notes WHERE model_id=? ORDER BY created, rowid", (key,))
        return dict(row, voices=[ModelReview._voice_metadata(note) for note in notes])

    def _object_path(self, key, ext):
        path = self.files / (_identifier(key) + "." + ext)
        if path.is_symlink() or path.resolve().parent != self.files.resolve():
            raise ReviewError("not_found", 404)
        return path

    def _path(self, row):
        if row["format"] not in FORMATS:
            raise ReviewError("invalid_model")
        return self._object_path(row["id"], row["format"])

    def _store(self, dest, key, raw):
        # A reimport repairs a missing object without resetting a decision.
        if dest.is_file() and dest.stat().st_size == len(raw):
            with dest.open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() == key:
                    return
        with tempfile.NamedTemporaryFile(dir=self.files, delete=False) as temp:
            path = Path(temp.name)
            try:
                temp.write(raw)
                temp.flush()
                os.fsync(temp.fileno())
            except OSError:
                temp.close()
                path.unlink(missing_ok=True)
                raise
        try:
            os.replace(path, dest)
        finally:
            path.unlink(missing_ok=True)

    def add_voice(self, payload):
        token, mime, raw = _voice_upload(payload)
        key = _identifier(payload["id"])
        digest = hashlib.sha256(raw).hexdigest()
        with self._db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            if not conn.execute("SELECT 1 FROM models WHERE id=?", (key,)).fetchone():
                raise ReviewError("not_found", 404)
            prior = conn.execute("SELECT model_id,voice_id FROM voice_requests WHERE request_id=?", (token,)).fetchone()
            if prior and tuple(prior) != (key, digest):
                raise ReviewError("request_conflict", 409)
            conn.execute("""INSERT OR IGNORE INTO voice_notes (model_id,id,created,mime,bytes)
                          VALUES (?,?,?,?,?)""", (key, digest, int(time.time() * 1000), mime, len(raw)))
            note = conn.execute("SELECT * FROM voice_notes WHERE model_id=? AND id=?", (key, digest)).fetchone()
            if note["mime"] != mime:
                raise ReviewError("request_conflict", 409)
            conn.execute("INSERT OR IGNORE INTO voice_requests VALUES (?,?,?)", (token, key, digest))
            self._store(self._object_path(digest, VOICE_FORMATS[mime]), digest, raw)
            return {"voice": self._voice_metadata(note)}

    def voice(self, model_id, voice_id):
        with self._db() as conn:
            note = conn.execute("SELECT * FROM voice_notes WHERE model_id=? AND id=?",
                                (_identifier(model_id), _identifier(voice_id))).fetchone()
        if not note or note["mime"] not in VOICE_FORMATS:
            raise ReviewError("not_found", 404)
        path = self._object_path(voice_id, VOICE_FORMATS[note["mime"]])
        if not path.is_file() or path.stat().st_size != note["bytes"]:
            raise ReviewError("file_missing", 404)
        with path.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != voice_id:
                raise ReviewError("integrity", 409)
        return path, note["mime"]

    def file(self, key, *, verify=False):
        with self._db() as conn:
            row = self._get(conn, key)
        return self._original(row, verify=verify)

    def _original(self, row, *, verify=False):
        path = self._path(row)
        if not path.is_file() or path.stat().st_size != row["bytes"]:
            raise ReviewError("file_missing", 404)
        if verify:
            sha = hashlib.sha256()
            with path.open("rb") as source:
                for block in iter(lambda: source.read(1024 * 1024), b""):
                    sha.update(block)
            if sha.hexdigest() != row["id"]:
                raise ReviewError("integrity", 409)
        return path

    def add(self, data, uploads):
        fields = _fields(data, importing=True)
        if len(uploads) != 1 or uploads[0].get("field") != "file":
            raise ReviewError("single_file")
        file = uploads[0]
        name = _text(file["filename"].replace("\\", "/").split("/")[-1], 255)
        ext = Path(name).suffix[1:].lower()
        raw = file["data"]
        _validate_model(ext, raw)
        key = hashlib.sha256(raw).hexdigest()
        now = int(time.time() * 1000)
        with self._db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            created = conn.execute("""INSERT OR IGNORE INTO models
                (id, filename, format, bytes, name, "group", source, license, notes, created, updated)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)""", (key, name, ext, len(raw), fields.get("name") or Path(name).stem[:120],
                fields.get("group", ""), fields.get("source", ""), fields.get("license", ""),
                fields.get("notes", ""), now, now)).rowcount
            row = self._get(conn, key)
            self._store(self._path(row), key, raw)
        return {"model": row, "duplicate": not created}

    def review(self, payload, *, receipt=False):
        # Only an explicit, separate integration receipt can mark a selection as applied.
        if not isinstance(payload, dict) or set(payload) != {"id", "revision", "reference" if receipt else "changes"}:
            raise ReviewError("invalid_fields")
        if type(payload["revision"]) is not int:
            raise ReviewError("invalid_fields")
        if receipt:
            ref = _text(payload["reference"], 300)
            if not ref:
                raise ReviewError("missing_reference")
            changes = {"appliedRef": ref, "status": "applied"}
        else:
            changes = _fields(payload["changes"])
        if not changes:
            raise ReviewError("invalid_fields")
        with self._db() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = self._get(conn, payload["id"])
            if row["revision"] != payload["revision"]:
                if all(row[field] == value for field, value in changes.items()):
                    return {"model": row}
                raise ReviewError("revision_conflict", 409)
            if (receipt and row["status"] != "ready") or (row["status"] == "applied" and "status" in changes):
                raise ReviewError("invalid_transition", 409)
            if changes.get("status") in ("ready", "applied"):
                self._original(row, verify=True)
            # Column names come only from _fields' closed allowlist or the receipt above.
            assignments = ", ".join(f'"{key}"=?' for key in changes)
            conn.execute(f"UPDATE models SET {assignments}, updated=?, revision=revision+1 WHERE id=?",
                         (*changes.values(), int(time.time() * 1000), row["id"]))
            return {"model": self._get(conn, row["id"])}
