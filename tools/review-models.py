"""Local intake and feedback for RandomRealm image and model reviews. Never edits game files."""
import argparse
import hashlib
import http.client
import json
from pathlib import Path
import re
import sys
import uuid

URL = "/api/randomrealm/model-review"
MAX_BYTES = 64 * 1024 * 1024
VOICE_EXTENSIONS = {"audio/wav": "wav", "audio/webm": "webm", "audio/ogg": "ogg",
                    "audio/mp4": "m4a", "audio/mpeg": "mp3"}


def request(port, path="", body=None, content_type="application/json", binary=False):
    # A fixed loopback host with no redirects or system proxy, even for model uploads.
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
    try:
        headers = {"X-Model-Review": "1"}
        if body is not None:
            headers["Content-Type"] = content_type
        connection.request("GET" if body is None else "POST", URL + path, body, headers)
        response = connection.getresponse()
        raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("Response exceeds the model size limit")
        if response.status != 200:
            try:
                code = json.loads(raw)["error"]
            except (TypeError, KeyError, ValueError):
                code = response.status
            raise ValueError("Local model library returned " + str(code))
        return raw if binary else json.loads(raw)
    finally:
        connection.close()


def add(port, path, fields):
    if not path.is_file() or path.stat().st_size > MAX_BYTES:
        raise ValueError(f"Expected an existing file up to 64 MiB: {path.name}")
    if re.search(r'[\r\n"\\]', path.name):
        raise ValueError("Invalid filename")
    boundary = uuid.uuid4().hex
    parts = []
    for key, value in fields.items():
        if value:
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode())
    parts.append((f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{path.name}"\r\n'
                  'Content-Type: application/octet-stream\r\n\r\n').encode())
    with path.open("rb") as source:
        content = source.read(MAX_BYTES + 1)
    if not 0 < len(content) <= MAX_BYTES:
        raise ValueError("Expected a non-empty file up to 64 MiB")
    parts.extend([content, f"\r\n--{boundary}--\r\n".encode()])
    return request(port, "/import", b"".join(parts), f"multipart/form-data; boundary={boundary}")


def selection(args):
    rows = request(args.port)["models"]
    status = "ready" if args.command == "export" else args.status
    models = [r for r in rows if status == "all" or status == r["status"]]
    if args.ids:
        ids = set(args.ids)
        models = [r for r in models if r["id"] in ids]
        if len(models) != len(ids):
            raise ValueError("An ID was not found in this selection")
    return models


def export(args):
    rows = selection(args)
    if not rows:
        raise ValueError("No models are shortlisted")
    dest = args.output
    # Only write to a new directory. Its manifest is the completion marker.
    dest.mkdir(exist_ok=False)
    for row in rows:
        key, ext = row["id"], row["format"]
        if not re.fullmatch("[a-f0-9]{64}", key) or ext not in ("glb", "gltf", "fbx", "obj", "stl",
                                                                 "png", "jpg", "jpeg", "webp"):
            raise ValueError("Invalid model metadata")
        blob = request(args.port, "/file/" + key, binary=True)
        if len(blob) != row["bytes"] or hashlib.sha256(blob).hexdigest() != key:
            raise ValueError(f"File changed for {key}. Reimport the original.")
        with (dest / f"{key}.{ext}").open("xb") as out:
            out.write(blob)
    if rows != selection(args):
        raise ValueError("The shortlist changed during export. Review again before using these files.")
    with (dest / "shortlist.json").open("x", encoding="utf-8") as out:
        json.dump({"version": 1, "models": rows}, out, indent=2, ensure_ascii=False)
    return {"exported": len(rows), "manifest": str(dest / "shortlist.json")}


def feedback(args):
    """Keep received voice files separate from originals approved for use."""
    rows = selection(args)
    dest = args.output
    dest.mkdir(exist_ok=False)
    paths = {}
    for row in rows:
        key = row["id"]
        if not re.fullmatch("[a-f0-9]{64}", key) or "voices" not in row:
            raise ValueError("This version of Console does not provide review recordings.")
        for voice in row["voices"]:
            vid = voice["id"]
            ext = VOICE_EXTENSIONS.get(voice["mime"])
            if not ext or not re.fullmatch("[a-f0-9]{64}", vid):
                raise ValueError("Invalid voice metadata")
            if vid in paths:
                continue
            raw = request(args.port, f"/voice/{key}/{vid}", binary=True)
            if len(raw) != voice["bytes"] or hashlib.sha256(raw).hexdigest() != vid:
                raise ValueError("Recording failed integrity check.")
            paths[vid] = f"{vid}.{ext}"
            with (dest / paths[vid]).open("xb") as out:
                out.write(raw)
    if rows != selection(args):
        raise ValueError("Feedback changed during export. Read it again to include the changes.")
    result = {"version": 1, "models": rows, "recordings": paths}
    with (dest / "feedback.json").open("x", encoding="utf-8") as out:
        json.dump(result, out, indent=2, ensure_ascii=False)
    return {"candidates": len(rows), "recordings": len(paths), "manifest": str(dest / "feedback.json")}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8898)
    actions = parser.add_subparsers(dest="command", required=True)
    ls = actions.add_parser("list", help="Read candidates and decisions")
    ls.add_argument("--status", choices=["pending", "ready", "rejected", "applied", "all"], default="all")
    new = actions.add_parser("add", help="Copy local candidates to the pending list")
    new.add_argument("paths", type=Path, nargs="+")
    for field in ("name", "group", "source", "license"):
        new.add_argument("--" + field)
    handoff = actions.add_parser("export", help="Stage approved originals and metadata in a new folder")
    handoff.add_argument("--output", type=Path, required=True)
    review = actions.add_parser("feedback", help="Save ratings, notes and recordings for specified candidates")
    review.add_argument("--output", type=Path, required=True, help="New local directory for private feedback")
    review.add_argument("--id", action="append", dest="ids", required=True,
                        help="Full candidate SHA-256 ID. Repeat for additional candidates.")
    review.set_defaults(status="all")
    for sub in (ls, handoff):
        sub.add_argument("--id", action="append", dest="ids", help="Filter by full SHA-256 ID. Repeat for several.")
    applied = actions.add_parser("record-applied", help="Record an already completed integration. Does not apply files.")
    applied.add_argument("id")
    applied.add_argument("--revision", required=True, type=int)
    applied.add_argument("--reference", required=True, help="Verified integration record, e.g. a commit and asset path")
    args = parser.parse_args()
    if not 0 < args.port <= 65535:
        parser.error("Invalid port")
    if args.command == "list":
        result = selection(args)
    elif args.command == "add":
        if args.name and len(args.paths) > 1:
            parser.error("--name is for one file only")
        fields = {k: getattr(args, k) for k in ("name", "group", "source", "license")}
        result = []
        for path in args.paths:
            try:
                result.append(add(args.port, path, fields))
            except (OSError, http.client.HTTPException, ValueError) as exc:
                result.append({"file": path.name, "error": str(exc)})
    elif args.command == "export":
        result = export(args)
    elif args.command == "feedback":
        result = feedback(args)
    else:
        body = {"id": args.id, "revision": args.revision, "reference": args.reference}
        result = request(args.port, "/receipt", json.dumps(body).encode())
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return int(args.command == "add" and any("error" in item for item in result))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, http.client.HTTPException, ValueError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
