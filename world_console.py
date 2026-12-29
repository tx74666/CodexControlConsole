import argparse
import array
import copy
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import html
import io
import ipaddress
import json
import math
import mimetypes
import mmap
import os
import queue
import re
import shutil
import socket
import sqlite3
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.request
import urllib.parse
import urllib.error
import uuid
import webbrowser
import xml.etree.ElementTree as ET
import zipfile
import zlib

from blender_github_share import (
    BlenderGithubShareService,
    filter_blender_discovery_directories,
    is_blender_discovery_file,
)
from console_update import ConsoleUpdateService
from console_developer_update import ConsoleDeveloperUpdateService, DeveloperUpdateError
from console_repository_publish import RepositoryPublishService, RepositoryPublishError
from console_repository_bindings import RepositoryBindingDiscovery
from console_repository_catalog_cache import RepositoryCatalogCache
from world_update import WorldUpdateService
from desktop_layout import DesktopLayoutService
from feedback_service import FeedbackService, FeedbackServiceError
from app_uninstall import AppUninstallService
from console_window_session import ConsoleWindowSessionService
from console_instance import (
    StartupLock, ConsoleInstanceError, find_running_console,
    retire_older_instance, compare_versions,
)
from console_window_launcher import launch_or_focus as launch_or_focus_console_window
from download_map import DownloadMapService
from external_app_launcher import launch_or_focus_executable
from reference_views import ReferenceViewSetService
from document_library import DocumentLibraryService, current_memory
from dev_room import DevRoomService, DevRoomConflict, MAX_REQUEST_BYTES as MAX_DEV_ROOM_REQUEST_BYTES
from dev_room_sync import DevRoomSyncService, DevRoomSyncConflict
from dev_room_http import dev_room_get, dev_room_post
from lobby_journal import journal as lobby_journal, JournalConflict
import model_review
from developer_space import DeveloperSpace
from resource_library import ResourceLibraryService, ResourceLibraryError, ResourceLibraryConflict
from resource_preview import ResourcePreviewError
from resource_http import resource_get, resource_post
from image_manager import ImageManagerService, ImageManagerError
from image_manager_http import image_get, image_post
from image_manager_notion import ImageManagerNotion
from image_manager_watch import ImageFolderWatch
from phone_companion import PhoneCompanionService
from phone_device_store import PhoneDeviceStore
from phone_discovery import DiscoveryAnnouncer
from transfer_store import TransferStore, TransferError, read_transfer_request, send_transfer_attachment
from workflow_service import WorkflowError, WorkflowService
from workflow_codex_work import CodexWorkController
from workflow_chat_relay import ChatRelayBroker
from workflow_subscription import SubscriptionBroker
from workflow_models import WorkflowModels, WorkflowModelError
from workflow_http import workflow_get, workflow_post, workflow_upload_dialogue, send_workflow_events
from phone_offline import build_phone_export
from workspace_plan import (
    MAX_PLAN_BYTES, PlanStateConflict,
    read_plan as read_workspace_plan, plan_script as workspace_plan_script,
    read_plan_state as read_workspace_plan_state,
    read_actual_plan as read_actual_workspace_plan,
    save_plan_state as save_workspace_plan_state,
)


def hidden_subprocess_kwargs():
    if sys.platform != "win32":
        return {}
    return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)}


def package_runtime_status(version, frozen=False):
    result = {
        "ok": False, "version": version, "ytDlp": False, "ytDlpVersion": "",
        "mediaCertificates": False,
        "mediaChallengeScripts": False, "ejsVersion": "",
        "subscriptionRuntime": False, "subscriptionModules": False,
        "jwtVersion": "", "cryptographyVersion": "", "errors": [],
        "devRoomRuntime": False, "pyYamlVersion": "",
    }

    def failed(component, stage, error=None):
        # Diagnostics never expose exception messages, paths or credentials.
        names = {"ImportError", "ModuleNotFoundError", "OSError", "ValueError",
                 "RuntimeError", "AttributeError", "TypeError", "UnsupportedAlgorithm"}
        name = type(error).__name__ if error is not None else "Unavailable"
        result["errors"].append({
            "component": component, "stage": stage,
            "code": name if name in names or name == "Unavailable" else "Exception",
        })

    stage = "import"
    try:
        import certifi
        from ssl import SSLContext, PROTOCOL_TLS_CLIENT

        # A leftover data-only certifi directory can import as a namespace
        # without where(). Validate both its implementation and actual PEM.
        stage = "certificate_module"
        if not callable(getattr(certifi, "where", None)):
            raise AttributeError("certifi.where is unavailable")
        stage = "certificate_bundle"
        SSLContext(PROTOCOL_TLS_CLIENT).load_verify_locations(certifi.where())
        result["mediaCertificates"] = True
        stage = "import"
        import yt_dlp

        stage = "module_surface"
        result["ytDlpVersion"] = str(getattr(getattr(yt_dlp, "version", None), "__version__", ""))
        result["ytDlp"] = callable(getattr(yt_dlp, "YoutubeDL", None))
        if not result["ytDlp"]:
            failed("media", stage)
        stage = "challenge_import"
        import yt_dlp_ejs
        from yt_dlp_ejs.yt.solver import core, lib

        result["ejsVersion"] = str(yt_dlp_ejs.version)
        stage = "challenge_scripts"
        scripts = (core(), lib())
        if not all(isinstance(script, str) and script.strip() for script in scripts):
            raise ValueError("YouTube challenge scripts are unavailable")
        result["mediaChallengeScripts"] = True
    except Exception as error:
        failed("media", stage, error)

    stage = "import"
    try:
        import jwt
        import cryptography
        from cryptography.hazmat.primitives import hashes
        import workflow_subscription
        import workflow_subscription_delivery
        import workflow_subscription_stream

        stage = "module_surface"
        result["jwtVersion"] = str(getattr(jwt, "__version__", ""))
        result["cryptographyVersion"] = str(getattr(cryptography, "__version__", ""))
        result["subscriptionModules"] = all((
            callable(getattr(workflow_subscription, "SubscriptionBroker", None)),
            callable(getattr(workflow_subscription_delivery, "SubscriptionDeliveryMixin", None)),
            callable(getattr(workflow_subscription_stream, "run_response", None)),
        ))
        stage = "signature"
        signing_ready = "RS256" in jwt.algorithms.get_default_algorithms()
        stage = "hash"
        digest = hashes.Hash(hashes.SHA256())
        digest.update(b"Codex Console packaged runtime check")
        hash_ready = len(digest.finalize()) == 32
        result["subscriptionRuntime"] = (
            result["subscriptionModules"] and signing_ready and hash_ready
        )
        if not result["subscriptionRuntime"]:
            failed("subscription", "module_surface" if not result["subscriptionModules"]
                   else "signature" if not signing_ready else "hash")
    except Exception as error:
        failed("subscription", stage, error)

    stage = "import"
    try:
        import yaml

        stage = "yaml_version"
        result["pyYamlVersion"] = str(getattr(yaml, "__version__", ""))
        if result["pyYamlVersion"] != "6.0.3":
            raise ValueError("PyYAML differs from the release pin")
        stage = "yaml_parse"
        if not callable(getattr(yaml, "safe_load", None)):
            raise AttributeError("PyYAML safe_load is unavailable")
        if yaml.safe_load("console: dev-room\nschema: 2\n") != {"console": "dev-room", "schema": 2}:
            raise ValueError("PyYAML cannot parse the diagnostic fixture")

        # Imports and callable checks only: never construct a service or invoke
        # any source/media operation, resolve a Unity path, or create a request.
        stage = "import"
        import unity_dev_room_documents
        import dev_room_media
        import dev_room_sync

        stage = "module_surface"
        adapter_ready = all(callable(getattr(unity_dev_room_documents, name, None)) for name in (
            "read_inventory", "read_bound_document", "read_explicit_inventory",
            "document_to_markdown", "markdown_to_document", "document_content_revision",
            "document_structure_revision", "document_media_revision",
        ))
        media_ready = all(callable(getattr(dev_room_media, name, None)) for name in (
            "inspect_image", "decode_upload", "object_name", "store_object", "read_object",
        ))
        service = getattr(dev_room_sync, "DevRoomSyncService", None)
        sync_ready = callable(service) and all(callable(getattr(service, name, None)) for name in (
            "preview", "status", "import_documents", "document_state", "save_document",
            "upload_media", "draft_media", "media", "push_intent", "receipt",
        ))
        result["devRoomRuntime"] = adapter_ready and media_ready and sync_ready
        if not result["devRoomRuntime"]:
            failed("dev_room", stage)
    except Exception as error:
        failed("dev_room", stage, error)

    result["ok"] = (
        result["ytDlp"] and result["mediaCertificates"] and result["mediaChallengeScripts"]
        and (result["subscriptionRuntime"] or not frozen)
        and (result["devRoomRuntime"] or not frozen)
    )
    return result


APP_DIR = Path(__file__).resolve().parent
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8898


def read_app_manifest():
    manifest_file = APP_DIR / "app-manifest.json"
    try:
        payload = json.loads(manifest_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        payload = {}
    return payload if isinstance(payload, dict) else {}


APP_MANIFEST = read_app_manifest()
APP_VERSION = str(APP_MANIFEST.get("version") or "0.0.0-dev").strip()
APP_REPOSITORY = str(APP_MANIFEST.get("repository") or "tx74666/CodexControlConsole").strip()
APP_INSTALL_MODE = str(APP_MANIFEST.get("installMode") or "source").strip().lower()
APP_IS_PORTABLE = APP_INSTALL_MODE == "portable"
APP_USES_LOCAL_DATA = APP_INSTALL_MODE in {"portable", "installed", "store"}


def require_network_music_import():
    if APP_INSTALL_MODE == "store":
        raise ValueError("Microsoft Store edition supports local music and lyric files only")


def current_package_family_name():
    if sys.platform != "win32":
        return ""
    try:
        import ctypes

        length = ctypes.c_uint32(0)
        get_family_name = ctypes.windll.kernel32.GetCurrentPackageFamilyName
        result = get_family_name(ctypes.byref(length), None)
        if result != 122 or not length.value:
            return ""
        buffer = ctypes.create_unicode_buffer(length.value)
        if get_family_name(ctypes.byref(length), buffer) != 0:
            return ""
        return buffer.value.strip()
    except (AttributeError, OSError, ValueError):
        return ""


def default_user_data_dir():
    configured = os.environ.get("CODEX_CONTROL_DATA_DIR", "").strip()
    if configured:
        return Path(configured).expanduser()
    if not APP_USES_LOCAL_DATA:
        return APP_DIR
    local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
    base = Path(local_app_data) if local_app_data else Path.home() / "AppData" / "Local"
    if APP_INSTALL_MODE == "store":
        package_family = current_package_family_name()
        if package_family:
            return base / "Packages" / package_family / "LocalState" / "CodexControlConsole"
    return base / "CodexControlConsole"


USER_DATA_DIR = default_user_data_dir().resolve()
CACHE_DIR = USER_DATA_DIR / "cache" if USER_DATA_DIR != APP_DIR else APP_DIR / "cache"
INSTALLATION_STATE_FILE = CACHE_DIR / "installation.json"
MEDIA_CONFIG_FILE = USER_DATA_DIR / "media.json"
DOCUMENT_LIBRARY = DocumentLibraryService(CACHE_DIR / "documents.json")
DEV_ROOM = DevRoomService(DOCUMENT_LIBRARY)
RESOURCE_LIBRARY = ResourceLibraryService(DOCUMENT_LIBRARY)
IMAGE_MANAGER = ImageManagerService(CACHE_DIR / "image-manager.json", DOCUMENT_LIBRARY)
_transfer_local_data = Path(os.environ.get("LOCALAPPDATA", "").strip() or Path.home() / "AppData" / "Local")
TRANSFER_STORE = TransferStore(lambda: DOCUMENT_LIBRARY.state().get("root", ""),
                              _transfer_local_data / "CodexControlConsole" / "transfers", public_root=APP_DIR)
PHONE_DEVICE_STORE = PhoneDeviceStore(CACHE_DIR / "phone-private")
PHONE_COMPANION = PhoneCompanionService(
    DOCUMENT_LIBRARY, lambda: read_actual_workspace_plan(USER_DATA_DIR), APP_DIR, APP_VERSION,
    resource_service=RESOURCE_LIBRARY,
    device_getter=DOCUMENT_LIBRARY.overview,
    music_getter=lambda: phone_music_catalog(),
    music_file_getter=lambda path: music_path_from_relative(path),
    music_lyrics_getter=lambda path, language="": lyrics_path_from_music_relative(path, language),
    transfer_store=TRANSFER_STORE,
    device_store=PHONE_DEVICE_STORE, announcer=DiscoveryAnnouncer(),
)
_local_app_data = os.environ.get("LOCALAPPDATA", "").strip()
PUBLISHER_STATE_FILE = Path(
    os.environ.get("CODEX_CONTROL_PUBLISHER_STATE_FILE", "").strip()
    or (Path(_local_app_data) if _local_app_data else Path.home() / "AppData" / "Local")
    / "CodexControlConsole"
    / "publisher-state.json"
).resolve()


def read_media_config():
    try:
        payload = json.loads(MEDIA_CONFIG_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        payload = {}
    return payload if isinstance(payload, dict) else {}


def write_media_config(payload):
    if not APP_USES_LOCAL_DATA:
        return
    MEDIA_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = MEDIA_CONFIG_FILE.with_suffix(".tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temporary, MEDIA_CONFIG_FILE)


def directory_has_media(path, extensions):
    try:
        return any(
            item.is_file() and item.suffix.lower() in extensions
            for item in Path(path).rglob("*")
        )
    except OSError:
        return False


def same_directory(left, right):
    try:
        return Path(left).resolve() == Path(right).resolve()
    except OSError:
        return False


RETIRED_PACKAGED_MEDIA = {
    "music": {
        "Codex - Glass Horizon.wav",
        "Codex - Night Workspace.wav",
        "Codex - Quiet Circuit.wav",
    },
    "wallpapers": {
        "elaina-wandering-witch-online.jpg",
        "kobayashi-dragon-maid-online.jpg",
        "palm-sky-reflection.jpg",
    },
}


def seed_packaged_media(source, target, extensions):
    source = Path(source)
    target = Path(target)
    seed_extensions = set(extensions)
    if source.name.casefold() == "music":
        seed_extensions.update({".lrc", ".txt"})
    marker = target / ".codex-media-migrated"
    try:
        seeded_version = marker.read_text(encoding="utf-8").strip()
    except OSError:
        seeded_version = ""
    if seeded_version == APP_VERSION:
        return

    target.mkdir(parents=True, exist_ok=True)
    try:
        for retired_name in RETIRED_PACKAGED_MEDIA.get(source.name.casefold(), set()):
            retired_path = target / retired_name
            if retired_path.is_file():
                retired_path.unlink()
        if source.is_dir() and not same_directory(source, target):
            for item in source.rglob("*"):
                if item.is_symlink() or not item.is_file() or item.suffix.lower() not in seed_extensions:
                    continue
                relative = item.relative_to(source)
                destination = target / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.exists():
                    shutil.copy2(item, destination)
        marker.write_text(APP_VERSION + "\n", encoding="utf-8")
    except OSError:
        # Leave the old marker in place so the next launch retries the repair.
        return


LEGACY_CACHE_ITEMS = (
    "installation.json",
    "world.geojson",
    "translations.json",
    "music_libraries.json",
    "music_state.json",
    "music_state.previous.json",
    "music_lyric_marks.json",
    "console_state.json",
    "blender_live_selection.json",
    "blender_github_share.json",
    "original_wallpaper.json",
    "wallpaper_order.json",
    "music_analysis",
    "cookies",
    "steamwork_thumbs",
)


def migrate_legacy_user_cache():
    legacy_cache = APP_DIR / "cache"
    marker = USER_DATA_DIR / ".cache-migrated-v0.3"
    if CACHE_DIR == legacy_cache or marker.exists():
        return
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    if legacy_cache.is_dir():
        for item_name in LEGACY_CACHE_ITEMS:
            item = legacy_cache / item_name
            sources = item.rglob("*") if item.is_dir() else (item,)
            for source in sources:
                if source.is_symlink() or not source.is_file():
                    continue
                try:
                    relative = source.relative_to(legacy_cache)
                    target = CACHE_DIR / relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    if not target.exists():
                        shutil.copy2(source, target)
                except OSError:
                    continue
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text(APP_VERSION + "\n", encoding="utf-8")


def installation_state():
    try:
        payload = json.loads(INSTALLATION_STATE_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        payload = {}
    if not isinstance(payload, dict):
        payload = {}
    installation_id = str(payload.get("installationId") or "").strip()
    if not installation_id:
        installation_id = str(uuid.uuid4())
        payload = {
            "installationId": installation_id,
            "created": datetime.now(timezone.utc).isoformat(),
        }
        INSTALLATION_STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
        temporary = INSTALLATION_STATE_FILE.with_suffix(".tmp")
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(temporary, INSTALLATION_STATE_FILE)
    return payload


def media_directory(name, extensions, legacy_candidates=()):
    configured = os.environ.get(f"CODEX_CONTROL_{name.upper()}_DIR", "").strip()
    if configured:
        return Path(configured).expanduser()
    legacy = APP_DIR / name
    if not APP_USES_LOCAL_DATA:
        return legacy

    target = USER_DATA_DIR / name
    media_config = read_media_config()
    saved = str(media_config.get(name) or "").strip()
    if saved:
        saved_path = Path(saved).expanduser()
        saved_has_media = saved_path.is_dir() and directory_has_media(saved_path, extensions)
        legacy_has_media = any(
            Path(candidate).expanduser().is_dir()
            and directory_has_media(Path(candidate).expanduser(), extensions)
            for candidate in legacy_candidates
        )
        if saved_path.is_dir() and (saved_has_media or not legacy_has_media):
            if same_directory(saved_path, target):
                seed_packaged_media(legacy, target, extensions)
            return saved_path

    seed_packaged_media(legacy, target, extensions)

    if not directory_has_media(target, extensions):
        for candidate in legacy_candidates:
            candidate = Path(candidate).expanduser()
            if candidate.is_dir() and directory_has_media(candidate, extensions):
                media_config[name] = str(candidate.resolve())
                try:
                    write_media_config(media_config)
                except OSError:
                    pass
                return candidate

    media_config[name] = str(target.resolve())
    try:
        write_media_config(media_config)
    except OSError:
        pass
    return target


migrate_legacy_user_cache()
with StartupLock(USER_DATA_DIR, DEFAULT_PORT):
    INSTALLATION_STATE = installation_state()

# Keep the plan source stable across restarts; pairing sessions still expire.
PHONE_COMPANION.computer_id = INSTALLATION_STATE["installationId"]


def capture_workflow_screen(output_path):
    from PIL import ImageGrab
    if os.name != "nt":
        raise WorkflowError("当前系统无法截取电脑画面。", 503)
    with ImageGrab.grab(all_screens=True) as image:
        image.save(output_path, format="PNG")
    return output_path


def allow_workflow_execution(action, project):
    if action not in {"command", "generated_script", "transcribe"}:
        return True
    memory = current_memory()
    available = memory.get("availableBytes")
    return not isinstance(available, (int, float)) or available >= 200 * 1024 * 1024


def workflow_job_finished():
    CONSOLE_WINDOW_SESSIONS.reconsider_shutdown()


def find_codex_work_cli():
    """Locate the installed Codex binary; never guess a retired version hash."""
    vendor_bin = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData/Local"))) / "OpenAI/Codex/bin"
    candidates = list(vendor_bin.glob("*/codex.exe")) if vendor_bin.is_dir() else []
    candidates = [path for path in candidates if path.is_file() and not path.is_symlink()
                  and not getattr(path, "is_junction", lambda: False)()
                  and not getattr(path.parent, "is_junction", lambda: False)()]
    if candidates:
        return str(max(candidates, key=lambda path: path.stat().st_mtime_ns).resolve())
    return shutil.which("codex")


WORKFLOW_DATA_DIR = USER_DATA_DIR / "workflow-private"
MODEL_REVIEW = model_review.ModelReview(WORKFLOW_DATA_DIR / "model-review")
PHONE_COMPANION.model_review = MODEL_REVIEW
MODEL_REVIEW_URL = "/api/randomrealm/model-review"
WORKFLOW_MODELS = WorkflowModels(WORKFLOW_DATA_DIR)
WORKFLOW_SERVICE = WorkflowService(
    WORKFLOW_DATA_DIR, models=WORKFLOW_MODELS,
    callbacks={"capture_screen": capture_workflow_screen, "before_execute": allow_workflow_execution,
               "work_finished": workflow_job_finished, "ffmpeg_executable": lambda: ffmpeg_executable()},
    computer_id=INSTALLATION_STATE["installationId"],
    projects=[{"id": "console", "name": "Codex Console", "root": str(APP_DIR),
               "capabilities": ["capture_screen", "result_import"],
               "allowGeneratedScripts": False}],
)
PHONE_COMPANION.workflow_service = WORKFLOW_SERVICE
CHAT_RELAY_BROKER = ChatRelayBroker(WORKFLOW_SERVICE)
WORKFLOW_SERVICE._chat_relay_broker = CHAT_RELAY_BROKER
SUBSCRIPTION_BROKER = SubscriptionBroker(WORKFLOW_SERVICE)
WORKFLOW_SERVICE.subscription = SUBSCRIPTION_BROKER
WORKFLOW_SERVICE.codex_work = CodexWorkController(SUBSCRIPTION_BROKER, WORKFLOW_DATA_DIR,
    version=APP_VERSION, executable=find_codex_work_cli())
IMAGE_MANAGER_NOTION = ImageManagerNotion(IMAGE_MANAGER, CACHE_DIR / "image-manager-notion-private",
    executable=find_codex_work_cli())
WORKFLOW_MODELS.desktop_notion_executable = IMAGE_MANAGER_NOTION.executable


def refresh_discovered_images(payload):
    """Local catalogue discovery shares the existing Notion mutation boundary."""
    memory = current_memory()
    available, used = memory.get("availableBytes"), memory.get("usedPercent")
    if (isinstance(available, (int, float)) and available < 200 * 1024 * 1024
            or isinstance(used, (int, float)) and used >= 98):
        return {"root": payload.get("expectedRoot", ""), "status": "deferred", "reason": "resources_busy"}
    with IMAGE_MANAGER_NOTION.lock:
        if IMAGE_MANAGER_NOTION.busy:
            return {"root": payload.get("expectedRoot", ""), "status": "deferred", "reason": "notion_busy"}
        try:
            current, _, record = IMAGE_MANAGER_NOTION._context()
        except ImageManagerError as error:
            if getattr(error, "code", "") not in {"notion_target_unconfigured", "library_unconfigured"}:
                return {"root": payload.get("expectedRoot", ""), "status": "deferred", "reason": "notion_record_unavailable"}
        else:
            operation = record.get("operation") or {}
            if (os.path.normcase(str(operation.get("root", ""))) == os.path.normcase(current["root"])
                    and operation.get("status") in {"running", "unknown", "needs_review"}):
                return {"root": current["root"], "status": "deferred", "reason": "notion_pending"}
        return IMAGE_MANAGER.safe_refresh_local(payload, cancelled=lambda: IMAGE_MANAGER_WATCH.stopping)


IMAGE_MANAGER_WATCH = ImageFolderWatch(IMAGE_MANAGER, refresh_callback=refresh_discovered_images)

WORLD_CACHE = CACHE_DIR / "world.geojson"
TRANSLATION_CACHE = CACHE_DIR / "translations.json"
WALLPAPER_DIR = media_directory("wallpapers", {".jpg", ".jpeg", ".png", ".bmp", ".webp"})
if APP_USES_LOCAL_DATA:
    DEFAULT_MUSIC_DIR = media_directory(
        "music",
        {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus"},
        legacy_candidates=(Path(r"D:\MyMP3s"),),
    )
else:
    DEFAULT_MUSIC_DIR = Path(r"D:\MyMP3s") if Path(r"D:\MyMP3s").exists() else APP_DIR / "music"
MUSIC_DIR = Path(os.environ.get("CODEX_CONTROL_MUSIC_DIR", str(DEFAULT_MUSIC_DIR)))
MUSIC_LIBRARY_DIR = MUSIC_DIR / "libraries"
MUSIC_LIBRARY_FILE = CACHE_DIR / "music_libraries.json"
MUSIC_STATE_FILE = CACHE_DIR / "music_state.json"
MUSIC_STATE_BACKUP_FILE = CACHE_DIR / "music_state.previous.json"
MUSIC_ANALYSIS_DIR = CACHE_DIR / "music_analysis"
MUSIC_LYRIC_MARKS_FILE = CACHE_DIR / "music_lyric_marks.json"
CONSOLE_STATE_FILE = CACHE_DIR / "console_state.json"
RELEASE_DEFAULTS_FILE = APP_DIR / "release-defaults.json"
MUSIC_LOUDNESS_FILE = APP_DIR / "music-loudness.json"
YOUTUBE_COOKIE_DIR = CACHE_DIR / "cookies"
YOUTUBE_COOKIE_FILE = YOUTUBE_COOKIE_DIR / "youtube.cookies.txt"
MATERIAL_SOURCE_DIR = Path(os.environ.get("CODEX_CONTROL_MATERIAL_SOURCE_DIR", str(Path.home() / "Downloads")))
CODEX_TEMP_DIR = Path(os.environ.get("CODEX_CONTROL_TEMP_DIR", str(USER_DATA_DIR / "temp" if APP_USES_LOCAL_DATA else APP_DIR.parent / "Temp")))
BUILDER_TEXTURE_DIR = Path(os.environ.get("CODEX_CONTROL_BUILDER_TEXTURE_DIR", r"D:\Unity Projects\RandomRealm2\Assets\Art\Generated\BuildMaterials\Textures"))
BLENDER_REPLACEMENT_TEXTURE_DIR = Path(os.environ.get("CODEX_CONTROL_BLENDER_REPLACEMENT_TEXTURE_DIR", str(BUILDER_TEXTURE_DIR / "_codex_replacements")))
BLENDER_TEXTURE_PACKAGE_DIR = Path(os.environ.get("CODEX_CONTROL_BLENDER_TEXTURE_PACKAGE_DIR", r"D:\Blender\~Import-Export\TexturePackages"))
BLENDER_PROJECT_TEXTURE_PACKAGE_DIRNAME = "_codex_packages"
BLENDER_TEXTURE_PACKAGE_APPLIED_FILENAME = "applied.json"
BLENDER_LIVE_SELECTION_FILE = CACHE_DIR / "blender_live_selection.json"
BLENDER_GITHUB_SHARE_CONFIG_FILE = CACHE_DIR / "blender_github_share.json"
BLENDER_GITHUB_COOP_CATALOG_FILE = APP_DIR / "github-coop.json"
BLENDER_LIVE_SELECTION_MAX_AGE_SECONDS = 8
NATIVE_FILE_DRAG_SOURCE = APP_DIR / "tools" / "NativeFileDrag.cs"
NATIVE_FILE_DRAG_EXE = APP_DIR / "tools" / "NativeFileDrag.exe"
RANDOMREALM_PROJECT_DIR = Path(os.environ.get("CODEX_CONTROL_RANDOMREALM_PROJECT_DIR", r"D:\Unity Projects\RandomRealm2"))
DEV_ROOM_SYNC = DevRoomSyncService(DOCUMENT_LIBRARY, RANDOMREALM_PROJECT_DIR, dev_room=DEV_ROOM, source_sync_enabled=False)
DEVELOPER_SPACE = DeveloperSpace(RANDOMREALM_PROJECT_DIR)
RANDOMREALM_MUSIC_CATALOG_FILE = RANDOMREALM_PROJECT_DIR / "Assets" / "Resources" / "ConsoleMusic" / "catalog.json"
RANDOMREALM_MUSIC_STATE_DIR = Path(os.environ.get(
    "CODEX_CONTROL_RANDOMREALM_MUSIC_STATE_DIR",
    str(Path.home() / "AppData" / "LocalLow" / "DefaultCompany" / "RandomRealm2" / "ConsoleMusic"),
))
RANDOMREALM_MUSIC_ORDER_REQUEST_FILE = RANDOMREALM_MUSIC_STATE_DIR / "order-sync-request.json"
RANDOMREALM_MUSIC_ORDER_RECEIPT_FILE = RANDOMREALM_MUSIC_STATE_DIR / "order-sync-receipt.json"
BLENDER_TO_UNITY_EXPORT_DIR = Path(os.environ.get("CODEX_CONTROL_BLENDER_TO_UNITY_EXPORT_DIR", r"D:\Blender\~Import-Export\BuilderToUnity"))
UNITY_TEMP_BRIDGE_DIR = RANDOMREALM_PROJECT_DIR / "Assets" / "~Temp" / "BlenderBridge"
UNITY_BRIDGE_REQUEST_FILE = RANDOMREALM_PROJECT_DIR / "Temp" / "CodexBlenderToUnity.request.json"
ENABLE_BLENDER_MUTATION_API = os.environ.get("CODEX_CONTROL_ENABLE_BLENDER_MUTATION_API", "").strip().lower() in {"1", "true", "yes", "on"}
BLENDER_MUTATION_API_PATHS = {
    "/api/randomrealm/blender/create-empty-texture",
    "/api/randomrealm/blender/add-texture",
    "/api/randomrealm/blender/remove-textures",
    "/api/randomrealm/blender/remove-texture",
    "/api/randomrealm/blender/replace-texture",
}
STEAMWORK_SDK_TOOLS_DIR = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_SDK_TOOLS_DIR", r"D:\Steamwork\Steamwork\sdk\tools"))
RANDOMREALM_PUBLISH_DIR = Path(os.environ.get("CODEX_CONTROL_RANDOMREALM_PUBLISH_DIR", str(STEAMWORK_SDK_TOOLS_DIR / "ContentBuilder")))
STEAMWORK_GAMECONTENT_DIR = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_GAMECONTENT_DIR", str(RANDOMREALM_PUBLISH_DIR / "content")))
STEAMWORK_PUBLISH_TOOL_DIR = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_PUBLISH_TOOL_DIR", str(STEAMWORK_SDK_TOOLS_DIR / "SteamPipeGUI")))
STEAMWORK_PUBLISH_TOOL_EXE = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_PUBLISH_TOOL_EXE", str(STEAMWORK_PUBLISH_TOOL_DIR / "SteamPipeGUI.exe")))
RANDOMREALM_PROMO_DIR = Path(os.environ.get("CODEX_CONTROL_RANDOMREALM_PROMO_DIR", str(RANDOMREALM_PROJECT_DIR / "Screenshots")))
STEAMWORK_ASSET_DIR = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_ASSET_DIR", r"D:\ArtAsset"))
STEAMWORK_STORE_ASSET_DIR = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_STORE_ASSET_DIR", str(STEAMWORK_ASSET_DIR / "Game" / "Store Assets")))
STEAMWORK_SCREENSHOT_DIR = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_SCREENSHOT_DIR", str(STEAMWORK_ASSET_DIR / "Game" / "ScreenShots Assets")))
STEAMWORK_VIDEO_DIR = Path(os.environ.get("CODEX_CONTROL_STEAMWORK_VIDEO_DIR", str(STEAMWORK_ASSET_DIR / "Game" / "Demo vedio")))
STEAMWORK_THUMB_DIR = CACHE_DIR / "steamwork_thumbs"
DEFAULT_BLENDER_PROJECT_ROOTS = [
    Path(r"D:\Blender\Projects"),
    Path(r"D:\ArtAsset"),
    Path(r"D:\Blender"),
    RANDOMREALM_PROJECT_DIR,
    Path.home() / "Documents",
]
BLENDER_PROJECT_ROOTS = [
    Path(item.strip())
    for item in os.environ.get("CODEX_CONTROL_BLENDER_PROJECT_ROOTS", os.environ.get("CODEX_CONTROL_BLENDER_PROJECT_DIRS", "")).split(";")
    if item.strip()
] or DEFAULT_BLENDER_PROJECT_ROOTS
BLENDER_PROJECT_FILES = [
    Path(item.strip())
    for item in os.environ.get("CODEX_CONTROL_BLENDER_PROJECTS", "").split(";")
    if item.strip()
]
# Keep existing local project bindings readable after retiring the Coop endpoints.
BLENDER_GITHUB_SHARE = BlenderGithubShareService(
    BLENDER_GITHUB_SHARE_CONFIG_FILE,
    project_roots=BLENDER_PROJECT_ROOTS,
    catalog_file=BLENDER_GITHUB_COOP_CATALOG_FILE,
    live_selection_file=BLENDER_LIVE_SELECTION_FILE,
    live_selection_max_age=BLENDER_LIVE_SELECTION_MAX_AGE_SECONDS,
)
DOWNLOAD_MAP = DownloadMapService(
    project_roots=BLENDER_PROJECT_ROOTS,
    randomrealm_project_dir=RANDOMREALM_PROJECT_DIR,
)
DESKTOP_LAYOUT = DesktopLayoutService(APP_DIR)
STEAMWORKS_APP_ID = os.environ.get("CODEX_CONTROL_STEAMWORKS_APP_ID", "3983670").strip() or "3983670"
STEAMWORKS_URL = os.environ.get("CODEX_CONTROL_STEAMWORKS_URL", f"https://partner.steamgames.com/apps/landing/{STEAMWORKS_APP_ID}")
STEAMWORKS_BUILDS_URL = os.environ.get("CODEX_CONTROL_STEAMWORKS_BUILDS_URL", f"https://partner.steamgames.com/apps/builds/{STEAMWORKS_APP_ID}")
WORLD_CONSOLE_DIR = Path(os.environ.get("CODEX_CONTROL_WORLD_CONSOLE_DIR", str(APP_DIR.parent / "WorldConsole")))
WORLD_CONSOLE_RELEASES_URL = os.environ.get("CODEX_WORLD_CONSOLE_RELEASES_URL", "").strip()
ORIGINAL_WALLPAPER_RECORD = CACHE_DIR / "original_wallpaper.json"
WALLPAPER_ORDER_FILE = CACHE_DIR / "wallpaper_order.json"
STARTUP_SCRIPT_NAME = "Codex-Control-Hotkey.vbs"
HOTKEY_LAUNCHER = APP_DIR / "Start-WorldConsole-Hotkey.vbs"
WALLPAPER_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}
MUSIC_EXTENSIONS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus"}
BUILTIN_WALLPAPER_NAMES = (
    "blue-lake-boats.jpg",
    "calm-mountain-lake.jpg",
    "dragon-maid.jpg",
    "quiet-forest-aerial.jpg",
    "snow-water-mountains.jpg",
    "soft-mountain-sun.jpg",
    "wandering-witch.jpg",
)
BUILTIN_MEDIA_SYNC_LOCK = threading.Lock()
LYRICS_EXTENSIONS = {".lrc", ".txt"}
LYRICS_LANGUAGE_ORDER = ("fr", "en", "zh")
LYRICS_LANGUAGE_LABELS = {
    "fr": "French",
    "en": "English",
    "zh": "Chinese",
}
LYRICS_AUTO_DOWNLOAD = os.environ.get("CODEX_CONTROL_AUTO_LYRICS", "1").strip().lower() not in {"0", "false", "no", "off"}
LYRICS_USER_AGENT = os.environ.get(
    "CODEX_CONTROL_LYRICS_USER_AGENT",
    "CodexControlConsole/0.1 (local lyrics cache)",
)
LRCLIB_SEARCH_URL = "https://lrclib.net/api/search"
LRCLIB_GET_URL = "https://lrclib.net/api/get"
LRCLIB_GET_BY_ID_URL = "https://lrclib.net/api/get/{id}"
LYRICS_OVH_URL = "https://api.lyrics.ovh/v1"
LYRICS_LRCLIB_ID_OVERRIDES = {
    "Never Be Alone": 9113899,
    "Aaron Smith - Dancin KRONO Remix - Lyrics": 6728649,
    "Panic At The Disco - House of Memories": 9026572,
    "BoyWithUke - Toxic": 9038154,
    "Daft Punk - Get Lucky Official Audio ft. Pharrell Williams Nile Rodgers": 8922186,
    "A Touch Of Class - Around the World La La La La La Official Video": 29000245,
}
MATERIAL_PACKAGE_EXTENSIONS = {".zip"}
MATERIAL_TEXTURE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".tga", ".tif", ".tiff", ".bmp", ".webp", ".exr", ".hdr"}
PREVIEWABLE_TEXTURE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".bmp", ".webp"}
MATERIAL_CANDIDATE_EXTENSIONS = MATERIAL_PACKAGE_EXTENSIONS | MATERIAL_TEXTURE_EXTENSIONS
BLENDER_PROJECT_EXTENSIONS = {".blend"}
STEAMWORK_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".ico"}
STEAMWORK_VIDEO_EXTENSIONS = {".mp4", ".mov", ".wmv"}
STEAMWORK_ASSET_EXTENSIONS = STEAMWORK_IMAGE_EXTENSIONS | STEAMWORK_VIDEO_EXTENSIONS | {".psd"}
CONSOLE_MODULE_HREFS = {
    "manager": "manager.html",
    "workspace": "workspace.html",
    "chatgpt": "chatgpt.html",
    "blender": "blender.html",
    "unity": "unity.html",
    "steamwork": "steamwork.html",
    "randomrealm": "randomrealm.html",
    "music": "music.html",
    "wallpaper": "index.html",
}
CONSOLE_EDITION_MODULES = {
    "developer": tuple(CONSOLE_MODULE_HREFS.keys()),
    "public": tuple(CONSOLE_MODULE_HREFS.keys()),
    "lite": ("wallpaper", "music"),
}
CONSOLE_PAGE_PATHS = {"", "/", *{f"/{href}" for href in CONSOLE_MODULE_HREFS.values()}}


def sanitize_console_edition(value):
    clean = str(value or "").strip().lower()
    return clean if clean in CONSOLE_EDITION_MODULES else "developer"


CONSOLE_CONFIG = {
    "edition": sanitize_console_edition(
        os.environ.get("CODEX_CONTROL_EDITION") or APP_MANIFEST.get("edition") or "developer"
    ),
}


def current_console_edition():
    return sanitize_console_edition(CONSOLE_CONFIG.get("edition"))


def console_module_ids(edition=None):
    return CONSOLE_EDITION_MODULES.get(sanitize_console_edition(edition or current_console_edition()), CONSOLE_EDITION_MODULES["developer"])


def console_module_allowed(module_id, edition=None):
    return str(module_id or "") in set(console_module_ids(edition))


def console_module_id_from_href(href):
    clean = str(href or "").strip().lstrip("/")
    for module_id, module_href in CONSOLE_MODULE_HREFS.items():
        if module_href == clean:
            return module_id
    return "wallpaper"


def console_edition_payload():
    edition = current_console_edition()
    module_ids = list(console_module_ids(edition))
    return {
        "edition": edition,
        "modules": module_ids,
        "hrefs": {module_id: CONSOLE_MODULE_HREFS[module_id] for module_id in module_ids if module_id in CONSOLE_MODULE_HREFS},
        "runtime": {
            "version": APP_VERSION,
            "portable": APP_IS_PORTABLE,
            "dataDirectory": str(USER_DATA_DIR),
            "installationId": INSTALLATION_STATE.get("installationId", ""),
            "instanceId": RUNTIME_INSTANCE_ID,
            "handoffProtocol": 1,
        },
    }


ACTIVE_SERVER = None
RUNTIME_INSTANCE_ID = uuid.uuid4().hex


def shutdown_active_server():
    server = ACTIVE_SERVER
    if server:
        server.shutdown()


def retire_console_instance(payload):
    if (CONSOLE_DEVELOPER_UPDATE.busy
            or IMAGE_MANAGER_NOTION.busy
            or IMAGE_MANAGER_WATCH.busy
            or getattr(globals().get("CONSOLE_REPOSITORY_PUBLISH"), "busy", False)):
        raise ValueError("本机代码正在保存或上传，请完成后再更新应用。")
    if payload.get("expectedInstanceId") != RUNTIME_INSTANCE_ID:
        raise ValueError("The running Console changed; launch it again.")
    if compare_versions(payload.get("version"), APP_VERSION) <= 0:
        raise ValueError("Only a newer Console can replace this instance.")
    IMAGE_MANAGER_WATCH.close()
    # Respond before ending serve_forever; no process termination is involved.
    timer = threading.Timer(0.2, shutdown_active_server)
    timer.daemon = True
    timer.start()
    return {"accepted": True, "version": APP_VERSION}


def shutdown_if_no_background_work():
    if (PHONE_COMPANION.enabled or WORKFLOW_SERVICE.background_enabled
            or IMAGE_MANAGER_NOTION.busy
            or WORKFLOW_SERVICE.has_pending_jobs() or CONSOLE_DEVELOPER_UPDATE.busy
            or getattr(globals().get("CONSOLE_REPOSITORY_PUBLISH"), "busy", False)):
        return
    shutdown_active_server()


CONSOLE_WINDOW_SESSIONS = ConsoleWindowSessionService(shutdown_if_no_background_work)
CONSOLE_UPDATE = ConsoleUpdateService(
    APP_DIR,
    USER_DATA_DIR,
    APP_MANIFEST,
    current_console_edition,
    shutdown_callback=shutdown_active_server,
    publisher_state_file=PUBLISHER_STATE_FILE,
    installation_id=INSTALLATION_STATE.get("installationId", ""),
)
CONSOLE_DEVELOPER_UPDATE = ConsoleDeveloperUpdateService(
    CACHE_DIR / "developer-update-private", runtime_version=APP_VERSION,
    allowed=current_console_edition() in {"public", "developer"} and APP_INSTALL_MODE != "store",
)


def repository_publish_work_snapshot():
    """Read accepted Work ownership without dispatching work or asking a model."""
    with WORKFLOW_SERVICE._db() as db:
        projects = WORKFLOW_SERVICE._setting(db, "projects") or []
        bindings = WORKFLOW_SERVICE._setting(db, "app_work_bindings") or []
        catalog = WORKFLOW_SERVICE._setting(db, "app_work_catalog") or {}
        jobs = []
        for row in db.execute(
                "SELECT records.project_id,jobs.status,jobs.payload FROM jobs "
                "LEFT JOIN records ON records.id=jobs.record_id "
                "WHERE jobs.kind IN ('execute','work') "
                "AND jobs.status IN ('queued','starting','running','waiting','cancelling','needs_review')"):
            payload = json.loads(row["payload"])
            project = next((item for item in projects if item.get("id") == row["project_id"]), {})
            jobs.append({"status": row["status"], "payload": payload,
                         "root": project.get("root", "")})
        dispatches = [{**json.loads(row["snapshot"]), "status": row["status"]} for row in db.execute(
            "SELECT status,snapshot FROM idea_dispatches WHERE status IN ('pending','claimed','waiting') "
            "AND json_extract(snapshot,'$.origin')='workflow_work'")]
    return {"projects": projects, "bindings": bindings, "workspaces": catalog.get("workspaces", []),
            "jobs": jobs, "nativeDispatches": dispatches}


REPOSITORY_BINDING_DISCOVERY = RepositoryBindingDiscovery(
    blender_store=BLENDER_GITHUB_SHARE._read_store,
    blender_catalog=BLENDER_GITHUB_SHARE._read_catalog,
    developer_settings=CONSOLE_DEVELOPER_UPDATE._settings,
    workflow_snapshot=repository_publish_work_snapshot,
    known_roots=[RANDOMREALM_PROJECT_DIR, WORLD_CONSOLE_DIR, APP_DIR, *BLENDER_PROJECT_ROOTS,
                 {"path": "", "repositoryUrl": "https://github.com/tx74666/MyWeb"}],
)


def repository_publish_busy_reason(root):
    publisher = globals().get("CONSOLE_REPOSITORY_PUBLISH")
    return REPOSITORY_BINDING_DISCOVERY.busy_diagnostic(
        root, developer_operation=CONSOLE_DEVELOPER_UPDATE.operation(),
        owned_developer_lock=bool(publisher and publisher.owns_developer_lock(root)))


CONSOLE_REPOSITORY_PUBLISH = RepositoryPublishService(
    CACHE_DIR / "repository-publish-private",
    discovery=REPOSITORY_BINDING_DISCOVERY.discover,
    busy_check=repository_publish_busy_reason,
    allowed=current_console_edition() in {"public", "developer"} and APP_INSTALL_MODE != "store",
)
CONSOLE_REPOSITORY_CATALOG = RepositoryCatalogCache(
    CONSOLE_REPOSITORY_PUBLISH,
    identity_scope=INSTALLATION_STATE.get("installationId", ""),
)
if CONSOLE_REPOSITORY_PUBLISH.allowed:
    WORKFLOW_MODELS.desktop_repository_list = lambda: CONSOLE_REPOSITORY_PUBLISH._settings()["repositories"]
    WORKFLOW_MODELS.desktop_github_executable = IMAGE_MANAGER_NOTION.executable
    WORKFLOW_MODELS.desktop_console_version = APP_VERSION
WORLD_UPDATE = WorldUpdateService(
    APP_DIR,
    USER_DATA_DIR,
    WORLD_CONSOLE_DIR,
    store_managed=APP_INSTALL_MODE == "store",
    store_product_id=APP_MANIFEST.get("worldStoreProductId"),
)
APP_UNINSTALL = AppUninstallService(APP_DIR, APP_MANIFEST, shutdown_callback=shutdown_active_server)
FEEDBACK = FeedbackService(
    APP_DIR,
    USER_DATA_DIR,
    APP_MANIFEST,
    INSTALLATION_STATE,
    current_console_edition,
)


def console_edition_query(edition=None):
    selected = sanitize_console_edition(edition or current_console_edition())
    return f"?edition={selected}" if selected != "developer" else ""


def console_edition_redirect_path(parsed):
    edition = current_console_edition()
    if edition == "developer":
        return ""
    query = urllib.parse.parse_qs(parsed.query)
    page = parsed.path or "/index.html"
    module_id = console_module_id_from_href(page)
    if console_module_allowed(module_id, edition) and query.get("edition", [""])[0] == edition:
        return ""
    fallback = "workspace" if console_module_allowed("workspace", edition) else "wallpaper"
    href = CONSOLE_MODULE_HREFS[module_id] if console_module_allowed(module_id, edition) else CONSOLE_MODULE_HREFS[fallback]
    return f"/{href}?edition={edition}"

MAX_WALLPAPER_UPLOAD_BYTES = 80 * 1024 * 1024
MAX_MUSIC_UPLOAD_BYTES = 512 * 1024 * 1024
MAX_WORKZONE_UPLOAD_BYTES = 512 * 1024 * 1024
MAX_STEAMWORK_UPLOAD_BYTES = 1024 * 1024 * 1024
MAX_COOKIE_UPLOAD_BYTES = 5 * 1024 * 1024
MAX_DESKTOP_LAYOUT_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_REFERENCE_VIEW_UPLOAD_BYTES = 64 * 1024 * 1024
MAX_REFERENCE_VIEW_REQUEST_BYTES = 256 * 1024
MAX_REFERENCE_VIEW_TRANSACTION_BYTES = (6 * MAX_REFERENCE_VIEW_UPLOAD_BYTES) + MAX_REFERENCE_VIEW_REQUEST_BYTES
MAX_FEEDBACK_REQUEST_BYTES = 18 * 1024 * 1024
MAX_JSON_REQUEST_BYTES = 1024 * 1024
FILE_RESPONSE_CHUNK_BYTES = 256 * 1024
MULTIPART_READ_CHUNK_BYTES = 256 * 1024
MAX_MULTIPART_HEADER_BYTES = 64 * 1024
MAX_MULTIPART_PARTS = 512
MAX_MULTIPART_FILES = 256
MAX_MULTIPART_IN_MEMORY_BYTES = 2 * 1024 * 1024
MAX_CONCURRENT_MULTIPART_UPLOADS = 4
MAX_MULTIPART_SPOOL_BYTES = 2 * 1024 * 1024 * 1024
MIN_MULTIPART_TEMP_FREE_BYTES = 512 * 1024 * 1024
HTTP_CONNECTION_IDLE_TIMEOUT_SECONDS = 30
MAX_HTTP_REQUEST_THREADS = 64
MAX_TEXTURE_ARCHIVE_MEMBERS = 2048
MAX_TEXTURE_ARCHIVE_FILE_BYTES = 512 * 1024 * 1024
MAX_TEXTURE_ARCHIVE_TOTAL_BYTES = 1024 * 1024 * 1024
MAX_TEXTURE_ARCHIVE_COMPRESSION_RATIO = 500
GOOGLE_TRANSLATE_ENDPOINT = "https://translation.googleapis.com/language/translate/v2"
TRANSLATION_TARGET = "zh-TW"
MUSIC_LIBRARY_LOCK = threading.Lock()
CONSOLE_STATE_LOCK = threading.RLock()
MUSIC_STATE_LOCK = threading.RLock()
RANDOMREALM_MUSIC_ORDER_LOCK = threading.RLock()
MUSIC_LYRIC_MARKS_LOCK = threading.RLock()
MUSIC_LIBRARY_IMPORT_SCHEDULER_LOCK = threading.Lock()
MUSIC_LIBRARY_IMPORT_SCHEDULER = None
MUSIC_LIBRARY_MAX_WORKERS = 2
MUSIC_LIBRARY_MAX_PENDING = 8
MUSIC_LIBRARY_MAX_PLAYLIST_ENTRIES = 500
BLENDER_MUTATION_LOCK = threading.Lock()
BLENDER_MUTATION_KEYS = {}
BLENDER_MUTATION_TTL_SECONDS = 8


def atomic_write_json(path, payload):
    """Replace one JSON file through a unique temporary file beside it."""

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{path.name}.",
        suffix=".tmp",
        dir=str(path.parent),
    )
    temporary = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as output:
            descriptor = -1
            json.dump(payload, output, ensure_ascii=False, indent=2)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        try:
            if descriptor >= 0:
                os.close(descriptor)
        finally:
            try:
                temporary.unlink()
            except OSError:
                pass

NEWS_FEEDS = [
    ("BBC World", "https://feeds.bbci.co.uk/news/world/rss.xml"),
    ("NPR World", "https://feeds.npr.org/1004/rss.xml"),
    ("The Guardian", "https://www.theguardian.com/world/rss"),
    ("Al Jazeera", "https://www.aljazeera.com/xml/rss/all.xml"),
]

WORLD_GEOJSON_URLS = [
    "https://raw.githubusercontent.com/holtzy/D3-graph-gallery/master/DATA/world.geojson",
    "https://raw.githubusercontent.com/johan/world.geo.json/master/countries.geo.json",
]

IMPORTANT_TERMS = {
    "war": 2,
    "ceasefire": 2,
    "invasion": 2,
    "strike": 2,
    "missile": 2,
    "summit": 2,
    "election": 2,
    "president": 1,
    "minister": 1,
    "court": 1,
    "sanction": 1,
    "tariff": 1,
    "trade": 1,
    "nuclear": 2,
    "hostage": 2,
    "china": 1,
    "taiwan": 2,
    "russia": 1,
    "ukraine": 2,
    "iran": 2,
    "gaza": 2,
    "israel": 1,
    "trump": 1,
    "xi": 1,
    "putin": 1,
}

NON_EVENT_TITLE_TERMS = [
    "as it happened",
    "comment",
    "commentary",
    "live",
    "podcast",
    "opinion",
    "analysis",
    "explainer",
    "what we know",
    "what to know",
    "your questions answered",
    "travelogue",
    "review",
]

HYPOTHETICAL_TITLE_TERMS = [
    "could",
    "if",
    "may",
    "might",
    "possible",
    "chance",
    "fears",
    "concerns",
]

HYPOTHETICAL_ALLOWED_TERMS = [
    "called off",
    "delays",
    "delayed",
    "pauses",
    "postponed",
]

QUESTION_STARTERS = {
    "can",
    "could",
    "did",
    "does",
    "do",
    "how",
    "is",
    "should",
    "what",
    "when",
    "where",
    "why",
    "will",
    "would",
}

CONCRETE_EVENT_TERMS = [
    "advances",
    "announces",
    "announced",
    "arrives",
    "attack",
    "attacks",
    "blames",
    "called off",
    "ceasefire",
    "conducts",
    "delays",
    "delayed",
    "detains",
    "drone",
    "earthquake",
    "election",
    "expel",
    "fire",
    "flood",
    "imposes",
    "jails",
    "kill",
    "killed",
    "kills",
    "launches",
    "meeting",
    "meet",
    "meets",
    "missile",
    "orders",
    "passes",
    "pauses",
    "postponed",
    "reaches deal",
    "reports",
    "resolution",
    "rises",
    "rules",
    "sanction",
    "sentences",
    "signs deal",
    "strike",
    "strikes",
    "surge",
    "surges",
    "summit",
    "tariff",
    "visit",
    "visits",
    "vote",
    "wins",
]

HARD_EVENT_TERMS = [
    "attack",
    "attacks",
    "ceasefire",
    "conducts",
    "death toll",
    "drone",
    "earthquake",
    "flood",
    "imposes",
    "kill",
    "killed",
    "kills",
    "launches",
    "missile",
    "sanction",
    "strike",
    "strikes",
    "summit",
]

LOCATION_HINTS = [
    ("Taipei", "Taiwan", 25.0330, 121.5654, ["taipei", "taiwan"]),
    ("Beijing", "China", 39.9042, 116.4074, ["beijing", "beijing summit", "trump xi", "xi jinping", "xi", "china"]),
    ("Washington", "United States", 38.9072, -77.0369, ["white house", "washington", "united states", "us"]),
    ("Moscow", "Russia", 55.7558, 37.6173, ["moscow", "putin", "russia", "kremlin"]),
    ("Kyiv", "Ukraine", 50.4501, 30.5234, ["kyiv", "kiev", "ukraine"]),
    ("Gaza", "Palestinian territories", 31.5017, 34.4668, ["gaza", "hamas"]),
    ("Jerusalem", "Israel", 31.7683, 35.2137, ["jerusalem", "israel"]),
    ("Lebanon", "Lebanon", 33.8547, 35.8623, ["lebanon", "hezbollah", "tyre", "deir qanoun"]),
    ("Tehran", "Iran", 35.6892, 51.3890, ["tehran", "iran", "hormuz", "gulf states", "middle east crisis"]),
    ("Abu Dhabi", "United Arab Emirates", 24.4539, 54.3773, ["abu dhabi", "uae", "united arab emirates", "barakah"]),
    ("Doha", "Qatar", 25.2854, 51.5310, ["doha", "qatar"]),
    ("Riga", "Latvia", 56.9496, 24.1052, ["riga", "latvia"]),
    ("Havana", "Cuba", 23.1136, -82.3666, ["havana", "cuba"]),
    ("Caracas", "Venezuela", 10.4806, -66.9036, ["caracas", "venezuela", "maduro"]),
    ("London", "United Kingdom", 51.5072, -0.1276, ["london", "britain", "uk", "united kingdom"]),
    ("Brussels", "Belgium", 50.8503, 4.3517, ["brussels", "eu", "european union", "nato"]),
    ("New York", "United States", 40.7128, -74.0060, ["new york", "united nations", "wall street"]),
    ("Tokyo", "Japan", 35.6762, 139.6503, ["tokyo", "japan"]),
    ("Seoul", "South Korea", 37.5665, 126.9780, ["seoul", "south korea", "north korea"]),
    ("New Delhi", "India", 28.6139, 77.2090, ["new delhi", "india"]),
    ("Islamabad", "Pakistan", 33.6844, 73.0479, ["islamabad", "pakistan"]),
    ("Bangkok", "Thailand", 13.7563, 100.5018, ["bangkok", "thailand"]),
    ("Jakarta", "Indonesia", -6.2088, 106.8456, ["jakarta", "indonesia"]),
    ("Sydney", "Australia", -33.8688, 151.2093, ["sydney", "australia"]),
    ("Sao Paulo", "Brazil", -23.5558, -46.6396, ["sao paulo", "brazil"]),
]

LOCATION_KEY_WEIGHTS = {
    "beijing": 14,
    "beijing summit": 16,
    "trump xi": 18,
    "xi jinping": 16,
    "china": 8,
    "xi": 4,
    "tehran": 16,
    "iran": 14,
    "hormuz": 14,
    "gulf states": 12,
    "middle east crisis": 12,
    "gaza": 16,
    "hamas": 12,
    "jerusalem": 14,
    "israel": 10,
    "lebanon": 16,
    "hezbollah": 12,
    "tyre": 12,
    "deir qanoun": 14,
    "abu dhabi": 16,
    "uae": 14,
    "united arab emirates": 16,
    "barakah": 16,
    "latvia": 14,
    "riga": 14,
    "cuba": 14,
    "havana": 14,
    "venezuela": 16,
    "caracas": 16,
    "maduro": 14,
    "washington": 14,
    "white house": 14,
    "united states": 8,
    "us": 3,
}

FALLBACK_EVENTS = [
    {
        "id": "fallback-trump-xi-beijing",
        "title": "Trump-Xi Beijing summit puts Taiwan, trade and Iran in focus",
        "statement": "Trump-Xi Beijing summit puts Taiwan, trade and Iran in focus",
        "summary": "Recent reporting described the Beijing summit as high-stakes diplomacy with modest deliverables and pointed warnings over Taiwan.",
        "source": "Fallback brief",
        "url": "https://apnews.com/article/75d703648da64e2caaace39e6415dc35",
        "published": "2026-05-16T00:00:00Z",
        "location": "Beijing",
        "country": "China",
        "lat": 39.9042,
        "lon": 116.4074,
        "category": "diplomacy",
        "severity": 5,
    },
    {
        "id": "fallback-putin-china",
        "title": "Putin visit to China follows Trump's Beijing trip",
        "statement": "Putin visit to China follows Trump's Beijing trip",
        "summary": "Russia-China diplomacy remains under watch as Moscow leans heavily on Beijing during continuing pressure over Ukraine.",
        "source": "Fallback brief",
        "url": "https://apnews.com/article/75d703648da64e2caaace39e6415dc35",
        "published": "2026-05-16T00:00:00Z",
        "location": "Beijing",
        "country": "China",
        "lat": 39.9042,
        "lon": 116.4074,
        "category": "diplomacy",
        "severity": 4,
    },
]


class RequestBodyError(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = int(status)


class MultipartSpoolReservation:
    def __init__(self, budget, length):
        self._budget = budget
        self.length = int(length)
        self._released = False
        self._lock = threading.Lock()

    def release(self):
        with self._lock:
            if self._released:
                return
            self._released = True
        self._budget._release(self.length)


class MultipartSpoolBudget:
    """Non-blocking process-wide limits for temporary multipart request bodies."""

    def __init__(self, max_concurrent, max_bytes, min_free_bytes):
        self.max_concurrent = max(1, int(max_concurrent))
        self.max_bytes = max(1, int(max_bytes))
        self.min_free_bytes = max(0, int(min_free_bytes))
        self._slots = threading.BoundedSemaphore(self.max_concurrent)
        self._lock = threading.Lock()
        self._reserved_bytes = 0
        self._active_count = 0

    def acquire(self, length, temp_directory):
        length = int(length)
        if length <= 0:
            raise RequestBodyError("multipart spool reservation must be positive.")
        if length > self.max_bytes:
            raise RequestBodyError(
                "multipart temporary storage budget is too small for this request.",
                status=503,
            )
        if not self._slots.acquire(blocking=False):
            raise RequestBodyError(
                "too many uploads are already in progress; retry shortly.",
                status=503,
            )
        try:
            with self._lock:
                if self._reserved_bytes + length > self.max_bytes:
                    raise RequestBodyError(
                        "temporary upload storage is busy; retry shortly.",
                        status=503,
                    )
                try:
                    free_bytes = shutil.disk_usage(temp_directory).free
                except OSError:
                    free_bytes = None
                if free_bytes is not None and free_bytes < length + self.min_free_bytes:
                    raise RequestBodyError(
                        "not enough temporary disk space is available for this upload.",
                        status=507,
                    )
                self._reserved_bytes += length
                self._active_count += 1
        except Exception:
            self._slots.release()
            raise
        return MultipartSpoolReservation(self, length)

    def _release(self, length):
        with self._lock:
            self._reserved_bytes = max(0, self._reserved_bytes - int(length))
            self._active_count = max(0, self._active_count - 1)
        self._slots.release()

    @property
    def reserved_bytes(self):
        with self._lock:
            return self._reserved_bytes

    @property
    def active_count(self):
        with self._lock:
            return self._active_count


MULTIPART_SPOOL_BUDGET = MultipartSpoolBudget(
    MAX_CONCURRENT_MULTIPART_UPLOADS,
    MAX_MULTIPART_SPOOL_BYTES,
    MIN_MULTIPART_TEMP_FREE_BYTES,
)


class MultipartFileReader:
    """Seekable, bounded view over one file part in a temporary request body."""

    def __init__(self, path, offset, length):
        self._source = Path(path).open("rb")
        self._offset = int(offset)
        self._length = int(length)
        self._position = 0
        self._source.seek(self._offset)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self.close()

    @property
    def closed(self):
        return self._source.closed

    def close(self):
        self._source.close()

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self._position

    def seek(self, offset, whence=os.SEEK_SET):
        if whence == os.SEEK_SET:
            position = int(offset)
        elif whence == os.SEEK_CUR:
            position = self._position + int(offset)
        elif whence == os.SEEK_END:
            position = self._length + int(offset)
        else:
            raise ValueError("invalid seek origin")
        if position < 0:
            raise ValueError("negative seek position")
        self._position = min(position, self._length)
        self._source.seek(self._offset + self._position)
        return self._position

    def read(self, size=-1):
        remaining = self._length - self._position
        if remaining <= 0:
            return b""
        requested = remaining if size is None or int(size) < 0 else min(int(size), remaining)
        data = self._source.read(requested)
        self._position += len(data)
        return data


class MultipartFileData:
    """Temp-backed upload data without materializing the whole file in memory."""

    def __init__(self, path, offset, length):
        self.path = Path(path)
        self.offset = int(offset)
        self.size = int(length)

    def __bool__(self):
        return self.size > 0

    def __len__(self):
        return self.size

    def open(self):
        return MultipartFileReader(self.path, self.offset, self.size)


def uploaded_data_size(data):
    if isinstance(data, (bytes, bytearray, memoryview)):
        return len(data)
    size = getattr(data, "size", None)
    if isinstance(size, int) and size >= 0:
        return size
    raise ValueError("uploaded file data is invalid")


def open_uploaded_data(data):
    if isinstance(data, (bytes, bytearray, memoryview)):
        return io.BytesIO(bytes(data))
    opener = getattr(data, "open", None)
    if callable(opener):
        return opener()
    raise ValueError("uploaded file data is invalid")


def uploaded_data_bytes(data, max_bytes=None):
    size = uploaded_data_size(data)
    if max_bytes is not None and size > int(max_bytes):
        raise ValueError(f"uploaded file is too large (maximum {int(max_bytes)} bytes)")
    if isinstance(data, bytes):
        return data
    if isinstance(data, (bytearray, memoryview)):
        return bytes(data)
    with open_uploaded_data(data) as source:
        payload = source.read(size + 1)
    if len(payload) != size:
        raise ValueError("uploaded file data ended unexpectedly")
    return payload


def write_uploaded_data(path, data):
    path = Path(path)
    with open_uploaded_data(data) as source, path.open("wb") as destination:
        remaining = uploaded_data_size(data)
        while remaining > 0:
            chunk = source.read(min(MULTIPART_READ_CHUNK_BYTES, remaining))
            if not chunk:
                raise ValueError("uploaded file data ended unexpectedly")
            destination.write(chunk)
            remaining -= len(chunk)


_PRIVATE_REQUEST_NETWORKS = (
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("fc00::/7"),
)


def _normalize_http_hostname(value):
    hostname = str(value or "").strip()
    if not hostname or any(character.isspace() for character in hostname):
        return ""

    address_text = hostname
    scope = ""
    if ":" in hostname and "%" in hostname:
        address_text, scope = hostname.split("%", 1)
    try:
        normalized = ipaddress.ip_address(address_text).compressed.casefold()
        return f"{normalized}%{scope.casefold()}" if scope else normalized
    except ValueError:
        pass

    hostname = hostname.rstrip(".")
    if not hostname or any(character in hostname for character in "/\\@[]"):
        return ""
    try:
        return hostname.encode("idna").decode("ascii").casefold()
    except UnicodeError:
        return ""


def _discover_local_request_hostnames():
    candidates = {"localhost", os.environ.get("COMPUTERNAME", "")}
    for getter in (socket.gethostname, socket.getfqdn):
        try:
            candidates.add(getter())
        except OSError:
            continue
    for candidate in tuple(candidates):
        clean = str(candidate or "").strip().rstrip(".")
        if clean and "." not in clean:
            candidates.add(f"{clean}.local")
    return frozenset(
        normalized
        for candidate in candidates
        if (normalized := _normalize_http_hostname(candidate))
    )


TRUSTED_LOCAL_REQUEST_HOSTNAMES = _discover_local_request_hostnames()


def _parse_http_authority(value, default_port):
    authority = str(value or "").strip()
    if (
        not authority
        or "," in authority
        or any(character.isspace() for character in authority)
    ):
        return None

    # Be liberal for command-line clients that send an unbracketed IPv6 literal
    # without a port. RFC-compliant Host headers with ports remain bracketed.
    direct_hostname = _normalize_http_hostname(authority)
    try:
        direct_address = ipaddress.ip_address(authority.split("%", 1)[0])
    except ValueError:
        direct_address = None
    if direct_address is not None and direct_hostname:
        return direct_hostname, int(default_port)

    try:
        parsed = urllib.parse.urlsplit(f"//{authority}")
        port = parsed.port
    except ValueError:
        return None
    if (
        not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path
        or parsed.query
        or parsed.fragment
    ):
        return None
    hostname = _normalize_http_hostname(parsed.hostname)
    if not hostname:
        return None
    return hostname, int(port if port is not None else default_port)


def _is_trusted_request_host(value):
    authority = _parse_http_authority(value, 80)
    if not authority:
        return False
    hostname, _ = authority
    address_text = hostname.split("%", 1)[0]
    try:
        address = ipaddress.ip_address(address_text)
    except ValueError:
        return hostname in TRUSTED_LOCAL_REQUEST_HOSTNAMES
    if getattr(address, "ipv4_mapped", None):
        address = address.ipv4_mapped
    if address.is_unspecified or address.is_multicast:
        return False
    return (
        address.is_loopback
        or address.is_link_local
        or any(address.version == network.version and address in network for network in _PRIVATE_REQUEST_NETWORKS)
    )


def _client_address_is_loopback(value):
    try:
        address = ipaddress.ip_address(str(value or "").split("%", 1)[0])
    except ValueError:
        return False
    if getattr(address, "ipv4_mapped", None):
        address = address.ipv4_mapped
    return address.is_loopback


def _origin_matches_host(origin, host, request_scheme="http"):
    scheme = str(request_scheme or "http").strip().casefold()
    if scheme not in {"http", "https"}:
        return False
    try:
        parsed = urllib.parse.urlsplit(str(origin or "").strip())
        origin_port = parsed.port
    except ValueError:
        return False
    if (
        parsed.scheme.casefold() != scheme
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        return False

    default_port = 443 if scheme == "https" else 80
    host_authority = _parse_http_authority(host, default_port)
    origin_hostname = _normalize_http_hostname(parsed.hostname)
    if not host_authority or not origin_hostname:
        return False
    return host_authority == (
        origin_hostname,
        int(origin_port if origin_port is not None else default_port),
    )


class ConsoleHTTPServer(ThreadingHTTPServer):
    """Threaded HTTP server with bounded request threads and idle reads."""

    daemon_threads = True

    def __init__(
        self,
        server_address,
        request_handler_class,
        *,
        max_request_threads=MAX_HTTP_REQUEST_THREADS,
        connection_idle_timeout=HTTP_CONNECTION_IDLE_TIMEOUT_SECONDS,
        bind_and_activate=True,
    ):
        max_request_threads = int(max_request_threads)
        connection_idle_timeout = float(connection_idle_timeout)
        if max_request_threads <= 0:
            raise ValueError("max_request_threads must be positive")
        if connection_idle_timeout <= 0:
            raise ValueError("connection_idle_timeout must be positive")
        self.max_request_threads = max_request_threads
        self.connection_idle_timeout = connection_idle_timeout
        self._request_slots = threading.BoundedSemaphore(max_request_threads)
        self._workflow_event_slots = threading.BoundedSemaphore(max(1, min(4, max_request_threads // 2)))
        super().__init__(
            server_address,
            request_handler_class,
            bind_and_activate=bind_and_activate,
        )

    def get_request(self):
        request, client_address = super().get_request()
        request.settimeout(self.connection_idle_timeout)
        return request, client_address

    def process_request(self, request, client_address):
        if not self._request_slots.acquire(blocking=False):
            self._close_overloaded_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self._request_slots.release()
            self.shutdown_request(request)
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._request_slots.release()

    def _close_overloaded_request(self, request):
        try:
            request.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        finally:
            self.shutdown_request(request)


class ConsoleHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def require_local_request(self):
        allowed = _client_address_is_loopback(self.client_address[0])
        if not allowed:
            self.send_json({"error": "This action is available on this PC only."}, status=403)
        return allowed

    def require_trusted_post_context(self):
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or not _is_trusted_request_host(hosts[0]):
            self.send_json({"error": "POST Host is not trusted for this PC or LAN."}, status=403)
            return False

        fetch_sites = self.headers.get_all("Sec-Fetch-Site", [])
        if any(
            item.strip().casefold() == "cross-site"
            for value in fetch_sites
            for item in value.split(",")
        ):
            self.send_json({"error": "Cross-site POST requests are not allowed."}, status=403)
            return False

        origins = self.headers.get_all("Origin", [])
        if not origins:
            # Preserve compatibility with same-machine scripts and native tools.
            if _client_address_is_loopback(self.client_address[0]):
                return True
            self.send_json({"error": "LAN POST requests must include a same-origin Origin."}, status=403)
            return False
        request_scheme = "https" if callable(getattr(self.connection, "cipher", None)) else "http"
        if (
            len(origins) != 1
            or not _origin_matches_host(origins[0], hosts[0], request_scheme)
        ):
            self.send_json({"error": "POST Origin must match the request Host."}, status=403)
            return False
        return True

    def handle_model_review(self, parsed):
        if not self.require_local_request() or not self.require_trusted_post_context():
            return
        if (self.headers.get("X-Model-Review") != "1" or
                self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin"):
            self.send_json({"error": "local_only"}, status=403)
            return
        path = parsed.path[len(MODEL_REVIEW_URL):]
        try:
            if parsed.query:
                raise model_review.ReviewError("invalid_fields")
            if self.command == "GET":
                if not path:
                    return self.send_json(MODEL_REVIEW.catalog())
                if path == "/counts":
                    return self.send_json(MODEL_REVIEW.counts())
                if path.startswith("/file/"):
                    return self.send_file_response(MODEL_REVIEW.file(path[6:]), "application/octet-stream")
                match = re.fullmatch(r"/voice/([0-9a-f]{64})/([0-9a-f]{64})", path)
                if match:
                    return self.send_file_response(*MODEL_REVIEW.voice(*match.groups()))
            elif self.command == "POST":
                if path == "/import":
                    fields, uploads = self.read_multipart_form(model_review.MAX_BYTES + MAX_REFERENCE_VIEW_REQUEST_BYTES)
                    if len(uploads) == 1:
                        uploads[0]["data"] = uploaded_data_bytes(uploads[0]["data"], model_review.MAX_BYTES)
                    return self.send_json(MODEL_REVIEW.add(fields, uploads))
                if path == "/voice":
                    return self.send_json(MODEL_REVIEW.add_voice(self.read_json_body(max_bytes=12 * 1024 * 1024)))
                if path in ("/review", "/receipt"):
                    return self.send_json(MODEL_REVIEW.review(
                        self.read_json_body(max_bytes=40 * 1024), receipt=path == "/receipt"))
            self.send_json({"error": "not_found"}, status=404)
        except model_review.ReviewError as error:
            self.send_json({"error": str(error)}, status=error.status)
        except RequestBodyError as error:
            self.send_json({"error": "too_large" if error.status == 413 else "invalid_request"}, status=error.status)
        except (ValueError, RecursionError):
            self.send_json({"error": "invalid_request"}, status=400)
        except (OSError, sqlite3.Error):
            self.send_json({"error": "library_unavailable"}, status=503)

    def handle_journal(self, action, query):
        if not self.require_local_request() or not self.require_trusted_post_context():
            return
        try:
            if query:
                raise ValueError("手记地址无效。")
            data = None if action == "load" else self.read_json_body(max_bytes=3 * 1024 * 1024)
            self.send_json(lobby_journal(USER_DATA_DIR / "journal" / "drafts.json", action, data))
        except RequestBodyError as error:
            self.send_json({"error": str(error)}, status=error.status)
        except JournalConflict as error:
            self.send_json({"error": str(error)}, status=409)
        except (json.JSONDecodeError, UnicodeError, KeyError, TypeError):
            self.send_json({"error": "手记数据格式无效，请检查原文件。"}, status=400)
        except ValueError as error:
            self.send_json({"error": str(error)}, status=400)
        except (OSError, subprocess.SubprocessError):
            message = "请核对 GitHub 公开手记及本机授权，发布结果尚未确认。" if action == "publish" else "手记读写失败。"
            self.send_json({"error": message}, status=503)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if self._private_phone_path():
            self.send_error(404)
            return
        if parsed.path == "/api/console/team":
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            if (parsed.query or self.headers.get("X-Console-Team") != "1"
                    or self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin"
                    or APP_INSTALL_MODE == "store"):
                self.send_json({"error": "unavailable"}, status=403)
                return
            from console_team import snapshot
            self.send_json(snapshot())
            return
        if (parsed.path == "/api/console/repository-publish"
                or parsed.path.startswith("/api/console/repository-publish/")):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            if current_console_edition() not in {"public", "developer"} or APP_INSTALL_MODE == "store":
                self.send_json({"allowed": False, "busy": False})
                return
            try:
                query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
                if parsed.path == "/api/console/repository-publish" and not parsed.query:
                    result = CONSOLE_REPOSITORY_CATALOG.status()
                elif (parsed.path == "/api/console/repository-publish/versions"
                        and query.get("snapshot") == ["1"]
                        and not set(query) - {"repoId", "snapshot", "refresh"}
                        and query.get("refresh", ["0"]) in (["0"], ["1"])
                        and all(len(value) == 1 and value[0] for value in query.values())):
                    result = CONSOLE_REPOSITORY_CATALOG.snapshot(
                        query.get("repoId", [None])[0], refresh=query.get("refresh") == ["1"])
                elif (parsed.path == "/api/console/repository-publish/versions"
                        and not set(query) - {"repoId"}
                        and all(len(value) == 1 and value[0] for value in query.values())):
                    result = CONSOLE_REPOSITORY_PUBLISH.version_catalog(query.get("repoId", [None])[0])
                elif (parsed.path == "/api/console/repository-publish/activity"
                        and set(query) == {"repoId"}
                        and len(query["repoId"]) == 1 and query["repoId"][0]):
                    result = CONSOLE_REPOSITORY_PUBLISH.activity_status(query["repoId"][0])
                elif (parsed.path == "/api/console/repository-publish/operation"
                        and not set(query) - {"requestId"}
                        and all(len(value) == 1 for value in query.values())):
                    result = CONSOLE_REPOSITORY_PUBLISH.operation(query.get("requestId", [None])[0])
                else:
                    raise RepositoryPublishError("仓库提交读取地址无效。")
                self.send_json(result)
            except RepositoryPublishError as error:
                failure = {"error": str(error)}
                if isinstance(getattr(error, "diagnostic", None), dict):
                    failure["diagnostic"] = error.diagnostic
                self.send_json(failure, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "暂时无法读取仓库操作，请核对原请求。"}, status=503)
            return
        if parsed.path == MODEL_REVIEW_URL or parsed.path.startswith(MODEL_REVIEW_URL + "/"):
            return self.handle_model_review(parsed)
        if parsed.path == "/api/randomrealm/journal":
            return self.handle_journal("load", parsed.query)
        if parsed.path == "/api/randomrealm/music-order-sync":
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            try:
                query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
                if set(query) - {"requestId"} or any(len(values) != 1 for values in query.values()):
                    raise ValueError("Music order sync address is invalid.")
                self.send_json(randomrealm_music_order_sync_status(query.get("requestId", [""])[0]))
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            except OSError:
                self.send_json({"error": "Music order sync status could not be read."}, status=503)
            return
        if (parsed.path == "/api/console/developer-update"
                or parsed.path.startswith("/api/console/developer-update/")):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            if current_console_edition() not in {"public", "developer"} or APP_INSTALL_MODE == "store":
                self.send_json({"allowed": False, "enabled": False})
                return
            try:
                query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
                if parsed.path == "/api/console/developer-update" and not parsed.query:
                    result = CONSOLE_DEVELOPER_UPDATE.status()
                elif (parsed.path == "/api/console/developer-update/operation"
                        and not set(query) - {"requestId"} and all(len(value) == 1 for value in query.values())):
                    result = CONSOLE_DEVELOPER_UPDATE.operation(query.get("requestId", [None])[0])
                else:
                    raise DeveloperUpdateError("开发者更新读取地址无效。")
                self.send_json(result)
            except DeveloperUpdateError as error:
                self.send_json({"error": str(error), "code": "developer_update_invalid"}, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "本机开发状态暂时无法读取，请稍后重新读取。"}, status=503)
            return
        if parsed.path.startswith("/api/images/"):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            try:
                action = parsed.path.removeprefix("/api/images/")
                result = image_get(IMAGE_MANAGER, action, parsed.query, notion=IMAGE_MANAGER_NOTION,
                    watch=IMAGE_MANAGER_WATCH)
                if action == "preview" or action.startswith("original/"):
                    self.send_file_response(result['path'], result['mimeType'])
                else:
                    self.send_json(result)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=getattr(error, "status", 400))
            except (OSError, RuntimeError):
                self.send_json({"error": "图片库暂时无法读取，请检查所选文件夹。"}, status=503)
            return
        if parsed.path == "/image-manager.html":
            self.send_file_response(APP_DIR / "image-manager.html", "text/html; charset=utf-8")
            return
        if parsed.path == "/resources.html":
            self.send_file_response(APP_DIR / "resources.html", "text/html; charset=utf-8")
            return
        if parsed.path.startswith("/api/resources/"):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            try:
                self.send_json(resource_get(RESOURCE_LIBRARY, parsed.path.removeprefix("/api/resources/"), parsed.query))
            except ResourceLibraryError as error:
                self.send_json({"error": str(error)}, status=getattr(error, "status", 400))
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "资源库暂时无法读取，请检查所选资料库。"}, status=503)
            return
        if parsed.path.startswith("/api/dev-room/"):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            try:
                action = parsed.path.removeprefix("/api/dev-room/")
                if action == "game" and not parsed.query:
                    self.send_json(DEVELOPER_SPACE.snapshot())
                    return
                if action == "game-image":
                    try:
                        body, mime = DEVELOPER_SPACE.image(parsed.query)
                    except (ValueError, OSError):
                        self.send_json({"error": "Image unavailable"}, status=404)
                        return
                    self.send_bytes_response(body, mime)
                    return
                result = dev_room_get(DEV_ROOM, DEV_ROOM_SYNC, action, parsed.query)
                if action in ("media", "media/draft"):
                    self.send_bytes_response(Path(result['path']).read_bytes(), result['mime'])
                else:
                    self.send_json(result)
            except ConnectionError:
                # Switching displays can cancel an in-flight image response.
                return
            except (DevRoomSyncConflict, DevRoomConflict) as error:
                self.send_json({"error": str(error), "code": getattr(error, "code", "revision_conflict")}, status=409)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "Dev Room 文档暂时无法读取，请检查所选资料库。"}, status=503)
            return
        if parsed.path.startswith("/api/workflow/"):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            try:
                action = parsed.path.removeprefix("/api/workflow/")
                def authorize_workflow_read():
                    # Origin/Host were checked above and remain immutable.
                    if not _client_address_is_loopback(self.client_address[0]):
                        raise WorkflowError("This action is available on this PC only.", 403)
                if action == "mobile/dialogue/events":
                    send_workflow_events(self, WORKFLOW_SERVICE, parsed.query, authorize=authorize_workflow_read)
                elif action == "attachment":
                    with WORKFLOW_SERVICE.read_attachment(parsed.query) as item:
                        send_transfer_attachment(self, item)
                else:
                    self.send_json(workflow_get(WORKFLOW_SERVICE, action, parsed.query, desktop=True, authorize=authorize_workflow_read))
            except (WorkflowError, WorkflowModelError, TransferError) as error:
                self.send_json({"error": str(error), "code": getattr(error, "code", "invalid_request")}, status=error.status)
            except (OSError, sqlite3.Error):
                self.send_json({"error": "工作记录暂时无法读取，请在电脑上检查。"}, status=503)
            return
        if parsed.path.startswith("/api/transfer/"):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            try:
                if parsed.path == "/api/transfer/messages":
                    self.send_json(TRANSFER_STORE.list(parsed.query))
                elif parsed.path == "/api/transfer/attachment":
                    with TRANSFER_STORE.read_attachment(parsed.query) as item:
                        send_transfer_attachment(self, item)
                else:
                    self.send_json({"error": "互传接口不存在。"}, status=404)
            except TransferError as error:
                self.send_json({"error": str(error)}, status=error.status)
            except (OSError, sqlite3.Error):
                self.send_json({"error": "互传资料暂时无法读取，请在电脑上检查。"}, status=503)
            return
        if parsed.path == "/api/workspace-plan/state":
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            if parsed.query:
                self.send_json({"error": "Saved task-plan address is invalid."}, status=400)
                return
            self.send_json(read_workspace_plan_state(USER_DATA_DIR))
            return
        if parsed.path == "/api/phone-companion/state":
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            self.send_json(PHONE_COMPANION.state())
            return
        if parsed.path == "/api/phone-companion/qr.png":
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
            if (len(parsed.query) > 600 or set(query) - {"version", "address"}
                    or any(len(value) != 1 for value in query.values())
                    or ("address" in query and query["address"] != ["ip"])
                    or len(query.get("version", [""])[0]) > 180):
                self.send_json({"error": "手机连接二维码请求无效。"}, status=400)
                return
            try:
                from phone_connection_qr import connection_qr_png
                self.send_bytes_response(connection_qr_png(PHONE_COMPANION.state(False),
                    use_ip=query.get("address") == ["ip"]), "image/png")
            except ValueError as error:
                self.send_json({"error": str(error)}, status=409)
            except (ImportError, OSError, RuntimeError):
                self.send_json({"error": "二维码暂时无法显示，请打开电脑显示的手机地址。"}, status=503)
            return
        if parsed.path in ("/api/workspace-plan", "/api/workspace-plan.js"):
            if not self.require_local_request() or not self.require_trusted_post_context():
                return
            payload = read_workspace_plan(USER_DATA_DIR)
            if parsed.path.endswith('.js'):
                self.send_bytes_response(workspace_plan_script(payload), "application/javascript; charset=utf-8")
            else:
                self.send_json(payload)
            return
        if parsed.path.startswith("/api/documents/"):
            if not self.require_local_request():
                return
            # Selected local documents need the same Host/Origin boundary as
            # actions, including reads (protect against DNS rebinding).
            if not self.require_trusted_post_context():
                return
            query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
            try:
                if parsed.path == "/api/documents/state":
                    result = DOCUMENT_LIBRARY.state()
                elif parsed.path == "/api/documents/list":
                    result = DOCUMENT_LIBRARY.list(query.get("path", [""])[0])
                elif parsed.path == "/api/documents/read":
                    result = DOCUMENT_LIBRARY.read(query.get("path", [""])[0], expectedRoot=query.get("expectedRoot", [None])[0])
                elif parsed.path == "/api/documents/image":
                    image = DOCUMENT_LIBRARY.image(query.get("path", [""])[0], expectedRoot=query.get("expectedRoot", [None])[0])
                    self.send_bytes_response(image["content"], image["mimeType"])
                    return
                elif parsed.path == "/api/documents/sample-status":
                    result = DOCUMENT_LIBRARY.sample_status()
                elif parsed.path == "/api/documents/snapshots":
                    result = DOCUMENT_LIBRARY.snapshots()
                elif parsed.path == "/api/documents/overview":
                    result = DOCUMENT_LIBRARY.overview()
                elif parsed.path == "/api/documents/inbox":
                    result = DOCUMENT_LIBRARY.inbox(expectedRoot=query.get("expectedRoot", [None])[0])
                elif parsed.path == "/api/documents/guide":
                    result = DOCUMENT_LIBRARY.guide(expectedRoot=query.get("expectedRoot", [None])[0])
                elif parsed.path == "/api/documents/references":
                    result = DOCUMENT_LIBRARY.references(module=query.get("module", [None])[0], expectedRoot=query.get("expectedRoot", [None])[0])
                else:
                    self.send_json({"error": "Document endpoint not found"}, status=404)
                    return
                self.send_json(result)
            except (ValueError, OSError) as error:
                self.send_json({"error": str(error)}, status=400)
            return
        if parsed.path == "/api/media/builtins":
            if not self.require_local_request():
                return
            self.send_json(builtin_media_status())
            return
        if parsed.path.startswith("/api/wallpapers"):
            wallpapers = list_wallpapers()
            self.send_json({
                "wallpapers": wallpapers,
                "order": [item["path"] for item in wallpapers],
                "directory": str(WALLPAPER_DIR),
                "original": original_wallpaper_state(),
            })
            return
        if parsed.path == "/api/music":
            self.send_json(desktop_music_catalog())
            return
        if parsed.path == "/api/music/libraries":
            self.send_json({
                "libraries": list_music_libraries(),
                "directory": str(MUSIC_LIBRARY_DIR),
            })
            return
        if parsed.path == "/api/music/lyrics":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                lyrics_path = lyrics_path_from_music_relative(
                    query.get("path", [""])[0],
                    query.get("language", [""])[0],
                )
                self.send_file_response(lyrics_path, "text/plain; charset=utf-8", filename=lyrics_path.name)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=404)
            return
        if parsed.path == "/api/music/lyrics/analysis":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                self.send_json(music_lyrics_analysis(
                    query.get("path", [""])[0],
                    query.get("language", [""])[0],
                ))
            except ValueError as error:
                self.send_json({"error": str(error)}, status=404)
            except RuntimeError as error:
                self.send_json({"error": str(error)}, status=503)
            return
        if parsed.path == "/api/music/lyrics/marks":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                path = music_path_from_relative(query.get("path", [""])[0])
                self.send_json({
                    "ok": True,
                    "path": music_relative_path(path),
                    "marks": music_lyric_marks_for_path(path),
                    "lyricsLanguage": normalize_lyrics_language(query.get("language", [""])[0]),
                })
            except ValueError as error:
                self.send_json({"error": str(error)}, status=404)
            return
        if parsed.path == "/api/material-import/candidates":
            self.send_json({
                "source": str(MATERIAL_SOURCE_DIR),
                "target": str(BUILDER_TEXTURE_DIR),
                "candidates": list_material_candidates(),
            })
            return
        if parsed.path == "/api/randomrealm/blender/projects":
            query_params = urllib.parse.parse_qs(parsed.query)
            query = query_params.get("q", [""])[0]
            try:
                limit = max(1, min(100, int(query_params.get("limit", ["0"])[0] or 0))) or None
            except (TypeError, ValueError):
                limit = None
            self.send_json({
                "projects": list_blender_projects(limit=limit, query=query),
                "query": query,
                "roots": [str(path) for path in BLENDER_PROJECT_ROOTS if path.exists()],
                "blender": str(find_blender_executable() or ""),
            })
            return
        if parsed.path == "/api/reference-views/image":
            if not self.require_local_request():
                return
            query = urllib.parse.parse_qs(parsed.query)
            try:
                image_path = REFERENCE_VIEW_SETS.image_path(
                    query.get("project", [""])[0],
                    query.get("key", [""])[0],
                    query.get("direction", [""])[0],
                )
                content_type = mimetypes.guess_type(str(image_path))[0] or "application/octet-stream"
                self.send_file_response(image_path, content_type, filename=image_path.name)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=404)
            return
        if parsed.path == "/api/reference-views":
            if not self.require_local_request():
                return
            query = urllib.parse.parse_qs(parsed.query)
            try:
                project = query.get("project", [""])[0]
                key = query.get("key", [""])[0]
                self.send_json(
                    REFERENCE_VIEW_SETS.get(project, key)
                    if key
                    else REFERENCE_VIEW_SETS.list(project)
                )
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            return
        if parsed.path.startswith("/api/randomrealm/blender/github-share/"):
            self.send_json({"error": "GitHub Coop has been retired."}, status=410)
            return
        if parsed.path == "/api/randomrealm/blender/live-selection":
            query = urllib.parse.parse_qs(parsed.query)
            self.send_json(read_blender_live_selection(query.get("project", [""])[0]))
            return
        if parsed.path == "/api/randomrealm/blender/texture-preview" or parsed.path.startswith("/api/randomrealm/blender/texture-file/"):
            query = urllib.parse.parse_qs(parsed.query)
            try:
                texture_path = blender_texture_preview_path(query.get("path", [""])[0])
                content_type = mimetypes.guess_type(str(texture_path))[0] or "application/octet-stream"
                self.send_file_response(texture_path, content_type, filename=texture_path.name)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            return
        if parsed.path == "/api/release-defaults":
            self.send_json(read_release_defaults())
            return
        if parsed.path == "/api/release-defaults.js":
            payload = json.dumps(read_release_defaults(), ensure_ascii=False, separators=(",", ":"))
            payload = payload.replace("</", "<\\/")
            device_layout = {
                key: value
                for key, value in read_console_state().items()
                if key in {"order", "archive", "deepArchive", "deleted", "lastModule"}
            }
            device_layout["edition"] = current_console_edition()
            device_layout["installMode"] = APP_INSTALL_MODE
            device_payload = json.dumps(device_layout, ensure_ascii=False, separators=(",", ":"))
            device_payload = device_payload.replace("</", "<\\/")
            body = (
                f"window.CODEX_RELEASE_DEFAULTS={payload};\n"
                f"window.CODEX_DEVICE_LAYOUT={device_payload};\n"
            ).encode("utf-8")
            self.send_bytes_response(body, "application/javascript; charset=utf-8")
            return
        if parsed.path == "/api/console/state":
            self.send_json({"state": read_console_state()})
            return
        if parsed.path == "/api/console/config":
            self.send_json(console_edition_payload())
            return
        if parsed.path == "/api/console/chat-relay/status":
            if not self.require_local_request():
                return
            self.send_json(CHAT_RELAY_BROKER.public_status())
            return
        if parsed.path == "/api/console/package-check":
            if not self.require_local_request():
                return
            self.send_json(package_runtime_status(APP_VERSION, frozen=getattr(sys, "frozen", False)))
            return
        if parsed.path == "/api/feedback/config":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                self.send_json(FEEDBACK.config(force=query.get("force", [""])[0].lower() in {"1", "true", "yes"}))
            except FeedbackServiceError as error:
                self.send_json(error.payload(), status=error.status)
            return
        if parsed.path == "/api/feedback/inbox":
            if not self.require_local_request():
                return
            query = urllib.parse.parse_qs(parsed.query)
            try:
                self.send_json(FEEDBACK.inbox(
                    status=query.get("status", ["new"])[0],
                    limit=query.get("limit", ["50"])[0],
                ))
            except FeedbackServiceError as error:
                self.send_json(error.payload(), status=error.status)
            return
        if parsed.path.startswith("/api/feedback/image/"):
            if not self.require_local_request():
                return
            try:
                query = urllib.parse.parse_qs(parsed.query)
                report_id = urllib.parse.unquote(parsed.path.rsplit("/", 1)[-1])
                body, content_type = FEEDBACK.report_image(
                    report_id,
                    query.get("index", ["0"])[0],
                )
                self.send_bytes_response(body, content_type)
            except FeedbackServiceError as error:
                self.send_json(error.payload(), status=error.status)
            return
        if parsed.path == "/api/console/update":
            query = urllib.parse.parse_qs(parsed.query)
            status = CONSOLE_UPDATE.status(
                check=query.get("check", [""])[0].lower() in {"1", "true", "yes", "auto"},
                force=query.get("force", [""])[0].lower() in {"1", "true", "yes"},
            )
            status.update(APP_UNINSTALL.status("console"))
            self.send_json(status)
            return
        if parsed.path == "/api/world/update":
            query = urllib.parse.parse_qs(parsed.query)
            status = WORLD_UPDATE.status(
                check=query.get("check", [""])[0].lower() in {"1", "true", "yes", "auto"},
                force=query.get("force", [""])[0].lower() in {"1", "true", "yes"},
            )
            status.update(APP_UNINSTALL.status("world"))
            self.send_json(status)
            return
        if parsed.path == "/api/console/desktop-layout":
            if not self.require_local_request():
                return
            self.send_json(DESKTOP_LAYOUT.status())
            return
        if parsed.path == "/api/workspace/github-downloads":
            self.send_json(github_downloads_state())
            return
        if parsed.path == "/api/workspace/download-map":
            if not self.require_local_request():
                return
            self.send_json(download_map_state())
            return
        if parsed.path == "/api/steamwork/assets":
            self.send_json(steamwork_assets_state())
            return
        if parsed.path == "/api/steamwork/asset-preview":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                asset_path = steamwork_asset_preview_path(query.get("path", [""])[0])
                content_type = mimetypes.guess_type(str(asset_path))[0] or "application/octet-stream"
                self.send_file_response(asset_path, content_type, filename=asset_path.name)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            return
        if parsed.path == "/api/steamwork/asset-thumb":
            query = urllib.parse.parse_qs(parsed.query)
            try:
                thumb_path = steamwork_asset_thumbnail_path(query.get("path", [""])[0])
                self.send_file_response(thumb_path, "image/jpeg", filename=thumb_path.name)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            return
        if parsed.path == "/api/randomrealm/unity/bridge-status":
            self.send_json(randomrealm_unity_bridge_status())
            return
        if self.path.startswith("/api/events"):
            self.send_json({"events": load_events(), "updated": datetime.now(timezone.utc).isoformat()})
            return
        if self.path.startswith("/api/world"):
            geojson = load_world_geojson()
            if geojson:
                self.send_json(geojson)
            else:
                self.send_json({"error": "world map unavailable"}, status=503)
            return
        if parsed.path.startswith("/music/"):
            self.send_music_file_response(parsed.path[len("/music/"):])
            return
        if parsed.path in CONSOLE_PAGE_PATHS:
            redirect_path = console_edition_redirect_path(parsed)
            if redirect_path:
                self.send_redirect(redirect_path)
                return
            self.send_file_response(APP_DIR / "index.html", "text/html; charset=utf-8")
            return
        super().do_GET()

    def do_HEAD(self):
        if self._private_phone_path():
            self.send_error(404)
            return
        if urllib.parse.urlparse(self.path).path.startswith(("/api/transfer/", "/api/workflow/", "/api/dev-room/", "/api/resources/")):
            self.do_GET()
            return
        super().do_HEAD()

    def _private_phone_path(self):
        try:
            target = Path(self.translate_path(self.path)).resolve()
            return (target.is_relative_to(PHONE_DEVICE_STORE.directory) or target.is_relative_to(WORKFLOW_DATA_DIR)
                    or target == IMAGE_MANAGER.config_path.resolve()
                    or target.is_relative_to(IMAGE_MANAGER_NOTION.directory.resolve())
                    or target.is_relative_to(CONSOLE_DEVELOPER_UPDATE.state_dir)
                    or (globals().get("CONSOLE_REPOSITORY_PUBLISH") is not None
                        and target.is_relative_to(CONSOLE_REPOSITORY_PUBLISH.state_dir)))
        except (OSError, ValueError):
            return True

    def do_POST(self):
        try:
            self._dispatch_POST()
        finally:
            self._cleanup_multipart_temp_files()

    def _dispatch_POST(self):
        if not self.require_trusted_post_context():
            return
        parsed = urllib.parse.urlparse(self.path)
        if (parsed.path == "/api/console/repository-publish"
                or parsed.path.startswith("/api/console/repository-publish/")):
            if not self.require_local_request():
                return
            if current_console_edition() not in {"public", "developer"} or APP_INSTALL_MODE == "store":
                self.send_json({"error": "当前应用不提供本机仓库提交。"}, status=403)
                return
            try:
                if parsed.query:
                    raise RepositoryPublishError("仓库提交地址无效。")
                payload = self.read_json_body(max_bytes=128 * 1024)
                if not isinstance(payload, dict):
                    raise RepositoryPublishError("仓库提交内容无效。")
                if parsed.path == "/api/console/repository-publish/config":
                    if (set(payload) - {"settings", "expectedSettingsSha"}
                            or not isinstance(payload.get("settings"), dict)):
                        raise RepositoryPublishError("仓库设置无效。")
                    if "expectedSettingsSha" in payload:
                        if (not isinstance(payload["expectedSettingsSha"], str)
                                or not re.fullmatch(r"[0-9a-f]{64}", payload["expectedSettingsSha"])):
                            raise RepositoryPublishError("仓库设置身份无效。")
                        result = CONSOLE_REPOSITORY_PUBLISH.configure(
                            payload["settings"], expected_settings_sha=payload["expectedSettingsSha"])
                    else:
                        result = CONSOLE_REPOSITORY_PUBLISH.configure(payload["settings"])
                elif parsed.path == "/api/console/repository-publish/preview":
                    if set(payload) - {"repoId"}:
                        raise RepositoryPublishError("说明预览内容无效。")
                    result = CONSOLE_REPOSITORY_PUBLISH.preview(payload.get("repoId"))
                elif parsed.path == "/api/console/repository-publish/run":
                    if (set(payload) - {"requestId", "repoIds", "intent"} or "requestId" not in payload
                            or not isinstance(payload["requestId"], str)
                            or ("intent" in payload and payload["intent"] != "commit_and_push")):
                        raise RepositoryPublishError("提交请求无效。")
                    if "intent" in payload:
                        result = CONSOLE_REPOSITORY_PUBLISH.run(
                            payload["requestId"], payload.get("repoIds"), intent=payload["intent"])
                    else:
                        result = CONSOLE_REPOSITORY_PUBLISH.run(payload["requestId"], payload.get("repoIds"))
                else:
                    raise RepositoryPublishError("仓库提交地址无效。")
                self.send_json(result)
            except RequestBodyError as error:
                self.send_json({"error": str(error)}, status=error.status)
            except RepositoryPublishError as error:
                failure = {"error": str(error)}
                if isinstance(getattr(error, "diagnostic", None), dict):
                    failure["diagnostic"] = error.diagnostic
                if getattr(error, "code", "") == "settings_changed":
                    failure["code"] = "settings_changed"
                    self.send_json(failure, status=409)
                else:
                    self.send_json(failure, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "请求回执暂时不明确，请读取同一次请求，勿重复提交。"}, status=503)
            return
        if parsed.path.startswith(MODEL_REVIEW_URL + "/"):
            return self.handle_model_review(parsed)
        if parsed.path in ("/api/randomrealm/journal/save", "/api/randomrealm/journal/publish"):
            return self.handle_journal(parsed.path.rsplit("/", 1)[1], parsed.query)
        if parsed.path == "/api/randomrealm/music-order-sync":
            if not self.require_local_request():
                return
            try:
                if parsed.query or self.read_json_body(max_bytes=1024) != {}:
                    raise ValueError("Use the music order sync button.")
                self.send_json(request_randomrealm_music_order_sync())
            except RequestBodyError as error:
                self.send_json({"error": str(error)}, status=error.status)
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            except OSError:
                self.send_json({"error": "Music order sync request could not be saved."}, status=503)
            return
        if (parsed.path == "/api/console/developer-update"
                or parsed.path.startswith("/api/console/developer-update/")):
            if not self.require_local_request():
                return
            if current_console_edition() not in {"public", "developer"} or APP_INSTALL_MODE == "store":
                self.send_json({"error": "当前应用不提供本机开发者更新。"}, status=403)
                return
            try:
                if parsed.query:
                    raise DeveloperUpdateError("开发者更新地址无效。")
                payload = self.read_json_body(max_bytes=8 * 1024)
                if not isinstance(payload, dict):
                    raise DeveloperUpdateError("开发者更新内容无效。")
                if parsed.path == "/api/console/developer-update/config":
                    if (set(payload) - {"enabled", "sourceRoot"} or "enabled" not in payload
                            or not isinstance(payload["enabled"], bool)):
                        raise DeveloperUpdateError("开发者模式设置无效。")
                    result = CONSOLE_DEVELOPER_UPDATE.configure(payload["enabled"], payload.get("sourceRoot"))
                elif parsed.path == "/api/console/developer-update/run":
                    if (set(payload) - {"requestId", "stateFingerprint", "action", "actionId"}
                            or not {"requestId", "stateFingerprint"}.issubset(payload)):
                        raise DeveloperUpdateError("开发者更新请求无效。")
                    result = CONSOLE_DEVELOPER_UPDATE.update(payload["requestId"], payload["stateFingerprint"],
                        action=payload.get("action", "update"), action_id=payload.get("actionId"))
                else:
                    raise DeveloperUpdateError("开发者更新地址无效。")
                self.send_json(result)
            except RequestBodyError as error:
                self.send_json({"error": str(error), "code": "developer_update_invalid"}, status=error.status)
            except DeveloperUpdateError as error:
                self.send_json({"error": str(error), "code": "developer_update_invalid"}, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "更新请求未取得明确回执，请核对原请求状态。",
                    "code": "developer_update_unavailable"}, status=503)
            return
        if parsed.path.startswith("/api/images/"):
            if not self.require_local_request():
                return
            action = parsed.path.removeprefix("/api/images/")
            try:
                if parsed.query:
                    raise ValueError("图片操作地址无效。")
                if action == "upload":
                    fields, files = self.read_multipart_form(97 * 1024 * 1024)
                    if set(fields) != {"expectedRoot"} or any(file.get('field') != 'files' for file in files):
                        raise ValueError("请选择图库后再导入图片。")
                    uploaded = []
                    for file in files:
                        data = file.get('data')
                        if not isinstance(data, bytes):
                            with data.open() as stream:
                                data = stream.read()
                        uploaded.append((file['filename'], data))
                    result = IMAGE_MANAGER.import_files(uploaded, fields)
                else:
                    result = image_post(IMAGE_MANAGER, action, self.read_json_body(max_bytes=256 * 1024),
                        notion=IMAGE_MANAGER_NOTION)
                self.send_json(result)
            except RequestBodyError as error:
                self.send_json({"error": str(error)}, status=error.status)
            except ValueError as error:
                self.send_json({"error": str(error), **({"code": error.code} if action == "reveal"
                    and getattr(error, "code", None) else {})}, status=getattr(error, "status", 400))
            except (OSError, RuntimeError):
                self.send_json({"error": "图片操作尚未完成，请保留当前选择并核对原计划。"}, status=503)
            return
        if parsed.path.startswith("/api/resources/"):
            if not self.require_local_request():
                return
            try:
                if parsed.query:
                    raise ValueError("资源请求地址无效。")
                self.send_json(resource_post(RESOURCE_LIBRARY, parsed.path.removeprefix("/api/resources/"),
                    self.read_json_body(max_bytes=128 * 1024)))
            except ResourceLibraryConflict as error:
                self.send_json({"error": str(error), "code": "revision_conflict"}, status=409)
            except (ResourceLibraryError, ResourcePreviewError) as error:
                self.send_json({"error": str(error)}, status=getattr(error, "status", 400))
            except ValueError as error:
                self.send_json({"error": str(error)}, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "资源操作未完成，请刷新后重试。"}, status=503)
            return
        if parsed.path.startswith("/api/dev-room/"):
            if not self.require_local_request():
                return
            try:
                if parsed.query:
                    raise ValueError("Dev Room 保存地址无效。")
                action = parsed.path.removeprefix("/api/dev-room/")
                maximum = 16 * 1024 * 1024 if action == "media/upload" else MAX_DEV_ROOM_REQUEST_BYTES
                self.send_json(dev_room_post(DEV_ROOM, DEV_ROOM_SYNC, action,
                                            self.read_json_body(max_bytes=maximum)))
            except (DevRoomSyncConflict, DevRoomConflict) as error:
                self.send_json({"error": str(error), "code": getattr(error, "code", "revision_conflict"),
                    **({"accepted": bool(error.accepted)} if getattr(error, "accepted", None) is not None else {}),
                    **({"requestId": error.syncRequestId} if getattr(error, "syncRequestId", None) else {})}, status=409)
            except ValueError as error:
                self.send_json({"error": str(error), "accepted": False}, status=400)
            except (OSError, RuntimeError):
                self.send_json({"error": "Dev Room 文档未保存，请检查磁盘或稍后重试。"}, status=503)
            return
        if parsed.path.startswith("/api/workflow/"):
            if not self.require_local_request():
                return
            try:
                if parsed.query:
                    raise WorkflowError("工作请求地址无效。")
                action = parsed.path.removeprefix("/api/workflow/")
                if action == "ai/usage":
                    from console_usage import read_weekly_usage
                    if self.read_json_body(max_bytes=1024) != {}:
                        raise WorkflowError("Invalid usage request.")
                    self.send_json(read_weekly_usage(find_codex_work_cli()))
                elif action == "upload":
                    with read_transfer_request(self.headers, self.rfile, allowed_fields={"requestId", "recordId"}) as (fields, files):
                        self.send_json(WORKFLOW_SERVICE.upload(fields, files))
                elif action == "plan/capture":
                    with read_transfer_request(self.headers, self.rfile) as (fields, files):
                        self.send_json(WORKFLOW_SERVICE.capture_plan(fields, files))
                elif action == "mobile/dialogue/upload":
                    with read_transfer_request(self.headers, self.rfile, allowed_fields={"requestId", "recordId", "text"}) as (fields, files):
                        self.send_json(workflow_upload_dialogue(WORKFLOW_SERVICE, fields, files))
                else:
                    # A single 12 MiB API Chat attachment expands to 16 MiB in JSON.
                    limit = 16 * 1024 * 1024 + 4096 if action in ("ai/chat-attach", "ai/dictate") else 128 * 1024
                    self.send_json(workflow_post(WORKFLOW_SERVICE, action,
                        self.read_json_body(max_bytes=limit), desktop=True))
                if action == "background":
                    CONSOLE_WINDOW_SESSIONS.reconsider_shutdown()
            except (WorkflowError, WorkflowModelError, TransferError, RequestBodyError) as error:
                self.send_json({"error": str(error), "code": getattr(error, "code", "invalid_request"),
                    **({"queueAccepted": False} if getattr(error, "queueAccepted", None) is False else {})}, status=error.status)
            except (OSError, sqlite3.Error):
                self.send_json({"error": "工作内容未送达，请检查电脑磁盘后重试。"}, status=503)
            return
        if parsed.path.startswith("/api/transfer/"):
            if not self.require_local_request():
                return
            try:
                if parsed.query:
                    raise TransferError("互传请求地址无效。")
                if parsed.path == "/api/transfer/messages":
                    with read_transfer_request(self.headers, self.rfile) as (fields, files):
                        self.send_json(TRANSFER_STORE.send(fields, files, "desktop"))
                elif parsed.path == "/api/transfer/open":
                    self.send_json(TRANSFER_STORE.open_attachment(self.read_json_body(max_bytes=1024)))
                elif parsed.path in {"/api/transfer/star", "/api/transfer/delete", "/api/transfer/clear"}:
                    self.send_json(TRANSFER_STORE.mutate(parsed.path.rsplit("/", 1)[-1],
                                                        self.read_json_body(max_bytes=1024)))
                else:
                    self.send_json({"error": "互传接口不存在。"}, status=404)
            except (TransferError, RequestBodyError) as error:
                self.send_json({"error": str(error)}, status=error.status)
            except (OSError, sqlite3.Error):
                self.send_json({"error": "内容未发送，请检查电脑磁盘或资料库后重试。"}, status=503)
            return
        if parsed.path == "/api/workspace-plan/state":
            if not self.require_local_request():
                return
            try:
                if parsed.query:
                    raise ValueError("Saved task-plan address is invalid")
                payload = self.read_json_body(max_bytes=MAX_PLAN_BYTES + 1024)
                if not isinstance(payload, dict) or set(payload) != {"plan", "expectedHash"}:
                    raise ValueError("Saved task-plan request is invalid")
                self.send_json(save_workspace_plan_state(USER_DATA_DIR, payload["plan"], payload["expectedHash"]))
            except PlanStateConflict:
                self.send_json({"error": "电脑已有更新的计划；本机编辑已保留，请重新打开 Console。"}, status=409)
            except RequestBodyError as error:
                self.send_json({"error": str(error)}, status=error.status)
            except (ValueError, OSError, RuntimeError):
                self.send_json({"error": "计划未保存到电脑，本机清单已保留。请检查任务格式或稍后重试。"}, status=400)
            return
        if parsed.path == "/api/phone-offline/export":
            if not self.require_local_request():
                return
            try:
                if self.read_json_body(max_bytes=1024) != {}:
                    raise ValueError("请从资料导出按钮执行。")
                self.send_json(build_phone_export(
                    DOCUMENT_LIBRARY, lambda: read_actual_workspace_plan(USER_DATA_DIR),
                    DOCUMENT_LIBRARY.overview, APP_VERSION,
                ))
            except (ValueError, OSError, RuntimeError):
                self.send_json({"error": "离线资料未导出，请检查 Document 中选择的资料库。"}, status=400)
            return
        if parsed.path.startswith("/api/phone-companion/"):
            if not self.require_local_request():
                return
            try:
                payload = self.read_json_body(max_bytes=1024)
                if not isinstance(payload, dict):
                    raise ValueError("手机连接设置必须为对象。")
                allowed = {"host"} if parsed.path == "/api/phone-companion/start" else {"id", "all"} if parsed.path == "/api/phone-companion/forget-device" else set()
                if set(payload) - allowed:
                    raise ValueError("手机连接设置包含未知内容。")
                if parsed.path == "/api/phone-companion/start":
                    result = PHONE_COMPANION.start(host=payload.get("host"))
                elif parsed.path == "/api/phone-companion/stop":
                    result = PHONE_COMPANION.stop()
                    CONSOLE_WINDOW_SESSIONS.reconsider_shutdown()
                elif parsed.path == "/api/phone-companion/pair-code":
                    result = PHONE_COMPANION.renew_pairing()
                elif parsed.path == "/api/phone-companion/forget-device":
                    result = PHONE_COMPANION.forget_devices(payload)
                else:
                    self.send_json({"error": "Phone companion endpoint not found"}, status=404)
                    return
                self.send_json(result)
            except (ValueError, OSError) as error:
                self.send_json({"error": str(error)}, status=400)
            return
        if parsed.path.startswith("/api/reference-views/") and not self.require_local_request():
            return
        if parsed.path.startswith("/api/documents/") and not self.require_local_request():
            return
        try:
            if parsed.path == "/api/wallpapers/upload":
                self.send_json(upload_wallpapers(self.read_multipart_files()))
                return
            if parsed.path == "/api/music/upload":
                self.send_json(upload_music(self.read_multipart_files(MAX_MUSIC_UPLOAD_BYTES)))
                return
            if parsed.path == "/api/music/cookies":
                self.send_json(upload_youtube_cookies(self.read_multipart_files(MAX_COOKIE_UPLOAD_BYTES)))
                return
            if parsed.path == "/api/workzones/render-textures/upload":
                self.send_json(import_render_textures_upload(self.read_multipart_files(MAX_WORKZONE_UPLOAD_BYTES)))
                return
            if parsed.path == "/api/randomrealm/blender/upload-texture":
                self.send_json(upload_blender_replacement_texture(self.read_multipart_files(MAX_WORKZONE_UPLOAD_BYTES)))
                return
            if parsed.path == "/api/reference-views/image":
                if not self.require_local_request():
                    return
                query = urllib.parse.parse_qs(parsed.query)
                files = self.read_multipart_files(MAX_REFERENCE_VIEW_UPLOAD_BYTES)
                if len(files) != 1:
                    raise ValueError("Upload exactly one reference image")
                self.send_json(REFERENCE_VIEW_SETS.upload(
                    query.get("project", [""])[0],
                    query.get("key", [""])[0],
                    query.get("direction", [""])[0],
                    files[0],
                ))
                return
            if parsed.path == "/api/reference-views/upsert":
                fields, files = self.read_multipart_form(MAX_REFERENCE_VIEW_TRANSACTION_BYTES)
                if set(fields) != {"manifest"}:
                    raise ValueError("Reference view transaction requires one manifest field")
                if len(fields["manifest"].encode("utf-8")) > MAX_REFERENCE_VIEW_REQUEST_BYTES:
                    raise ValueError("Reference view manifest is too large")
                try:
                    payload = json.loads(fields["manifest"])
                except json.JSONDecodeError as error:
                    raise ValueError("Reference view manifest field is invalid JSON") from error
                if not isinstance(payload, dict):
                    raise ValueError("Reference view manifest field must contain an object")
                uploads = {}
                for file in files:
                    field = str(file.pop("field", ""))
                    if not field.startswith("image."):
                        raise ValueError("Reference image form field is invalid")
                    direction = field.removeprefix("image.").strip().casefold()
                    if direction in uploads:
                        raise ValueError("Reference image direction is duplicated")
                    uploads[direction] = file
                self.send_json(REFERENCE_VIEW_SETS.upsert(payload, uploads))
                return
            if parsed.path == "/api/steamwork/gamecontent/upload":
                self.send_json(import_steamwork_files("gameContent", self.read_multipart_files(MAX_STEAMWORK_UPLOAD_BYTES)))
                return
            if parsed.path == "/api/steamwork/publish-tool/upload":
                self.send_json(import_steamwork_files("publishTool", self.read_multipart_files(MAX_STEAMWORK_UPLOAD_BYTES)))
                return
            if parsed.path == "/api/console/desktop-layout/import":
                if not self.require_local_request():
                    return
                self.send_json(DESKTOP_LAYOUT.import_layouts(
                    [
                        {
                            "filename": item.get("filename", ""),
                            "data": uploaded_data_bytes(item.get("data", b""), MAX_DESKTOP_LAYOUT_UPLOAD_BYTES),
                        }
                        for item in self.read_multipart_files(MAX_DESKTOP_LAYOUT_UPLOAD_BYTES)
                    ]
                ))
                return
            if parsed.path.startswith("/api/steamwork/assets/stage/"):
                requirement_id = urllib.parse.unquote(parsed.path.rsplit("/", 1)[-1])
                self.send_json(stage_steamwork_asset_files(requirement_id, self.read_multipart_files(MAX_STEAMWORK_UPLOAD_BYTES)))
                return

            request_limit = MAX_JSON_REQUEST_BYTES
            if parsed.path == "/api/feedback/submit":
                request_limit = MAX_FEEDBACK_REQUEST_BYTES
            elif parsed.path.startswith("/api/reference-views/"):
                request_limit = MAX_REFERENCE_VIEW_REQUEST_BYTES
            payload = self.read_json_body(request_limit)
            if parsed.path.startswith("/api/documents/"):
                if parsed.path == "/api/documents/select":
                    result = DOCUMENT_LIBRARY.select(payload.get("path"))
                elif parsed.path == "/api/documents/collect":
                    result = DOCUMENT_LIBRARY.collect(payload.get("scenario"))
                elif parsed.path == "/api/documents/cancel":
                    result = DOCUMENT_LIBRARY.cancel()
                elif parsed.path == "/api/documents/compare":
                    result = DOCUMENT_LIBRARY.compare(payload.get("before"), payload.get("after"))
                elif parsed.path == "/api/documents/inbox/register":
                    result = DOCUMENT_LIBRARY.register_report(
                        payload.get("id"), payload.get("path"), payload.get("title"),
                        payload.get("summary"), payload.get("source"), payload.get("createdAt"),
                    )
                elif parsed.path == "/api/documents/inbox/read":
                    result = DOCUMENT_LIBRARY.mark_report_read(payload.get("id"), payload.get("read"), expectedRoot=payload.get("expectedRoot"))
                elif parsed.path == "/api/documents/inbox/move":
                    result = DOCUMENT_LIBRARY.move_report(payload.get("id"), payload.get("status"), expectedRoot=payload.get("expectedRoot"))
                elif parsed.path == "/api/documents/inbox/archive/clear":
                    result = DOCUMENT_LIBRARY.clear_archive(expectedRoot=payload.get("expectedRoot"))
                elif parsed.path == "/api/documents/inbox/archive/restore":
                    result = DOCUMENT_LIBRARY.restore_archive(payload.get("undoToken"), expectedRoot=payload.get("expectedRoot"))
                else:
                    self.send_json({"error": "Document endpoint not found"}, status=404)
                    return
                self.send_json(result)
                return
            if parsed.path == "/api/console/window-session":
                if not self.require_local_request():
                    return
                result = CONSOLE_WINDOW_SESSIONS.update(payload)
                # Legacy pages have no transfer-draft reload guard. Keep their
                # window alive until the user refreshes instead of losing drafts.
                if isinstance(payload.get("uiVersion"), str) and re.fullmatch(r"\d+\.\d+\.\d+", payload["uiVersion"]):
                    result["version"] = APP_VERSION
                self.send_json(result)
                return
            if parsed.path == "/api/console/retire":
                if not self.require_local_request():
                    return
                self.send_json(retire_console_instance(payload))
                return
            if parsed.path == "/api/media/builtins/sync":
                if not self.require_local_request():
                    return
                self.send_json(sync_builtin_media(payload.get("kind", "all")))
                return
            if parsed.path == "/api/reference-views/save":
                if not self.require_local_request():
                    return
                self.send_json(REFERENCE_VIEW_SETS.save(payload))
                return
            if parsed.path == "/api/reference-views/rename":
                if not self.require_local_request():
                    return
                self.send_json(REFERENCE_VIEW_SETS.rename(payload))
                return
            if parsed.path == "/api/reference-views/normalize":
                if not self.require_local_request():
                    return
                self.send_json(REFERENCE_VIEW_SETS.normalize_names(payload))
                return
            if parsed.path == "/api/reference-views/remove-view":
                if not self.require_local_request():
                    return
                self.send_json(REFERENCE_VIEW_SETS.remove_view(payload))
                return
            if parsed.path == "/api/reference-views/delete":
                if not self.require_local_request():
                    return
                self.send_json(REFERENCE_VIEW_SETS.delete(payload))
                return
            if parsed.path == "/api/wallpapers/apply":
                self.send_json(apply_wallpaper(payload.get("path", "")))
                return
            if parsed.path == "/api/wallpapers/delete":
                self.send_json(delete_wallpaper(payload.get("path", "")))
                return
            if parsed.path == "/api/wallpapers/order":
                self.send_json(write_wallpaper_order(payload))
                return
            if parsed.path == "/api/wallpapers/capture-original":
                self.send_json(capture_original_wallpaper(force=True))
                return
            if parsed.path == "/api/wallpapers/restore-original":
                self.send_json(restore_original_wallpaper())
                return
            if parsed.path == "/api/wallpapers/open-folder":
                self.send_json(open_wallpaper_folder())
                return
            if parsed.path == "/api/music/delete":
                self.send_json(delete_music(payload.get("path", "")))
                return
            if parsed.path == "/api/music/promote":
                self.send_json(promote_library_music(payload.get("path", "")))
                return
            if parsed.path == "/api/music/state":
                self.send_json(write_music_state(payload))
                return
            if parsed.path == "/api/music/import-url":
                self.send_json(import_music_url(payload.get("url", ""), bool(payload.get("useBrowserCookies"))))
                return
            if parsed.path == "/api/music/lyrics/fetch":
                self.send_json(fetch_music_lyrics(
                    payload.get("path", ""),
                    bool(payload.get("force")),
                    bool(payload.get("preferSynced")),
                ))
                return
            if parsed.path == "/api/music/lyrics/mark":
                self.send_json(save_music_lyric_mark(payload))
                return
            if parsed.path == "/api/music/lyrics/marks/batch":
                self.send_json(save_music_lyric_marks_batch(payload))
                return
            if parsed.path == "/api/music/library/import":
                self.send_json(import_music_library(payload.get("url", ""), payload.get("name", "")))
                return
            if parsed.path == "/api/workspace/open-downloads":
                self.send_json(open_downloads_folder())
                return
            if parsed.path == "/api/workspace/open-github-downloads":
                self.send_json(open_github_downloads())
                return
            if parsed.path == "/api/workspace/download-map/open":
                if not self.require_local_request():
                    return
                self.send_json(open_download_map_target(payload))
                return
            if parsed.path == "/api/steamwork/open-asset":
                self.send_json(open_steamwork_asset(payload.get("path", "")))
                return
            if parsed.path == "/api/randomrealm/open-resource":
                if payload.get("id") == "steamcmdUpload" and (
                    not self.require_local_request() or not self.require_trusted_post_context()
                ):
                    return
                self.send_json(open_randomrealm_resource(payload.get("id", "")))
                return
            if parsed.path == "/api/randomrealm/blender/objects":
                self.send_json(load_blender_project_objects(payload.get("project", "")))
                return
            if parsed.path.startswith("/api/randomrealm/blender/github-share/"):
                self.send_json({"error": "GitHub Coop has been retired."}, status=410)
                return
            if parsed.path == "/api/randomrealm/blender/native-drag":
                self.send_json(start_native_file_drag(payload.get("path", "")))
                return
            if parsed.path == "/api/randomrealm/blender/open-texture":
                self.send_json(open_blender_texture_file(payload.get("path", "")))
                return
            if parsed.path == "/api/randomrealm/blender/stage-blank-texture":
                self.send_json(stage_blank_blender_texture(payload))
                return
            if parsed.path == "/api/randomrealm/blender/package-texture":
                self.send_json(package_blender_texture(payload))
                return
            if parsed.path == "/api/randomrealm/blender/package-status":
                self.send_json(blender_texture_package_status(payload))
                return
            if parsed.path == "/api/randomrealm/blender/package-remove-texture":
                self.send_json(package_blender_texture_removal(payload))
                return
            if parsed.path in BLENDER_MUTATION_API_PATHS:
                if not ENABLE_BLENDER_MUTATION_API:
                    self.send_json({
                        "error": "Blender mutation API is disabled. Use the Blender plugin for node/material changes.",
                    }, status=403)
                    return
                if parsed.path == "/api/randomrealm/blender/create-empty-texture":
                    self.send_json(create_empty_blender_texture(payload))
                    return
                if parsed.path == "/api/randomrealm/blender/add-texture":
                    self.send_json(add_blender_object_texture(payload))
                    return
                if parsed.path == "/api/randomrealm/blender/remove-textures":
                    self.send_json(remove_blender_object_textures(payload))
                    return
                if parsed.path == "/api/randomrealm/blender/remove-texture":
                    self.send_json(remove_blender_object_texture(payload))
                    return
                if parsed.path == "/api/randomrealm/blender/replace-texture":
                    self.send_json(replace_blender_object_texture(payload))
                    return
            if parsed.path == "/api/randomrealm/blender/export-to-unity":
                self.send_json(export_blender_to_unity(payload))
                return
            if parsed.path == "/api/material-import/import":
                self.send_json(import_material_candidate(payload.get("path", "")))
                return
            if parsed.path == "/api/console/state":
                self.send_json(write_console_state(payload))
                return
            if parsed.path == "/api/feedback/submit":
                if not self.require_local_request():
                    return
                self.send_json(FEEDBACK.submit(payload))
                return
            if parsed.path == "/api/feedback/admin/config":
                if not self.require_local_request():
                    return
                self.send_json(FEEDBACK.save_admin_config(payload))
                return
            if parsed.path == "/api/feedback/admin/status":
                if not self.require_local_request():
                    return
                self.send_json(FEEDBACK.update_status(payload.get("id"), payload.get("status")))
                return
            if parsed.path == "/api/console/update/config":
                if not self.require_local_request():
                    return
                self.send_json(CONSOLE_UPDATE.configure(payload))
                return
            if parsed.path == "/api/console/update/install":
                if not self.require_local_request():
                    return
                if (CONSOLE_DEVELOPER_UPDATE.busy
                        or getattr(globals().get("CONSOLE_REPOSITORY_PUBLISH"), "busy", False)):
                    self.send_json({"error": "本机代码正在保存或上传，请完成后再更新应用。",
                        "code": "developer_update_busy"}, status=409)
                    return
                self.send_json(CONSOLE_UPDATE.install())
                return
            if parsed.path == "/api/console/chat-relay/start":
                if not self.require_local_request():
                    return
                if parsed.query or not isinstance(payload, dict) or set(payload) != {"requestId"}:
                    raise ValueError("转发启动请求无效。")
                if not isinstance(payload["requestId"], str) or str(uuid.UUID(payload["requestId"])) != payload["requestId"]:
                    raise ValueError("转发启动请求编号无效。")
                # This endpoint can only use an approval already stored locally;
                # it cannot register a host or grant browser permissions.
                try:
                    CHAT_RELAY_BROKER.start()
                except (OSError, sqlite3.Error):
                    CHAT_RELAY_BROKER.close()
                    self.send_json({"error": "本机转发入口不可用；审批与待发送内容保留。", "code": "relay_start_unavailable"}, status=503)
                    return
                self.send_json(CHAT_RELAY_BROKER.public_status())
                return
            if parsed.path == "/api/console/update/open":
                if not self.require_local_request():
                    return
                self.send_json(CONSOLE_UPDATE.open_release())
                return
            if parsed.path == "/api/console/uninstall":
                if not self.require_local_request():
                    return
                self.send_json(APP_UNINSTALL.launch("console"))
                return
            if parsed.path == "/api/world/update/config":
                if not self.require_local_request():
                    return
                self.send_json(WORLD_UPDATE.configure(payload))
                return
            if parsed.path == "/api/world/update/install":
                if not self.require_local_request():
                    return
                self.send_json(WORLD_UPDATE.install())
                return
            if parsed.path == "/api/world/update/open":
                if not self.require_local_request():
                    return
                self.send_json(WORLD_UPDATE.open())
                return
            if parsed.path == "/api/world/update/release":
                if not self.require_local_request():
                    return
                self.send_json(WORLD_UPDATE.open_release())
                return
            if parsed.path == "/api/world/uninstall":
                if not self.require_local_request():
                    return
                self.send_json(APP_UNINSTALL.launch("world"))
                return
            if parsed.path == "/api/console/desktop-layout/select":
                if not self.require_local_request():
                    return
                self.send_json(DESKTOP_LAYOUT.select(payload))
                return
            if parsed.path == "/api/console/desktop-layout/save":
                if not self.require_local_request():
                    return
                self.send_json(DESKTOP_LAYOUT.save(payload))
                return
            if parsed.path == "/api/console/desktop-layout/refresh":
                if not self.require_local_request():
                    return
                self.send_json(DESKTOP_LAYOUT.refresh_history(payload))
                return
            if parsed.path == "/api/console/desktop-layout/restore":
                if not self.require_local_request():
                    return
                self.send_json(DESKTOP_LAYOUT.restore(payload))
                return
            if parsed.path == "/api/hotkey/start":
                self.send_json(start_hotkey_listener())
                return
            if parsed.path == "/api/startup/install":
                self.send_json(install_startup_listener())
                return
        except RequestBodyError as error:
            self.send_json({"error": str(error)}, status=error.status)
            return
        except FeedbackServiceError as error:
            self.send_json(error.payload(), status=error.status)
            return
        except ValueError as error:
            self.send_json({"error": str(error)}, status=400)
            return
        except Exception as error:
            self.send_json({"error": str(error)}, status=500)
            return

        self.send_json({"error": "not found"}, status=404)

    def end_headers(self):
        has_cache_control = any(
            header.lower().startswith(b"cache-control:")
            for header in getattr(self, "_headers_buffer", [])
        )
        if not has_cache_control:
            parsed = urllib.parse.urlparse(self.path)
            suffix = Path(parsed.path).suffix.lower()
            versioned = bool(urllib.parse.parse_qs(parsed.query).get("v"))
            immutable_suffixes = {
                ".css", ".js", ".ico", ".png", ".jpg", ".jpeg", ".webp", ".svg", ".woff", ".woff2"
            }
            deployed_install = APP_INSTALL_MODE in {"installed", "portable", "store"}
            if deployed_install and versioned and suffix in immutable_suffixes:
                self.send_header("Cache-Control", "public, max-age=31536000, immutable")
            elif parsed.path.startswith("/api/") or suffix in {".html", ".htm"} or parsed.path in CONSOLE_PAGE_PATHS:
                self.send_header("Cache-Control", "no-store")
            else:
                self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        frame_page = urllib.parse.urlsplit(self.path)
        image_embed = (
            self.command in {"GET", "HEAD"}
            and frame_page.path == "/image-manager.html"
            and urllib.parse.parse_qs(frame_page.query, keep_blank_values=True).get("embed") == ["steamwork"]
        )
        self.send_header("X-Frame-Options", "SAMEORIGIN" if image_embed else "DENY")
        if image_embed:
            self.send_header("Content-Security-Policy", "frame-ancestors 'self'")
        self.send_header("Referrer-Policy", "no-referrer")
        # All desktop module URLs serve the same single-page shell. Only that
        # top-level shell on this PC can ask for microphone permission.
        microphone = "(self)" if (
            self.command in {"GET", "HEAD"} and frame_page.path in CONSOLE_PAGE_PATHS
            and _client_address_is_loopback(self.client_address[0])
            and _is_trusted_request_host(self.headers.get("Host", ""))
        ) else "()"
        self.send_header("Permissions-Policy",
                         f"camera=(), geolocation=(), microphone={microphone}, payment=(), usb=()")
        self.send_header("X-Permitted-Cross-Domain-Policies", "none")
        super().end_headers()

    def log_message(self, fmt, *args):
        return

    def send_json(self, payload, status=200):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_bytes_response(self, body, content_type="application/octet-stream", status=200):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_redirect(self, location, status=302):
        self.send_response(status)
        self.send_header("Location", location)
        self.end_headers()

    def send_file_response(self, path, content_type, filename=None):
        try:
            source = Path(path).open("rb")
        except OSError:
            self.send_json({"error": "not found"}, status=404)
            return

        with source:
            try:
                file_size = os.fstat(source.fileno()).st_size
            except OSError:
                self.send_json({"error": "not found"}, status=404)
                return
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            if filename:
                safe_filename = (
                    str(filename)
                    .replace('"', "")
                    .replace("\r", "")
                    .replace("\n", "")
                )
                self.send_header("Content-Disposition", f'inline; filename="{safe_filename}"')
            self.send_header("Content-Length", str(file_size))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            try:
                remaining = file_size
                while remaining > 0:
                    chunk = source.read(min(FILE_RESPONSE_CHUNK_BYTES, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (OSError, BrokenPipeError, ConnectionResetError):
                return

    def send_ranged_file_response(self, path, content_type):
        try:
            file_size = path.stat().st_size
        except OSError:
            self.send_json({"error": "not found"}, status=404)
            return

        range_header = self.headers.get("Range", "")
        start = 0
        end = file_size - 1
        status = 200

        if range_header:
            match = re.match(r"bytes=(\d*)-(\d*)$", range_header.strip())
            if not match:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{file_size}")
                self.send_header("Accept-Ranges", "bytes")
                self.end_headers()
                return

            raw_start, raw_end = match.groups()
            if raw_start:
                start = int(raw_start)
                if raw_end:
                    end = int(raw_end)
            elif raw_end:
                suffix_length = int(raw_end)
                start = max(file_size - suffix_length, 0)
            else:
                start = 0

            if start >= file_size or start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{file_size}")
                self.send_header("Accept-Ranges", "bytes")
                self.end_headers()
                return

            end = min(end, file_size - 1)
            status = 206

        length = max(0, end - start + 1)
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

        try:
            with path.open("rb") as file:
                file.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = file.read(min(1024 * 256, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (OSError, BrokenPipeError, ConnectionResetError):
            return

    def send_music_file_response(self, relative_path):
        try:
            path = music_path_from_relative(urllib.parse.unquote(relative_path))
        except ValueError:
            self.send_json({"error": "not found"}, status=404)
            return
        self.send_ranged_file_response(path, self.guess_type(str(path)) or "application/octet-stream")

    def read_json_body(self, max_bytes=MAX_JSON_REQUEST_BYTES):
        if self.headers.get("Transfer-Encoding"):
            raise RequestBodyError(
                "Transfer-Encoding is not supported; send Content-Length instead.",
                status=400,
            )
        content_lengths = self.headers.get_all("Content-Length", [])
        if not content_lengths:
            raise RequestBodyError(
                "Content-Length is required for JSON POST requests.",
                status=411,
            )
        if len(content_lengths) != 1:
            raise RequestBodyError("Content-Length must be sent exactly once.", status=400)
        raw_length = content_lengths[0].strip()
        if len(raw_length) > 20 or not re.fullmatch(r"\d+", raw_length):
            raise RequestBodyError(
                "Content-Length must be a non-negative decimal integer.",
                status=400,
            )
        length = int(raw_length)
        if length == 0:
            return {}
        if max_bytes is not None and length > max_bytes:
            raise RequestBodyError(
                f"JSON request body is too large (maximum {int(max_bytes)} bytes).",
                status=413,
            )
        body = self.rfile.read(length)
        if len(body) != length:
            raise RequestBodyError("JSON request body ended before Content-Length bytes were received.")
        try:
            text = body.decode("utf-8")
        except UnicodeDecodeError as error:
            raise RequestBodyError("JSON request body must use UTF-8.") from error
        try:
            return json.loads(text)
        except json.JSONDecodeError as error:
            raise RequestBodyError("JSON request body is invalid.") from error

    def _multipart_headers(self, max_bytes, empty_message, too_large_message):
        if self.headers.get_all("Transfer-Encoding", []):
            raise RequestBodyError(
                "Transfer-Encoding is not supported; send Content-Length instead.",
                status=400,
            )
        content_types = self.headers.get_all("Content-Type", [])
        if len(content_types) != 1:
            raise RequestBodyError("Content-Type must be sent exactly once.", status=400)
        content_type_parts = [part.strip() for part in content_types[0].split(";")]
        if not content_type_parts or content_type_parts[0].casefold() != "multipart/form-data":
            raise RequestBodyError("Content-Type must be multipart/form-data.", status=400)
        parameters = {}
        for raw_parameter in content_type_parts[1:]:
            name, separator, value = raw_parameter.partition("=")
            name = name.strip().casefold()
            if not separator or not name or name in parameters:
                raise RequestBodyError("multipart Content-Type parameters are invalid or duplicated.", status=400)
            value = value.strip()
            if len(value) >= 2 and value.startswith('"') and value.endswith('"'):
                value = value[1:-1]
            elif '"' in value:
                raise RequestBodyError("multipart boundary quoting is invalid.", status=400)
            parameters[name] = value
        boundary_text = parameters.get("boundary", "")
        if (
            not boundary_text
            or len(boundary_text) > 70
            or not re.fullmatch(r"[0-9A-Za-z'()+_,./:=?-]+", boundary_text)
        ):
            raise RequestBodyError("missing or invalid multipart boundary.", status=400)

        content_lengths = self.headers.get_all("Content-Length", [])
        if not content_lengths:
            raise RequestBodyError("Content-Length is required for multipart POST requests.", status=411)
        if len(content_lengths) != 1:
            raise RequestBodyError("Content-Length must be sent exactly once.", status=400)
        raw_length = content_lengths[0].strip()
        if len(raw_length) > 20 or not re.fullmatch(r"\d+", raw_length):
            raise RequestBodyError(
                "Content-Length must be a non-negative decimal integer.",
                status=400,
            )
        length = int(raw_length)
        if length <= 0:
            raise RequestBodyError(empty_message, status=400)
        if max_bytes is not None and length > int(max_bytes):
            raise RequestBodyError(
                f"{too_large_message} (maximum {int(max_bytes)} bytes).",
                status=413,
            )
        return b"--" + boundary_text.encode("ascii"), length

    def _register_multipart_temp_file(self, path, reservation=None):
        path = Path(path)
        paths = getattr(self, "_multipart_temp_files", None)
        if paths is None:
            paths = []
            self._multipart_temp_files = paths
        paths.append(path)
        if reservation is not None:
            reservations = getattr(self, "_multipart_temp_reservations", None)
            if reservations is None:
                reservations = {}
                self._multipart_temp_reservations = reservations
            reservations[path] = reservation

    def _discard_multipart_temp_file(self, path):
        path = Path(path)
        paths = getattr(self, "_multipart_temp_files", [])
        try:
            paths.remove(path)
        except ValueError:
            pass
        reservations = getattr(self, "_multipart_temp_reservations", {})
        reservation = reservations.pop(path, None)
        try:
            path.unlink(missing_ok=True)
        except OSError:
            pass
        finally:
            if reservation is not None:
                reservation.release()

    def _cleanup_multipart_temp_files(self):
        paths = getattr(self, "_multipart_temp_files", [])
        reservations = getattr(self, "_multipart_temp_reservations", {})
        self._multipart_temp_files = []
        self._multipart_temp_reservations = {}
        for path in paths:
            try:
                Path(path).unlink(missing_ok=True)
            except OSError:
                pass
            finally:
                reservation = reservations.pop(Path(path), None)
                if reservation is not None:
                    reservation.release()
        for reservation in reservations.values():
            reservation.release()

    def _spool_multipart_body(self, boundary, length):
        temp_directory = Path(tempfile.gettempdir())
        reservation = MULTIPART_SPOOL_BUDGET.acquire(length, temp_directory)
        descriptor = -1
        path = None
        registered = False
        try:
            descriptor, raw_path = tempfile.mkstemp(
                prefix="codex-console-multipart-",
                suffix=".upload",
                dir=str(temp_directory),
            )
            path = Path(raw_path)
            self._register_multipart_temp_file(path, reservation)
            registered = True
            with os.fdopen(descriptor, "wb") as destination:
                descriptor = -1
                remaining = length
                while remaining > 0:
                    requested = min(MULTIPART_READ_CHUNK_BYTES, remaining)
                    chunk = self.rfile.read(requested)
                    if not chunk:
                        raise RequestBodyError(
                            "multipart request body ended before Content-Length bytes were received.",
                            status=400,
                        )
                    if len(chunk) > requested:
                        raise RequestBodyError("multipart request reader returned too many bytes.", status=400)
                    destination.write(chunk)
                    remaining -= len(chunk)
            return path
        except Exception:
            if descriptor >= 0:
                try:
                    os.close(descriptor)
                except OSError:
                    pass
            if registered:
                self._discard_multipart_temp_file(path)
            else:
                if path is not None:
                    try:
                        path.unlink(missing_ok=True)
                    except OSError:
                        pass
                reservation.release()
            raise

    @staticmethod
    def _next_multipart_delimiter(body, marker, start):
        search_at = start
        while True:
            position = body.find(marker, search_at)
            if position < 0:
                return -1, -1, False
            suffix_at = position + len(marker)
            suffix = body[suffix_at:suffix_at + 2]
            if suffix == b"--":
                return position, suffix_at + 2, True
            if suffix == b"\r\n":
                return position, suffix_at + 2, False
            search_at = position + 1

    def _parse_multipart_body(self, path, boundary, *, max_file_bytes, max_field_bytes):
        parts = []
        with Path(path).open("rb") as source:
            with mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as body:
                body_length = len(body)
                if body[:len(boundary)] != boundary:
                    raise RequestBodyError("multipart body does not start with its declared boundary.")
                cursor = len(boundary)
                if body[cursor:cursor + 2] == b"--":
                    cursor += 2
                    if body[cursor:cursor + 2] == b"\r\n":
                        cursor += 2
                    if cursor != body_length:
                        raise RequestBodyError("multipart body contains data after its closing boundary.")
                    return parts
                if body[cursor:cursor + 2] != b"\r\n":
                    raise RequestBodyError("multipart opening boundary is malformed.")
                cursor += 2
                marker = b"\r\n" + boundary
                in_memory_remaining = MAX_MULTIPART_IN_MEMORY_BYTES
                field_memory_remaining = int(max_field_bytes)

                while True:
                    if len(parts) >= MAX_MULTIPART_PARTS:
                        raise RequestBodyError(
                            f"multipart request contains too many parts (maximum {MAX_MULTIPART_PARTS}).",
                            status=413,
                        )
                    header_end = body.find(b"\r\n\r\n", cursor)
                    if header_end < 0 or header_end - cursor > MAX_MULTIPART_HEADER_BYTES:
                        raise RequestBodyError("multipart part headers are missing or too large.")
                    header_blob = bytes(body[cursor:header_end])
                    header_values = {}
                    for line in header_blob.split(b"\r\n"):
                        name_blob, separator, value_blob = line.partition(b":")
                        if not separator or not name_blob or name_blob[:1] in b" \t":
                            raise RequestBodyError("multipart part contains an invalid header.")
                        try:
                            name = name_blob.decode("ascii").strip().casefold()
                        except UnicodeDecodeError as error:
                            raise RequestBodyError("multipart part header names must use ASCII.") from error
                        if not re.fullmatch(r"[a-z0-9!#$%&'*+.^_`|~-]+", name) or name in header_values:
                            raise RequestBodyError("multipart part headers are invalid or duplicated.")
                        header_values[name] = value_blob.decode("utf-8", errors="replace").strip()

                    disposition = header_values.get("content-disposition", "")
                    if not re.match(r"^form-data(?:\s*;|$)", disposition, re.IGNORECASE):
                        raise RequestBodyError("multipart part is missing a form-data disposition.")
                    name_matches = re.findall(r'(?:^|;)\s*name="([^"]+)"', disposition, re.IGNORECASE)
                    if len(name_matches) != 1 or not name_matches[0].strip():
                        raise RequestBodyError("multipart form part is missing a unique name.")
                    filename_matches = re.findall(r'(?:^|;)\s*filename="([^"]*)"', disposition, re.IGNORECASE)
                    if len(filename_matches) > 1:
                        raise RequestBodyError("multipart form filename is duplicated.")

                    data_start = header_end + 4
                    delimiter_at, next_cursor, is_final = self._next_multipart_delimiter(body, marker, data_start)
                    if delimiter_at < 0:
                        raise RequestBodyError("multipart body is missing its closing boundary.")
                    data_length = delimiter_at - data_start
                    name = name_matches[0].strip()
                    filename = filename_matches[0].strip() if filename_matches else None
                    if filename is not None:
                        if not filename:
                            raise RequestBodyError("multipart upload filename is empty.")
                        if max_file_bytes is not None and data_length > int(max_file_bytes):
                            raise RequestBodyError(
                                f"multipart file is too large (maximum {int(max_file_bytes)} bytes).",
                                status=413,
                            )
                        if data_length <= in_memory_remaining:
                            data = bytes(body[data_start:delimiter_at])
                            in_memory_remaining -= data_length
                        else:
                            data = MultipartFileData(path, data_start, data_length)
                        parts.append({"field": name, "filename": filename, "data": data})
                    else:
                        if data_length > int(max_field_bytes):
                            raise RequestBodyError(
                                f"multipart form field is too large (maximum {int(max_field_bytes)} bytes).",
                                status=413,
                            )
                        if data_length > field_memory_remaining:
                            raise RequestBodyError(
                                f"multipart form fields exceed the {int(max_field_bytes)} byte total limit.",
                                status=413,
                            )
                        parts.append({"field": name, "data": bytes(body[data_start:delimiter_at])})
                        field_memory_remaining -= data_length

                    cursor = next_cursor
                    if is_final:
                        if body[cursor:cursor + 2] == b"\r\n":
                            cursor += 2
                        if cursor != body_length:
                            raise RequestBodyError("multipart body contains data after its closing boundary.")
                        return parts

    def _read_multipart_parts(
        self,
        max_bytes,
        *,
        max_file_bytes,
        max_field_bytes,
        empty_message,
        too_large_message,
    ):
        boundary, length = self._multipart_headers(max_bytes, empty_message, too_large_message)
        path = self._spool_multipart_body(boundary, length)
        try:
            return self._parse_multipart_body(
                path,
                boundary,
                max_file_bytes=max_file_bytes,
                max_field_bytes=max_field_bytes,
            )
        except Exception:
            self._discard_multipart_temp_file(path)
            raise

    def read_multipart_files(self, max_bytes=MAX_WALLPAPER_UPLOAD_BYTES):
        try:
            parts = self._read_multipart_parts(
                max_bytes,
                max_file_bytes=max_bytes,
                max_field_bytes=MAX_REFERENCE_VIEW_REQUEST_BYTES,
                empty_message="no files were uploaded",
                too_large_message="uploaded files are too large",
            )
            files = [
                {"filename": part["filename"], "data": part["data"]}
                for part in parts
                if "filename" in part and part["data"]
            ]
            if len(files) > MAX_MULTIPART_FILES:
                raise RequestBodyError(
                    f"too many files were uploaded (maximum {MAX_MULTIPART_FILES}).",
                    status=413,
                )
            if not files:
                raise ValueError("no files were uploaded")
            return files
        except Exception:
            self._cleanup_multipart_temp_files()
            raise

    def read_multipart_form(self, max_bytes):
        try:
            parts = self._read_multipart_parts(
                max_bytes,
                max_file_bytes=MAX_REFERENCE_VIEW_UPLOAD_BYTES,
                max_field_bytes=MAX_REFERENCE_VIEW_REQUEST_BYTES,
                empty_message="empty multipart request",
                too_large_message="reference view transaction is too large",
            )
            fields = {}
            files = []
            for part in parts:
                name = part["field"]
                if "filename" in part:
                    files.append(part)
                    continue
                if name in fields:
                    raise ValueError("multipart form field is duplicated")
                try:
                    fields[name] = part["data"].decode("utf-8")
                except UnicodeDecodeError as error:
                    raise ValueError("multipart form text must use UTF-8") from error
            if len(files) > MAX_MULTIPART_FILES:
                raise RequestBodyError(
                    f"too many files were uploaded (maximum {MAX_MULTIPART_FILES}).",
                    status=413,
                )
            return fields, files
        except Exception:
            self._cleanup_multipart_temp_files()
            raise


def ensure_wallpaper_dir():
    WALLPAPER_DIR.mkdir(exist_ok=True)


def is_path_inside(path, root):
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def ensure_child_path(root, child, label="target"):
    root_path = Path(root).resolve()
    child_path = Path(child).resolve()
    if not is_path_inside(child_path, root_path):
        raise ValueError(f"{label} path is outside the expected folder")
    return child_path


def wallpaper_path_from_relative(relative_path):
    ensure_wallpaper_dir()
    clean = str(relative_path or "").replace("\\", "/").lstrip("/")
    if not clean:
        raise ValueError("wallpaper path is required")
    candidate = (WALLPAPER_DIR / clean).resolve()
    if not is_path_inside(candidate, WALLPAPER_DIR):
        raise ValueError("wallpaper path is outside the wallpaper folder")
    if not candidate.exists() or candidate.suffix.lower() not in WALLPAPER_EXTENSIONS:
        raise ValueError("wallpaper file was not found")
    return candidate


def safe_wallpaper_filename(filename):
    raw_name = Path(str(filename or "").replace("\\", "/")).name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in WALLPAPER_EXTENSIONS:
        raise ValueError("only jpg, png, bmp, and webp files can be added")

    stem = Path(raw_name).stem.strip()
    stem = re.sub(r"[^\w .()\-]+", "-", stem, flags=re.UNICODE).strip(" .-_")
    if not stem:
        stem = "wallpaper"
    return f"{stem}{suffix}"


def unique_wallpaper_path(filename):
    ensure_wallpaper_dir()
    safe_name = safe_wallpaper_filename(filename)
    base = Path(safe_name).stem
    suffix = Path(safe_name).suffix
    candidate = (WALLPAPER_DIR / safe_name).resolve()
    index = 2

    while candidate.exists():
        candidate = (WALLPAPER_DIR / f"{base}-{index}{suffix}").resolve()
        index += 1

    if not is_path_inside(candidate, WALLPAPER_DIR):
        raise ValueError("wallpaper path is outside the wallpaper folder")
    return candidate


WALLPAPER_STYLE_VALUES = {
    "center": ("0", "0", 0),
    "tile": ("0", "1", 1),
    "stretch": ("2", "0", 2),
    "fit": ("6", "0", 3),
    "fill": ("10", "0", 4),
    "span": ("22", "0", 5),
}


def get_windows_wallpaper_style():
    if sys.platform != "win32":
        return {}
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Control Panel\Desktop") as key:
            wallpaper_style = str(winreg.QueryValueEx(key, "WallpaperStyle")[0])
            tile_wallpaper = str(winreg.QueryValueEx(key, "TileWallpaper")[0])
    except OSError:
        return {}
    name = next(
        (
            style_name
            for style_name, values in WALLPAPER_STYLE_VALUES.items()
            if values[:2] == (wallpaper_style, tile_wallpaper)
        ),
        "",
    )
    return {
        "name": name,
        "wallpaperStyle": wallpaper_style,
        "tileWallpaper": tile_wallpaper,
    }


def set_windows_wallpaper_style(style):
    if sys.platform != "win32" or not style:
        return None
    import winreg

    if isinstance(style, dict):
        name = str(style.get("name") or "").strip().lower()
        values = WALLPAPER_STYLE_VALUES.get(name)
        wallpaper_style = str(style.get("wallpaperStyle") or "")
        tile_wallpaper = str(style.get("tileWallpaper") or "")
        if values:
            wallpaper_style, tile_wallpaper, position = values
        else:
            position = None
    else:
        name = str(style).strip().lower()
        values = WALLPAPER_STYLE_VALUES.get(name)
        if not values:
            raise ValueError("unsupported wallpaper display style")
        wallpaper_style, tile_wallpaper, position = values

    if wallpaper_style == "" or tile_wallpaper == "":
        return None
    with winreg.OpenKey(
        winreg.HKEY_CURRENT_USER,
        r"Control Panel\Desktop",
        0,
        winreg.KEY_SET_VALUE,
    ) as key:
        winreg.SetValueEx(key, "WallpaperStyle", 0, winreg.REG_SZ, wallpaper_style)
        winreg.SetValueEx(key, "TileWallpaper", 0, winreg.REG_SZ, tile_wallpaper)
    return position


def get_current_wallpaper():
    if sys.platform != "win32":
        return ""

    import ctypes

    SPI_GETDESKWALLPAPER = 0x0073
    buffer = ctypes.create_unicode_buffer(32768)
    ok = ctypes.windll.user32.SystemParametersInfoW(
        SPI_GETDESKWALLPAPER,
        len(buffer),
        buffer,
        0,
    )
    if not ok:
        return ""
    return buffer.value


def read_original_wallpaper_record():
    try:
        return json.loads(ORIGINAL_WALLPAPER_RECORD.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def write_original_wallpaper_record(path, source="auto"):
    ORIGINAL_WALLPAPER_RECORD.parent.mkdir(exist_ok=True)
    backup_path = ""
    source_path = Path(path)
    if source_path.exists():
        backup_path = str(ORIGINAL_WALLPAPER_RECORD.with_name(f"original_wallpaper{source_path.suffix.lower()}"))
        shutil.copy2(source_path, backup_path)
    payload = {
        "path": str(path),
        "backupPath": backup_path,
        "source": source,
        "style": get_windows_wallpaper_style(),
        "savedAt": datetime.now(timezone.utc).isoformat(),
    }
    atomic_write_json(ORIGINAL_WALLPAPER_RECORD, payload)
    return payload


def original_wallpaper_state():
    record = read_original_wallpaper_record()
    path = record.get("path") or ""
    backup_path = record.get("backupPath") or ""
    available = bool((backup_path and Path(backup_path).exists()) or (path and Path(path).exists()))
    return {
        "saved": available,
        "available": available,
        "path": path if available else "",
        "backupPath": backup_path if available else "",
        "style": record.get("style") if isinstance(record.get("style"), dict) else {},
        "savedAt": record.get("savedAt", "") if available else "",
    }


def capture_original_wallpaper(force=False):
    existing = original_wallpaper_state()
    if existing["saved"] and not force:
        if not existing.get("style"):
            record = read_original_wallpaper_record()
            record["style"] = get_windows_wallpaper_style()
            atomic_write_json(ORIGINAL_WALLPAPER_RECORD, record)
            existing = original_wallpaper_state()
        return {"ok": True, "original": existing, "changed": False}

    current = get_current_wallpaper()
    if not current:
        raise ValueError("current wallpaper path could not be read")
    record = write_original_wallpaper_record(current, source="manual" if force else "auto")
    return {"ok": True, "original": original_wallpaper_state(), "changed": True, "record": record}


def set_windows_wallpaper(path, style=None):
    if sys.platform != "win32":
        raise ValueError("wallpaper switching is only available on Windows")

    import ctypes
    import uuid
    from ctypes import wintypes

    resolved = Path(path).resolve()
    if not resolved.exists() or not resolved.is_file():
        raise ValueError("wallpaper file was not found")

    class GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", ctypes.c_ulong),
            ("Data2", ctypes.c_ushort),
            ("Data3", ctypes.c_ushort),
            ("Data4", ctypes.c_ubyte * 8),
        ]

        def __init__(self, value):
            value = uuid.UUID(str(value))
            data4 = value.bytes[8:]
            super().__init__(
                value.time_low,
                value.time_mid,
                value.time_hi_version,
                (ctypes.c_ubyte * 8).from_buffer_copy(data4),
            )

    def hresult_failed(result):
        return ctypes.c_long(result).value < 0

    def format_hresult(result):
        return f"0x{ctypes.c_ulong(result).value:08X}"

    position = set_windows_wallpaper_style(style)

    def set_desktop_wallpaper_com(target):
        CLSID_DesktopWallpaper = GUID("C2CF3110-460E-4FC1-B9D0-8A1C0C9CC4BD")
        IID_IDesktopWallpaper = GUID("B92B56A9-8B55-4E14-9A89-0199BBB6F93B")
        CLSCTX_ALL = 0x17
        COINIT_APARTMENTTHREADED = 0x2
        RPC_E_CHANGED_MODE = 0x80010106
        ole32 = ctypes.OleDLL("ole32")
        initialized = False
        instance = ctypes.c_void_p()

        ole32.CoInitializeEx.argtypes = [ctypes.c_void_p, wintypes.DWORD]
        ole32.CoInitializeEx.restype = ctypes.c_long
        init_result = ole32.CoInitializeEx(None, COINIT_APARTMENTTHREADED)
        if init_result in (0, 1):
            initialized = True
        elif ctypes.c_ulong(init_result).value != RPC_E_CHANGED_MODE:
            raise RuntimeError(f"Desktop wallpaper COM init failed: {format_hresult(init_result)}")

        try:
            ole32.CoCreateInstance.argtypes = [
                ctypes.POINTER(GUID),
                ctypes.c_void_p,
                wintypes.DWORD,
                ctypes.POINTER(GUID),
                ctypes.POINTER(ctypes.c_void_p),
            ]
            ole32.CoCreateInstance.restype = ctypes.c_long
            result = ole32.CoCreateInstance(
                ctypes.byref(CLSID_DesktopWallpaper),
                None,
                CLSCTX_ALL,
                ctypes.byref(IID_IDesktopWallpaper),
                ctypes.byref(instance),
            )
            if hresult_failed(result) or not instance.value:
                raise RuntimeError(f"Desktop wallpaper COM create failed: {format_hresult(result)}")

            vtable = ctypes.cast(instance, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
            if position is not None:
                set_position = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.c_int)(vtable[10])
                result = set_position(instance, position)
                if hresult_failed(result):
                    raise RuntimeError(f"Desktop wallpaper position failed: {format_hresult(result)}")
            set_wallpaper = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p)(vtable[3])
            result = set_wallpaper(instance, None, str(target))
            if hresult_failed(result):
                raise RuntimeError(f"Desktop wallpaper COM apply failed: {format_hresult(result)}")
        finally:
            if instance.value:
                vtable = ctypes.cast(instance, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
                release = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtable[2])
                release(instance)
            if initialized:
                ole32.CoUninitialize()

    SPI_SETDESKWALLPAPER = 20
    SPIF_UPDATEINIFILE = 1
    SPIF_SENDCHANGE = 2
    com_error = None
    try:
        set_desktop_wallpaper_com(resolved)
    except Exception as error:
        com_error = error

    ok = ctypes.windll.user32.SystemParametersInfoW(
        SPI_SETDESKWALLPAPER,
        0,
        str(resolved),
        SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
    )
    if not ok:
        if com_error:
            raise RuntimeError(f"Windows rejected the wallpaper change; COM also failed: {com_error}") from com_error
        raise RuntimeError("Windows rejected the wallpaper change")


def read_wallpaper_order():
    try:
        raw = json.loads(WALLPAPER_ORDER_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        raw = {}
    if isinstance(raw, dict):
        return sanitize_string_list(raw.get("order"))
    return sanitize_string_list(raw)


def wallpaper_record_from_path(path):
    stat = path.stat()
    rel = path.relative_to(WALLPAPER_DIR).as_posix()
    display_names = {
        "elaina-wandering-witch-online": "Wandering Witch",
        "kobayashi-dragon-maid-online": "Dragon Maid",
        "wandering-witch": "Wandering Witch",
        "dragon-maid": "Dragon Maid",
    }
    return {
        "name": display_names.get(path.stem.casefold(), path.stem),
        "path": rel,
        "url": "/wallpapers/" + urllib.parse.quote(rel),
        "size": stat.st_size,
        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
    }


def scan_wallpapers():
    ensure_wallpaper_dir()
    items = []
    for path in WALLPAPER_DIR.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in WALLPAPER_EXTENSIONS:
            continue
        try:
            items.append(wallpaper_record_from_path(path))
        except OSError:
            continue
    items.sort(key=lambda item: item["modified"], reverse=True)
    return items


def list_wallpapers():
    items = scan_wallpapers()
    order = read_wallpaper_order()
    if not order:
        return items
    order_index = {path: index for index, path in enumerate(order)}
    ordered = sorted((item for item in items if item["path"] in order_index), key=lambda item: order_index[item["path"]])
    ordered_paths = {item["path"] for item in ordered}
    return ordered + [item for item in items if item["path"] not in ordered_paths]


def write_wallpaper_order(payload):
    requested = sanitize_string_list(payload.get("order") if isinstance(payload, dict) else payload)
    current = scan_wallpapers()
    current_paths = {item["path"] for item in current}
    next_order = [path for path in requested if path in current_paths]
    seen = set(next_order)
    for item in current:
        if item["path"] not in seen:
            next_order.append(item["path"])
            seen.add(item["path"])

    WALLPAPER_ORDER_FILE.parent.mkdir(parents=True, exist_ok=True)
    atomic_write_json(WALLPAPER_ORDER_FILE, {"order": next_order})
    wallpapers = list_wallpapers()
    return {"ok": True, "order": [item["path"] for item in wallpapers], "wallpapers": wallpapers}


def apply_wallpaper(relative_path):
    path = wallpaper_path_from_relative(relative_path)
    capture_original_wallpaper(force=False)
    set_windows_wallpaper(path, style="fit")
    return {
        "ok": True,
        "path": str(path),
        "current": get_current_wallpaper(),
        "original": original_wallpaper_state(),
        "displayStyle": "fit",
    }


def upload_wallpapers(files):
    saved = []
    for item in files:
        target = unique_wallpaper_path(item.get("filename", ""))
        data = item.get("data", b"")
        if not data:
            continue
        write_uploaded_data(target, data)
        stat = target.stat()
        rel = target.relative_to(WALLPAPER_DIR).as_posix()
        saved.append({
            "name": target.stem,
            "path": rel,
            "url": "/wallpapers/" + urllib.parse.quote(rel),
            "size": stat.st_size,
            "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
        })

    if not saved:
        raise ValueError("no image files were uploaded")

    return {"ok": True, "files": saved, "wallpapers": list_wallpapers()}


def delete_wallpaper(relative_path):
    path = wallpaper_path_from_relative(relative_path)
    path.unlink()
    return {"ok": True, "deleted": str(path), "wallpapers": list_wallpapers()}


def restore_original_wallpaper():
    original = original_wallpaper_state()
    if not original["saved"]:
        raise ValueError("original wallpaper has not been saved yet")
    if not original["available"]:
        raise ValueError("original wallpaper file is no longer available")
    restore_path = original["backupPath"] if original["backupPath"] and Path(original["backupPath"]).exists() else original["path"]
    set_windows_wallpaper(restore_path, style=original.get("style") or None)
    return {"ok": True, "path": restore_path, "original": original}


def open_wallpaper_folder():
    ensure_wallpaper_dir()
    if sys.platform == "win32":
        os.startfile(str(WALLPAPER_DIR))
    else:
        webbrowser.open(WALLPAPER_DIR.as_uri())
    return {"ok": True, "path": str(WALLPAPER_DIR)}


def open_downloads_folder():
    MATERIAL_SOURCE_DIR.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        os.startfile(str(MATERIAL_SOURCE_DIR))
    else:
        webbrowser.open(MATERIAL_SOURCE_DIR.resolve().as_uri())
    return {"ok": True, "path": str(MATERIAL_SOURCE_DIR)}


def open_folder_resource(path):
    target = Path(path).resolve()
    if not target.exists() or not target.is_dir():
        raise ValueError(f"folder was not found: {target}")
    if sys.platform == "win32":
        os.startfile(str(target))
    else:
        webbrowser.open(target.as_uri())
    return {"ok": True, "path": str(target)}


def open_file_resource(path):
    target = Path(path).resolve()
    if not target.exists() or not target.is_file():
        raise ValueError(f"file was not found: {target}")
    if sys.platform == "win32":
        if target.suffix.casefold() == ".exe":
            state = launch_or_focus_executable(target)
            return {"ok": True, "path": str(target), **state}
        os.startfile(str(target))
    else:
        webbrowser.open(target.as_uri())
    return {"ok": True, "path": str(target)}


def open_url_resource(url):
    clean_url = str(url or "").strip()
    if not clean_url:
        raise ValueError("url is required")
    webbrowser.open(clean_url)
    return {"ok": True, "url": clean_url}


def github_releases_url_from_remote(remote_url):
    raw = str(remote_url or "").strip()
    if not raw:
        return ""
    raw = raw.removesuffix(".git").rstrip("/")
    match = re.search(r"github\.com[:/]([^/\s:]+)/([^/\s]+)$", raw, flags=re.IGNORECASE)
    if not match:
        return ""
    owner, repo = match.group(1), match.group(2)
    if not owner or not repo:
        return ""
    return f"https://github.com/{owner}/{repo}/releases"


def world_console_git_remote():
    if not WORLD_CONSOLE_DIR.exists():
        return ""
    try:
        completed = subprocess.run(
            [
                "git",
                "-c",
                f"safe.directory={WORLD_CONSOLE_DIR.as_posix()}",
                "remote",
                "get-url",
                "origin",
            ],
            cwd=str(WORLD_CONSOLE_DIR),
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=4,
            **hidden_subprocess_kwargs(),
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    if completed.returncode != 0:
        return ""
    return completed.stdout.strip()


def github_downloads_state():
    if WORLD_CONSOLE_RELEASES_URL:
        return {
            "ok": True,
            "configured": True,
            "source": "env",
            "url": WORLD_CONSOLE_RELEASES_URL,
            "project": str(WORLD_CONSOLE_DIR),
        }

    remote = world_console_git_remote()
    releases_url = github_releases_url_from_remote(remote)
    return {
        "ok": True,
        "configured": bool(releases_url),
        "source": "git-remote" if releases_url else "",
        "remote": remote,
        "url": releases_url,
        "project": str(WORLD_CONSOLE_DIR),
    }


def open_github_downloads():
    state = github_downloads_state()
    if not state.get("configured") or not state.get("url"):
        raise ValueError("Codex World GitHub Releases URL is not configured yet")
    open_url_resource(state["url"])
    return state


def download_map_state():
    return DOWNLOAD_MAP.state(blender_executable=find_blender_executable())


def open_download_map_target(payload):
    target = DOWNLOAD_MAP.target(
        str(payload.get("plugin", "") or "").strip(),
        str(payload.get("target", "") or "").strip(),
        blender_executable=find_blender_executable(),
    )
    entry = target["entry"]
    if entry["kind"] == "url":
        result = open_url_resource(entry["value"])
    elif entry["kind"] == "folder":
        result = open_folder_resource(entry["value"])
    elif entry["kind"] == "file":
        result = open_file_resource(entry["value"])
    else:
        raise ValueError("unsupported download map target")
    return {
        **result,
        "plugin": target["plugin"]["id"],
        "target": entry["id"],
    }


def open_randomrealm_resource(resource_id):
    if resource_id == "steamcmdUpload":
        launcher = RANDOMREALM_PUBLISH_DIR / "Upload RandomRealm Playtest.cmd"
        for path in (launcher, RANDOMREALM_PUBLISH_DIR / "builder" / "steamcmd.exe",
                     RANDOMREALM_PUBLISH_DIR / "scripts" / "app_3983670_upload_only.vdf"):
            if not path.is_file():
                raise ValueError(f"SteamCMD Playtest upload is not configured: {path}")
        return open_file_resource(launcher)
    resources = {
        "steamworks": ("url", STEAMWORKS_URL),
        "steamworksBuilds": ("url", STEAMWORKS_BUILDS_URL),
        "publishFolder": ("folder", RANDOMREALM_PUBLISH_DIR),
        "gameContentFolder": ("folder", STEAMWORK_GAMECONTENT_DIR),
        "webBuildFolder": ("folder", RANDOMREALM_PROJECT_DIR / "Builds" / "Web"),
        "androidBuildFolder": ("folder", RANDOMREALM_PROJECT_DIR / "Builds" / "Android"),
        "publishToolFolder": ("file", STEAMWORK_PUBLISH_TOOL_EXE),
        "projectFolder": ("folder", RANDOMREALM_PROJECT_DIR),
        "promoFolder": ("folder", RANDOMREALM_PROMO_DIR),
        "steamworkAssetFolder": ("folder", STEAMWORK_ASSET_DIR),
        "steamworkStoreAssetFolder": ("folder", STEAMWORK_STORE_ASSET_DIR),
        "steamworkScreenshotFolder": ("folder", STEAMWORK_SCREENSHOT_DIR),
        "steamworkVideoFolder": ("folder", STEAMWORK_VIDEO_DIR),
    }
    resource = resources.get(str(resource_id or ""))
    if not resource:
        raise ValueError("unknown RandomRealm resource")
    kind, target = resource
    if kind == "url":
        return open_url_resource(target)
    if kind == "file":
        return open_file_resource(target)
    return open_folder_resource(target)


def find_blender_executable():
    env_path = os.environ.get("CODEX_CONTROL_BLENDER_EXE", "").strip()
    if env_path:
        candidate = Path(env_path)
        if candidate.exists():
            return candidate

    from_path = shutil.which("blender")
    if from_path:
        return Path(from_path)

    candidates = []
    direct_candidates = [
        Path(r"D:\Blender5.1\blender.exe"),
        Path(r"D:\Steam\steamapps\common\Blender\blender.exe"),
    ]
    candidates.extend(path for path in direct_candidates if path.exists())

    if sys.platform == "win32":
        try:
            import winreg
            uninstall_roots = [
                (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
                (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
            ]
            for hive, key_path in uninstall_roots:
                try:
                    with winreg.OpenKey(hive, key_path) as root_key:
                        for index in range(winreg.QueryInfoKey(root_key)[0]):
                            try:
                                subkey_name = winreg.EnumKey(root_key, index)
                                with winreg.OpenKey(root_key, subkey_name) as subkey:
                                    display_name = str(winreg.QueryValueEx(subkey, "DisplayName")[0])
                                    if "blender" not in display_name.casefold():
                                        continue
                                    install_location = ""
                                    try:
                                        install_location = str(winreg.QueryValueEx(subkey, "InstallLocation")[0])
                                    except OSError:
                                        pass
                                    if install_location:
                                        candidates.append(Path(install_location) / "blender.exe")
                            except OSError:
                                continue
                except OSError:
                    continue
        except OSError:
            pass

    for root in [
        Path(r"C:\Program Files\Blender Foundation"),
        Path(r"C:\Program Files (x86)\Blender Foundation"),
        Path(r"D:\Program Files\Blender Foundation"),
    ]:
        if not root.exists():
            continue
        candidates.extend(root.glob("Blender*\\blender.exe"))

    seen = set()
    for path in candidates:
        try:
            resolved = path.resolve()
            if resolved in seen or not resolved.exists():
                continue
            seen.add(resolved)
            return resolved
        except OSError:
            continue
    return None


def find_photoshop_executable():
    env_path = os.environ.get("CODEX_CONTROL_PHOTOSHOP_EXE", "").strip()
    if env_path:
        candidate = Path(env_path)
        if candidate.exists():
            return candidate

    from_path = shutil.which("Photoshop")
    if from_path:
        return Path(from_path)

    candidates = []
    for root in [
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")),
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")),
        Path(r"D:\Program Files"),
    ]:
        adobe_root = root / "Adobe"
        if not adobe_root.exists():
            continue
        candidates.extend(adobe_root.glob("Adobe Photoshop*\\Photoshop.exe"))
        candidates.extend(adobe_root.glob("Photoshop*\\Photoshop.exe"))

    existing = []
    seen = set()
    for path in candidates:
        try:
            resolved = path.resolve()
            if resolved in seen or not resolved.exists():
                continue
            seen.add(resolved)
            existing.append(resolved)
        except OSError:
            continue
    existing.sort(key=lambda path: path.stat().st_mtime if path.exists() else 0, reverse=True)
    return existing[0] if existing else None


def find_csharp_compiler():
    env_path = os.environ.get("CODEX_CONTROL_CSC_EXE", "").strip()
    if env_path:
        candidate = Path(env_path)
        if candidate.exists():
            return candidate

    from_path = shutil.which("csc")
    if from_path:
        return Path(from_path)

    candidates = [
        Path(os.environ.get("WINDIR", r"C:\Windows")) / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe",
        Path(os.environ.get("WINDIR", r"C:\Windows")) / "Microsoft.NET" / "Framework" / "v4.0.30319" / "csc.exe",
    ]
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return None


def ensure_native_file_drag_helper():
    if not NATIVE_FILE_DRAG_SOURCE.exists():
        raise ValueError("native file drag helper source was not found")
    try:
        if NATIVE_FILE_DRAG_EXE.exists() and NATIVE_FILE_DRAG_EXE.stat().st_mtime >= NATIVE_FILE_DRAG_SOURCE.stat().st_mtime:
            return NATIVE_FILE_DRAG_EXE
    except OSError:
        pass

    compiler = find_csharp_compiler()
    if not compiler:
        raise ValueError("C# compiler was not found for native file dragging")

    NATIVE_FILE_DRAG_EXE.parent.mkdir(parents=True, exist_ok=True)
    command = [
        str(compiler),
        "/nologo",
        "/target:exe",
        "/nowin32manifest",
        "/optimize+",
        "/r:System.Windows.Forms.dll",
        "/r:System.Drawing.dll",
        f"/out:{NATIVE_FILE_DRAG_EXE}",
        str(NATIVE_FILE_DRAG_SOURCE),
    ]
    completed = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=45,
        **hidden_subprocess_kwargs(),
    )
    if completed.returncode != 0:
        details = (completed.stderr or completed.stdout or "native file drag helper could not be built").strip()
        raise ValueError(details)
    return NATIVE_FILE_DRAG_EXE


def is_blender_project_path(path):
    target = Path(path).resolve()
    if not target.exists() or not target.is_file() or target.suffix.lower() not in BLENDER_PROJECT_EXTENSIONS:
        return False
    allowed_roots = [root.resolve() for root in BLENDER_PROJECT_ROOTS if root.exists()]
    if not allowed_roots:
        return True
    return any(is_path_inside(target, root) for root in allowed_roots)


def blender_project_path(value):
    target = Path(str(value or "")).expanduser().resolve()
    if not is_blender_project_path(target):
        raise ValueError("Blender project was not found or is outside the configured project roots")
    return target


REFERENCE_VIEW_SETS = ReferenceViewSetService(blender_project_path)


def same_filesystem_path(left, right):
    if not left or not right:
        return False
    try:
        return Path(left).expanduser().resolve() == Path(right).expanduser().resolve()
    except OSError:
        return os.path.normcase(os.path.abspath(str(left))) == os.path.normcase(os.path.abspath(str(right)))


def read_blender_live_selection(project=""):
    try:
        payload = json.loads(BLENDER_LIVE_SELECTION_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {
            "available": False,
            "reason": "bridge not running",
            "path": str(BLENDER_LIVE_SELECTION_FILE),
        }

    updated = float(payload.get("updatedTimestamp") or 0)
    age = max(0.0, time.time() - updated) if updated else None
    live_project = str(payload.get("project") or "")
    active_object = payload.get("activeObject") if isinstance(payload.get("activeObject"), dict) else {}
    selected_objects = payload.get("selectedObjects") if isinstance(payload.get("selectedObjects"), list) else []
    matching_project = same_filesystem_path(live_project, project) if project else bool(live_project)
    active_name = str(active_object.get("name") or "")

    return {
        "available": bool(active_name and (age is None or age <= BLENDER_LIVE_SELECTION_MAX_AGE_SECONDS)),
        "reason": "" if active_name else "no active object",
        "stale": bool(age is not None and age > BLENDER_LIVE_SELECTION_MAX_AGE_SECONDS),
        "ageSeconds": round(age, 2) if age is not None else None,
        "matchingProject": matching_project,
        "project": live_project,
        "requestedProject": str(project or ""),
        "activeObject": active_object,
        "selectedObjects": selected_objects,
        "path": str(BLENDER_LIVE_SELECTION_FILE),
        "updated": payload.get("updated", ""),
    }


def normalize_search_text(value):
    normalized = unicodedata.normalize("NFKC", str(value or "")).casefold()
    return re.sub(r"[\W_]+", " ", normalized, flags=re.UNICODE).strip()


def blender_project_root_rank(path):
    target = Path(path).resolve()
    ranks = []
    for index, root in enumerate(BLENDER_PROJECT_ROOTS):
        if not root.exists():
            continue
        try:
            resolved = root.resolve()
        except OSError:
            continue
        if is_path_inside(target, resolved):
            ranks.append(index)
    return min(ranks) if ranks else len(BLENDER_PROJECT_ROOTS)


def blender_project_query_score(project, query):
    query = normalize_search_text(query)
    if not query:
        return 0

    name = normalize_search_text(project.get("name", ""))
    file = normalize_search_text(project.get("file", ""))
    path = normalize_search_text(project.get("path", ""))
    haystack = f"{name} {file} {path}"
    tokens = [token for token in query.split() if token]
    if not tokens:
        return 0
    if name == query or file == query:
        return 1000
    if name.startswith(query) or file.startswith(query):
        return 860
    if query in name or query in file:
        return 720
    if all(token in haystack for token in tokens):
        return 560 + sum(30 for token in tokens if name.startswith(token) or file.startswith(token))
    if query in path:
        return 420
    return -1


def list_blender_projects(limit=None, max_depth=8, query=""):
    query = str(query or "").strip()
    if limit is None:
        limit = 40 if query else 5
    seen = set()
    projects = []
    existing_roots = [root.expanduser() for root in BLENDER_PROJECT_ROOTS if root.expanduser().exists() and root.expanduser().is_dir()]
    primary_root = next((root for root in existing_roots if root.resolve() == Path(r"D:\Blender\Projects").resolve()), None)
    scan_roots = [primary_root] if primary_root else existing_roots

    def add_project(path):
        try:
            target = Path(path).resolve()
            if target in seen or not is_blender_project_path(target):
                return
            seen.add(target)
            stat = target.stat()
            projects.append({
                "name": target.stem,
                "file": target.name,
                "path": str(target),
                "directory": str(target.parent),
                "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
                "modifiedTimestamp": stat.st_mtime,
                "rootRank": blender_project_root_rank(target),
                "size": stat.st_size,
            })
        except OSError:
            return

    for path in BLENDER_PROJECT_FILES:
        add_project(path)

    for root in scan_roots:
        root_depth = len(root.resolve().parts)
        for current, dirs, files in os.walk(root):
            current_path = Path(current)
            if len(current_path.resolve().parts) - root_depth >= max_depth:
                dirs[:] = []
            dirs[:] = filter_blender_discovery_directories(dirs)
            for name in files:
                path = current_path / name
                if is_blender_discovery_file(path, root):
                    add_project(path)

    if query:
        scored = []
        for project in projects:
            score = blender_project_query_score(project, query)
            if score >= 0:
                scored.append((score, project))
        scored.sort(key=lambda item: (item[0], -item[1]["rootRank"], item[1]["modifiedTimestamp"]), reverse=True)
        projects = [project for _, project in scored]
    else:
        projects.sort(key=lambda item: (-item["rootRank"], item["modifiedTimestamp"]), reverse=True)

    for project in projects:
        project.pop("modifiedTimestamp", None)
        project.pop("rootRank", None)
    return projects[:limit]


def blender_json_from_stdout(stdout):
    match = re.search(r"__CODEX_JSON_START__(.*?)__CODEX_JSON_END__", stdout, re.S)
    if not match:
        tail = "\n".join(stdout.splitlines()[-16:]).strip()
        if tail:
            raise ValueError(f"Blender did not return readable project data: {tail}")
        raise ValueError("Blender did not return readable project data")
    return json.loads(match.group(1))


def run_blender_json(project_path, script, timeout=45):
    blender = find_blender_executable()
    if not blender:
        raise ValueError("Blender executable was not found. Set CODEX_CONTROL_BLENDER_EXE if Blender is installed.")

    with tempfile.NamedTemporaryFile("w", suffix=".py", encoding="utf-8", delete=False) as handle:
        handle.write(script)
        script_path = Path(handle.name)

    try:
        result = subprocess.run(
            [str(blender), "--background", str(project_path), "--python", str(script_path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            **hidden_subprocess_kwargs(),
        )
    finally:
        try:
            script_path.unlink()
        except OSError:
            pass

    output = f"{result.stdout}\n{result.stderr}"
    if result.returncode != 0:
        tail = "\n".join(output.splitlines()[-12:])
        raise ValueError(f"Blender failed: {tail}")
    return blender_json_from_stdout(output)


def load_blender_project_objects(project):
    project_path = blender_project_path(project)
    script = r'''
import bpy, json, os, re

ROLE_SPECS = [
    {"kind": "base-color", "label": "Base Color", "inputs": ["Base Color"], "order": 0},
    {"kind": "roughness", "label": "Roughness", "inputs": ["Roughness"], "order": 10},
    {"kind": "normal", "label": "Normal", "inputs": ["Normal"], "order": 20},
    {"kind": "height", "label": "Height", "inputs": ["Height", "Displacement"], "order": 30},
    {"kind": "ambient-occlusion", "label": "Ambient Occlusion", "inputs": ["Ambient Occlusion"], "order": 40},
    {"kind": "metallic", "label": "Metallic", "inputs": ["Metallic", "Metalness"], "order": 50},
    {"kind": "alpha", "label": "Alpha", "inputs": ["Alpha"], "order": 60},
    {"kind": "emission", "label": "Emission", "inputs": ["Emission Color", "Emission"], "order": 70},
]
ROLE_LABELS = {item["kind"]: item["label"] for item in ROLE_SPECS}
ROLE_ORDERS = {item["kind"]: item["order"] for item in ROLE_SPECS}

def abs_path(value):
    try:
        path = bpy.path.abspath(value or "")
    except Exception:
        path = value or ""
    try:
        return os.path.abspath(path) if path else ""
    except Exception:
        return path or ""

def image_dimensions(image):
    try:
        width, height = list(getattr(image, "size", []))[:2]
        return int(width or 0), int(height or 0)
    except Exception:
        return 0, 0

def infer_kind(*values):
    text = " ".join(str(value or "") for value in values).lower()
    text = " " + re.sub(r"[^a-z0-9]+", " ", text) + " "
    if re.search(r"\b(normal|norm|nrm|nor)\b", text):
        return "normal"
    if re.search(r"\b(roughness|rough|rgh)\b", text):
        return "roughness"
    if re.search(r"\b(ambient occlusion|occlusion|ao)\b", text):
        return "ambient-occlusion"
    if re.search(r"\b(metallic|metalness|metal)\b", text):
        return "metallic"
    if re.search(r"\b(height|bump|displacement|disp)\b", text):
        return "height"
    if re.search(r"\b(alpha|opacity|mask)\b", text):
        return "alpha"
    if re.search(r"\b(emission|emissive|emit)\b", text):
        return "emission"
    if re.search(r"\b(base color|basecolor|albedo|diffuse|diff|color|col)\b", text):
        return "base-color"
    return ""

def texture_item(image, material_name="", node_name="", node_label="", kind="", role_label="", socket_name="", sort_order=900, material_index=0):
    path = abs_path(getattr(image, "filepath", "")) if image else ""
    width, height = image_dimensions(image) if image else (0, 0)
    inferred_kind = kind or infer_kind(node_name, node_label, getattr(image, "name", ""), path)
    label = role_label or ROLE_LABELS.get(inferred_kind, "Texture")
    file_name = os.path.basename(path) or getattr(image, "name", "") or node_label or node_name or "Image Slot"
    return {
        "name": getattr(image, "name", "") if image else node_label or node_name or "Image Slot",
        "path": path,
        "file": file_name,
        "exists": bool(path and os.path.exists(path)),
        "material": material_name,
        "node": node_name,
        "nodeLabel": node_label,
        "socket": socket_name,
        "kind": inferred_kind,
        "role": label,
        "roleLabel": label,
        "sortOrder": sort_order,
        "materialIndex": material_index,
        "width": width,
        "height": height,
    }

def linked_image_nodes_from_socket(socket, visited=None):
    nodes = []
    for link in getattr(socket, "links", []):
        nodes.extend(linked_image_nodes_from_node(getattr(link, "from_node", None), visited))
    return nodes

def linked_image_nodes_from_node(node, visited=None):
    if not node:
        return []
    if visited is None:
        visited = set()
    node_key = id(node)
    if node_key in visited:
        return []
    visited.add(node_key)
    if getattr(node, "type", "") == "TEX_IMAGE":
        return [node]

    inputs = list(getattr(node, "inputs", []))
    preferred = []
    node_type = getattr(node, "type", "")
    if node_type == "NORMAL_MAP":
        preferred = ["Color"]
    elif node_type == "BUMP":
        preferred = ["Height", "Normal"]

    ordered_inputs = []
    for name in preferred:
        socket = getattr(getattr(node, "inputs", None), "get", lambda _name: None)(name)
        if socket and socket not in ordered_inputs:
            ordered_inputs.append(socket)
    for socket in inputs:
        if socket not in ordered_inputs:
            ordered_inputs.append(socket)

    nodes = []
    for socket in ordered_inputs:
        if getattr(socket, "is_linked", False):
            nodes.extend(linked_image_nodes_from_socket(socket, visited))
    return nodes

def principled_nodes(mat):
    if not getattr(mat, "node_tree", None):
        return []
    nodes = [node for node in mat.node_tree.nodes if getattr(node, "type", "") == "BSDF_PRINCIPLED"]
    return sorted(nodes, key=lambda node: (getattr(node.location, "x", 0), -getattr(node.location, "y", 0), node.name))

def texture_nodes(mat):
    if not getattr(mat, "node_tree", None):
        return []
    return [node for node in mat.node_tree.nodes if getattr(node, "type", "") == "TEX_IMAGE"]

objects = []
for obj in bpy.data.objects:
    textures = []
    seen = set()
    materials = []
    for material_index, slot in enumerate(getattr(obj, "material_slots", [])):
        mat = getattr(slot, "material", None)
        if not mat:
            continue
        materials.append(mat.name)
        if getattr(mat, "use_nodes", False) and mat.node_tree:
            def add_texture_node(node, kind="", role_label="", socket_name="", sort_order=900):
                item = texture_item(
                    getattr(node, "image", None),
                    mat.name,
                    getattr(node, "name", ""),
                    getattr(node, "label", ""),
                    kind,
                    role_label,
                    socket_name,
                    material_index * 10000 + sort_order,
                    material_index,
                )
                key = (item["path"], item["material"], item["node"])
                if key not in seen:
                    seen.add(key)
                    textures.append(item)

            for bsdf_index, bsdf in enumerate(principled_nodes(mat)):
                for spec in ROLE_SPECS:
                    for input_name in spec["inputs"]:
                        socket = getattr(bsdf.inputs, "get", lambda _name: None)(input_name)
                        if not socket:
                            continue
                        for node_index, node in enumerate(linked_image_nodes_from_socket(socket, set())):
                            add_texture_node(
                                node,
                                spec["kind"],
                                spec["label"],
                                input_name,
                                spec["order"] * 100 + bsdf_index * 10 + node_index,
                            )

            for node_index, node in enumerate(texture_nodes(mat)):
                kind = infer_kind(
                    getattr(node, "name", ""),
                    getattr(node, "label", ""),
                    getattr(getattr(node, "image", None), "name", ""),
                    abs_path(getattr(getattr(node, "image", None), "filepath", "")),
                )
                item = texture_item(
                    getattr(node, "image", None),
                    mat.name,
                    getattr(node, "name", ""),
                    getattr(node, "label", ""),
                    kind,
                    ROLE_LABELS.get(kind, "Texture"),
                    "",
                    material_index * 10000 + 8000 + ROLE_ORDERS.get(kind, 90) * 100 + node_index,
                    material_index,
                )
                key = (item["path"], item["material"], item["node"])
                if key not in seen:
                    seen.add(key)
                    textures.append(item)
    textures.sort(key=lambda item: (item.get("sortOrder", 999999), item.get("file", ""), item.get("node", "")))
    objects.append({
        "name": obj.name,
        "type": obj.type,
        "materials": materials,
        "textures": textures,
    })

print("__CODEX_JSON_START__" + json.dumps({"objects": objects}, ensure_ascii=False) + "__CODEX_JSON_END__")
'''
    payload = run_blender_json(project_path, script)
    payload["project"] = str(project_path)
    return payload


def ensure_blender_replacement_texture_dir():
    BLENDER_REPLACEMENT_TEXTURE_DIR.mkdir(parents=True, exist_ok=True)


def ensure_blender_texture_package_dir(root=BLENDER_TEXTURE_PACKAGE_DIR):
    root.mkdir(parents=True, exist_ok=True)


def read_png_dimensions(data):
    if len(data) >= 24 and data.startswith(b"\x89PNG\r\n\x1a\n") and data[12:16] == b"IHDR":
        width, height = struct.unpack(">II", data[16:24])
        return width, height
    return None


def read_bmp_dimensions(data):
    if len(data) >= 26 and data[:2] == b"BM":
        width = struct.unpack_from("<i", data, 18)[0]
        height = struct.unpack_from("<i", data, 22)[0]
        if width and height:
            return abs(width), abs(height)
    return None


def read_jpeg_dimensions(data):
    if len(data) < 4 or not data.startswith(b"\xff\xd8"):
        return None
    index = 2
    sof_markers = set(range(0xC0, 0xC4)) | set(range(0xC5, 0xC8)) | set(range(0xC9, 0xCC)) | set(range(0xCD, 0xD0))
    while index + 3 < len(data):
        if data[index] != 0xFF:
            index += 1
            continue
        while index < len(data) and data[index] == 0xFF:
            index += 1
        if index >= len(data):
            return None
        marker = data[index]
        index += 1
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
            continue
        if index + 2 > len(data):
            return None
        segment_length = struct.unpack(">H", data[index:index + 2])[0]
        if segment_length < 2 or index + segment_length > len(data):
            return None
        if marker in sof_markers and segment_length >= 7:
            height, width = struct.unpack(">HH", data[index + 3:index + 7])
            return width, height
        index += segment_length
    return None


def read_webp_dimensions(data):
    if len(data) < 30 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return None
    chunk = data[12:16]
    if chunk == b"VP8X" and len(data) >= 30:
        width = 1 + int.from_bytes(data[24:27], "little")
        height = 1 + int.from_bytes(data[27:30], "little")
        return width, height
    if chunk == b"VP8L" and len(data) >= 25 and data[20] == 0x2F:
        bits = int.from_bytes(data[21:25], "little")
        width = (bits & 0x3FFF) + 1
        height = ((bits >> 14) & 0x3FFF) + 1
        return width, height
    if chunk == b"VP8 " and len(data) >= 30 and data[23:26] == b"\x9d\x01\x2a":
        width = struct.unpack_from("<H", data, 26)[0] & 0x3FFF
        height = struct.unpack_from("<H", data, 28)[0] & 0x3FFF
        return width, height
    return None


def texture_dimensions_from_bytes(data, suffix):
    suffix = suffix.lower()
    readers = {
        ".png": read_png_dimensions,
        ".jpg": read_jpeg_dimensions,
        ".jpeg": read_jpeg_dimensions,
        ".bmp": read_bmp_dimensions,
        ".webp": read_webp_dimensions,
    }
    reader = readers.get(suffix)
    if not reader:
        return None
    try:
        dimensions = reader(data)
    except (OSError, struct.error, ValueError):
        return None
    if not dimensions:
        return None
    width, height = dimensions
    if width <= 0 or height <= 0:
        return None
    return {"width": int(width), "height": int(height)}


def validated_texture_archive_members(archive):
    members = archive.infolist()
    if len(members) > MAX_TEXTURE_ARCHIVE_MEMBERS:
        raise ValueError(
            f"texture archive contains too many members (maximum {MAX_TEXTURE_ARCHIVE_MEMBERS})"
        )

    selected = []
    total_size = 0
    for info in members:
        if info.is_dir():
            continue
        member_name = Path(info.filename.replace("\\", "/")).name
        if Path(member_name).suffix.lower() not in MATERIAL_TEXTURE_EXTENSIONS:
            continue
        file_size = int(info.file_size)
        compressed_size = int(info.compress_size)
        if file_size < 0 or compressed_size < 0:
            raise ValueError("texture archive contains an invalid member size")
        if file_size > MAX_TEXTURE_ARCHIVE_FILE_BYTES:
            raise ValueError(
                f"texture archive member is too large (maximum {MAX_TEXTURE_ARCHIVE_FILE_BYTES} bytes)"
            )
        total_size += file_size
        if total_size > MAX_TEXTURE_ARCHIVE_TOTAL_BYTES:
            raise ValueError(
                f"texture archive expands beyond {MAX_TEXTURE_ARCHIVE_TOTAL_BYTES} bytes"
            )
        if file_size and (
            compressed_size == 0
            or file_size > compressed_size * MAX_TEXTURE_ARCHIVE_COMPRESSION_RATIO
        ):
            raise ValueError(
                "texture archive member exceeds the allowed compression ratio"
            )
        selected.append((info, member_name))
    return selected


def save_blender_replacement_texture(filename, data, source_package=""):
    target = unique_file_path(BLENDER_REPLACEMENT_TEXTURE_DIR, filename)
    if callable(getattr(data, "read", None)):
        with target.open("wb") as destination:
            while True:
                chunk = data.read(MULTIPART_READ_CHUNK_BYTES)
                if not chunk:
                    break
                destination.write(chunk)
    else:
        write_uploaded_data(target, data)
    record = {
        "name": target.name,
        "path": str(target),
        "size": target.stat().st_size,
    }
    if source_package:
        record["sourcePackage"] = source_package
    dimensions = texture_file_dimensions(target)
    if dimensions:
        record.update(dimensions)
    return record


def upload_blender_replacement_texture(files):
    ensure_blender_replacement_texture_dir()
    saved = []
    for item in files:
        filename = Path(str(item.get("filename", "")).replace("\\", "/")).name
        suffix = Path(filename).suffix.lower()
        data = item.get("data", b"")
        if not filename or not data:
            continue
        if suffix in MATERIAL_TEXTURE_EXTENSIONS:
            saved.append(save_blender_replacement_texture(filename, data))
            continue
        if suffix in MATERIAL_PACKAGE_EXTENSIONS:
            try:
                with open_uploaded_data(data) as package, zipfile.ZipFile(package) as archive:
                    for info, member_name in validated_texture_archive_members(archive):
                        with archive.open(info) as source:
                            saved.append(save_blender_replacement_texture(member_name, source, filename))
            except zipfile.BadZipFile as error:
                raise ValueError(f"{filename} is not a valid zip file") from error
    if not saved:
        raise ValueError("no texture files were uploaded")
    return {"ok": True, "files": saved, "directory": str(BLENDER_REPLACEMENT_TEXTURE_DIR)}


def texture_file_dimensions(path):
    try:
        with path.open("rb") as source:
            return texture_dimensions_from_bytes(source.read(4 * 1024 * 1024), path.suffix)
    except OSError:
        return None


def file_sha256(path):
    try:
        digest = hashlib.sha256()
        with path.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()
    except OSError:
        return ""


def texture_file_record(value):
    if not value:
        return {"path": "", "exists": False}
    try:
        path = Path(value).expanduser().resolve()
    except OSError:
        return {"path": str(value), "exists": False}
    if not path.exists() or not path.is_file():
        return {"path": str(path), "exists": False}
    return {
        "path": str(path),
        "name": path.name,
        "exists": True,
        "dimensions": texture_file_dimensions(path),
        "sha256": file_sha256(path),
    }


def texture_comparison_record(old_texture, new_texture):
    old_record = texture_file_record(old_texture)
    new_record = texture_file_record(new_texture)
    old_dimensions = old_record.get("dimensions")
    new_dimensions = new_record.get("dimensions")
    old_hash = old_record.get("sha256", "")
    new_hash = new_record.get("sha256", "")
    return {
        "old": old_record,
        "new": new_record,
        "sameDimensions": bool(old_dimensions and new_dimensions and old_dimensions == new_dimensions),
        "sameContent": bool(old_hash and new_hash and old_hash == new_hash),
    }


def blender_texture_package_name(object_name, material_name, config):
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    object_slug = compact_object_slug(object_name)
    material_slug = compact_slug_part(material_name, "material", max_length=24)
    return f"{stamp}-{object_slug}-{material_slug}-{config['suffix']}"


def blender_texture_package_root(project_path):
    project_texture_dir = project_path.parent / "textures"
    if project_texture_dir.exists() and project_texture_dir.is_dir():
        return project_texture_dir / BLENDER_PROJECT_TEXTURE_PACKAGE_DIRNAME, "project-textures"
    return BLENDER_TEXTURE_PACKAGE_DIR, "global"


def path_exists(value):
    if not value:
        return False
    try:
        return Path(value).expanduser().exists()
    except OSError:
        return False


def write_json_file(path, payload):
    with path.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)


def build_blender_texture_package_manifest(
    project_path,
    object_name,
    material_name,
    kind,
    config,
    old_texture,
    old_node,
    source_texture,
    copied_texture,
    package_dir,
    package_root,
    package_root_kind,
):
    comparison = texture_comparison_record(old_texture, copied_texture)
    return {
        "version": 3,
        "mode": "preview-package",
        "workflow": {
            "stage": "console-texture-intake",
            "consoleRole": "external workbench for reference gathering, browser/Photoshop handoff, old/new preview, comparison, and packaging into the Blender texture inbox",
            "blenderRole": "Blender plugin compares and applies texture changes inside the open Blender session",
            "unityRole": "Unity consumes the temp files exported by Blender and categorizes them into Builder assets",
        },
        "unityHandoff": {
            "blenderExportRoot": str(BLENDER_TO_UNITY_EXPORT_DIR),
            "unityTempFolder": str(UNITY_TEMP_BRIDGE_DIR),
            "rule": "Blender exports into the Unity temp bridge folder; Unity importer consumes that temp output and moves/categorizes it into Builder.",
        },
        "externalWorkbench": {
            "ownsBlenderMutation": False,
            "expectedTools": ["Photoshop", "Browser", "File Explorer"],
            "handoff": "The Blender plugin should read this package and decide how to apply it inside Blender.",
        },
        "pluginIntent": {
            "processor": "RandomRealm Blender plugin",
            "defaultScope": "selected-texture",
            "availableScopes": ["selected-texture", "selected-object", "all-matching-material", "all-matching-textures"],
            "recommendedAction": "compare-and-apply-in-blender",
        },
        "createdUtc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "project": str(project_path),
        "object": object_name,
        "material": material_name,
        "role": kind,
        "roleLabel": config["label"],
        "oldTexture": old_texture,
        "oldNode": old_node,
        "sourceTexture": str(source_texture),
        "packageRoot": str(package_root),
        "packageRootKind": package_root_kind,
        "newTexture": str(copied_texture),
        "newTextureRelative": copied_texture.relative_to(package_dir).as_posix(),
        "dimensions": comparison["new"].get("dimensions"),
        "comparison": comparison,
        "oldTextureExists": comparison["old"].get("exists", False),
        "notes": "Created by Codex Console for Blender plugin/node-render workflow. This package does not modify the Blender file.",
    }


def build_blender_texture_removal_manifest(
    project_path,
    object_name,
    material_name,
    kind,
    config,
    old_texture,
    old_node,
    package_dir,
    package_root,
    package_root_kind,
):
    old_record = texture_file_record(old_texture)
    return {
        "version": 2,
        "mode": "preview-package",
        "operation": "remove-texture",
        "workflow": {
            "stage": "console-texture-intake",
            "consoleRole": "external workbench for old/new preview, texture package assembly, and delete/add instructions",
            "blenderRole": "Blender plugin compares and applies texture changes inside the open Blender session",
            "unityRole": "Unity consumes the temp files exported by Blender and categorizes them into Builder assets",
        },
        "externalWorkbench": {
            "ownsBlenderMutation": False,
            "handoff": "The Blender plugin should remove this texture slot when Apply Latest Packages is run.",
        },
        "pluginIntent": {
            "processor": "RandomRealm Blender plugin",
            "defaultScope": "selected-texture",
            "availableScopes": ["selected-texture", "selected-object", "all-matching-material"],
            "recommendedAction": "remove-texture-in-blender",
        },
        "createdUtc": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "project": str(project_path),
        "object": object_name,
        "material": material_name,
        "role": kind,
        "roleLabel": config["label"],
        "oldTexture": old_texture,
        "oldNode": old_node,
        "removeTexture": True,
        "newTexture": "",
        "newTextureRelative": "",
        "sourceTexture": "",
        "packageRoot": str(package_root),
        "packageRootKind": package_root_kind,
        "comparison": {
            "old": old_record,
            "new": {"path": "", "exists": False},
            "sameDimensions": False,
            "sameContent": False,
        },
        "oldTextureExists": old_record.get("exists", False),
        "notes": "Created by Codex Console as a deletion instruction. This package does not modify the Blender file by itself.",
    }


def package_blender_texture(payload):
    project_path = blender_project_path(payload.get("project", ""))
    object_name = str(payload.get("object", "")).strip()
    if not object_name:
        raise ValueError("object is required")

    new_texture = blender_texture_path(payload.get("newTexture", ""))
    kind = normalize_blender_texture_kind(payload.get("kind", "base-color"))
    config = BLENDER_TEXTURE_KIND_CONFIG[kind]
    material_name = str(payload.get("material") or payload.get("oldMaterial") or "").strip()
    old_texture = str(payload.get("oldTexture", "")).strip()
    old_node = str(payload.get("oldNode", "")).strip()

    package_root, package_root_kind = blender_texture_package_root(project_path)
    ensure_blender_texture_package_dir(package_root)
    package_dir = unique_directory(
        package_root,
        blender_texture_package_name(object_name, material_name, config),
    )
    new_dir = package_dir / "new"
    new_dir.mkdir(parents=True, exist_ok=False)

    copied_texture = unique_file_path(new_dir, new_texture.name)
    shutil.copy2(new_texture, copied_texture)

    manifest = build_blender_texture_package_manifest(
        project_path,
        object_name,
        material_name,
        kind,
        config,
        old_texture,
        old_node,
        new_texture,
        copied_texture,
        package_dir,
        package_root,
        package_root_kind,
    )
    manifest_path = package_dir / "manifest.json"
    write_json_file(manifest_path, manifest)

    return {
        "ok": True,
        "package": str(package_dir),
        "manifest": str(manifest_path),
        "texture": str(copied_texture),
        "name": package_dir.name,
        "packageRoot": str(package_root),
        "packageRootKind": package_root_kind,
        "dimensions": manifest["dimensions"],
        "comparison": manifest["comparison"],
    }


def package_blender_texture_removal(payload):
    project_path = blender_project_path(payload.get("project", ""))
    object_name = str(payload.get("object", "")).strip()
    if not object_name:
        raise ValueError("object is required")

    kind = normalize_blender_texture_kind(payload.get("kind", "base-color"))
    config = BLENDER_TEXTURE_KIND_CONFIG[kind]
    material_name = str(payload.get("material") or payload.get("oldMaterial") or "").strip()
    old_texture = str(payload.get("oldTexture", "")).strip()
    old_node = str(payload.get("oldNode", "")).strip()
    if not material_name and not old_texture and not old_node:
        raise ValueError("texture identity is required")

    package_root, package_root_kind = blender_texture_package_root(project_path)
    ensure_blender_texture_package_dir(package_root)
    removal_config = dict(config)
    removal_config["suffix"] = f"remove-{config['suffix']}"
    package_dir = unique_directory(
        package_root,
        blender_texture_package_name(object_name, material_name, removal_config),
    )
    package_dir.mkdir(parents=True, exist_ok=False)

    manifest = build_blender_texture_removal_manifest(
        project_path,
        object_name,
        material_name,
        kind,
        config,
        old_texture,
        old_node,
        package_dir,
        package_root,
        package_root_kind,
    )
    manifest_path = package_dir / "manifest.json"
    write_json_file(manifest_path, manifest)

    return {
        "ok": True,
        "package": str(package_dir),
        "manifest": str(manifest_path),
        "name": package_dir.name,
        "packageRoot": str(package_root),
        "packageRootKind": package_root_kind,
        "operation": "remove-texture",
    }


def is_allowed_blender_texture_package_dir(package_dir):
    try:
        package_path = Path(package_dir).expanduser().resolve()
    except OSError:
        return False

    global_root = BLENDER_TEXTURE_PACKAGE_DIR.expanduser()
    if global_root.exists() and is_path_inside(package_path, global_root.resolve()):
        return True

    if package_path.parent.name != BLENDER_PROJECT_TEXTURE_PACKAGE_DIRNAME:
        return False
    if package_path.parent.parent.name.lower() != "textures":
        return False

    allowed_roots = [root.resolve() for root in BLENDER_PROJECT_ROOTS if root.exists()]
    return not allowed_roots or any(is_path_inside(package_path, root) for root in allowed_roots)


def blender_texture_package_status(payload):
    requested = payload.get("packages", [])
    if not isinstance(requested, list):
        raise ValueError("packages must be a list")

    records = []
    for item in requested[:80]:
        value = item.get("package") if isinstance(item, dict) else item
        try:
            package_dir = Path(str(value or "")).expanduser().resolve()
        except OSError as error:
            records.append({
                "package": str(value or ""),
                "exists": False,
                "applied": False,
                "error": str(error),
            })
            continue

        record = {
            "package": str(package_dir),
            "exists": package_dir.is_dir(),
            "manifest": str(package_dir / "manifest.json"),
            "marker": str(package_dir / BLENDER_TEXTURE_PACKAGE_APPLIED_FILENAME),
            "applied": False,
            "appliedAt": "",
        }
        if not is_allowed_blender_texture_package_dir(package_dir):
            record["error"] = "package path is outside the Blender texture package folders"
            records.append(record)
            continue

        marker_path = package_dir / BLENDER_TEXTURE_PACKAGE_APPLIED_FILENAME
        if marker_path.exists():
            try:
                marker = json.loads(marker_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                marker = {}
            record["applied"] = True
            record["appliedAt"] = str(marker.get("appliedUtc") or marker.get("appliedAt") or "")
            record["result"] = marker
        records.append(record)

    return {"ok": True, "packages": records}


def blender_texture_path(value):
    target = Path(str(value or "")).expanduser().resolve()
    if not target.exists() or not target.is_file() or target.suffix.lower() not in MATERIAL_TEXTURE_EXTENSIONS:
        raise ValueError("new texture file was not found")
    return target


def blender_texture_preview_path(value):
    target = Path(str(value or "")).expanduser().resolve()
    if not target.exists() or not target.is_file() or target.suffix.lower() not in MATERIAL_TEXTURE_EXTENSIONS:
        raise ValueError("texture file was not found")
    if target.suffix.lower() not in PREVIEWABLE_TEXTURE_EXTENSIONS:
        raise ValueError("texture preview is available for png, jpg, bmp, and webp")

    allowed_roots = [root.resolve() for root in BLENDER_PROJECT_ROOTS if root.exists()]
    for root in (BLENDER_REPLACEMENT_TEXTURE_DIR, BLENDER_TEXTURE_PACKAGE_DIR, BUILDER_TEXTURE_DIR, MATERIAL_SOURCE_DIR, CODEX_TEMP_DIR):
        if root.exists():
            allowed_roots.append(root.resolve())
    if allowed_roots and not any(is_path_inside(target, root) for root in allowed_roots):
        raise ValueError("texture path is outside the configured texture roots")
    return target


def open_blender_texture_file(value):
    texture_path = blender_texture_preview_path(value)
    photoshop = find_photoshop_executable()
    if photoshop:
        subprocess.Popen(
            [str(photoshop), str(texture_path)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            **hidden_subprocess_kwargs(),
        )
        return {"ok": True, "path": str(texture_path), "app": "Photoshop", "appPath": str(photoshop)}

    if sys.platform == "win32":
        os.startfile(str(texture_path))
        app = "default app"
    else:
        webbrowser.open(texture_path.as_uri())
        app = "default app"
    return {"ok": True, "path": str(texture_path), "app": app}


def start_native_file_drag(value):
    texture_path = blender_texture_preview_path(value)
    helper = ensure_native_file_drag_helper()
    subprocess.Popen(
        [str(helper), str(texture_path)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **hidden_subprocess_kwargs(),
    )
    return {"ok": True, "path": str(texture_path), "helper": str(helper)}


BLENDER_TEXTURE_KIND_CONFIG = {
    "base-color": {"label": "Base Color", "suffix": "basecolor", "color": (128, 128, 128, 255)},
    "normal": {"label": "Normal", "suffix": "normal", "color": (128, 128, 255, 255)},
    "roughness": {"label": "Roughness", "suffix": "roughness", "color": (180, 180, 180, 255)},
    "ambient-occlusion": {"label": "Ambient Occlusion", "suffix": "ao", "color": (255, 255, 255, 255)},
    "metallic": {"label": "Metallic", "suffix": "metallic", "color": (0, 0, 0, 255)},
    "height": {"label": "Height", "suffix": "height", "color": (128, 128, 128, 255)},
    "alpha": {"label": "Alpha", "suffix": "alpha", "color": (255, 255, 255, 255)},
    "emission": {"label": "Emission", "suffix": "emission", "color": (0, 0, 0, 255)},
}


def normalize_blender_texture_kind(value):
    key = str(value or "").strip().lower().replace("_", "-").replace(" ", "-")
    aliases = {
        "basecolor": "base-color",
        "base-colour": "base-color",
        "albedo": "base-color",
        "diffuse": "base-color",
        "ao": "ambient-occlusion",
        "occlusion": "ambient-occlusion",
        "ambient": "ambient-occlusion",
        "ambient-occlusion": "ambient-occlusion",
        "ambientocclusion": "ambient-occlusion",
        "metalness": "metallic",
        "opacity": "alpha",
        "transparent": "alpha",
        "bump": "height",
    }
    key = aliases.get(key, key)
    if key not in BLENDER_TEXTURE_KIND_CONFIG:
        key = "base-color"
    return key


def normalize_texture_size(value):
    raw = str(value or "2048").strip().lower().replace("px", "")
    size_map = {"1k": 1024, "2k": 2048, "4k": 4096}
    size = size_map.get(raw)
    if size is None:
        try:
            size = int(float(raw))
        except ValueError:
            size = 2048
    if size <= 1024:
        return 1024
    if size <= 2048:
        return 2048
    return 4096


def texture_size_label(size):
    labels = {1024: "1k", 2048: "2k", 4096: "4k"}
    return labels.get(int(size), str(size))


def compact_slug_part(value, fallback, max_length=28, drop_tokens=None):
    text = str(value or "")
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", text)
    text = text.replace("&", " and ")
    text = text.encode("ascii", "ignore").decode("ascii")
    tokens = [token for token in re.split(r"[^A-Za-z0-9]+", text.lower()) if token]
    drop_tokens = set(drop_tokens or [])
    filtered = [
        token for token in tokens
        if token not in drop_tokens and not re.fullmatch(r"image\d*", token)
    ]
    useful = filtered or tokens
    if not useful:
        return fallback
    compact = "-".join(useful)
    if len(compact) <= max_length:
        return compact

    selected = []
    length = 0
    for token in useful:
        add = len(token) + (1 if selected else 0)
        if length + add > max_length:
            break
        selected.append(token)
        length += add
    return "-".join(selected) or compact[:max_length].rstrip("-") or fallback


def compact_object_slug(value):
    text = str(value or "")
    match = re.match(r"(?i)^([a-z]+)[_\-\s]*(?:\d+x\d+(?:x\d+)?)?[._\-\s]*(\d+)$", text)
    if match:
        return f"{match.group(1).lower()}-{match.group(2)}"
    return compact_slug_part(value, "object", max_length=22)


def compact_empty_texture_filename(object_name, material_name, suffix, size):
    object_slug = compact_object_slug(object_name)
    material_slug = compact_slug_part(
        material_name,
        "material",
        max_length=30,
        drop_tokens={"builder", "mat", "material", "pbr", "texture", "final", "codex"},
    )
    size_slug = texture_size_label(size)
    stem = f"{object_slug}-{material_slug}-{suffix}-{size_slug}"
    if len(stem) > 72:
        digest = hashlib.sha1(f"{object_name}|{material_name}|{suffix}|{size}".encode("utf-8")).hexdigest()[:6]
        tail = f"{suffix}-{size_slug}-{digest}"
        budget = max(18, 72 - len(tail) - 1)
        subject = f"{object_slug}-{material_slug}"[:budget].rstrip("-")
        stem = f"{subject}-{tail}"
    return f"{stem}.png"


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def solid_rgba_png_bytes(width, height, color):
    pixel = bytes(color)
    row = b"\x00" + pixel * width
    raw = row * height
    return b"".join([
        b"\x89PNG\r\n\x1a\n",
        png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)),
        png_chunk(b"IDAT", zlib.compress(raw, 9)),
        png_chunk(b"IEND", b""),
    ])


def create_empty_blender_texture(payload):
    project_path = blender_project_path(payload.get("project", ""))
    object_name = str(payload.get("object", "")).strip()
    material_name = str(payload.get("material", "")).strip()
    if not object_name:
        raise ValueError("object is required")
    if not material_name:
        raise ValueError("material is required")

    kind = normalize_blender_texture_kind(payload.get("kind", "base-color"))
    config = BLENDER_TEXTURE_KIND_CONFIG[kind]
    size = normalize_texture_size(payload.get("size", "2048"))
    mutation_key = blender_mutation_key("create-empty-texture", project_path, object_name, material_name, kind, size)
    begin_blender_mutation(mutation_key)
    try:
        return create_empty_blender_texture_unlocked(project_path, object_name, material_name, kind, config, size)
    finally:
        end_blender_mutation(mutation_key)


def create_empty_blender_texture_unlocked(project_path, object_name, material_name, kind, config, size):
    texture_dir = project_path.parent / "textures"
    texture_dir.mkdir(parents=True, exist_ok=True)
    filename = compact_empty_texture_filename(object_name, material_name, config["suffix"], size)
    target = unique_file_path(texture_dir, filename)
    target.write_bytes(solid_rgba_png_bytes(size, size, config["color"]))
    stat = target.stat()
    return {
        "ok": True,
        "texture": {
            "name": target.name,
            "file": target.name,
            "path": str(target),
            "size": stat.st_size,
            "width": size,
            "height": size,
            "kind": kind,
            "material": material_name,
        },
        "directory": str(texture_dir),
    }


def stage_blank_blender_texture(payload):
    object_name = str(payload.get("object", "")).strip() or "object"
    material_name = str(payload.get("material", "")).strip() or "material"
    kind = normalize_blender_texture_kind(payload.get("kind", "base-color"))
    config = BLENDER_TEXTURE_KIND_CONFIG[kind]
    size = normalize_texture_size(payload.get("size", "2048"))
    ensure_blender_replacement_texture_dir()
    filename = compact_empty_texture_filename(object_name, material_name, config["suffix"], size)
    target = unique_file_path(BLENDER_REPLACEMENT_TEXTURE_DIR, filename)
    target.write_bytes(solid_rgba_png_bytes(size, size, config["color"]))
    stat = target.stat()
    record = {
        "name": target.name,
        "file": target.name,
        "path": str(target),
        "size": stat.st_size,
        "width": size,
        "height": size,
        "kind": kind,
        "material": material_name,
    }
    return {
        "ok": True,
        "texture": record,
        "files": [record],
        "directory": str(BLENDER_REPLACEMENT_TEXTURE_DIR),
    }


def add_blender_object_texture(payload):
    project_path = blender_project_path(payload.get("project", ""))
    object_name = str(payload.get("object", "")).strip()
    material_name = str(payload.get("material", "")).strip()
    kind = normalize_blender_texture_kind(payload.get("kind", "base-color"))
    new_texture = blender_texture_path(payload.get("newTexture", ""))
    if not object_name:
        raise ValueError("object is required")
    if not material_name:
        raise ValueError("material is required")

    mutation_key = blender_mutation_key("add-texture", project_path, object_name, material_name, kind)
    begin_blender_mutation(mutation_key)
    try:
        return add_blender_object_texture_unlocked(project_path, object_name, material_name, kind, new_texture)
    finally:
        end_blender_mutation(mutation_key)


def add_blender_object_texture_unlocked(project_path, object_name, material_name, kind, new_texture):
    backup = project_path.with_name(f"{project_path.stem}.codex-backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}{project_path.suffix}")
    shutil.copy2(project_path, backup)

    script = f'''
import bpy, json, os

object_name = {json.dumps(object_name)}
material_name = {json.dumps(material_name)}
kind = {json.dumps(kind)}
new_texture = {json.dumps(str(new_texture))}
project_path = {json.dumps(str(project_path))}

def socket(node, names):
    for name in names:
        item = node.inputs.get(name)
        if item:
            return item
    return None

def output_socket(node, names):
    for name in names:
        item = node.outputs.get(name)
        if item:
            return item
    return None

def unlink_target(links, target):
    for link in list(links):
        if link.to_socket == target:
            links.remove(link)

def connect_replace(links, source, target):
    if not source or not target:
        return False
    unlink_target(links, target)
    links.new(source, target)
    return True

def cleanup_orphan_helper_nodes():
    removed = []
    changed = True
    while changed:
        changed = False
        for node in list(nodes):
            if getattr(node, "type", "") not in {"NORMAL_MAP", "BUMP"}:
                continue
            has_output_links = any(getattr(output, "links", []) for output in getattr(node, "outputs", []))
            if has_output_links:
                continue
            removed.append(node.name)
            nodes.remove(node)
            changed = True
    return removed

def set_non_color(image):
    try:
        image.colorspace_settings.name = "Non-Color"
    except Exception:
        pass

def active_uv_name(obj):
    mesh = getattr(obj, "data", None)
    uv_layers = getattr(mesh, "uv_layers", None)
    if not uv_layers or len(uv_layers) == 0:
        return ""
    active = uv_layers.active or uv_layers[0]
    return getattr(active, "name", "") or ""

def find_or_create_uv_node(tex_node):
    uv_name = active_uv_name(obj)
    fallback = None
    for node in nodes:
        if getattr(node, "type", "") != "UVMAP":
            continue
        if uv_name and getattr(node, "uv_map", "") == uv_name:
            return node
        if fallback is None:
            fallback = node
    if fallback is not None:
        if uv_name and not getattr(fallback, "uv_map", ""):
            fallback.uv_map = uv_name
        return fallback
    uv_node = nodes.new("ShaderNodeUVMap")
    uv_node.name = "Codex UV Map"
    uv_node.label = "UV Map"
    if uv_name:
        uv_node.uv_map = uv_name
    uv_node.location = (tex_node.location.x - 260, tex_node.location.y)
    return uv_node

def ensure_texture_uv(tex_node):
    vector = socket(tex_node, ["Vector"])
    if not vector or vector.links:
        return False
    uv_node = find_or_create_uv_node(tex_node)
    output = output_socket(uv_node, ["UV"])
    if not output:
        return False
    links.new(output, vector)
    return True

obj = bpy.data.objects.get(object_name)
if obj is None:
    raise RuntimeError("object was not found: " + object_name)

mat = None
for slot in getattr(obj, "material_slots", []):
    candidate = getattr(slot, "material", None)
    if candidate and candidate.name == material_name:
        mat = candidate
        break
if mat is None:
    raise RuntimeError("material was not found: " + material_name)

mat.use_nodes = True
nodes = mat.node_tree.nodes
links = mat.node_tree.links
principled = next((node for node in nodes if getattr(node, "type", "") == "BSDF_PRINCIPLED"), None)
if principled is None:
    principled = nodes.new("ShaderNodeBsdfPrincipled")

def norm_path(value):
    return os.path.normcase(os.path.abspath(value)) if value else ""

def find_existing_texture_node():
    wanted_name = "Codex " + kind
    wanted_label = "Codex " + kind.replace("-", " ").title()
    wanted_path = norm_path(new_texture)
    for node in nodes:
        if getattr(node, "type", "") != "TEX_IMAGE":
            continue
        image = getattr(node, "image", None)
        current = bpy.path.abspath(getattr(image, "filepath", "") or "") if image else ""
        if node.name == wanted_name or getattr(node, "label", "") == wanted_label or (wanted_path and norm_path(current) == wanted_path):
            return node
    return None

image = bpy.data.images.load(new_texture, check_existing=True)
tex = find_existing_texture_node()
reused = tex is not None
if tex is None:
    tex = nodes.new("ShaderNodeTexImage")
tex.image = image
tex.name = "Codex " + kind
tex.label = "Codex " + kind.replace("-", " ").title()
if not reused:
    tex.location = (principled.location.x - 650, principled.location.y)
uv_linked = ensure_texture_uv(tex)
color_out = output_socket(tex, ["Color"])
alpha_out = output_socket(tex, ["Alpha"])

changed = []
if reused:
    try:
        image.reload()
    except Exception:
        pass
if kind == "base-color":
    connect_replace(links, color_out, socket(principled, ["Base Color"]))
elif kind == "roughness":
    set_non_color(image)
    connect_replace(links, color_out, socket(principled, ["Roughness"]))
elif kind == "ambient-occlusion":
    set_non_color(image)
elif kind == "metallic":
    set_non_color(image)
    connect_replace(links, color_out, socket(principled, ["Metallic"]))
elif kind == "alpha":
    connect_replace(links, alpha_out or color_out, socket(principled, ["Alpha"]))
    for attr, value in [("blend_method", "BLEND"), ("use_screen_refraction", True)]:
        try:
            setattr(mat, attr, value)
        except Exception:
            pass
elif kind == "emission":
    connect_replace(links, color_out, socket(principled, ["Emission Color", "Emission"]))
elif kind == "normal":
    set_non_color(image)
    normal_input = socket(principled, ["Normal"])
    unlink_target(links, normal_input)
    cleanup_orphan_helper_nodes()
    normal = nodes.new("ShaderNodeNormalMap")
    normal.location = (principled.location.x - 360, principled.location.y - 180)
    links.new(color_out, socket(normal, ["Color"]))
    connect_replace(links, output_socket(normal, ["Normal"]), normal_input)
elif kind == "height":
    set_non_color(image)
    normal_input = socket(principled, ["Normal"])
    old_normal = None
    old_normal_node = None
    if normal_input:
        for link in list(links):
            if link.to_socket == normal_input:
                old_normal = link.from_socket
                old_normal_node = link.from_node
                links.remove(link)
                break
    cleanup_orphan_helper_nodes()
    bump = nodes.new("ShaderNodeBump")
    bump.location = (principled.location.x - 360, principled.location.y - 260)
    links.new(color_out, socket(bump, ["Height"]))
    if old_normal and old_normal_node and getattr(old_normal_node, "type", "") != "BUMP" and socket(bump, ["Normal"]):
        links.new(old_normal, socket(bump, ["Normal"]))
    connect_replace(links, output_socket(bump, ["Normal"]), normal_input)
cleanup_removed = cleanup_orphan_helper_nodes()

changed.append({{"material": mat.name, "node": tex.name, "kind": kind, "new": new_texture, "reused": reused, "uvLinked": uv_linked, "cleanupRemoved": cleanup_removed}})

bpy.ops.wm.save_as_mainfile(filepath=project_path, check_existing=False)
print("__CODEX_JSON_START__" + json.dumps({{"ok": True, "changed": changed}}, ensure_ascii=False) + "__CODEX_JSON_END__")
'''
    result = run_blender_json(project_path, script, timeout=60)
    result["project"] = str(project_path)
    result["backup"] = str(backup)
    return result


def normalize_blender_texture_removal_payload(payload):
    project_path = blender_project_path(payload.get("project", ""))
    raw_removals = payload.get("removals")
    if not isinstance(raw_removals, list):
        raw_removals = [payload]
    removals = []
    for item in raw_removals:
        if not isinstance(item, dict):
            continue
        object_name = str(item.get("object", "")).strip()
        old_texture = str(item.get("oldTexture", "")).strip()
        old_material = str(item.get("oldMaterial", "")).strip()
        old_node = str(item.get("oldNode", "")).strip()
        if not object_name:
            continue
        if not old_material and not old_node and not old_texture:
            continue
        removals.append({
            "object": object_name,
            "oldTexture": old_texture,
            "oldMaterial": old_material,
            "oldNode": old_node,
        })
    if not removals:
        raise ValueError("texture node identity is required")
    return project_path, removals


def remove_blender_object_textures(payload):
    project_path, removals = normalize_blender_texture_removal_payload(payload)

    backup = project_path.with_name(f"{project_path.stem}.codex-backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}{project_path.suffix}")
    shutil.copy2(project_path, backup)

    script = f'''
import bpy, json, os

removals = {json.dumps(removals)}
project_path = {json.dumps(str(project_path))}

def norm_path(value):
    return os.path.normcase(os.path.abspath(value)) if value else ""

removed = []
missing = []
for removal in removals:
    object_name = (removal.get("object") or "").strip()
    old_texture = norm_path((removal.get("oldTexture") or "").strip())
    old_material = (removal.get("oldMaterial") or "").strip()
    old_node = (removal.get("oldNode") or "").strip()
    obj = bpy.data.objects.get(object_name)
    if obj is None:
        missing.append({{"object": object_name, "reason": "object not found"}})
        continue
    for slot in getattr(obj, "material_slots", []):
        mat = getattr(slot, "material", None)
        if not mat or not getattr(mat, "use_nodes", False) or not mat.node_tree:
            continue
        if old_material and mat.name != old_material:
            continue
        for node in list(mat.node_tree.nodes):
            if getattr(node, "type", "") != "TEX_IMAGE":
                continue
            if old_node and node.name != old_node:
                continue
            image = getattr(node, "image", None)
            current = bpy.path.abspath(getattr(image, "filepath", "") or "") if image else ""
            current_norm = norm_path(current)
            if old_texture and current_norm != old_texture:
                continue
            removed.append({{"object": object_name, "material": mat.name, "node": node.name, "old": current}})
            mat.node_tree.nodes.remove(node)

if not removed:
    raise RuntimeError("no matching image texture node was found on the selected object")

bpy.ops.wm.save_as_mainfile(filepath=project_path, check_existing=False)
print("__CODEX_JSON_START__" + json.dumps({{"ok": True, "removed": removed, "missing": missing}}, ensure_ascii=False) + "__CODEX_JSON_END__")
'''
    result = run_blender_json(project_path, script, timeout=60)
    result["project"] = str(project_path)
    result["backup"] = str(backup)
    return result


def remove_blender_object_texture(payload):
    return remove_blender_object_textures({
        "project": payload.get("project", ""),
        "removals": [payload],
    })


def delete_file_if_inside_roots(path, roots):
    if not path:
        return ""
    try:
        target = Path(path).resolve()
    except OSError:
        return ""
    if not target.exists() or not target.is_file():
        return ""
    resolved_roots = []
    for root in roots:
        try:
            resolved_roots.append(Path(root).resolve())
        except OSError:
            continue
    if resolved_roots and not any(is_path_inside(target, root) for root in resolved_roots):
        return ""
    target.unlink()
    return str(target)


def replace_blender_object_texture(payload):
    project_path = blender_project_path(payload.get("project", ""))
    object_name = str(payload.get("object", "")).strip()
    old_texture = str(payload.get("oldTexture", "")).strip()
    old_material = str(payload.get("oldMaterial", "")).strip()
    old_node = str(payload.get("oldNode", "")).strip()
    new_texture = blender_texture_path(payload.get("newTexture", ""))
    if not object_name:
        raise ValueError("object is required")
    if not old_texture and not old_material and not old_node:
        raise ValueError("old texture identity is required")

    backup = project_path.with_name(f"{project_path.stem}.codex-backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}{project_path.suffix}")
    shutil.copy2(project_path, backup)

    texture_backup = ""
    target_texture = new_texture
    relink_texture = ""
    same_path_replace = False
    try:
        old_texture_path = blender_texture_path(old_texture)
    except ValueError:
        old_texture_path = None
    if old_texture_path:
        same_path_replace = same_filesystem_path(old_texture_path, new_texture)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        texture_backup_path = old_texture_path.with_name(f"{old_texture_path.stem}.codex-backup-{stamp}{old_texture_path.suffix}")
        shutil.copy2(old_texture_path, texture_backup_path)
        if same_path_replace:
            relink_dir = BLENDER_REPLACEMENT_TEXTURE_DIR / "_same_path_relink"
            relink_dir.mkdir(parents=True, exist_ok=True)
            relink_path = unique_file_path(relink_dir, f"{old_texture_path.stem}-relink{old_texture_path.suffix}")
            shutil.copy2(old_texture_path, relink_path)
            relink_texture = str(relink_path)
        else:
            shutil.copy2(new_texture, old_texture_path)
        target_texture = old_texture_path
        texture_backup = str(texture_backup_path)

    script = f'''
import bpy, json, os

object_name = {json.dumps(object_name)}
old_texture_raw = {json.dumps(old_texture)}
old_texture = os.path.normcase(os.path.abspath(old_texture_raw)) if old_texture_raw else ""
old_material = {json.dumps(old_material)}
old_node = {json.dumps(old_node)}
new_texture = {json.dumps(str(target_texture))}
relink_texture = {json.dumps(relink_texture)}
same_path_replace = {repr(same_path_replace)}
project_path = {json.dumps(str(project_path))}

changed = []
obj = bpy.data.objects.get(object_name)
if obj is None:
    raise RuntimeError("object was not found: " + object_name)

def load_fresh_image(path, existing=None):
    image = existing if existing else bpy.data.images.load(path, check_existing=True)
    image.filepath = path
    try:
        image.reload()
    except Exception:
        pass
    return image

for slot in getattr(obj, "material_slots", []):
    mat = getattr(slot, "material", None)
    if not mat or not getattr(mat, "use_nodes", False) or not mat.node_tree:
        continue
    if old_material and mat.name != old_material:
        continue
    for node in mat.node_tree.nodes:
        if getattr(node, "type", "") != "TEX_IMAGE":
            continue
        if old_node and node.name != old_node:
            continue
        image = getattr(node, "image", None)
        current = bpy.path.abspath(getattr(image, "filepath", "") or "") if image else ""
        current_norm = os.path.normcase(os.path.abspath(current)) if current else ""
        image_name = getattr(image, "name", "") if image else ""
        if (old_texture and current_norm == old_texture) or (old_texture_raw and image_name == old_texture_raw) or (not old_texture and old_node):
            before = current
            original_image = image
            try:
                if relink_texture:
                    bounce_image = load_fresh_image(relink_texture)
                    node.image = bounce_image
                    node.image.filepath = relink_texture
                fresh_image = load_fresh_image(new_texture, original_image)
                node.image = fresh_image
                node.image.filepath = new_texture
            except Exception as exc:
                raise RuntimeError("could not reload replacement image: " + str(exc))
            try:
                mat.node_tree.update_tag()
            except Exception:
                pass
            changed.append({{"material": mat.name, "node": node.name, "old": before, "new": new_texture, "samePath": same_path_replace}})

if not changed:
    raise RuntimeError("no matching image texture was found on the selected object")

bpy.ops.wm.save_as_mainfile(filepath=project_path, check_existing=False)
print("__CODEX_JSON_START__" + json.dumps({{"ok": True, "changed": changed}}, ensure_ascii=False) + "__CODEX_JSON_END__")
'''
    result = run_blender_json(project_path, script, timeout=60)
    deleted_originals = []
    cleanup_errors = []
    for cleanup_path, roots in [
        (texture_backup, [project_path.parent]),
        (relink_texture, [BLENDER_REPLACEMENT_TEXTURE_DIR]),
    ]:
        try:
            deleted = delete_file_if_inside_roots(cleanup_path, roots)
            if deleted:
                deleted_originals.append(deleted)
        except OSError as error:
            cleanup_errors.append(f"{cleanup_path}: {error}")

    if old_texture_path and not same_path_replace and not same_filesystem_path(new_texture, old_texture_path):
        try:
            deleted = delete_file_if_inside_roots(new_texture, [BLENDER_REPLACEMENT_TEXTURE_DIR])
            if deleted:
                deleted_originals.append(deleted)
        except OSError as error:
            cleanup_errors.append(f"{new_texture}: {error}")

    result["project"] = str(project_path)
    result["backup"] = str(backup)
    result["textureBackup"] = texture_backup
    result["inPlaceTexture"] = str(target_texture) if texture_backup else ""
    result["samePathReplace"] = same_path_replace
    result["relinkTexture"] = relink_texture
    result["deletedOriginals"] = deleted_originals
    result["cleanupErrors"] = cleanup_errors
    return result


def unique_blender_object_names(payload):
    raw_items = payload.get("objects")
    if not isinstance(raw_items, list):
        raw_items = []
    raw_items.append(payload.get("object", ""))
    names = []
    seen = set()
    for item in raw_items:
        name = str(item or "").strip()
        if not name or name in seen:
            continue
        seen.add(name)
        names.append(name)
    if not names:
        raise ValueError("object is required")
    return names


def write_unity_bridge_request(project_path, export_results, source_object_label=""):
    export_results = [item for item in export_results if isinstance(item, dict)]
    if not export_results:
        raise ValueError("no Blender export packages were created")

    external_manifest_paths = []
    unity_temp_manifest_paths = []
    package_ids = []
    temp_folders = []
    for item in export_results:
        package_dir = ensure_child_path(BLENDER_TO_UNITY_EXPORT_DIR, item.get("packageDir", ""), "export package")
        manifest_path = ensure_child_path(package_dir, package_dir / "manifest.json", "manifest")
        if not manifest_path.exists():
            raise ValueError("Blender export did not create manifest.json")
        external_manifest_paths.append(str(manifest_path))
        package_ids.append(str(item.get("id") or package_dir.name))
        if item.get("unityTempFolder"):
            temp_dir = ensure_child_path(UNITY_TEMP_BRIDGE_DIR, item.get("unityTempFolder"), "Unity temp package")
            temp_manifest = temp_dir / "manifest.json"
            if not temp_manifest.exists():
                raise ValueError("Unity temp package did not include manifest.json")
            temp_folders.append(str(temp_dir))
            unity_temp_manifest_paths.append(str(temp_manifest))

    package_label = package_ids[0] if len(package_ids) == 1 else f"{len(package_ids)} objects"
    UNITY_BRIDGE_REQUEST_FILE.parent.mkdir(parents=True, exist_ok=True)
    manifest_paths = unity_temp_manifest_paths or external_manifest_paths
    source_folder = str(UNITY_TEMP_BRIDGE_DIR.resolve()) if unity_temp_manifest_paths else str(BLENDER_TO_UNITY_EXPORT_DIR.resolve())
    request = {
        "version": 1,
        "createdUtc": datetime.now(timezone.utc).isoformat(),
        "sourceFolder": source_folder,
        "sourceExportFolder": str(BLENDER_TO_UNITY_EXPORT_DIR.resolve()),
        "manifestPaths": manifest_paths,
        "externalManifestPaths": external_manifest_paths,
        "packageId": package_label,
        "packageIds": package_ids,
        "sourceBlend": str(project_path),
        "sourceObject": source_object_label or package_label,
        "tempFolder": temp_folders[0] if len(temp_folders) == 1 else str(UNITY_TEMP_BRIDGE_DIR.resolve()),
        "tempFolders": temp_folders,
        "selectAsset": f"Assets/Art/Generated/Builds/{package_ids[0]}/model.fbx",
    }
    temp_request = UNITY_BRIDGE_REQUEST_FILE.with_suffix(".tmp")
    temp_request.write_text(json.dumps(request, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temp_request, UNITY_BRIDGE_REQUEST_FILE)
    return request


def randomrealm_unity_bridge_status():
    status_file = RANDOMREALM_PROJECT_DIR / "Temp" / "CodexBlenderToUnity.status.json"
    status = {}
    if status_file.exists():
        try:
            status = json.loads(status_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            status = {}

    packages = []
    if UNITY_TEMP_BRIDGE_DIR.exists():
        for path in sorted(UNITY_TEMP_BRIDGE_DIR.iterdir(), key=lambda item: item.stat().st_mtime if item.exists() else 0, reverse=True):
            if not path.is_dir():
                continue
            manifest = path / "manifest.json"
            packages.append({
                "id": path.name,
                "path": str(path),
                "manifest": str(manifest) if manifest.exists() else "",
                "modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(),
            })
            if len(packages) >= 12:
                break

    request_pending = UNITY_BRIDGE_REQUEST_FILE.exists()
    state = "pending" if request_pending else str(status.get("state") or "ready")
    message = "Unity import request is waiting" if request_pending else str(status.get("message") or "Ready")
    return {
        "ok": True,
        "state": state,
        "message": message,
        "status": status,
        "requestPending": request_pending,
        "request": str(UNITY_BRIDGE_REQUEST_FILE),
        "tempFolder": str(UNITY_TEMP_BRIDGE_DIR),
        "packages": packages,
    }


def export_blender_to_unity(payload):
    project_path = blender_project_path(payload.get("project", ""))
    object_names = unique_blender_object_names(payload)
    if len(object_names) == 1:
        single_payload = dict(payload)
        single_payload["object"] = object_names[0]
        single_payload["objects"] = [object_names[0]]
        return export_blender_object_to_unity(single_payload)

    results = []
    for object_name in object_names:
        item_payload = dict(payload)
        item_payload["object"] = object_name
        item_payload["objects"] = [object_name]
        item_payload["deferUnityRequest"] = True
        results.append(export_blender_object_to_unity(item_payload))

    request = write_unity_bridge_request(project_path, results, ", ".join(object_names))
    return {
        "ok": True,
        "id": request["packageId"],
        "packageId": request["packageId"],
        "packageIds": request["packageIds"],
        "count": len(results),
        "results": results,
        "project": str(project_path),
        "exportRoot": str(BLENDER_TO_UNITY_EXPORT_DIR.resolve()),
        "unityTempFolder": str(UNITY_TEMP_BRIDGE_DIR.resolve()),
        "unityRequest": str(UNITY_BRIDGE_REQUEST_FILE),
    }


def export_blender_object_to_unity(payload):
    project_path = blender_project_path(payload.get("project", ""))
    object_name = str(payload.get("object", "")).strip()
    if not object_name:
        raise ValueError("object is required")

    export_root = BLENDER_TO_UNITY_EXPORT_DIR.resolve()
    temp_bridge_root = UNITY_TEMP_BRIDGE_DIR.resolve()
    export_root.mkdir(parents=True, exist_ok=True)
    temp_bridge_root.mkdir(parents=True, exist_ok=True)

    script = r'''
import bpy
import json
import os
import re
import shutil
from datetime import datetime, timezone

project_path = __PROJECT_PATH__
object_name = __OBJECT_NAME__
export_root = __EXPORT_ROOT__
fail_on_problems = __FAIL_ON_PROBLEMS__

def safe_id(value, fallback="Object"):
    text = re.sub(r"[^A-Za-z0-9_]+", "_", str(value or "")).strip("_")
    if not text:
        text = fallback
    if text[0].isdigit():
        text = fallback + "_" + text
    return text[:90]

def display_name(value):
    text = re.sub(r"[_\.]+", " ", str(value or "")).strip()
    return text or "Blender Object"

def infer_type(name):
    key = str(name or "").lower().replace("-", "_")
    compact = key.replace("_", "")
    if compact.startswith("innerwall"):
        return "InnerWall"
    if key.startswith("wall"):
        return "Wall"
    if key.startswith("floor"):
        return "Floor"
    if key.startswith("stair"):
        return "Stair"
    if key.startswith("ramp"):
        return "Ramp"
    if key.startswith("cube"):
        return "Cube"
    return "Prop"

def inside(path, root):
    return os.path.commonpath([os.path.abspath(path), os.path.abspath(root)]) == os.path.abspath(root)

def image_path(image):
    if not image:
        return ""
    raw = getattr(image, "filepath", "") or ""
    if not raw:
        return ""
    try:
        return os.path.abspath(bpy.path.abspath(raw))
    except Exception:
        return os.path.abspath(raw)

def socket_by_name(node, names):
    if not node:
        return None
    for name in names:
        item = node.inputs.get(name)
        if item:
            return item
    return None

def find_principled(mat):
    if not mat or not getattr(mat, "use_nodes", False) or not mat.node_tree:
        return None
    for node in mat.node_tree.nodes:
        if getattr(node, "type", "") == "BSDF_PRINCIPLED":
            return node
    return None

def image_from_socket(socket, visited=None):
    if socket is None:
        return None
    visited = visited or set()
    for link in getattr(socket, "links", []):
        node = getattr(link, "from_node", None)
        if node is None or node.name in visited:
            continue
        visited.add(node.name)
        if getattr(node, "type", "") == "TEX_IMAGE":
            return getattr(node, "image", None)
        for input_socket in getattr(node, "inputs", []):
            image = image_from_socket(input_socket, visited)
            if image:
                return image
    return None

def infer_texture_role(*values):
    text = " ".join(str(value or "") for value in values).lower()
    compact = re.sub(r"[^a-z0-9]+", "", text)
    if "normal" in compact or compact.endswith("nrm"):
        return "normal"
    if "rough" in compact:
        return "roughness"
    if "occlusion" in compact or "ambientocclusion" in compact or re.search(r"(^|[^a-z])ao([^a-z]|$)", text):
        return "occlusion"
    if "metallicsmoothness" in compact or "metallic" in compact or "metalness" in compact:
        return "metallicSmoothness"
    if "basecolor" in compact or "basecolour" in compact or "albedo" in compact or "diffuse" in compact or "color" in compact or "colour" in compact:
        return "baseColor"
    return ""

def texture_nodes(mat):
    if not mat or not getattr(mat, "use_nodes", False) or not mat.node_tree:
        return []
    return [node for node in mat.node_tree.nodes if getattr(node, "type", "") == "TEX_IMAGE"]

def material_role_images(mat):
    roles = {}
    principled = find_principled(mat)
    if principled:
        for role, names in [
            ("baseColor", ["Base Color"]),
            ("roughness", ["Roughness"]),
            ("metallicSmoothness", ["Metallic"]),
            ("normal", ["Normal"]),
            ("occlusion", ["Ambient Occlusion", "Occlusion"]),
        ]:
            image = image_from_socket(socket_by_name(principled, names))
            if image:
                roles[role] = image

    for node in texture_nodes(mat):
        image = getattr(node, "image", None)
        path = image_path(image)
        role = infer_texture_role(getattr(node, "name", ""), getattr(node, "label", ""), getattr(image, "name", ""), path)
        if role and role not in roles:
            roles[role] = image
    return roles

def copy_texture(source_path, package_dir, material_name, role, used_names):
    source_path = os.path.abspath(source_path)
    textures_dir = os.path.join(package_dir, "textures")
    os.makedirs(textures_dir, exist_ok=True)
    base = safe_id(material_name, "Material") + "_" + safe_id(role, "Map") + "_" + os.path.basename(source_path)
    stem, ext = os.path.splitext(base)
    candidate = base
    index = 2
    while candidate.lower() in used_names:
        candidate = f"{stem}_{index}{ext}"
        index += 1
    used_names.add(candidate.lower())
    target = os.path.join(textures_dir, candidate)
    shutil.copy2(source_path, target)
    return "textures/" + candidate

def collect_meshes(root):
    meshes = []
    if getattr(root, "type", "") == "MESH":
        meshes.append(root)
    for child in getattr(root, "children_recursive", []):
        if getattr(child, "type", "") == "MESH":
            meshes.append(child)
    return meshes

root = bpy.data.objects.get(object_name)
errors = []
warnings = []
if root is None:
    errors.append("Object not found: " + object_name)
    meshes = []
else:
    meshes = collect_meshes(root)
    if not meshes:
        errors.append(object_name + " has no mesh to export.")

if meshes:
    checked = set()
    for obj in meshes:
        for slot in getattr(obj, "material_slots", []):
            mat = getattr(slot, "material", None)
            if not mat or mat.name in checked:
                continue
            checked.add(mat.name)
            for node in texture_nodes(mat):
                image = getattr(node, "image", None)
                path = image_path(image)
                if path and not os.path.exists(path):
                    errors.append(f"{mat.name}/{node.name}: missing texture file {path}")
                elif not path and getattr(image, "packed_file", None):
                    warnings.append(f"{mat.name}/{node.name}: packed image was not copied to Unity.")

if errors and fail_on_problems:
    print("__CODEX_JSON_START__" + json.dumps({"ok": False, "errors": errors, "warnings": warnings}, ensure_ascii=False) + "__CODEX_JSON_END__")
    raise SystemExit(0)

package_id = safe_id(object_name)
package_dir = os.path.abspath(os.path.join(export_root, package_id))
if not inside(package_dir, export_root):
    errors.append("Export package path escaped the export root.")
    print("__CODEX_JSON_START__" + json.dumps({"ok": False, "errors": errors, "warnings": warnings}, ensure_ascii=False) + "__CODEX_JSON_END__")
    raise SystemExit(0)

if os.path.isdir(package_dir):
    shutil.rmtree(package_dir)
os.makedirs(package_dir, exist_ok=True)

used_texture_names = set()
material_maps = []
seen_materials = set()
for obj in meshes:
    for slot in getattr(obj, "material_slots", []):
        mat = getattr(slot, "material", None)
        if not mat or mat.name in seen_materials:
            continue
        seen_materials.add(mat.name)
        role_images = material_role_images(mat)
        entry = {"material": mat.name}
        for role, image in role_images.items():
            path = image_path(image)
            if not path or not os.path.exists(path):
                continue
            entry[role] = copy_texture(path, package_dir, mat.name, role, used_texture_names)
        if len(entry) > 1:
            material_maps.append(entry)

if not material_maps:
    warnings.append(package_id + ": no usable image texture maps were found.")

model_path = os.path.join(package_dir, "model.fbx")
bpy.ops.object.select_all(action="DESELECT")
for obj in meshes:
    obj.select_set(True)
bpy.context.view_layer.objects.active = meshes[0] if meshes else root
bpy.context.view_layer.update()
bpy.ops.export_scene.fbx(
    filepath=model_path,
    use_selection=True,
    object_types={"MESH"},
    use_mesh_modifiers=True,
    add_leaf_bones=False,
    bake_anim=False,
    path_mode="AUTO",
    apply_unit_scale=True,
    axis_forward="-Z",
    axis_up="Y",
)

manifest = {
    "schemaVersion": 1,
    "profile": "CodexBridge",
    "id": package_id,
    "displayName": display_name(object_name),
    "type": infer_type(object_name),
    "sourceBlend": project_path,
    "sourceObject": object_name,
    "exportedAtUtc": datetime.now(timezone.utc).isoformat(),
    "modelFile": "model.fbx",
    "iconFile": "icon.png",
    "unityModelScale": 1.0,
    "warnings": warnings,
    "materialMaps": material_maps,
}
manifest_path = os.path.join(package_dir, "manifest.json")
with open(manifest_path, "w", encoding="utf-8") as handle:
    json.dump(manifest, handle, ensure_ascii=False, indent=2)

print("__CODEX_JSON_START__" + json.dumps({
    "ok": True,
    "id": package_id,
    "type": manifest["type"],
    "packageDir": package_dir,
    "manifestPath": manifest_path,
    "modelPath": model_path,
    "textureCount": sum(max(0, len(item) - 1) for item in material_maps),
    "materialCount": len(material_maps),
    "warnings": warnings,
}, ensure_ascii=False) + "__CODEX_JSON_END__")
'''
    script = script.replace("__PROJECT_PATH__", json.dumps(str(project_path)))
    script = script.replace("__OBJECT_NAME__", json.dumps(object_name))
    script = script.replace("__EXPORT_ROOT__", json.dumps(str(export_root)))
    script = script.replace("__FAIL_ON_PROBLEMS__", "True" if payload.get("failOnProblems", True) else "False")

    result = run_blender_json(project_path, script, timeout=180)
    if not result.get("ok"):
        problems = result.get("errors") if isinstance(result.get("errors"), list) else []
        raise ValueError("; ".join(problems[:4]) or "Blender export preflight failed")

    package_dir = ensure_child_path(export_root, result.get("packageDir", ""), "export package")
    manifest_path = ensure_child_path(package_dir, package_dir / "manifest.json", "manifest")
    if not manifest_path.exists():
        raise ValueError("Blender export did not create manifest.json")

    icon_path = package_dir / "icon.png"
    if not icon_path.exists():
        icon_path.write_bytes(solid_rgba_png_bytes(128, 128, (84, 150, 220, 255)))

    mirror_dir = ensure_child_path(temp_bridge_root, temp_bridge_root / package_dir.name, "Unity temp package")
    if mirror_dir.exists():
        shutil.rmtree(mirror_dir)
    shutil.copytree(package_dir, mirror_dir)

    result.update({
        "project": str(project_path),
        "exportRoot": str(export_root),
        "unityTempFolder": str(mirror_dir),
        "unityRequest": "",
    })
    if not payload.get("deferUnityRequest"):
        request = write_unity_bridge_request(project_path, [result], object_name)
        result["packageId"] = request["packageId"]
        result["unityRequest"] = str(UNITY_BRIDGE_REQUEST_FILE)
    return result


def ensure_music_dir():
    MUSIC_DIR.mkdir(exist_ok=True)


def ensure_youtube_cookie_dir():
    YOUTUBE_COOKIE_DIR.mkdir(parents=True, exist_ok=True)


def blender_mutation_key(*parts):
    return "\u001f".join(str(part or "") for part in parts)


def begin_blender_mutation(key):
    now = time.time()
    with BLENDER_MUTATION_LOCK:
        stale = [item for item, timestamp in BLENDER_MUTATION_KEYS.items() if now - timestamp > BLENDER_MUTATION_TTL_SECONDS]
        for item in stale:
            BLENDER_MUTATION_KEYS.pop(item, None)
        if key in BLENDER_MUTATION_KEYS:
            raise ValueError("same Blender operation is already running")
        BLENDER_MUTATION_KEYS[key] = now


def end_blender_mutation(key):
    with BLENDER_MUTATION_LOCK:
        BLENDER_MUTATION_KEYS.pop(key, None)


def ensure_music_library_dir():
    ensure_music_dir()
    MUSIC_LIBRARY_DIR.mkdir(parents=True, exist_ok=True)
    MUSIC_LIBRARY_FILE.parent.mkdir(parents=True, exist_ok=True)
    ensure_youtube_cookie_dir()


def music_path_from_relative(relative_path):
    ensure_music_dir()
    clean = str(relative_path or "").replace("\\", "/").lstrip("/")
    if not clean:
        raise ValueError("music path is required")
    candidate = (MUSIC_DIR / clean).resolve()
    if not is_path_inside(candidate, MUSIC_DIR):
        raise ValueError("music path is outside the music folder")
    if not candidate.exists() or candidate.suffix.lower() not in MUSIC_EXTENSIONS:
        raise ValueError("music file was not found")
    return candidate


def music_relative_path(path):
    return Path(path).resolve().relative_to(MUSIC_DIR.resolve()).as_posix()


def normalize_lyrics_language(value):
    language = str(value or "").strip().lower().replace("_", "-")
    aliases = {
        "fra": "fr",
        "fre": "fr",
        "french": "fr",
        "eng": "en",
        "english": "en",
        "cn": "zh",
        "zho": "zh",
        "chi": "zh",
        "chinese": "zh",
        "zh-cn": "zh",
        "zh-hans": "zh",
    }
    return aliases.get(language, language if language in LYRICS_LANGUAGE_ORDER else "")


def lyrics_file_language(path):
    try:
        with Path(path).open("r", encoding="utf-8") as handle:
            for _ in range(12):
                line = handle.readline()
                if not line:
                    break
                match = re.match(r"\s*\[(?:lang|language):([^\]]+)\]", line, flags=re.IGNORECASE)
                if match:
                    return normalize_lyrics_language(match.group(1))
    except OSError:
        return ""
    return ""


def lyrics_language_options_from_music_path(path):
    path = Path(path).resolve()
    if not is_path_inside(path, MUSIC_DIR):
        raise ValueError("music path is outside the music folder")

    options = {}
    for suffix in (".lrc", ".txt"):
        candidate = path.with_suffix(suffix)
        if candidate.exists() and candidate.is_file() and is_path_inside(candidate.resolve(), MUSIC_DIR):
            language = lyrics_file_language(candidate)
            if language:
                options[language] = candidate.resolve()
            break

    for language in LYRICS_LANGUAGE_ORDER:
        if language in options:
            continue
        for suffix in (".lrc", ".txt"):
            candidate = path.with_name(f"{path.stem}.{language}{suffix}")
            if candidate.exists() and candidate.is_file() and is_path_inside(candidate.resolve(), MUSIC_DIR):
                options[language] = candidate.resolve()
                break

    return [
        {
            "code": language,
            "label": LYRICS_LANGUAGE_LABELS[language],
            "path": options[language],
        }
        for language in LYRICS_LANGUAGE_ORDER
        if language in options
    ]


def lyrics_path_from_music_path(path, language=""):
    path = Path(path).resolve()
    if not is_path_inside(path, MUSIC_DIR):
        raise ValueError("music path is outside the music folder")

    requested_language = normalize_lyrics_language(language)
    if requested_language:
        for option in lyrics_language_options_from_music_path(path):
            if option["code"] == requested_language:
                return option["path"]
        return None

    for suffix in (".lrc", ".txt"):
        candidate = path.with_suffix(suffix)
        if candidate.exists() and candidate.is_file() and is_path_inside(candidate.resolve(), MUSIC_DIR):
            return candidate.resolve()

    options = lyrics_language_options_from_music_path(path)
    if options:
        return options[0]["path"]
    return None


def lyrics_path_from_music_relative(relative_path, language=""):
    music_path = music_path_from_relative(relative_path)
    lyrics_path = lyrics_path_from_music_path(music_path, language)
    if not lyrics_path:
        raise ValueError("lyrics file was not found")
    return lyrics_path


def safe_music_filename(filename):
    raw_name = Path(str(filename or "").replace("\\", "/")).name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in MUSIC_EXTENSIONS:
        raise ValueError("only mp3, wav, m4a, aac, flac, ogg, and opus files can be added")

    stem = Path(raw_name).stem.strip()
    stem = re.sub(r"[^\w .()\-]+", "-", stem, flags=re.UNICODE).strip(" .-_")
    if not stem:
        stem = "track"
    return f"{stem}{suffix}"


def unique_music_path(filename):
    ensure_music_dir()
    safe_name = safe_music_filename(filename)
    base = Path(safe_name).stem
    suffix = Path(safe_name).suffix
    candidate = (MUSIC_DIR / safe_name).resolve()
    index = 2

    while candidate.exists():
        candidate = (MUSIC_DIR / f"{base}-{index}{suffix}").resolve()
        index += 1

    if not is_path_inside(candidate, MUSIC_DIR):
        raise ValueError("music path is outside the music folder")
    return candidate


def safe_lyrics_filename(filename):
    raw_name = Path(str(filename or "").replace("\\", "/")).name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in LYRICS_EXTENSIONS:
        raise ValueError("only lrc and txt lyric files can be added")

    stem = Path(raw_name).stem.strip()
    stem = re.sub(r"[^\w .()\-]+", "-", stem, flags=re.UNICODE).strip(" .-_")
    if not stem:
        stem = "lyrics"
    return f"{stem}{suffix}"


def lyrics_upload_path(filename):
    ensure_music_dir()
    safe_name = safe_lyrics_filename(filename)
    candidate = (MUSIC_DIR / safe_name).resolve()
    if not is_path_inside(candidate, MUSIC_DIR):
        raise ValueError("lyrics path is outside the music folder")
    return candidate


def lyrics_file_record(music_path, lyrics_path, source="", downloaded=False):
    music_path = Path(music_path).resolve()
    lyrics_path = Path(lyrics_path).resolve()
    return {
        "name": lyrics_path.name,
        "path": music_relative_path(lyrics_path),
        "musicPath": music_relative_path(music_path),
        "type": lyrics_path.suffix.lower().lstrip("."),
        "source": source,
        "downloaded": bool(downloaded),
    }


def clean_lyrics_query_text(value):
    text = clean_music_stem(value)
    text = re.sub(r"(?i)\s*\[[^\]]*(?:official|video|audio|lyrics?|visualizer|soundtrack|ost)[^\]]*\]\s*", " ", text)
    text = re.sub(r"(?i)\s*\([^)]*(?:official|video|audio|lyrics?|visualizer|soundtrack|ost)[^)]*\)\s*", " ", text)
    text = re.sub(r"(?i)\b(?:official|video|audio|lyrics?|visualizer|soundtrack|ost|hd|hq)\b", " ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip(" -")


def split_music_artist_title(name):
    clean = clean_lyrics_query_text(name)
    parts = re.split(r"\s+-\s+", clean, maxsplit=1)
    if len(parts) == 2:
        artist = parts[0].strip()
        title = parts[1].strip()
        if artist.casefold() == "a8":
            artist = ""
        if title:
            return artist, title
    return "", clean


def compact_lyrics_match_text(value):
    normalized = unicodedata.normalize("NFKC", str(value or "")).casefold()
    return re.sub(r"[\W_]+", "", normalized, flags=re.UNICODE)


def lyrics_search_score(query_artist, query_title, item):
    if not isinstance(item, dict):
        return -1
    synced = str(item.get("syncedLyrics") or "").strip()
    plain = str(item.get("plainLyrics") or "").strip()
    if not synced and not plain:
        return -1

    score = 40 if synced else 10
    query_title_key = compact_lyrics_match_text(query_title)
    item_title_key = compact_lyrics_match_text(item.get("trackName"))
    if query_title_key:
        if not item_title_key:
            return -1
        if query_title_key == item_title_key:
            score += 40
        elif query_title_key in item_title_key or item_title_key in query_title_key:
            score += 20
        else:
            return -1

    query_artist_key = compact_lyrics_match_text(query_artist)
    item_artist_key = compact_lyrics_match_text(item.get("artistName"))
    if query_artist_key and item_artist_key:
        if query_artist_key == item_artist_key:
            score += 30
        elif query_artist_key in item_artist_key or item_artist_key in query_artist_key:
            score += 12
        else:
            score -= 30
    elif query_artist_key:
        score -= 10
    return score


def lrc_search_payload_for_music(path):
    name = display_music_name(path.stem)
    artist, title = split_music_artist_title(name)
    params = {"track_name": title or name}
    if artist:
        params["artist_name"] = artist
    return params, artist, title or name


def request_lrclib_json(url, params, timeout=6):
    query = urllib.parse.urlencode(params)
    request = urllib.request.Request(
        f"{url}?{query}",
        headers={
            "Accept": "application/json",
            "User-Agent": LYRICS_USER_AGENT,
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8", errors="replace"))


def request_lrclib_id_json(item_id, timeout=6):
    request = urllib.request.Request(
        LRCLIB_GET_BY_ID_URL.format(id=urllib.parse.quote(str(item_id))),
        headers={
            "Accept": "application/json",
            "User-Agent": LYRICS_USER_AGENT,
        },
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8", errors="replace"))


def lrclib_id_override_for_music(path):
    name = display_music_name(Path(path).stem)
    return LYRICS_LRCLIB_ID_OVERRIDES.get(name)


def lyrics_payload_from_lrclib_item(item, synced_only=False):
    if not isinstance(item, dict):
        return None
    synced = str(item.get("syncedLyrics") or "").strip()
    if synced:
        return synced, ".lrc", "LRCLIB"
    if synced_only:
        return None
    plain = str(item.get("plainLyrics") or "").strip()
    if plain:
        return plain, ".txt", "LRCLIB"
    return None


def query_lrclib_lyrics(path, synced_only=False):
    override_id = lrclib_id_override_for_music(path)
    if override_id:
        item = request_lrclib_id_json(override_id, timeout=15)
        result = lyrics_payload_from_lrclib_item(item, synced_only=synced_only)
        if result:
            return result

    params, artist, title = lrc_search_payload_for_music(path)
    try:
        exact = request_lrclib_json(LRCLIB_GET_URL, params, timeout=4)
        result = lyrics_payload_from_lrclib_item(exact, synced_only=synced_only)
        if result:
            return result
    except urllib.error.HTTPError as error:
        if error.code not in {400, 404}:
            raise
    except (OSError, TimeoutError):
        pass

    payload = request_lrclib_json(LRCLIB_SEARCH_URL, params, timeout=5)
    if not isinstance(payload, list):
        return None
    candidates = [
        (lyrics_search_score(artist, title, item), item)
        for item in payload
        if isinstance(item, dict)
    ]
    candidates = [item for item in candidates if item[0] >= 0]
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0], reverse=True)
    minimum_score = 70 if artist else 90
    if candidates[0][0] < minimum_score:
        return None
    best = candidates[0][1]
    return lyrics_payload_from_lrclib_item(best, synced_only=synced_only)


def query_lyrics_ovh(path):
    _, artist, title = lrc_search_payload_for_music(path)
    if not artist or not title:
        return None
    artist_part = urllib.parse.quote(artist.strip("/ "))
    title_part = urllib.parse.quote(title.strip("/ "))
    if not artist_part or not title_part:
        return None
    request = urllib.request.Request(
        f"{LYRICS_OVH_URL}/{artist_part}/{title_part}",
        headers={
            "Accept": "application/json",
            "User-Agent": LYRICS_USER_AGENT,
        },
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        payload = json.loads(response.read().decode("utf-8", errors="replace"))
    if not isinstance(payload, dict):
        return None
    lyrics = str(payload.get("lyrics") or "").strip()
    if not lyrics:
        return None
    return lyrics, ".txt", "lyrics.ovh"


def query_internet_lyrics(path, synced_only=False):
    if synced_only:
        try:
            return query_lrclib_lyrics(path, synced_only=True)
        except Exception:
            return None
    for finder in (query_lrclib_lyrics, query_lyrics_ovh):
        try:
            result = finder(path)
        except Exception:
            result = None
        if result:
            return result
    return None


def write_downloaded_lyrics(path, lyrics_text, suffix, source):
    suffix = suffix if suffix in LYRICS_EXTENSIONS else ".txt"
    target = path.with_suffix(suffix).resolve()
    if not is_path_inside(target, MUSIC_DIR):
        raise ValueError("lyrics path is outside the music folder")
    text = str(lyrics_text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        return None
    target.write_text(text + "\n", encoding="utf-8")
    return lyrics_file_record(path, target, source=source, downloaded=True)


def download_lyrics_for_music_path(path, force=False, prefer_synced=False):
    path = Path(path).resolve()
    if not is_path_inside(path, MUSIC_DIR):
        raise ValueError("music path is outside the music folder")
    if not path.exists() or path.suffix.lower() not in MUSIC_EXTENSIONS:
        raise ValueError("music file was not found")

    existing = lyrics_path_from_music_path(path)
    if existing and existing.suffix.lower() == ".lrc" and not force:
        return lyrics_file_record(path, existing, source="local", downloaded=False)
    if existing and not force and not prefer_synced:
        return lyrics_file_record(path, existing, source="local", downloaded=False)
    if not LYRICS_AUTO_DOWNLOAD:
        return None
    require_network_music_import()

    if prefer_synced:
        result = query_internet_lyrics(path, synced_only=True)
        if result:
            lyrics_text, suffix, source = result
            return write_downloaded_lyrics(path, lyrics_text, suffix, source)
        if existing and not force:
            return lyrics_file_record(path, existing, source="local", downloaded=False)

    result = query_internet_lyrics(path)
    if not result:
        return None
    lyrics_text, suffix, source = result
    return write_downloaded_lyrics(path, lyrics_text, suffix, source)


def cache_lyrics_for_music_paths(paths):
    records = []
    for path in paths:
        try:
            record = download_lyrics_for_music_path(path)
        except Exception:
            continue
        if record and record.get("downloaded"):
            records.append(record)
    return records


def refresh_track_records_for_paths(paths, tracks):
    by_path = {item.get("path"): item for item in tracks if isinstance(item, dict)}
    refreshed = []
    for path in paths:
        rel = music_relative_path(path)
        item = by_path.get(rel)
        if item:
            refreshed.append(item)
    return refreshed


def fetch_music_lyrics(relative_path, force=False, prefer_synced=False):
    path = music_path_from_relative(relative_path)
    record = download_lyrics_for_music_path(path, force=force, prefer_synced=prefer_synced)
    tracks = list_music()
    return {
        "ok": True,
        "lyrics": record if record and record.get("downloaded") else None,
        "track": music_track_from_path(path),
        "tracks": tracks,
    }


def read_music_lyric_marks(strict=False):
    with MUSIC_LYRIC_MARKS_LOCK:
        try:
            payload = json.loads(MUSIC_LYRIC_MARKS_FILE.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {"tracks": {}}
        except (OSError, json.JSONDecodeError) as error:
            if strict:
                raise ValueError("lyric marks could not be read; existing data was preserved") from error
            return {"tracks": {}}
        if not isinstance(payload, dict):
            if strict:
                raise ValueError("invalid lyric marks store; existing data was preserved")
            return {"tracks": {}}
        tracks = payload.get("tracks")
        if not isinstance(tracks, dict):
            if strict and "tracks" in payload:
                raise ValueError("invalid lyric tracks store; existing data was preserved")
            payload["tracks"] = {}
        return payload


def write_music_lyric_marks(payload):
    with MUSIC_LYRIC_MARKS_LOCK:
        atomic_write_json(MUSIC_LYRIC_MARKS_FILE, payload)


def music_lyric_marks_for_path(path):
    try:
        relative = music_relative_path(path)
    except ValueError:
        return []
    payload = read_music_lyric_marks()
    marks = payload.get("tracks", {}).get(relative, [])
    if not isinstance(marks, list):
        return []
    clean_marks = []
    for mark in marks:
        if not isinstance(mark, dict):
            continue
        if not isinstance(mark.get("kind"), str) or mark.get("kind") not in {"boundary", "sentence"}:
            continue
        time_value = mark.get("time")
        line_index = mark.get("lineIndex")
        boundary_index = mark.get("boundaryIndex")
        if (isinstance(time_value, bool) or not isinstance(time_value, (int, float))
                or not math.isfinite(time_value) or time_value < 0
                or type(line_index) is not int or line_index < 0):
            continue
        if mark.get("kind") == "boundary" and type(boundary_index) is not int:
            continue
        if mark.get("kind") == "sentence" and (not isinstance(mark.get("role"), str)
                                               or mark.get("role") not in {"start", "end"}):
            continue
        clean = dict(mark)
        clean["role"] = normalize_music_lyric_mark_role(clean.get("role"))
        clean_marks.append(clean)
    clean_marks.sort(key=music_lyric_mark_sort_key)
    return clean_marks


def music_lyric_mark_sort_key(item):
    if not isinstance(item, dict):
        return (math.inf, "", 2, 0, 0, 0)
    line = item.get("lineIndex", -1)
    boundary = item.get("boundaryIndex", item.get("wordIndex", -1))
    time_value = item.get("time", 0)
    return (
        line if type(line) is int else -1,
        str(item.get("lyricsLanguage", "")) if item.get("kind") == "sentence" else "",
        1 if item.get("kind") == "sentence" else 0,
        boundary if type(boundary) is int else -1,
        0 if normalize_music_lyric_mark_role(item.get("role")) == "start" else 1,
        time_value if isinstance(time_value, (int, float)) and not isinstance(time_value, bool)
        and math.isfinite(time_value) else 0,
    )


def normalize_music_lyric_mark_role(value):
    return "start" if str(value or "").strip().lower() == "start" else "end"


def build_music_lyric_mark(payload):
    kind = payload.get("kind", "boundary")
    if not isinstance(kind, str) or kind not in {"boundary", "sentence"}:
        raise ValueError("invalid lyric mark kind")
    line_index = payload.get("lineIndex", -1)
    if type(line_index) is not int or line_index < 0:
        raise ValueError("invalid lyric line")
    if kind == "sentence":
        role = payload.get("role")
        if not isinstance(role, str) or role not in {"start", "end"}:
            raise ValueError("invalid lyric sentence role")
        action = payload.get("action", "save")
        if not isinstance(action, str) or action not in {"save", "remove"}:
            raise ValueError("invalid lyric sentence action")
        raw_language = payload.get("lyricsLanguage", "")
        language = normalize_lyrics_language(raw_language)
        if not isinstance(raw_language, str) or (raw_language.strip() and not language):
            raise ValueError("invalid lyric sentence language")
        mark = {
            "kind": "sentence", "lineIndex": line_index, "role": role,
            "lyricsLanguage": language,
        }
        if action == "remove":
            return mark
    else:
        if payload.get("action", "save") != "save":
            raise ValueError("only sentence points can be removed")
        role = normalize_music_lyric_mark_role(payload.get("role"))
    raw_time = payload.get("time")
    if isinstance(raw_time, bool) or not isinstance(raw_time, (int, float)):
        raise ValueError("invalid lyric mark time")
    time_value = float(raw_time)
    if not math.isfinite(time_value) or time_value < 0:
        raise ValueError("invalid lyric mark time")
    if kind == "sentence":
        line_text = payload.get("lineText", "")
        if not isinstance(line_text, str) or len(line_text) > 16 * 1024:
            raise ValueError("lyric sentence text must be an exact string of at most 16384 characters")
        mark.update({
            "time": round(time_value, 3),
            "lineText": line_text,
            "note": str(payload.get("note") or "")[:160],
            "createdAt": datetime.now(timezone.utc).isoformat(),
        })
        return mark
    raw_boundary_index = payload.get("boundaryIndex")
    boundary_index = raw_boundary_index
    if type(boundary_index) is not int:
        raise ValueError("invalid lyric boundary")
    if boundary_index is not None and boundary_index < 0:
        boundary_index = 0

    mark = {
        "time": round(time_value, 3),
        "lineIndex": line_index,
        "kind": "boundary",
        "role": role,
        "boundaryIndex": boundary_index,
        "wordIndex": None,
        "word": str(payload.get("word") or "")[:120],
        "previousWord": str(payload.get("previousWord") or "")[:120],
        "nextWord": str(payload.get("nextWord") or "")[:120],
        "wordCount": max(0, int(payload.get("wordCount", 0) or 0)),
        "lineText": str(payload.get("lineText") or "")[:500],
        "note": str(payload.get("note") or "")[:160],
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    return mark


def same_music_lyric_mark_slot(item, mark):
    return (
        isinstance(item, dict)
        and item.get("lineIndex") == mark["lineIndex"]
        and item.get("kind", "word") == mark["kind"]
        and (normalize_lyrics_language(item.get("lyricsLanguage", "")) == mark.get("lyricsLanguage", "")
             if mark["kind"] == "sentence" else item.get("boundaryIndex") == mark["boundaryIndex"])
        and normalize_music_lyric_mark_role(item.get("role")) == mark["role"]
    )


def music_lyric_mark_expected_time(payload):
    if "expectedTime" not in payload:
        return False, None
    value = payload["expectedTime"]
    if value is None:
        return True, None
    if (isinstance(value, bool) or not isinstance(value, (int, float))
            or not math.isfinite(value) or value < 0):
        raise ValueError("invalid expected lyric sentence time")
    return True, round(float(value), 3)


def apply_music_lyric_mark_operations(marks_payload, parsed):
    """Validate every compare-and-swap before changing the detached JSON snapshot."""
    tracks = marks_payload.setdefault("tracks", {})
    for _path, relative, mark, action, has_expected, expected in parsed:
        stored = tracks.get(relative, [])
        if not isinstance(stored, list):
            raise ValueError("invalid lyric track marks; existing data was preserved")
        existing = next((item for item in reversed(stored) if same_music_lyric_mark_slot(item, mark)), None)
        actual = existing.get("time") if existing is not None else None
        same_result = (existing is None if action == "remove" else existing is not None
                       and actual == mark.get("time")
                       and all(existing.get(key, "") == mark.get(key, "") for key in ("lineText", "note")))
        if mark["kind"] == "sentence" and has_expected and actual != expected and not same_result:
            raise ValueError("lyric sentence point changed; reload marks before saving")
    for _path, relative, mark, action, _has_expected, _expected in parsed:
        stored = tracks.get(relative, [])
        existing = next((item for item in reversed(stored) if same_music_lyric_mark_slot(item, mark)), None)
        stored = [item for item in stored if not same_music_lyric_mark_slot(item, mark)]
        if action == "save":
            merged = dict(existing) if existing is not None else {}
            if (mark["kind"] == "sentence" and existing is not None
                    and all(existing.get(key, "") == mark.get(key, "") for key in ("time", "lineText", "note"))):
                # A lost response may cause a retry; retain the original mark identity.
                mark = {**mark, "createdAt": existing.get("createdAt", mark["createdAt"])}
            merged.update(mark)
            stored.append(merged)
        stored.sort(key=music_lyric_mark_sort_key)
        tracks[relative] = stored


def invalidate_music_analysis_cache(path):
    try:
        cache_path = music_analysis_cache_path(path)
        if cache_path.exists():
            cache_path.unlink()
    except OSError:
        pass


def save_music_lyric_mark(payload):
    path = music_path_from_relative(payload.get("path", ""))
    relative = music_relative_path(path)
    mark = build_music_lyric_mark(payload)
    action = payload.get("action", "save")
    has_expected, expected = music_lyric_mark_expected_time(payload)
    with MUSIC_LYRIC_MARKS_LOCK:
        marks_payload = read_music_lyric_marks(strict=True)
        apply_music_lyric_mark_operations(marks_payload, [(path, relative, mark, action, has_expected, expected)])
        write_music_lyric_marks(marks_payload)
        saved_marks = music_lyric_marks_for_path(path)
        saved_mark = next((item for item in saved_marks if same_music_lyric_mark_slot(item, mark)), mark)
    if mark["kind"] == "boundary":
        invalidate_music_analysis_cache(path)
    return {
        "ok": True,
        "path": relative,
        "mark": saved_mark,
        "removed": action == "remove",
        "marks": saved_marks,
    }


def save_music_lyric_marks_batch(payload):
    marks = payload.get("marks")
    if not isinstance(marks, list):
        raise ValueError("invalid lyric marks")
    parsed = []
    marks_by_path = {}
    for item in marks:
        if not isinstance(item, dict):
            raise ValueError("invalid lyric mark item")
        path = music_path_from_relative(item.get("path", ""))
        relative = music_relative_path(path)
        mark = build_music_lyric_mark(item)
        has_expected, expected = music_lyric_mark_expected_time(item)
        parsed.append((path, relative, mark, item.get("action", "save"), has_expected, expected))

    changed_paths = {}
    with MUSIC_LYRIC_MARKS_LOCK:
        marks_payload = read_music_lyric_marks(strict=True)
        apply_music_lyric_mark_operations(marks_payload, parsed)
        for path, relative, mark, _action, _has_expected, _expected in parsed:
            changed_paths[relative] = path

        if parsed:
            write_music_lyric_marks(marks_payload)
        for relative, path in changed_paths.items():
            marks_by_path[relative] = music_lyric_marks_for_path(path)

    for path, _relative, mark, _action, _has_expected, _expected in parsed:
        if mark["kind"] == "boundary":
            invalidate_music_analysis_cache(path)

    return {
        "ok": True,
        "count": len(marks),
        "marksByPath": marks_by_path,
    }


def ensure_music_analysis_dir():
    MUSIC_ANALYSIS_DIR.mkdir(parents=True, exist_ok=True)


def ffmpeg_executable():
    location = ffmpeg_location()
    if location:
        candidate = Path(location) / ("ffmpeg.exe" if sys.platform == "win32" else "ffmpeg")
        if candidate.exists():
            return str(candidate)
    ffmpeg = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    return ffmpeg or ""


def parse_lrc_timestamp(raw):
    match = re.match(r"^(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?$", str(raw or "").strip())
    if not match:
        return None
    minutes = int(match.group(1))
    seconds = int(match.group(2))
    fraction = (match.group(3) or "0").ljust(3, "0")[:3]
    return minutes * 60 + seconds + int(fraction) / 1000


def parsed_timed_lyrics(lyrics_path):
    try:
        raw_lines = lyrics_path.read_text(encoding="utf-8").replace("\r", "").split("\n")
    except OSError as error:
        raise ValueError(f"lyrics file could not be read: {error}") from error

    rows = []
    for raw_line in raw_lines:
        line = raw_line.strip()
        if not line:
            continue
        if re.match(r"^\[(?:ar|al|ti|by|offset|length|re):", line, flags=re.IGNORECASE):
            continue
        tags = re.findall(r"\[([0-9]{1,2}:[0-9]{2}(?:[.:][0-9]{1,3})?)\]", line)
        if not tags:
            continue
        lyric = re.sub(r"\[[^\]]+\]", "", line).strip()
        is_rest = not lyric
        for tag in tags:
            timestamp = parse_lrc_timestamp(tag)
            if timestamp is None:
                continue
            rows.append({"time": timestamp, "text": lyric, "rest": is_rest})

    rows.sort(key=lambda item: item["time"])
    if not rows:
        raise ValueError("timed lyrics were not found")
    return rows


def music_analysis_cache_path(path):
    ensure_music_analysis_dir()
    digest = hashlib.sha1(str(Path(path).resolve()).encode("utf-8", errors="ignore")).hexdigest()
    return MUSIC_ANALYSIS_DIR / f"{digest}.json"


def music_analysis_cache_meta(path, lyrics_path):
    path = Path(path)
    lyrics_path = Path(lyrics_path)
    music_stat = path.stat()
    lyrics_stat = lyrics_path.stat()
    return {
        "version": 88,
        "musicPath": path.resolve().as_posix(),
        "musicMtime": music_stat.st_mtime,
        "musicSize": music_stat.st_size,
        "lyricsPath": lyrics_path.resolve().as_posix(),
        "lyricsMtime": lyrics_stat.st_mtime,
        "lyricsSize": lyrics_stat.st_size,
    }


def read_music_analysis_cache(path, lyrics_path):
    cache_path = music_analysis_cache_path(path)
    if not cache_path.exists():
        return None
    try:
        payload = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if payload.get("meta") != music_analysis_cache_meta(path, lyrics_path):
        return None
    return payload.get("analysis")


def write_music_analysis_cache(path, lyrics_path, analysis):
    cache_path = music_analysis_cache_path(path)
    payload = {
        "meta": music_analysis_cache_meta(path, lyrics_path),
        "analysis": analysis,
    }
    try:
        cache_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def clamp_number(value, minimum, maximum):
    return max(minimum, min(maximum, value))


def percentile(values, percent):
    clean = sorted(value for value in values if math.isfinite(value))
    if not clean:
        return 0
    index = int(round((len(clean) - 1) * clamp_number(percent, 0, 100) / 100))
    return clean[index]


def moving_average(values, radius=2):
    if not values:
        return []
    averaged = []
    for index in range(len(values)):
        start = max(0, index - radius)
        end = min(len(values), index + radius + 1)
        averaged.append(sum(values[start:end]) / max(1, end - start))
    return averaged


def normalized_feature(values, percent=92):
    scale = percentile(values, percent)
    if scale <= 0:
        return [0.0 for _ in values]
    return [clamp_number(value / scale, 0.0, 2.0) for value in values]


def decoded_music_flux(path, sample_rate=8000, frame_seconds=0.03, hop_seconds=0.015):
    executable = ffmpeg_executable()
    if not executable:
        raise RuntimeError("ffmpeg was not found")

    completed = subprocess.run(
        [
            executable,
            "-v",
            "error",
            "-i",
            str(path),
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "-f",
            "s16le",
            "pipe:1",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=45,
        **hidden_subprocess_kwargs(),
    )
    if completed.returncode != 0 or not completed.stdout:
        message = completed.stderr.decode("utf-8", errors="replace").strip() or "audio decode failed"
        raise RuntimeError(message)

    samples = array.array("h")
    samples.frombytes(completed.stdout)
    if sys.byteorder != "little":
        samples.byteswap()
    if not samples:
        raise RuntimeError("audio decode returned no samples")

    frame_size = max(32, int(sample_rate * frame_seconds))
    hop_size = max(16, int(sample_rate * hop_seconds))
    square_prefix = [0.0]
    edge_square_prefix = [0.0]
    total = 0.0
    edge_total = 0.0
    previous_sample = 0.0
    for index, sample in enumerate(samples):
        current_sample = float(sample)
        total += current_sample * current_sample
        edge = 0.0 if index == 0 else current_sample - previous_sample
        edge_total += edge * edge
        square_prefix.append(total)
        edge_square_prefix.append(edge_total)
        previous_sample = current_sample

    rms = []
    edge_rms = []
    last_start = max(0, len(samples) - frame_size)
    for start in range(0, last_start + 1, hop_size):
        end = start + frame_size
        mean_square = (square_prefix[end] - square_prefix[start]) / frame_size
        edge_mean_square = (edge_square_prefix[end] - edge_square_prefix[start]) / frame_size
        rms.append(math.log1p(math.sqrt(mean_square) / 32768 * 32))
        edge_rms.append(math.log1p(math.sqrt(edge_mean_square) / 32768 * 18))

    smooth = moving_average(rms, radius=2)
    edge_smooth = moving_average(edge_rms, radius=1)
    flux = []
    edge_flux = []
    previous = smooth[0] if smooth else 0
    previous_edge = edge_smooth[0] if edge_smooth else 0
    for index, value in enumerate(smooth):
        flux.append(max(0.0, value - previous))
        previous = value
        edge_value = edge_smooth[index] if index < len(edge_smooth) else 0.0
        edge_flux.append(max(0.0, edge_value - previous_edge))
        previous_edge = edge_value

    articulation = moving_average([
        flux_value * 0.42 + edge_value * 0.58
        for flux_value, edge_value in zip(normalized_feature(flux), normalized_feature(edge_flux))
    ], radius=1)
    sustained = normalized_feature(smooth, 88)
    edge_body = normalized_feature(edge_smooth, 88)
    speech_flow = moving_average([
        articulation_value * 0.58 + sustained_value * 0.30 + edge_value * 0.12
        for articulation_value, sustained_value, edge_value in zip(articulation, sustained, edge_body)
    ], radius=2)

    return {
        "sampleRate": sample_rate,
        "hopSeconds": hop_seconds,
        "rms": smooth,
        "edgeRms": edge_smooth,
        "flux": flux,
        "edgeFlux": edge_flux,
        "articulation": articulation,
        "speechFlow": speech_flow,
        "duration": len(samples) / sample_rate,
    }


def lyrics_waveform_window(feature, fallback, start, end, hop_seconds, duration, max_points=160):
    if not math.isfinite(start) or not math.isfinite(end):
        return {"start": 0.0, "end": 0.0, "samples": []}
    clean_start = clamp_number(start, 0.0, max(0.0, duration))
    clean_end = clamp_number(end, clean_start + 0.08, max(clean_start + 0.08, duration))
    source = feature if feature else fallback
    if not source or hop_seconds <= 0:
        return {"start": round(clean_start, 3), "end": round(clean_end, 3), "samples": []}
    frame_start = max(0, int(clean_start / hop_seconds))
    frame_end = min(len(source), max(frame_start + 1, int(math.ceil(clean_end / hop_seconds)) + 1))
    local = [max(0.0, float(value)) for value in source[frame_start:frame_end]]
    if not local:
        return {"start": round(clean_start, 3), "end": round(clean_end, 3), "samples": []}
    bucket_size = max(1, int(math.ceil(len(local) / max_points)))
    samples = []
    for offset in range(0, len(local), bucket_size):
        bucket = local[offset:offset + bucket_size]
        if not bucket:
            continue
        samples.append(max(bucket) * 0.68 + (sum(bucket) / len(bucket)) * 0.32)
    peak = max(samples) if samples else 0.0
    if peak > 0:
        samples = [round(clamp_number(value / peak, 0.0, 1.0), 3) for value in samples]
    return {
        "start": round(clean_start, 3),
        "end": round(clean_end, 3),
        "samples": samples,
    }


def lyrics_word_tokens(text):
    return re.findall(r"\S+", str(text or "..."))


def lyrics_clean_word(token):
    return re.sub(r"[^A-Za-z0-9']", "", str(token or "")).lower()


def lyrics_light_word(clean):
    return clean in {"the", "a", "an", "of", "to", "we", "are", "is", "it", "i", "im", "i'm", "up", "and", "or", "in", "on", "at"}


def lyrics_word_weight(token):
    clean = lyrics_clean_word(token)
    letters = re.sub(r"[^A-Za-z]", "", clean)
    syllables = lyrics_word_syllable_count(clean)
    consonants = len(re.findall(r"[bcdfghjklmnpqrstvwxz]", letters))
    long_tail = max(0, len(letters) - 6)
    weight = 0.14 + syllables * 0.26 + min(len(letters), 8) * 0.026 + consonants * 0.012
    if "'" in clean:
        weight += 0.04
    if re.search(r"(ing|tion|sion|ly|ness|ment)$", clean):
        weight += 0.08
    if long_tail > 0:
        weight += min(0.16, long_tail * 0.018)
    if lyrics_light_word(clean):
        weight *= 0.62
    elif clean in {"you", "your", "me", "my", "our", "us", "he", "she", "they", "that", "this", "with", "for"}:
        weight *= 0.78
    if re.search(r"[,;:!?)]$", str(token or "")):
        weight += 0.16
    return max(0.12, weight)


def lyrics_base_fill_duration(text, gap):
    words = lyrics_word_tokens(text)
    characters = len(re.sub(r"\s+", "", str(text or "")))
    weights = [lyrics_word_weight(word) for word in words]
    weighted = sum(weights) or max(1, len(words)) * 0.35
    quick_estimate = 0.18 + weighted * 0.58 + characters * 0.006
    long_estimate = 0.24 + len(words) * 0.26 + characters * 0.014
    if math.isfinite(gap) and gap >= 5 and len(words) >= 8:
        estimate = long_estimate * 0.72 + quick_estimate * 0.28
    elif math.isfinite(gap) and gap >= 3:
        estimate = quick_estimate * 0.78 + long_estimate * 0.22
    else:
        estimate = quick_estimate
    if re.search(r"[.!?]$", str(text or "").strip()):
        estimate += 0.1
    if not math.isfinite(gap):
        return clamp_number(estimate, 0.72, 3.8)
    hold_before_next = 1.0 if gap >= 4 else 0.72 if gap >= 3 else 0.24
    gap_cap = max(0.72, gap - hold_before_next)
    ratio_cap = max(0.72, gap * (0.56 if gap >= 4 else 0.66 if gap >= 3 else 0.86))
    return clamp_number(min(estimate, gap_cap, ratio_cap), 0.72, gap_cap)


def lyrics_duration_probe_window(gap, duration):
    if not math.isfinite(gap):
        return max(duration + 0.7, duration * 1.35)
    available = max(0.72, gap - 0.16)
    return clamp_number(max(duration + 0.62, duration * 1.35), duration, available)


def lyrics_adjust_fill_duration_with_valleys(duration, gap, valleys):
    if not valleys or duration <= 0:
        return duration
    available = gap - 0.16 if math.isfinite(gap) else duration + 0.7
    low = max(0.52, duration * 0.62)
    high = max(low, min(available, max(duration + 0.68, duration * 1.32)))
    candidates = [
        item
        for item in valleys
        if low <= item.get("time", -999) <= high and item.get("depth", 0) >= 0.42
    ]
    if not candidates:
        return duration
    target = min(
        candidates,
        key=lambda item: abs(item.get("time", duration) - duration) - item.get("depth", 0) * 0.12,
    )
    pull = 0.28 + clamp_number(target.get("depth", 0), 0, 1) * 0.24
    return clamp_number(duration * (1 - pull) + target.get("time", duration) * pull, 0.72, max(0.72, available))


def lyrics_adjust_fill_duration_with_activity(text, duration, gap, feature_samples):
    if duration <= 0.72 or not feature_samples:
        return duration
    available = gap - 0.14 if math.isfinite(gap) else duration + 0.5
    if available <= 0.72:
        return duration

    probe_end = min(max(duration + 0.38, duration * 1.18), max(duration, available))
    shaped = lyrics_shaped_feature_window(0.0, probe_end, feature_samples, 0.0)
    if len(shaped) < 5:
        return duration

    segments = []
    current = None
    for item in shaped:
        active = item.get("active", 0.0) >= 0.09 or item.get("value", 0.0) >= 0.018
        if active:
            if current is None:
                current = {
                    "start": item["time"],
                    "end": item["time"],
                    "peak": item.get("active", 0.0),
                }
            else:
                current["end"] = item["time"]
                current["peak"] = max(current["peak"], item.get("active", 0.0))
        elif current is not None:
            if current["end"] - current["start"] >= 0.035:
                segments.append(current)
            current = None
    if current is not None and current["end"] - current["start"] >= 0.035:
        segments.append(current)
    if not segments:
        return duration

    last_segment = segments[-1]
    if last_segment["end"] > duration - 0.2:
        return duration
    if any(segment["start"] > last_segment["end"] + 0.12 and segment["start"] < duration + 0.08 for segment in segments):
        return duration

    tail = clamp_number(duration * 0.055, 0.055, 0.12)
    target = last_segment["end"] + tail
    minimum = max(0.72, duration * 0.58, len(lyrics_word_tokens(text)) * 0.13 + 0.22)
    target = clamp_number(target, minimum, max(0.72, available))
    if duration - target < 0.24:
        return duration
    pull = clamp_number(0.56 + (duration - target) * 0.22, 0.58, 0.78)
    return clamp_number(duration * (1 - pull) + target * pull, minimum, duration)


def line_flux_peaks(flux, line_start, duration, hop_seconds, threshold_percent=74, min_distance_seconds=0.14):
    frame_start = max(0, int((line_start - 0.08) / hop_seconds))
    frame_end = min(len(flux), int((line_start + duration + 0.18) / hop_seconds))
    local = flux[frame_start:frame_end]
    if len(local) < 3:
        return []
    threshold = percentile(local, threshold_percent)
    peaks = []
    last_peak = -999
    min_distance_frames = max(3, int(min_distance_seconds / hop_seconds))
    for index in range(1, len(local) - 1):
        value = local[index]
        if value < threshold or value < local[index - 1] or value < local[index + 1]:
            continue
        if index - last_peak < min_distance_frames:
            if peaks and value > peaks[-1]["strength"]:
                peaks[-1] = {
                    "time": (frame_start + index) * hop_seconds - line_start,
                    "strength": value,
                }
                last_peak = index
            continue
        peaks.append({
            "time": (frame_start + index) * hop_seconds - line_start,
            "strength": value,
        })
        last_peak = index
    return peaks


def line_energy_valleys(rms, line_start, duration, hop_seconds):
    frame_start = max(0, int((line_start - 0.02) / hop_seconds))
    frame_end = min(len(rms), int((line_start + duration + 0.08) / hop_seconds))
    local = rms[frame_start:frame_end]
    if len(local) < 5:
        return []
    threshold = percentile(local, 38)
    high = percentile(local, 86)
    depth_scale = max(0.001, high - threshold)
    valleys = []
    last_valley = -999
    min_distance_frames = max(5, int(0.13 / hop_seconds))
    for index in range(1, len(local) - 1):
        value = local[index]
        if value > threshold or value > local[index - 1] or value > local[index + 1]:
            continue
        depth = clamp_number((threshold - value) / depth_scale + 0.35, 0.0, 1.0)
        if index - last_valley < min_distance_frames:
            if valleys and depth > valleys[-1]["depth"]:
                valleys[-1] = {
                    "time": (frame_start + index) * hop_seconds - line_start,
                    "depth": depth,
                }
                last_valley = index
            continue
        valleys.append({
            "time": (frame_start + index) * hop_seconds - line_start,
            "depth": depth,
        })
        last_valley = index
    return valleys


def line_feature_valleys(feature, line_start, duration, hop_seconds):
    frame_start = max(0, int((line_start - 0.02) / hop_seconds))
    frame_end = min(len(feature), int((line_start + duration + 0.08) / hop_seconds))
    local = feature[frame_start:frame_end]
    if len(local) < 5:
        return []
    smooth = moving_average(local, radius=1)
    threshold = percentile(smooth, 42)
    high = percentile(smooth, 88)
    depth_scale = max(0.001, high - threshold)
    valleys = []
    last_valley = -999
    min_distance_frames = max(4, int(0.095 / hop_seconds))
    for index in range(1, len(smooth) - 1):
        value = smooth[index]
        if value > threshold or value > smooth[index - 1] or value > smooth[index + 1]:
            continue
        left_high = max(smooth[max(0, index - 4):index] or [value])
        right_high = max(smooth[index + 1:min(len(smooth), index + 5)] or [value])
        local_contrast = max(0.0, min(left_high, right_high) - value)
        depth = clamp_number((threshold - value + local_contrast * 0.8) / depth_scale + 0.22, 0.0, 1.0)
        if index - last_valley < min_distance_frames:
            if valleys and depth > valleys[-1]["depth"]:
                valleys[-1] = {
                    "time": (frame_start + index) * hop_seconds - line_start,
                    "depth": depth,
                    "source": "speechFlow",
                }
                last_valley = index
            continue
        valleys.append({
            "time": (frame_start + index) * hop_seconds - line_start,
            "depth": depth,
            "source": "speechFlow",
        })
        last_valley = index
    return valleys


def line_start_offset(articulation, speech_flow, line_start, rough_duration, hop_seconds):
    search_before = 0.16
    search_after = clamp_number(max(0.14, rough_duration * 0.14), 0.16, 0.26)
    frame_start = max(0, int((line_start - search_before) / hop_seconds))
    frame_end = min(len(speech_flow), int((line_start + search_after) / hop_seconds) + 1)
    if frame_end - frame_start < 5:
        return 0.0

    local_flow = speech_flow[frame_start:frame_end]
    local_art = articulation[frame_start:frame_end]
    if not local_flow or not local_art:
        return 0.0
    flow_scale = max(0.001, percentile(local_flow, 88))
    art_scale = max(0.001, percentile(local_art, 88))
    best = None
    for local_index in range(1, min(len(local_flow), len(local_art))):
        absolute_index = frame_start + local_index
        offset = absolute_index * hop_seconds - line_start
        if offset < -search_before or offset > search_after:
            continue
        previous_flow = sum(local_flow[max(0, local_index - 3):local_index]) / max(1, local_index - max(0, local_index - 3))
        previous_art = sum(local_art[max(0, local_index - 3):local_index]) / max(1, local_index - max(0, local_index - 3))
        flow = local_flow[local_index] / flow_scale
        art = local_art[local_index] / art_scale
        rise = max(0.0, (local_flow[local_index] - previous_flow) / flow_scale)
        art_rise = max(0.0, (local_art[local_index] - previous_art) / art_scale)
        proximity_penalty = abs(offset) * (0.85 if offset >= 0 else 1.2)
        early_penalty = 0.12 if offset < -0.08 else 0.0
        score = flow * 0.34 + art * 0.3 + rise * 0.52 + art_rise * 0.62 - proximity_penalty - early_penalty
        if best is None or score > best["score"]:
            best = {"score": score, "offset": offset}
    if not best or best["score"] < 0.56:
        return 0.0
    damped = best["offset"] * (0.62 if best["offset"] > 0 else 0.74)
    return round(clamp_number(damped, -0.1, 0.16), 3)


def line_feature_samples(feature, line_start, duration, hop_seconds):
    frame_start = max(0, int((line_start - 0.02) / hop_seconds))
    frame_end = min(len(feature), int((line_start + duration + 0.08) / hop_seconds) + 1)
    samples = []
    for index in range(frame_start, frame_end):
        samples.append({
            "time": index * hop_seconds - line_start,
            "value": feature[index],
        })
    return samples


def lyrics_word_syllable_count(token):
    clean = re.sub(r"[^A-Za-z]", "", str(token or "")).lower()
    if not clean:
        return 1
    groups = re.findall(r"[aeiouy]+", clean)
    count = len(groups)
    if clean.endswith("e") and count > 1 and not clean.endswith(("le", "ye")):
        count -= 1
    return max(1, min(4, count))


def lyrics_word_center_ratio(token):
    clean = lyrics_clean_word(token)
    syllables = lyrics_word_syllable_count(token)
    if lyrics_light_word(clean):
        return 0.43
    if clean in {"you", "your", "me", "my", "our", "us", "he", "she", "they", "that", "this", "with", "for"}:
        return 0.47
    if syllables >= 3:
        return 0.56
    if syllables >= 2:
        return 0.53
    return 0.5


def lyrics_fill_targets_for_word(word, syllables):
    clean = lyrics_clean_word(word)
    if lyrics_light_word(clean):
        return [0.38, 0.72]
    if syllables >= 3:
        return [0.22, 0.42, 0.64, 0.84]
    if syllables >= 2:
        return [0.26, 0.5, 0.74]
    return [0.32, 0.7]


def lyrics_shaped_feature_window(start, end, feature_samples, valley_depth=0.0):
    duration = end - start
    if duration <= 0.055:
        return []
    window = [
        {
            "time": clamp_number(float(item.get("time", start)), start, end),
            "raw": max(0.0, float(item.get("value", 0.0))),
        }
        for item in feature_samples or []
        if start <= item.get("time", -999) <= end
    ]
    if len(window) < 3:
        return []
    window.sort(key=lambda item: item["time"])
    if window[0]["time"] > start:
        window.insert(0, {"time": start, "raw": window[0]["raw"]})
    if window[-1]["time"] < end:
        window.append({"time": end, "raw": window[-1]["raw"]})

    smoothed = moving_average([item["raw"] for item in window], radius=1)
    low = percentile(smoothed, 30)
    body = percentile(smoothed, 58)
    high = max(percentile(smoothed, 90), max(smoothed, default=0.0))
    if high <= 0:
        return []
    gate = low + max(0.0, body - low) * (0.52 + clamp_number(valley_depth, 0.0, 1.0) * 0.16)
    if high > gate:
        gate = min(gate, high * (0.78 + clamp_number(valley_depth, 0.0, 1.0) * 0.06))
    else:
        gate = high * 0.45
    scale = max(0.001, high - gate)

    shaped = []
    previous = smoothed[0]
    for item, smooth_value in zip(window, smoothed):
        time_ratio = (item["time"] - start) / max(0.055, duration)
        edge_taper = 0.7 + 0.3 * math.sin(math.pi * clamp_number(time_ratio, 0.0, 1.0))
        active = clamp_number((smooth_value - gate) / scale, 0.0, 1.75)
        rise = clamp_number((smooth_value - previous) / scale, 0.0, 1.0)
        if active <= 0:
            value = 0.0
        else:
            gate_taper = clamp_number((active - 0.04) / 0.22, 0.0, 1.0)
            value = (math.pow(active, 1.52) + rise * 0.18) * edge_taper * gate_taper
        shaped.append({
            "time": item["time"],
            "value": value,
            "active": active,
            "raw": item["raw"],
        })
        previous = smooth_value
    return shaped


def lyrics_feature_activity_segments(start, end, feature_samples, valley_depth=0.0):
    shaped = lyrics_shaped_feature_window(start, end, feature_samples, valley_depth)
    if not shaped:
        return []
    segments = []
    current = None
    for item in shaped:
        active = item.get("active", 0.0) >= 0.09 or item.get("value", 0.0) >= 0.018
        if active:
            if current is None:
                current = {
                    "start": item["time"],
                    "end": item["time"],
                    "peak": item.get("active", 0.0),
                    "valuePeak": item.get("value", 0.0),
                    "peakTime": item["time"],
                }
            else:
                current["end"] = item["time"]
                if item.get("value", 0.0) > current.get("valuePeak", 0.0):
                    current["valuePeak"] = item.get("value", 0.0)
                    current["peakTime"] = item["time"]
                current["peak"] = max(current["peak"], item.get("active", 0.0))
        elif current is not None:
            if current["end"] - current["start"] >= 0.025 or current.get("peak", 0.0) >= 0.34:
                segments.append(current)
            current = None
    if current is not None and (current["end"] - current["start"] >= 0.025 or current.get("peak", 0.0) >= 0.34):
        segments.append(current)
    return segments


def lyrics_activity_bounds_from_segments(segments):
    if not segments:
        return None
    return {
        "start": segments[0]["start"],
        "end": segments[-1]["end"],
        "peak": max((item.get("peak", 0.0) for item in segments), default=0.0),
    }


def lyrics_feature_activity_bounds(start, end, feature_samples, valley_depth=0.0):
    return lyrics_activity_bounds_from_segments(
        lyrics_feature_activity_segments(start, end, feature_samples, valley_depth)
    )


def lyrics_first_activity_time(feature_samples, duration):
    shaped = lyrics_shaped_feature_window(0.0, min(max(0.42, duration * 0.42), duration), feature_samples, 0.0)
    if not shaped:
        return math.nan
    for item in shaped:
        if item.get("active", 0.0) >= 0.09 or item.get("value", 0.0) >= 0.018:
            return item.get("time", math.nan)
    return math.nan


def line_activity_start_offset(text, speech_flow, line_start, current_offset, rough_duration, hop_seconds):
    if not re.search(r"[A-Za-z0-9]", str(text or "")):
        return current_offset
    search_duration = clamp_number(max(0.58, rough_duration * 0.2), 0.58, 0.9)
    probe_start = line_start + current_offset
    feature_samples = line_feature_samples(speech_flow, probe_start, search_duration, hop_seconds)
    shaped = lyrics_shaped_feature_window(0.0, search_duration, feature_samples, 0.0)
    if len(shaped) < 5:
        return current_offset

    segments = []
    current = None
    for item in shaped:
        active = item.get("active", 0.0) >= 0.09 or item.get("value", 0.0) >= 0.018
        if active:
            if current is None:
                current = {
                    "start": item["time"],
                    "end": item["time"],
                    "peak": item.get("active", 0.0),
                    "valuePeak": item.get("value", 0.0),
                }
            else:
                current["end"] = item["time"]
                current["peak"] = max(current["peak"], item.get("active", 0.0))
                current["valuePeak"] = max(current["valuePeak"], item.get("value", 0.0))
        elif current is not None:
            if current["end"] - current["start"] >= 0.035:
                segments.append(current)
            current = None
    if current is not None and current["end"] - current["start"] >= 0.035:
        segments.append(current)
    if not segments:
        return current_offset

    first = None
    for segment in segments:
        if segment["start"] < 0.12 and segment["peak"] < 0.72:
            continue
        if segment["peak"] >= 0.34 or segment.get("valuePeak", 0.0) >= 0.16:
            first = segment
            break
    if first is None:
        first = segments[0]
    if first["start"] < 0.145 or first["peak"] < 0.34:
        return current_offset

    lead = clamp_number(first["start"] * 0.54, 0.085, 0.18)
    adjusted = current_offset + first["start"] - lead
    if adjusted <= current_offset + 0.045:
        return current_offset
    return round(clamp_number(adjusted, -0.1, 0.18), 3)


def lyrics_feature_pause_boundaries(feature_samples, duration):
    shaped = lyrics_shaped_feature_window(0.0, duration, feature_samples, 0.0)
    if len(shaped) < 5:
        return []
    segments = []
    current = None
    for item in shaped:
        active = item.get("active", 0.0) >= 0.09 or item.get("value", 0.0) >= 0.018
        if active:
            if current is None:
                current = {
                    "start": item["time"],
                    "end": item["time"],
                    "peak": item.get("active", 0.0),
                }
            else:
                current["end"] = item["time"]
                current["peak"] = max(current["peak"], item.get("active", 0.0))
        elif current is not None:
            if current["end"] - current["start"] >= 0.035:
                segments.append(current)
            current = None
    if current is not None and current["end"] - current["start"] >= 0.035:
        segments.append(current)
    if len(segments) < 2:
        return []

    boundaries = []
    for previous, current in zip(segments, segments[1:]):
        gap = current["start"] - previous["end"]
        if gap < 0.045:
            continue
        middle = previous["end"] + gap * 0.5
        depth = clamp_number(0.34 + gap * 3.2 + min(previous["peak"], current["peak"]) * 0.16, 0.0, 1.0)
        boundaries.append({
            "time": middle,
            "depth": depth,
            "source": "pauseGap",
            "gap": gap,
            "left": previous["end"],
            "right": current["start"],
        })
    return boundaries


def lyrics_active_boundary_penalty(shaped, time_value):
    if not shaped or not math.isfinite(time_value):
        return 0.0
    best = 0.0
    for item in shaped:
        item_time = item.get("time", math.nan)
        if not math.isfinite(item_time):
            continue
        distance = abs(item_time - time_value)
        if distance > 0.055:
            continue
        weight = 1.0 - distance / 0.055
        active = item.get("active", 0.0)
        value = item.get("value", 0.0)
        best = max(best, (active * 0.62 + value * 0.38) * weight)
    return clamp_number(max(0.0, best - 0.12) * 0.18, 0.0, 0.22)


def lyrics_add_pause_hold_points(points, shaped, start, end):
    if len(points) < 2 or len(shaped) < 3:
        return points
    clean_points = sorted(points, key=lambda item: item.get("time", start))
    result = [clean_points[0]]
    for point in clean_points[1:]:
        previous = result[-1]
        previous_time = float(previous.get("time", start))
        point_time = float(point.get("time", end))
        gap = point_time - previous_time
        fill_delta = float(point.get("fill", 0.0)) - float(previous.get("fill", 0.0))
        if gap > 0.075 and fill_delta > 0.06:
            segment = [
                item
                for item in shaped
                if previous_time <= item.get("time", -999) <= point_time
            ]
            active_segment = [
                item
                for item in segment
                if item.get("active", 0.0) >= 0.09 or item.get("value", 0.0) >= 0.018
            ]
            hold_time = None
            if active_segment:
                first_active = active_segment[0]["time"]
                if first_active > previous_time + max(0.03, gap * 0.22):
                    hold_time = min(point_time - min(0.028, gap * 0.22), first_active - 0.006)
                last_active = active_segment[-1]["time"]
                if last_active < point_time - max(0.028, gap * 0.18):
                    settle_time = max(previous_time + 0.024, min(point_time - 0.024, last_active + min(0.024, gap * 0.12)))
                    if previous_time + 0.024 <= settle_time <= point_time - 0.024:
                        result.append({
                            "time": settle_time,
                            "fill": point.get("fill", 0.0),
                        })
                        point = {
                            **point,
                            "hold": True,
                        }
            elif gap > 0.12:
                hold_time = point_time - clamp_number(gap * 0.28, 0.035, 0.085)
            if hold_time is not None and previous_time + 0.026 <= hold_time <= point_time - 0.026:
                result.append({
                    "time": hold_time,
                    "fill": previous.get("fill", 0.0),
                    "hold": True,
                })
        result.append(point)
    return result


def lyrics_cumulative_fill_at_time(shaped, cumulative, total, time_value):
    if total <= 0 or len(shaped) < 2 or len(cumulative) != len(shaped):
        return 0.0
    if time_value <= shaped[0]["time"]:
        return 0.0
    if time_value >= shaped[-1]["time"]:
        return 1.0
    for index in range(1, len(shaped)):
        previous = shaped[index - 1]
        current = shaped[index]
        if time_value > current["time"]:
            continue
        span = max(0.001, current["time"] - previous["time"])
        ratio = clamp_number((time_value - previous["time"]) / span, 0.0, 1.0)
        previous_value = previous.get("value", 0.0)
        current_value = current.get("value", 0.0)
        interpolated_value = previous_value + (current_value - previous_value) * ratio
        partial_area = (previous_value + interpolated_value) * 0.5 * span * ratio
        return clamp_number((cumulative[index - 1] + partial_area) / total, 0.0, 1.0)
    return 1.0


def lyrics_cumulative_time_for_fill(shaped, cumulative, total, target):
    if total <= 0 or len(shaped) < 2 or len(cumulative) != len(shaped):
        return math.nan
    wanted = total * clamp_number(target, 0.0, 1.0)
    cursor = 1
    while cursor < len(cumulative) - 1 and cumulative[cursor] < wanted:
        cursor += 1
    previous_index = max(0, cursor - 1)
    previous_total = cumulative[previous_index]
    current_total = cumulative[cursor]
    previous_time = shaped[previous_index]["time"]
    current_time = shaped[cursor]["time"]
    ratio = 0.0 if current_total <= previous_total else (wanted - previous_total) / (current_total - previous_total)
    return previous_time + (current_time - previous_time) * clamp_number(ratio, 0.0, 1.0)


def lyrics_wave_curve_points(start, fill_end, word, shaped, cumulative, total, strength, valley_depth):
    duration = fill_end - start
    if duration <= 0.11 or total <= 0 or len(shaped) < 4:
        return []

    clean = lyrics_clean_word(word)
    syllables = lyrics_word_syllable_count(word)
    if duration < 0.22:
        targets = [0.34, 0.68]
    elif duration < 0.36:
        targets = [0.18, 0.38, 0.62, 0.84]
    elif duration < 0.58:
        targets = [0.12, 0.26, 0.42, 0.58, 0.74, 0.9]
    else:
        targets = [0.09, 0.18, 0.29, 0.4, 0.52, 0.64, 0.76, 0.88, 0.95]
    if syllables >= 3 and duration >= 0.44:
        targets.extend([0.34, 0.47, 0.6, 0.73])
    elif syllables >= 2 and duration >= 0.34:
        targets.extend([0.36, 0.56, 0.78])
    if lyrics_light_word(clean) and duration < 0.34:
        targets = [target for target in targets if target not in {0.18, 0.34, 0.38}]

    points = []
    for target in sorted({round(clamp_number(value, 0.04, 0.97), 3) for value in targets}):
        time_value = lyrics_cumulative_time_for_fill(shaped, cumulative, total, target)
        if not math.isfinite(time_value):
            continue
        if time_value <= start + 0.018 or time_value >= fill_end - 0.018:
            continue
        fill_value = clamp_number(target + strength * 0.01 - valley_depth * 0.008, 0.035, 0.965)
        points.append({
            "time": time_value,
            "fill": fill_value,
            "wave": True,
        })
    return points


def lyrics_split_large_wave_segments(points, shaped, cumulative, total, start, fill_end):
    if len(points) < 2 or len(shaped) < 4 or total <= 0:
        return points
    sorted_points = sorted(points, key=lambda item: item.get("time", start))
    result = [sorted_points[0]]
    for point in sorted_points[1:]:
        previous = result[-1]
        previous_time = float(previous.get("time", start))
        point_time = float(point.get("time", fill_end))
        previous_fill = float(previous.get("fill", 0.0))
        point_fill = float(point.get("fill", 0.0))
        gap = point_time - previous_time
        fill_delta = point_fill - previous_fill
        if gap > 0.15 and fill_delta > 0.22:
            split_count = int(math.ceil(max(gap / 0.105, fill_delta / 0.18))) - 1
            split_count = max(1, min(5, split_count))
            for split_index in range(1, split_count + 1):
                ratio = split_index / (split_count + 1)
                target_fill = previous_fill + fill_delta * ratio
                time_value = lyrics_cumulative_time_for_fill(shaped, cumulative, total, target_fill)
                if not math.isfinite(time_value) or time_value <= previous_time + 0.026 or time_value >= point_time - 0.026:
                    time_value = previous_time + gap * ratio
                if time_value <= previous_time + 0.024 or time_value >= point_time - 0.024:
                    continue
                result.append({
                    "time": time_value,
                    "fill": clamp_number(target_fill, 0.0, 1.0),
                    "wave": True,
                })
        result.append(point)
    return sorted(result, key=lambda item: item.get("time", start))


def lyrics_wave_follow_points(points, shaped, cumulative, total, start, end, strength, valley_depth):
    if len(points) < 2 or len(shaped) < 5 or total <= 0:
        return points
    duration = end - start
    segments = []
    current = None
    for item in shaped:
        active = item.get("active", 0.0) >= 0.12 or item.get("value", 0.0) >= 0.026
        if active:
            if current is None:
                current = {
                    "start": item["time"],
                    "end": item["time"],
                    "peakTime": item["time"],
                    "peakValue": item.get("value", 0.0),
                }
            else:
                current["end"] = item["time"]
                if item.get("value", 0.0) > current["peakValue"]:
                    current["peakValue"] = item.get("value", 0.0)
                    current["peakTime"] = item["time"]
        elif current is not None:
            if current["end"] - current["start"] >= 0.035:
                segments.append(current)
            current = None
    if current is not None and current["end"] - current["start"] >= 0.035:
        segments.append(current)
    if not segments:
        return points

    result = list(points)
    max_extra = 5 if duration < 0.34 else 8 if duration < 0.82 else 10
    extras = []

    def fill_at(time_value):
        return lyrics_cumulative_fill_at_time(shaped, cumulative, total, time_value)

    def add_extra(time_value, fill_value=None, hold=False, priority=1):
        if not math.isfinite(time_value):
            return
        clean_time = clamp_number(float(time_value), start, end)
        if clean_time <= start + 0.018 or clean_time >= end - 0.018:
            return
        clean_fill = fill_at(clean_time) if fill_value is None else clamp_number(float(fill_value), 0.0, 1.0)
        if clean_fill <= 0.02 or clean_fill >= 0.975:
            return
        extras.append({
            "time": clean_time,
            "fill": clean_fill,
            "hold": bool(hold),
            "priority": priority,
        })

    for index, segment in enumerate(segments):
        segment_start = float(segment["start"])
        segment_end = float(segment["end"])
        segment_peak = float(segment["peakTime"])
        start_fill = fill_at(segment_start)
        end_fill = fill_at(segment_end)
        if segment_start > start + 0.03:
            lead = min(0.018, max(0.006, duration * 0.035))
            add_extra(segment_start - lead, start_fill, hold=True, priority=0)
            add_extra(segment_start, start_fill, hold=True, priority=0)
        if segment_peak > start + 0.026 and segment_peak < end - 0.024:
            add_extra(segment_peak, None, hold=False, priority=2)
        if segment_end < end - 0.026:
            add_extra(segment_end, end_fill, hold=False, priority=2)
            tail = segment_end + min(0.026, max(0.008, duration * 0.05))
            add_extra(tail, end_fill, hold=True, priority=0)
        if index + 1 < len(segments):
            next_start = float(segments[index + 1]["start"])
            gap = next_start - segment_end
            if gap >= 0.052:
                add_extra(segment_end + min(gap * 0.36, 0.038), end_fill, hold=True, priority=0)
                add_extra(next_start - min(gap * 0.24, 0.026), end_fill, hold=True, priority=0)

    accepted = 0
    ranked_extras = sorted(
        extras,
        key=lambda item: (
            item["time"],
            -item["priority"],
            0 if item["hold"] else 1,
        ),
    )
    for item in ranked_extras:
        if accepted >= max_extra:
            break
        time_value = item["time"]
        if time_value <= start + 0.024 or time_value >= end - 0.024:
            continue
        fill_value = item["fill"]
        if not item["hold"]:
            fill_value = clamp_number(fill_value + strength * 0.012 - valley_depth * 0.012, 0.0, 0.96)
        if fill_value <= 0.035 or fill_value >= 0.965:
            continue
        if any(abs(float(point.get("time", start)) - time_value) < 0.022 for point in result):
            continue
        next_point = {
            "time": time_value,
            "fill": fill_value,
            "hold": item["hold"],
        }
        if not item["hold"]:
            next_point["wave"] = True
        result.append(next_point)
        accepted += 1
    return sorted(result, key=lambda item: item.get("time", start))


def lyrics_wave_pulse_points(points, shaped, cumulative, total, start, fill_end, word, strength, valley_depth):
    if len(points) < 2 or len(shaped) < 5 or total <= 0:
        return points
    duration = fill_end - start
    if duration <= 0.12:
        return points

    weighted = [
        max(0.0, item.get("value", 0.0)) + max(0.0, item.get("active", 0.0)) * 0.016
        for item in shaped
    ]
    peak_ceiling = max(weighted, default=0.0)
    if peak_ceiling <= 0.018:
        return points

    syllables = lyrics_word_syllable_count(word)
    local_floor = max(0.014, percentile(weighted, 54) * 0.82, peak_ceiling * (0.16 + valley_depth * 0.04))
    min_distance = 0.046 if duration < 0.34 else 0.058 if duration < 0.7 else 0.072
    candidates = []
    for index in range(1, len(shaped) - 1):
        current = weighted[index]
        if current < local_floor:
            continue
        previous = weighted[index - 1]
        following = weighted[index + 1]
        if current < previous or current < following:
            continue
        time_value = shaped[index]["time"]
        if time_value <= start + 0.018 or time_value >= fill_end - 0.018:
            continue
        left_floor = min(weighted[max(0, index - 4):index] or [current])
        right_floor = min(weighted[index + 1:min(len(weighted), index + 5)] or [current])
        prominence = current - max(left_floor, right_floor)
        if prominence < max(0.012, peak_ceiling * 0.045):
            continue
        candidates.append({
            "index": index,
            "time": time_value,
            "value": current,
            "prominence": prominence,
            "score": current * 0.35 + prominence,
        })

    peaks = []
    for item in sorted(candidates, key=lambda candidate: candidate["time"]):
        if peaks and item["time"] - peaks[-1]["time"] < min_distance:
            if item["score"] > peaks[-1]["score"]:
                peaks[-1] = item
            continue
        peaks.append(item)

    if not peaks:
        return points

    max_extra = 4 if duration < 0.34 else 7 if duration < 0.7 else 10
    max_extra += min(2, max(0, syllables - 1))
    existing = [
        {
            "time": clamp_number(float(point.get("time", start)), start, fill_end),
            "fill": clamp_number(float(point.get("fill", 0.0)), 0.0, 1.0),
            "hold": bool(point.get("hold")),
            "wave": bool(point.get("wave")),
        }
        for point in points
    ]
    extras = []

    def fill_at(time_value):
        return lyrics_cumulative_fill_at_time(shaped, cumulative, total, time_value)

    def add_extra(time_value, hold=False, priority=1):
        if not math.isfinite(time_value):
            return
        clean_time = clamp_number(float(time_value), start, fill_end)
        if clean_time <= start + 0.018 or clean_time >= fill_end - 0.018:
            return
        if any(abs(item["time"] - clean_time) < 0.018 for item in existing):
            return
        if any(abs(item["time"] - clean_time) < 0.018 for item in extras):
            return
        fill_value = fill_at(clean_time)
        if fill_value <= 0.025 or fill_value >= 0.975:
            return
        extras.append({
            "time": clean_time,
            "fill": fill_value,
            "hold": bool(hold),
            "priority": priority,
        })

    last_peak_index = 0
    for peak in peaks:
        peak_index = peak["index"]
        if peak["time"] - start >= 0.045:
            search_start = max(last_peak_index, 0)
            valley_items = list(range(search_start, peak_index))
            if valley_items:
                valley_index = min(valley_items, key=lambda item_index: weighted[item_index])
                valley_time = shaped[valley_index]["time"]
                valley_value = weighted[valley_index]
                if (
                    peak["time"] - valley_time >= 0.045
                    and valley_value <= peak["value"] * (0.58 + valley_depth * 0.08)
                ):
                    add_extra(valley_time, hold=True, priority=0)
        add_extra(peak["time"], hold=False, priority=2)
        last_peak_index = peak_index

    accepted = 0
    result = list(existing)
    for item in sorted(extras, key=lambda extra: (extra["time"], -extra["priority"], 0 if extra["hold"] else 1)):
        if accepted >= max_extra:
            break
        if any(abs(float(point.get("time", start)) - item["time"]) < 0.018 for point in result):
            continue
        next_point = {
            "time": item["time"],
            "fill": item["fill"],
        }
        if item["hold"]:
            next_point["hold"] = True
        else:
            next_point["wave"] = True
        result.append(next_point)
        accepted += 1
    return sorted(result, key=lambda item: item.get("time", start))


def lyrics_cumulative_fill_points(start, fill_end, word, feature_samples, valley_depth, strength):
    duration = fill_end - start
    if duration <= 0.055:
        return []
    shaped = lyrics_shaped_feature_window(start, fill_end, feature_samples, valley_depth)
    if len(shaped) < 3:
        return []

    cumulative = [0.0]
    total = 0.0
    for index in range(1, len(shaped)):
        previous = shaped[index - 1]
        current = shaped[index]
        delta = max(0.001, current["time"] - previous["time"])
        area = (previous["value"] + current["value"]) * 0.5 * delta
        total += area
        cumulative.append(total)
    if total <= 0:
        return []

    syllables = lyrics_word_syllable_count(word)
    targets = lyrics_fill_targets_for_word(word, syllables)
    points = [{"time": start, "fill": 0.0}]
    for target in targets:
        time_value = lyrics_cumulative_time_for_fill(shaped, cumulative, total, target)
        if not math.isfinite(time_value):
            continue
        fill_value = clamp_number(target + strength * 0.018 - valley_depth * 0.014, 0.12, 0.9)
        points.append({"time": time_value, "fill": fill_value, "wave": True})
    points.extend(lyrics_wave_curve_points(start, fill_end, word, shaped, cumulative, total, strength, valley_depth))
    points.append({"time": fill_end, "fill": 1.0})
    points = lyrics_wave_follow_points(points, shaped, cumulative, total, start, fill_end, strength, valley_depth)
    points = lyrics_wave_pulse_points(points, shaped, cumulative, total, start, fill_end, word, strength, valley_depth)
    points = lyrics_add_pause_hold_points(points, shaped, start, fill_end)
    points = lyrics_split_large_wave_segments(points, shaped, cumulative, total, start, fill_end)
    return points


def lyrics_soften_fill_point_jumps(points, start, fill_end):
    if len(points) < 3:
        return points
    duration = max(0.055, fill_end - start)
    if duration < 0.12:
        return points

    max_rate = max(8.4, 1.1 / duration)
    if duration < 0.22:
        max_rate = max(max_rate, 11.5)
    elif duration < 0.34:
        max_rate = max(max_rate, 9.8)

    shaped = []
    for point in sorted(points, key=lambda item: item.get("time", start)):
        shaped.append({
            "time": clamp_number(float(point.get("time", start)), start, fill_end),
            "fill": clamp_number(float(point.get("fill", 0.0)), 0.0, 1.0),
            "hold": bool(point.get("hold")),
            "wave": bool(point.get("wave")),
        })
    if len(shaped) < 3:
        return points

    fills = [item["fill"] for item in shaped]
    fills[0] = 0.0
    fills[-1] = 1.0

    for index in range(1, len(fills) - 1):
        delta_time = max(0.0, shaped[index]["time"] - shaped[index - 1]["time"])
        fills[index] = min(fills[index], fills[index - 1] + max_rate * delta_time)
        fills[index] = max(fills[index], fills[index - 1])

    for index in range(len(fills) - 2, 0, -1):
        if shaped[index].get("hold") and shaped[index].get("fill", 0.0) <= 0.001:
            fills[index] = 0.0
            continue
        delta_time = max(0.0, shaped[index + 1]["time"] - shaped[index]["time"])
        needed = fills[index + 1] - max_rate * delta_time
        if fills[index] < needed:
            relief = 0.08 if shaped[index].get("hold") else 0.0
            fills[index] = max(fills[index], needed - relief)
        early_ratio = (shaped[index]["time"] - start) / duration
        if early_ratio < 0.3 and shaped[index]["time"] <= start + 0.08:
            fills[index] = min(fills[index], 0.5)
        fills[index] = min(max(fills[index], fills[index - 1]), fills[index + 1])

    for index in range(1, len(fills) - 1):
        if shaped[index].get("hold") and shaped[index].get("fill", 0.0) <= 0.001:
            fills[index] = 0.0
            continue
        delta_time = max(0.0, shaped[index]["time"] - shaped[index - 1]["time"])
        cap = fills[index - 1] + max_rate * delta_time
        early_ratio = (shaped[index]["time"] - start) / duration
        if early_ratio < 0.3 and shaped[index]["time"] <= start + 0.08:
            cap = min(cap, 0.5)
        fills[index] = max(fills[index], fills[index - 1])
        fills[index] = min(fills[index], cap)

    softened = []
    for item, fill_value in zip(shaped, fills):
        next_item = {
            "time": round(item["time"], 3),
            "fill": round(clamp_number(fill_value, 0.0, 1.0), 3),
        }
        if item.get("hold"):
            next_item["hold"] = True
        if item.get("wave"):
            next_item["wave"] = True
        softened.append(next_item)
    return softened


def lyrics_split_final_fill_segments(points, start, fill_end, first_activity=math.nan):
    if len(points) < 2:
        return points
    result = []
    sorted_points = sorted(points, key=lambda item: item.get("time", start))
    for point in sorted_points:
        if not result:
            result.append(point)
            continue
        previous = result[-1]
        previous_time = float(previous.get("time", start))
        point_time = float(point.get("time", fill_end))
        previous_fill = float(previous.get("fill", 0.0))
        point_fill = float(point.get("fill", 0.0))
        gap = point_time - previous_time
        fill_delta = point_fill - previous_fill
        if gap > 0.145 and fill_delta > 0.16:
            split_count = int(math.ceil(max(gap / 0.095, fill_delta / 0.18))) - 1
            split_count = max(1, min(4, split_count))
            for split_index in range(1, split_count + 1):
                ratio = split_index / (split_count + 1)
                eased = ratio * ratio * (3 - 2 * ratio)
                time_value = previous_time + gap * ratio
                if time_value <= previous_time + 0.026 or time_value >= point_time - 0.026:
                    continue
                if math.isfinite(first_activity) and time_value < first_activity - 0.012:
                    continue
                result.append({
                    "time": round(time_value, 3),
                    "fill": round(clamp_number(previous_fill + fill_delta * eased, 0.0, 1.0), 3),
                    "wave": True,
                })
        result.append(point)
    return result


def lyrics_split_fast_fill_jumps(points, start, fill_end):
    if len(points) < 2:
        return points
    result = []
    sorted_points = sorted(points, key=lambda item: item.get("time", start))
    for point in sorted_points:
        if not result:
            result.append(point)
            continue
        previous = result[-1]
        previous_time = float(previous.get("time", start))
        point_time = float(point.get("time", fill_end))
        previous_fill = float(previous.get("fill", 0.0))
        point_fill = float(point.get("fill", 0.0))
        gap = point_time - previous_time
        fill_delta = point_fill - previous_fill
        if gap >= 0.006 and fill_delta > 0.42:
            rate = fill_delta / max(0.008, gap)
            should_split = (
                rate > 15.5
                or (gap <= 0.045 and fill_delta > 0.54)
                or (previous.get("hold") and gap <= 0.06 and fill_delta >= 0.5)
            )
            if should_split:
                min_step = 0.0025
                wanted_splits = max(1, min(4, int(math.ceil(fill_delta / 0.24)) - 1))
                available_splits = max(0, int(gap / min_step) - 1)
                split_count = min(wanted_splits, available_splits)
                if split_count < 1 and point_fill < 0.985 and fill_delta > 0.55 and gap <= 0.014:
                    point = {
                        **point,
                        "fill": round(clamp_number(previous_fill + min(0.52, fill_delta * 0.72), 0.0, 0.96), 3),
                    }
                    point_fill = float(point.get("fill", point_fill))
                    fill_delta = point_fill - previous_fill
                elif split_count >= 1:
                    inserted_split = False
                    for split_index in range(1, split_count + 1):
                        ratio = split_index / (split_count + 1)
                        eased = ratio * ratio * (3 - 2 * ratio)
                        time_value = previous_time + gap * ratio
                        if time_value < previous_time + min_step or time_value > point_time - min_step:
                            continue
                        result.append({
                            "time": round(time_value, 3),
                            "fill": round(clamp_number(previous_fill + fill_delta * eased, 0.0, 1.0), 3),
                            "wave": True,
                        })
                        inserted_split = True
                    if not inserted_split and point_fill < 0.985 and fill_delta > 0.55 and gap <= 0.014:
                        point = {
                            **point,
                            "fill": round(clamp_number(previous_fill + min(0.52, fill_delta * 0.72), 0.0, 0.96), 3),
                        }
        result.append(point)
    return result


def lyrics_delay_line_start_fill_points(points, start, fill_end, first_activity):
    if not math.isfinite(first_activity) or first_activity <= 0.045 or fill_end <= start + 0.045:
        return points
    lead_hold = clamp_number(first_activity - start, 0.0, 1.0)
    start_guard = clamp_number(lead_hold * 0.22, 0.018, 0.035)
    if first_activity >= fill_end - 0.012:
        hold_time = fill_end - clamp_number((fill_end - start) * 0.26, 0.026, 0.046)
    else:
        hold_time = first_activity - start_guard
    hold_time = clamp_number(hold_time, start + 0.028, fill_end - 0.026)
    if hold_time <= start + 0.024 or hold_time >= fill_end - 0.022:
        return points
    delayed = []
    inserted = False
    for point in sorted(points, key=lambda item: item.get("time", start)):
        time_value = float(point.get("time", start))
        next_point = dict(point)
        if time_value <= hold_time:
            next_point["fill"] = 0.0
            next_point["hold"] = True
        if not inserted and time_value > hold_time:
            delayed.append({
                "time": round(hold_time, 3),
                "fill": 0.0,
                "hold": True,
            })
            inserted = True
        delayed.append(next_point)
    if not inserted:
        delayed.append({
            "time": round(hold_time, 3),
            "fill": 0.0,
            "hold": True,
        })
    normalized = []
    for point in sorted(delayed, key=lambda item: item.get("time", start)):
        time_value = round(clamp_number(float(point.get("time", start)), start, fill_end), 3)
        fill_value = round(clamp_number(float(point.get("fill", 0.0)), 0.0, 1.0), 3)
        if normalized and time_value <= normalized[-1]["time"] + 0.006:
            previous_fill = float(normalized[-1].get("fill", 0.0))
            keep_separate = (
                fill_value - previous_fill > 0.04
                and (normalized[-1].get("hold") or point.get("hold") or point.get("wave"))
                and time_value > normalized[-1]["time"]
            )
            if keep_separate:
                next_point = {
                    "time": time_value,
                    "fill": fill_value,
                }
                if point.get("hold"):
                    next_point["hold"] = True
                if point.get("wave"):
                    next_point["wave"] = True
                normalized.append(next_point)
                continue
            normalized[-1]["time"] = max(normalized[-1]["time"], time_value)
            normalized[-1]["fill"] = max(normalized[-1]["fill"], fill_value)
            if point.get("hold"):
                normalized[-1]["hold"] = True
            if point.get("wave"):
                normalized[-1]["wave"] = True
            continue
        next_point = {
            "time": time_value,
            "fill": fill_value,
        }
        if point.get("hold"):
            next_point["hold"] = True
        if point.get("wave"):
            next_point["wave"] = True
        normalized.append(next_point)
    return normalized


def lyrics_insert_fallback_wave_point(points, start, fill_end, feature_samples, valley_depth, strength):
    if len(points) < 2 or any(point.get("wave") for point in points):
        return points
    duration = fill_end - start
    if duration <= 0.075 or not feature_samples:
        return points
    shaped = lyrics_shaped_feature_window(start, fill_end, feature_samples, valley_depth)
    if len(shaped) < 3:
        return points
    active_items = [
        item
        for item in shaped
        if item.get("active", 0.0) >= 0.08 or item.get("value", 0.0) >= 0.016
    ]
    if not active_items:
        return points

    peak = max(active_items, key=lambda item: item.get("value", 0.0) + item.get("active", 0.0) * 0.018)
    first_active = active_items[0]["time"]
    peak_time = peak["time"]
    if peak_time <= start + 0.018:
        peak_time = first_active + min(0.035, max(0.018, duration * 0.24))
    wave_time = clamp_number(
        peak_time,
        start + min(0.052, max(0.018, duration * 0.16)),
        fill_end - min(0.022, max(0.012, duration * 0.12)),
    )
    if not math.isfinite(wave_time) or wave_time <= start + 0.014 or wave_time >= fill_end - 0.012:
        return points
    if any(abs(float(point.get("time", start)) - wave_time) < 0.014 for point in points):
        return points

    time_ratio = (wave_time - start) / max(0.055, duration)
    fill_value = clamp_number(
        0.28 + time_ratio * 0.46 + strength * 0.055 - valley_depth * 0.04,
        0.28,
        0.82,
    )
    result = list(points)
    result.append({
        "time": round(wave_time, 3),
        "fill": round(fill_value, 3),
        "wave": True,
    })
    return sorted(result, key=lambda item: item.get("time", start))


def lyrics_fill_value_from_points(points, time_value, start, fill_end):
    clean = sorted(
        (
            {
                "time": clamp_number(float(point.get("time", start)), start, fill_end),
                "fill": clamp_number(float(point.get("fill", 0.0)), 0.0, 1.0),
            }
            for point in points or []
        ),
        key=lambda item: item["time"],
    )
    if not clean:
        return 0.0
    if time_value <= clean[0]["time"]:
        return clean[0]["fill"]
    if time_value >= clean[-1]["time"]:
        return clean[-1]["fill"]
    for previous, current in zip(clean, clean[1:]):
        if time_value > current["time"]:
            continue
        span = max(0.001, current["time"] - previous["time"])
        ratio = clamp_number((time_value - previous["time"]) / span, 0.0, 1.0)
        return clamp_number(previous["fill"] + (current["fill"] - previous["fill"]) * ratio, 0.0, 1.0)
    return clean[-1]["fill"]


def lyrics_add_explicit_pause_hold_points(points, start, fill_end, pause_items=None):
    if len(points) < 2 or not pause_items:
        return points

    hold_ranges = []
    for item in pause_items or []:
        time_value = float(item.get("time", math.nan))
        left = float(item.get("left", math.nan))
        right = float(item.get("right", math.nan))
        gap = float(item.get("gap", math.nan))
        depth = float(item.get("depth", 0.0))
        if not math.isfinite(time_value):
            continue
        if not math.isfinite(left) or not math.isfinite(right):
            if math.isfinite(gap):
                left = time_value - gap * 0.5
                right = time_value + gap * 0.5
            else:
                continue
        if not math.isfinite(gap):
            gap = right - left
        if gap < 0.052 or (depth < 0.42 and gap < 0.075):
            continue
        hold_start = clamp_number(left + min(0.014, gap * 0.16), start + 0.018, fill_end - 0.018)
        hold_end = clamp_number(right - min(0.012, gap * 0.12), hold_start + 0.022, fill_end - 0.012)
        if hold_end <= hold_start + 0.02:
            continue
        if hold_start >= fill_end - 0.014 or hold_end <= start + 0.014:
            continue
        fill_value = lyrics_fill_value_from_points(points, hold_start, start, fill_end)
        release_floor = 0.032 if left < start < right else 0.055
        if fill_end - hold_end < release_floor and fill_value < 0.74:
            adjusted_end = fill_end - release_floor
            if adjusted_end <= hold_start + 0.022:
                continue
            hold_end = adjusted_end
        hold_ranges.append({
            "start": hold_start,
            "end": hold_end,
            "fill": fill_value,
            "depth": depth,
            "releaseFloor": release_floor,
        })

    if not hold_ranges:
        return points

    result = []
    for point in points:
        point_time = float(point.get("time", start))
        inside_hold = any(
            item["start"] - 0.006 < point_time < item["end"] + max(0.006, item.get("releaseFloor", 0.04) * 0.45)
            for item in hold_ranges
        )
        if not inside_hold:
            result.append(point)

    for item in hold_ranges:
        fill_value = round(clamp_number(item["fill"], 0.0, 1.0), 3)
        result.append({
            "time": round(item["start"], 3),
            "fill": fill_value,
            "hold": True,
        })
        result.append({
            "time": round(item["end"], 3),
            "fill": fill_value,
            "hold": True,
        })

    return sorted(result, key=lambda point: point.get("time", start))


def lyrics_add_activity_gap_hold_points(points, start, fill_end, feature_samples=None, valley_depth=0.0, activity_segments=None):
    if len(points or []) < 2 or not feature_samples:
        return points

    raw_segments = activity_segments
    if raw_segments is None:
        raw_segments = lyrics_feature_activity_segments(start, fill_end, feature_samples, valley_depth)
    segments = []
    for segment in raw_segments:
        segment_start = float(segment.get("start", fill_end))
        segment_end = float(segment.get("end", segment_start))
        segment_peak = float(segment.get("peak", 0.0))
        if segment_end < start - 0.001 or segment_start > fill_end + 0.05:
            continue
        has_pulse = segment_end - segment_start >= 0.001 and segment_peak >= 0.24
        has_body = segment_end > start + 0.012
        inside_fill = segment_start < fill_end - 0.012
        near_tail = fill_end - 0.012 <= segment_start <= fill_end + 0.05
        if (has_pulse or has_body) and (inside_fill or near_tail):
            segments.append(segment)
    segments.sort(key=lambda item: float(item.get("start", start)))
    if len(segments) < 2:
        return points

    hold_ranges = []
    for previous, current in zip(segments, segments[1:]):
        previous_end = float(previous.get("end", start))
        current_start = float(current.get("start", fill_end))
        gap = current_start - previous_end
        if gap < 0.055:
            continue
        hold_start = clamp_number(
            previous_end + min(0.014, gap * 0.22),
            start + 0.016,
            fill_end - 0.014,
        )
        hold_end_target = min(current_start - min(0.018, gap * 0.24), fill_end - 0.008)
        hold_end = clamp_number(
            hold_end_target,
            hold_start + 0.024,
            fill_end - 0.008,
        )
        if hold_end <= hold_start + 0.024:
            continue
        fill_value = lyrics_fill_value_from_points(points, hold_start, start, fill_end)
        hold_ranges.append({
            "start": hold_start,
            "end": hold_end,
            "fill": fill_value,
        })

    if not hold_ranges:
        return points

    result = []
    for point in points:
        point_time = float(point.get("time", start))
        if any(item["start"] - 0.004 < point_time < item["end"] + 0.004 for item in hold_ranges):
            continue
        result.append(point)

    for item in hold_ranges:
        fill_value = round(clamp_number(item["fill"], 0.0, 1.0), 3)
        result.append({
            "time": round(item["start"], 3),
            "fill": fill_value,
            "hold": True,
        })
        result.append({
            "time": round(item["end"], 3),
            "fill": fill_value,
            "hold": True,
        })

    return sorted(result, key=lambda point: point.get("time", start))


def lyrics_normalize_fill_points(points, start, fill_end):
    normalized = []
    for point in sorted(points or [], key=lambda item: item.get("time", start)):
        time_value = round(clamp_number(float(point.get("time", start)), start, fill_end), 3)
        fill_value = round(clamp_number(float(point.get("fill", 0.0)), 0.0, 1.0), 3)
        if normalized and time_value <= normalized[-1]["time"] + 0.006:
            previous_fill = float(normalized[-1].get("fill", 0.0))
            keep_separate = (
                fill_value - previous_fill > 0.04
                and (normalized[-1].get("hold") or point.get("hold") or point.get("wave"))
                and time_value > normalized[-1]["time"]
            )
            if keep_separate:
                next_point = {
                    "time": time_value,
                    "fill": fill_value,
                }
                if point.get("hold"):
                    next_point["hold"] = True
                if point.get("wave"):
                    next_point["wave"] = True
                normalized.append(next_point)
                continue
            normalized[-1]["fill"] = max(normalized[-1]["fill"], fill_value)
            if point.get("hold"):
                normalized[-1]["hold"] = True
            if point.get("wave"):
                normalized[-1]["wave"] = True
            continue
        if normalized and fill_value < normalized[-1]["fill"]:
            fill_value = normalized[-1]["fill"]
        next_point = {
            "time": time_value,
            "fill": fill_value,
        }
        if point.get("hold"):
            next_point["hold"] = True
        if point.get("wave"):
            next_point["wave"] = True
        normalized.append(next_point)
    if normalized:
        normalized[0]["time"] = round(start, 3)
        normalized[0]["fill"] = 0.0
        normalized[-1]["time"] = round(fill_end, 3)
        normalized[-1]["fill"] = 1.0
    return normalized


def lyrics_mark_motion_fill_points(points):
    if not points:
        return points
    marked = [dict(point) for point in points]
    if len(marked) < 2:
        return marked

    for index in range(1, len(marked)):
        previous_fill = float(marked[index - 1].get("fill", 0.0))
        current_fill = float(marked[index].get("fill", 0.0))
        incoming_motion = current_fill - previous_fill
        if incoming_motion >= 0.075:
            marked[index]["wave"] = True
        if marked[index - 1].get("hold") and marked[index].get("hold") and incoming_motion > 0.08:
            marked[index].pop("hold", None)
            marked[index]["wave"] = True

    for index in range(1, len(marked) - 1):
        current_fill = float(marked[index].get("fill", 0.0))
        next_fill = float(marked[index + 1].get("fill", current_fill))
        if next_fill - current_fill >= 0.12:
            marked[index]["wave"] = True
    return marked


def lyrics_word_fill_points(start, fill_end, word, peak_items, valley_depth, strength, feature_samples=None, line_first_activity=math.nan, pause_items=None, activity_segments=None):
    start = float(start)
    fill_end = float(fill_end)
    if fill_end <= start + 0.055:
        return [{"time": round(start, 3), "fill": 0.0}, {"time": round(fill_end, 3), "fill": 1.0}]

    duration = fill_end - start
    syllables = lyrics_word_syllable_count(word)
    cumulative_points = lyrics_cumulative_fill_points(start, fill_end, word, feature_samples, valley_depth, strength)
    used_cumulative_points = bool(cumulative_points)
    if cumulative_points:
        points = cumulative_points
    else:
        points = [{"time": start, "fill": 0.0}]
        usable_peaks = sorted(
            (
                item
                for item in peak_items
                if start + min(0.035, duration * 0.35) <= item.get("time", -999) <= fill_end - min(0.018, duration * 0.18)
            ),
            key=lambda item: item.get("time", 0),
        )
        max_points = max(1, min(4, syllables + 1))
        if len(usable_peaks) > max_points:
            usable_peaks = sorted(usable_peaks, key=lambda item: item.get("strength", 0), reverse=True)[:max_points]
            usable_peaks.sort(key=lambda item: item.get("time", 0))

        if usable_peaks:
            total_strength = sum(max(0.14, item.get("strength", 0.0)) for item in usable_peaks) or 1.0
            progress = 0.0
            for index, item in enumerate(usable_peaks):
                portion = max(0.14, item.get("strength", 0.0)) / total_strength
                progress += portion
                time_ratio = clamp_number((item.get("time", start) - start) / max(0.055, duration), 0.0, 1.0)
                fill = 0.12 + time_ratio * 0.56 + progress * 0.2 + strength * 0.045
                if index == 0:
                    fill = min(fill, 0.42 + time_ratio * 0.26 + max(0, syllables - 1) * 0.03)
                fill = clamp_number(fill, 0.2 + index * 0.06, 0.9)
                points.append({"time": item.get("time", start), "fill": fill, "wave": True})
        else:
            count = max(1, syllables)
            for index in range(count):
                ratio = (index + 1) / (count + 1)
                time_ratio = 0.34 + ratio * 0.44
                fill_ratio = 0.18 + ratio * (0.52 + min(0.08, strength * 0.08))
                if count == 1:
                    time_ratio = 0.42 - min(0.08, valley_depth * 0.05)
                    fill_ratio = 0.48 + min(0.08, strength * 0.06)
                points.append({
                    "time": start + duration * clamp_number(time_ratio, 0.22, 0.86),
                    "fill": clamp_number(fill_ratio, 0.18, 0.9),
                })

        if duration >= 0.13:
            late_time = start + duration * (0.76 if valley_depth < 0.56 else 0.68)
            if all(abs(point.get("time", start) - late_time) > duration * 0.12 for point in points):
                points.append({
                    "time": late_time,
                    "fill": clamp_number(0.76 + strength * 0.08 - valley_depth * 0.06, 0.62, 0.88),
                    "wave": True,
                })

        points.append({"time": fill_end, "fill": 1.0})
    if not used_cumulative_points and feature_samples:
        shaped_points = lyrics_shaped_feature_window(start, fill_end, feature_samples, valley_depth)
        if len(shaped_points) >= 3:
            points = lyrics_add_pause_hold_points(points, shaped_points, start, fill_end)
    clean = []
    last_fill = -1.0
    close_merge_window = 0.022
    for point in sorted(points, key=lambda item: item.get("time", start)):
        time_value = clamp_number(float(point.get("time", start)), start, fill_end)
        fill_value = clamp_number(float(point.get("fill", 0)), 0, 1)
        is_hold_point = bool(point.get("hold"))
        is_wave_point = bool(point.get("wave"))
        if clean and time_value <= clean[-1]["time"] + close_merge_window:
            if (
                len(clean) == 1
                and clean[-1]["time"] <= round(start, 3) + 0.002
                and clean[-1]["fill"] <= 0.001
                and fill_value > 0.02
            ):
                delayed_time = min(fill_end, start + max(0.035, duration * 0.18))
                if delayed_time > clean[-1]["time"] + 0.014:
                    time_value = delayed_time
                    fill_value = min(fill_value, 0.42 + min(0.05, strength * 0.05))
                else:
                    continue
            else:
                clean[-1]["fill"] = round(max(clean[-1]["fill"], fill_value), 3)
                if fill_value >= 1:
                    clean[-1]["time"] = round(fill_end, 3)
                if is_wave_point:
                    clean[-1]["wave"] = True
                continue
        if clean and time_value <= clean[-1]["time"] + close_merge_window:
            clean[-1]["fill"] = round(max(clean[-1]["fill"], fill_value), 3)
            if fill_value >= 1:
                clean[-1]["time"] = round(fill_end, 3)
            if is_wave_point:
                clean[-1]["wave"] = True
            continue
        if clean and is_hold_point and fill_value < last_fill:
            fill_value = last_fill
        elif clean and not is_hold_point and fill_value < last_fill + 0.018:
            fill_value = min(1.0, last_fill + 0.018)
        clean_point = {"time": round(time_value, 3), "fill": round(fill_value, 3)}
        if is_hold_point:
            clean_point["hold"] = True
        if is_wave_point:
            clean_point["wave"] = True
        clean.append(clean_point)
        last_fill = fill_value
    if not clean or clean[-1]["time"] < round(fill_end, 3) - 0.014:
        clean.append({"time": round(fill_end, 3), "fill": 1.0})
    else:
        clean[-1] = {"time": round(fill_end, 3), "fill": 1.0}
    clean = lyrics_insert_fallback_wave_point(clean, start, fill_end, feature_samples, valley_depth, strength)
    clean = lyrics_add_explicit_pause_hold_points(clean, start, fill_end, pause_items)
    clean = lyrics_normalize_fill_points(clean, start, fill_end)
    clean = lyrics_insert_fallback_wave_point(clean, start, fill_end, feature_samples, valley_depth, strength)
    clean = lyrics_normalize_fill_points(clean, start, fill_end)
    if len(clean) >= 2:
        first_gap = clean[1]["time"] - clean[0]["time"]
        first_is_final = clean[1]["fill"] >= 0.985 and clean[1]["time"] >= round(fill_end, 3) - 0.002
        if first_is_final and first_gap >= 0.056:
            softened = round(0.42 + min(0.06, strength * 0.05), 3)
            insert_time = clean[0]["time"] + clamp_number(first_gap * 0.55, 0.032, 0.052)
            if insert_time <= clean[1]["time"] - 0.018:
                clean.insert(1, {"time": round(insert_time, 3), "fill": softened})
            else:
                clean[1]["fill"] = softened
        early_cap_time = start + max(0.12, duration * 0.4)
        if clean[1]["time"] <= early_cap_time and clean[1]["fill"] > 0.52:
            softened = round(0.42 + min(0.06, strength * 0.05), 3)
            if first_is_final and first_gap >= 0.056:
                insert_time = clean[0]["time"] + clamp_number(first_gap * 0.55, 0.032, 0.052)
                if insert_time <= clean[1]["time"] - 0.018:
                    clean.insert(1, {"time": round(insert_time, 3), "fill": softened})
                else:
                    clean[1]["fill"] = softened
            else:
                clean[1]["fill"] = softened
    clean = lyrics_delay_line_start_fill_points(clean, start, fill_end, line_first_activity)
    clean = lyrics_soften_fill_point_jumps(clean, start, fill_end)
    clean = lyrics_split_final_fill_segments(clean, start, fill_end, line_first_activity)
    clean = lyrics_split_fast_fill_jumps(clean, start, fill_end)
    clean = lyrics_add_explicit_pause_hold_points(clean, start, fill_end, pause_items)
    clean = lyrics_add_activity_gap_hold_points(clean, start, fill_end, feature_samples, valley_depth, activity_segments)
    clean = lyrics_normalize_fill_points(clean, start, fill_end)
    clean = lyrics_split_fast_fill_jumps(clean, start, fill_end)
    clean = lyrics_add_activity_gap_hold_points(clean, start, fill_end, feature_samples, valley_depth, activity_segments)
    clean = lyrics_normalize_fill_points(clean, start, fill_end)
    clean = lyrics_split_fast_fill_jumps(clean, start, fill_end)
    clean = lyrics_add_activity_gap_hold_points(clean, start, fill_end, feature_samples, valley_depth, activity_segments)
    clean = lyrics_split_fast_fill_jumps(clean, start, fill_end)
    return lyrics_mark_motion_fill_points(clean)


def lyric_feature_near_time(items, time_value, radius, key):
    best = 0.0
    if radius <= 0:
        return best
    for item in items or []:
        item_time = item.get("time", math.nan)
        if not math.isfinite(item_time):
            continue
        distance = abs(item_time - time_value)
        if distance > radius:
            continue
        weight = 1.0 - distance / radius
        best = max(best, item.get(key, 0.0) * weight)
    return best


def lyrics_word_center_peak_bonus(word, start, end, peak_items, peak_scale):
    slot = end - start
    if slot <= 0 or not peak_items:
        return 0.0
    center = start + slot * lyrics_word_center_ratio(word)
    radius = clamp_number(slot * 0.56, 0.075, 0.17)
    near_peak = lyric_feature_near_time(peak_items, center, radius, "strength") / max(peak_scale, 0.0001)
    syllables = lyrics_word_syllable_count(word)
    weight = 0.16 + min(0.04, max(0, syllables - 1) * 0.018)
    if lyrics_light_word(lyrics_clean_word(word)):
        weight *= 0.72
    return near_peak * weight


def lyrics_feature_boundary_targets(feature_samples, duration, ratios):
    if not feature_samples or not ratios:
        return []
    window = [
        {
            "time": clamp_number(float(item.get("time", 0.0)), 0.0, duration),
            "value": max(0.0, float(item.get("value", 0.0))),
        }
        for item in feature_samples
        if 0 <= item.get("time", -999) <= duration
    ]
    if len(window) < 3:
        return []
    window.sort(key=lambda item: item["time"])
    if window[0]["time"] > 0:
        window.insert(0, {"time": 0.0, "value": window[0]["value"]})
    if window[-1]["time"] < duration:
        window.append({"time": duration, "value": window[-1]["value"]})

    shaped = []
    for item in window:
        time_ratio = item["time"] / max(0.055, duration)
        taper = 0.78 + 0.22 * math.sin(math.pi * clamp_number(time_ratio, 0.0, 1.0))
        shaped.append({
            "time": item["time"],
            "value": 0.035 + math.pow(item["value"], 1.02) * taper,
        })

    cumulative = [0.0]
    total = 0.0
    for index in range(1, len(shaped)):
        previous = shaped[index - 1]
        current = shaped[index]
        delta = max(0.001, current["time"] - previous["time"])
        total += (previous["value"] + current["value"]) * 0.5 * delta
        cumulative.append(total)
    if total <= 0:
        return []

    targets = []
    cursor = 1
    for ratio in ratios:
        wanted = total * clamp_number(ratio, 0.0, 1.0)
        while cursor < len(cumulative) - 1 and cumulative[cursor] < wanted:
            cursor += 1
        previous_index = max(0, cursor - 1)
        previous_total = cumulative[previous_index]
        current_total = cumulative[cursor]
        previous_time = shaped[previous_index]["time"]
        current_time = shaped[cursor]["time"]
        local_ratio = 0.0 if current_total <= previous_total else (wanted - previous_total) / (current_total - previous_total)
        targets.append(previous_time + (current_time - previous_time) * clamp_number(local_ratio, 0.0, 1.0))
    return targets


def lyrics_boundary_candidates(target, duration, min_time, max_time, peaks, valleys, extra_targets=None):
    candidates = {round(clamp_number(target, min_time, max_time), 4)}
    for item in extra_targets or []:
        if math.isfinite(item) and abs(item - target) <= max(0.18, duration * 0.12):
            candidates.add(round(clamp_number(item, min_time, max_time), 4))
    for item in valleys or []:
        time_value = item.get("time", math.nan)
        if math.isfinite(time_value) and abs(time_value - target) <= 0.26:
            candidates.add(round(clamp_number(time_value, min_time, max_time), 4))
    for item in peaks or []:
        time_value = item.get("time", math.nan)
        if math.isfinite(time_value) and abs(time_value - target) <= 0.2:
            candidates.add(round(clamp_number(time_value - 0.018, min_time, max_time), 4))
            candidates.add(round(clamp_number(time_value, min_time, max_time), 4))
    return sorted(candidates)


def lyrics_word_boundaries(text, duration, peaks, valleys=None, feature_samples=None):
    words = lyrics_word_tokens(text)
    if not words:
        return [0.0, round(duration, 3)]
    weights = [lyrics_word_weight(word) for word in words]
    total_weight = sum(weights) or 1
    min_gap = min(0.12, max(0.055, duration / max(1, len(words) * 2.1)))
    expected_slots = [duration * weight / total_weight for weight in weights]
    target_boundaries = []
    target_ratios = []
    cumulative = 0.0
    valleys = valleys or []
    pause_items = lyrics_feature_pause_boundaries(feature_samples, duration)
    active_boundary_shape = lyrics_shaped_feature_window(0.0, duration, feature_samples, 0.0)
    first_activity = lyrics_first_activity_time(feature_samples, duration)
    valley_items = [
        item
        for item in valleys
        if math.isfinite(item.get("time", math.nan)) and 0 < item.get("time", 0) < duration
    ] + [
        item
        for item in pause_items
        if math.isfinite(item.get("time", math.nan)) and 0 < item.get("time", 0) < duration
    ]
    peak_items = [
        item
        for item in peaks or []
        if math.isfinite(item.get("time", math.nan)) and 0 < item.get("time", 0) < duration
    ]
    peak_scale = max((item.get("strength", 0) for item in peak_items), default=1.0) or 1.0

    for weight in weights[:-1]:
        cumulative += weight
        target_ratios.append(cumulative / total_weight)
        target_boundaries.append(duration * cumulative / total_weight)

    if not target_boundaries:
        return [0.0, round(duration, 3)]

    audio_targets = lyrics_feature_boundary_targets(feature_samples, duration, target_ratios)
    if len(audio_targets) != len(target_boundaries):
        audio_targets = [math.nan for _ in target_boundaries]
    blended_targets = []
    for text_target, audio_target in zip(target_boundaries, audio_targets):
        if not math.isfinite(audio_target):
            blended_targets.append(text_target)
            continue
        delta = abs(audio_target - text_target)
        audio_pull = 0.42 if delta <= max(0.16, duration * 0.08) else 0.28
        blended_targets.append(text_target * (1 - audio_pull) + audio_target * audio_pull)

    candidate_sets = []
    for index, target in enumerate(blended_targets, start=1):
        min_time = min_gap * index
        max_time = duration - min_gap * (len(words) - index)
        if index == 1 and math.isfinite(first_activity) and first_activity > 0.055:
            min_time = max(min_time, first_activity + clamp_number(expected_slots[0] * 0.18, 0.035, 0.075))
            min_time = min(min_time, max_time)
        extras = [target_boundaries[index - 1], audio_targets[index - 1]]
        candidate_sets.append(lyrics_boundary_candidates(target, duration, min_time, max_time, peak_items, valley_items, extras))

    states = [{"time": 0.0, "cost": 0.0, "path": [0.0]}]
    for boundary_index, candidates in enumerate(candidate_sets, start=1):
        next_states = []
        target = blended_targets[boundary_index - 1]
        text_target = target_boundaries[boundary_index - 1]
        audio_target = audio_targets[boundary_index - 1]
        expected = expected_slots[boundary_index - 1]
        for candidate in candidates:
            best_state = None
            for state in states:
                previous_time = state["time"]
                if candidate <= previous_time + min_gap * 0.92:
                    continue
                slot = candidate - previous_time
                slot_scale = max(0.055, expected * 0.62)
                slot_cost = ((slot - expected) / slot_scale) ** 2
                target_scale = max(0.06, expected * 0.9)
                target_cost = ((candidate - target) / target_scale) ** 2 * 0.36
                text_cost = ((candidate - text_target) / max(0.07, expected * 1.15)) ** 2 * 0.12
                audio_cost = 0.0
                if math.isfinite(audio_target):
                    audio_cost = ((candidate - audio_target) / max(0.08, expected * 1.2)) ** 2 * 0.16
                valley_bonus = lyric_feature_near_time(valley_items, candidate, 0.13, "depth") * 0.78
                pause_bonus = lyric_feature_near_time(pause_items, candidate, 0.16, "depth") * 0.42
                active_penalty = lyrics_active_boundary_penalty(active_boundary_shape, candidate)
                peak_bonus = lyric_feature_near_time(peak_items, candidate + 0.018, 0.11, "strength") / peak_scale * 0.36
                center_bonus = lyrics_word_center_peak_bonus(
                    words[boundary_index - 1],
                    previous_time,
                    candidate,
                    peak_items,
                    peak_scale,
                )
                cost = (
                    state["cost"]
                    + slot_cost
                    + target_cost
                    + text_cost
                    + audio_cost
                    + active_penalty
                    - valley_bonus
                    - pause_bonus
                    - peak_bonus
                    - center_bonus
                )
                if best_state is None or cost < best_state["cost"]:
                    best_state = {"time": candidate, "cost": cost, "path": state["path"] + [candidate]}
            if best_state:
                next_states.append(best_state)
        states = sorted(next_states, key=lambda item: item["cost"])[:24] or states

    best_final = None
    for state in states:
        final_slot = duration - state["time"]
        if final_slot < min_gap * 0.92:
            continue
        expected = expected_slots[-1]
        slot_scale = max(0.055, expected * 0.62)
        center_bonus = lyrics_word_center_peak_bonus(
            words[-1],
            state["time"],
            duration,
            peak_items,
            peak_scale,
        )
        cost = state["cost"] + ((final_slot - expected) / slot_scale) ** 2 - center_bonus
        if best_final is None or cost < best_final["cost"]:
            best_final = {"cost": cost, "path": state["path"] + [duration]}

    boundaries = best_final["path"] if best_final else [0.0, *blended_targets, duration]
    return [round(value, 3) for value in boundaries]


def lyrics_word_spans(text, duration, boundaries, peaks, valleys=None, feature_samples=None, pause_items=None):
    words = lyrics_word_tokens(text)
    if not words:
        return []
    valleys = valleys or []
    peak_strengths = [item.get("strength", 0) for item in peaks if math.isfinite(item.get("strength", math.nan))]
    max_peak = max(peak_strengths) if peak_strengths else 0
    line_first_activity = lyrics_first_activity_time(feature_samples, duration)
    spans = []
    for index, word in enumerate(words):
        start = float(boundaries[index]) if index < len(boundaries) else 0.0
        end = float(boundaries[index + 1]) if index + 1 < len(boundaries) else float(duration)
        if end <= start:
            end = start + 0.08
        slot = end - start
        punctuation_pause = 0.0
        if re.search(r"[.!?]$", word):
            punctuation_pause = 0.22
        elif re.search(r"[,;:]$", word):
            punctuation_pause = 0.16
        elif re.search(r"[)]$", word):
            punctuation_pause = 0.08

        slot_peak_items = [
            item
            for item in peaks
            if start - 0.04 <= item.get("time", -999) <= end + 0.04
        ]
        slot_valleys = [
            item
            for item in valleys
            if start + slot * 0.42 <= item.get("time", -999) <= end + 0.08
        ]
        slot_pause_items = [
            item
            for item in pause_items or []
            if (
                start + 0.035 <= item.get("time", -999) <= end - 0.025
                or start + 0.035 <= item.get("left", -999) <= end - 0.025
                or start + 0.035 <= item.get("right", -999) <= end - 0.025
            )
        ]
        valley_depth = max((item.get("depth", 0) for item in slot_valleys), default=0.0)
        strength = max((item.get("strength", 0) for item in slot_peak_items), default=0) / max_peak if max_peak > 0 and slot_peak_items else 0.48
        strength = clamp_number(strength, 0.18, 1.0)
        activity_segments = lyrics_feature_activity_segments(start, end, feature_samples, valley_depth)
        activity_bounds = lyrics_activity_bounds_from_segments(activity_segments)
        activity_end = None
        if activity_bounds:
            activity_end = clamp_number(
                activity_bounds.get("end", end) + min(0.06, max(0.024, slot * 0.11)),
                start + 0.055,
                end,
            )

        syllables = lyrics_word_syllable_count(word)
        fill_ratio = 0.78 + min(0.1, max(0, syllables - 1) * 0.04)
        clean = lyrics_clean_word(word)
        if lyrics_light_word(clean):
            fill_ratio = min(fill_ratio, 0.62)
        if len(slot_peak_items) >= 2:
            fill_ratio = max(fill_ratio, 0.84)
        if punctuation_pause > 0:
            fill_ratio = min(fill_ratio, 0.7)
        if strength > 0.72:
            fill_ratio = max(0.62, fill_ratio - 0.08)
        if valley_depth > 0.55:
            fill_ratio = max(0.58, fill_ratio - min(0.14, valley_depth * 0.12))

        fill_end = start + slot * fill_ratio
        fill_end = min(fill_end, end - min(0.025, slot * 0.16))
        if punctuation_pause > 0:
            fill_end = min(fill_end, end - min(slot * 0.28, punctuation_pause))
        if valley_depth > 0.55:
            fill_end = min(fill_end, end - min(slot * 0.22, 0.08 + valley_depth * 0.08))
        minimum_fill = min(slot * 0.88, max(0.09, slot * 0.58))
        if lyrics_light_word(clean):
            minimum_fill = min(slot * 0.78, max(0.07, slot * 0.52))
        if activity_end is not None:
            voiced_floor = max(0.075, min(slot * 0.94, activity_end - start + min(0.018, slot * 0.07)))
            ratio_floor = slot * (0.34 if lyrics_light_word(clean) else 0.4)
            activity_floor = max(voiced_floor, ratio_floor)
            activity_progress = (activity_end - start) / max(0.055, slot)
            if activity_progress < 0.48 and len(activity_segments) <= 1:
                minimum_fill = min(minimum_fill, activity_floor)
            else:
                minimum_fill = max(minimum_fill, activity_floor)
        fill_end = max(start + minimum_fill, fill_end)
        fill_end = min(fill_end, end)
        if activity_end is not None:
            adjust_threshold = max(0.018, slot * 0.045)
            if activity_end < fill_end - adjust_threshold:
                fill_end = max(start + minimum_fill, activity_end)
            elif activity_end > fill_end + max(0.026, slot * 0.065):
                latest_fill_end = end - min(0.008, slot * 0.045)
                if latest_fill_end > fill_end:
                    pull = 0.88 if strength >= 0.48 else 0.72
                    target = clamp_number(activity_end, fill_end, latest_fill_end)
                    fill_end = fill_end * (1 - pull) + target * pull
        if activity_segments:
            tail_segment = activity_segments[-1]
            tail_start = float(tail_segment.get("start", end))
            tail_end = float(tail_segment.get("end", tail_start))
            if tail_end > fill_end and tail_start >= fill_end - max(0.035, slot * 0.08):
                tail_target = min(end - min(0.004, slot * 0.025), tail_end)
                if tail_target > fill_end:
                    fill_end = tail_target
        if index == 0 and math.isfinite(line_first_activity) and line_first_activity > start + 0.045:
            latest_fill_end = end - min(0.018, slot * 0.12)
            if line_first_activity < latest_fill_end:
                guarded_fill_end = line_first_activity + clamp_number(slot * 0.16, 0.024, 0.055)
                fill_end = max(fill_end, min(guarded_fill_end, latest_fill_end))
        attack = clamp_number(0.42 + strength * 0.42 - valley_depth * 0.12, 0.28, 0.92)
        curve = "strong" if strength > 0.72 else "soft"
        if valley_depth > 0.58 or punctuation_pause > 0:
            curve = "punctuated"
        word_first_activity = math.nan
        if activity_bounds:
            word_first_activity = activity_bounds.get("start", math.nan)
        if index == 0 and not math.isfinite(word_first_activity) and math.isfinite(line_first_activity):
            word_first_activity = line_first_activity
        fill_points = lyrics_word_fill_points(
            start,
            fill_end,
            word,
            slot_peak_items,
            valley_depth,
            strength,
            feature_samples,
            word_first_activity,
            slot_pause_items,
            activity_segments,
        )
        if len(fill_points) > 2:
            curve = "articulated"

        hold_duration = max(0.0, end - fill_end)
        hold_strength = clamp_number(
            (hold_duration - max(0.055, slot * 0.16)) / max(0.075, slot * 0.42),
            0.0,
            1.0,
        )
        hold_gate = clamp_number(
            (hold_duration - max(0.025, slot * 0.055)) / max(0.055, slot * 0.24),
            0.0,
            1.0,
        )
        valley_break_strength = clamp_number((valley_depth - 0.78) / 0.22, 0.0, 1.0) * (0.28 + hold_gate * 0.72)
        punctuation_strength = clamp_number(punctuation_pause / 0.22, 0.0, 1.0)
        pause_strength = max(
            (
                clamp_number(item.get("depth", 0.0), 0.0, 1.0)
                for item in slot_pause_items
                if item.get("gap", 0.0) >= 0.052
            ),
            default=0.0,
        )
        break_strength = max(punctuation_strength, hold_strength, valley_break_strength, pause_strength)

        spans.append({
            "word": word,
            "start": round(start, 3),
            "fillEnd": round(fill_end, 3),
            "end": round(end, 3),
            "strength": round(strength, 3),
            "valley": round(valley_depth, 3),
            "attack": round(attack, 3),
            "curve": curve,
            "profile": "gated-cumulative" if feature_samples else "peak",
            "syllables": syllables,
            "fillPoints": fill_points,
            "hold": round(hold_duration, 3),
            "breakStrength": round(break_strength, 3),
            "groupBreak": bool(break_strength >= 0.28),
        })
        if activity_bounds:
            spans[-1]["activityStart"] = round(activity_bounds.get("start", start), 3)
            spans[-1]["activityEnd"] = round(activity_bounds.get("end", end), 3)
            spans[-1]["activitySegments"] = [
                {
                    "start": round(segment.get("start", start), 3),
                    "end": round(segment.get("end", end), 3),
                    "peakTime": round(segment.get("peakTime", segment.get("start", start)), 3),
                    "peak": round(segment.get("peak", 0.0), 3),
                }
                for segment in activity_segments[:10]
            ]
    return spans


def music_alignment_sidecar_path(path):
    digest = hashlib.sha1(str(Path(path).resolve()).encode("utf-8", errors="ignore")).hexdigest()
    return MUSIC_ANALYSIS_DIR.parent / "music_alignment" / f"{digest}.json"


def validate_music_alignment_variant(variant, path, lyrics_path):
    """Validate bindings and timing structure; this does not certify the acoustic method."""
    def number(value, label):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError(f"invalid alignment {label}")
        return value

    analysis = variant.get("analysis")
    if not isinstance(analysis, dict) or analysis.get("ok") is not True:
        raise ValueError("invalid alignment analysis")
    if (analysis.get("path") != music_relative_path(path)
            or analysis.get("lyricsPath") != music_relative_path(lyrics_path)):
        raise ValueError("alignment analysis path mismatch")
    duration = number(analysis.get("duration"), "audio duration")
    if duration <= 0:
        raise ValueError("invalid alignment audio duration")
    rows = parsed_timed_lyrics(lyrics_path)
    lines = analysis.get("lines")
    if not isinstance(lines, list) or len(lines) != len(rows):
        raise ValueError("alignment lyric row count mismatch")
    epsilon = 0.0011
    previous_alignment_start = -1.0
    for index, (row, line) in enumerate(zip(rows, lines)):
        if not isinstance(line, dict) or type(line.get("index")) is not int or line["index"] != index:
            raise ValueError("alignment lyric ordinal mismatch")
        if line.get("text") != row["text"]:
            raise ValueError("alignment lyric text mismatch")
        if ("rest" in line and type(line["rest"]) is not bool) or bool(line.get("rest")) != row["rest"]:
            raise ValueError("alignment lyric rest mismatch")
        raw_time = number(line.get("time"), "lyric time")
        base = number(line.get("analysisTime"), "analysisTime")
        line_duration = number(line.get("duration"), "line duration")
        if (abs(raw_time - row["time"]) > epsilon or raw_time < 0 or raw_time > duration + epsilon
                or base < 0 or base > duration + epsilon or line_duration < 0
                or base + line_duration > duration + epsilon):
            raise ValueError("alignment lyric timing mismatch")
        alignment = line.get("alignment")
        aligned_start, aligned_end = base, base + line_duration
        if alignment is not None:
            if not isinstance(alignment, dict):
                raise ValueError("invalid alignment interval")
            aligned_start = number(alignment.get("start"), "start")
            aligned_end = number(alignment.get("end"), "end")
            if (aligned_start < 0 or aligned_end <= aligned_start or aligned_end > duration + epsilon
                    or aligned_start < previous_alignment_start - epsilon):
                raise ValueError("invalid alignment bounds")
            if (not isinstance(alignment.get("source"), str) or not alignment["source"].strip()
                    or not isinstance(alignment.get("quality"), str) or not alignment["quality"].strip()):
                raise ValueError("invalid alignment provenance")
            previous_alignment_start = aligned_start
        spans = line.get("wordSpans", [])
        if not isinstance(spans, list) or (row["rest"] and spans):
            raise ValueError("invalid alignment wordSpans")
        words = lyrics_word_tokens(row["text"])
        if spans and len(spans) != len(words):
            raise ValueError("alignment word count mismatch")
        previous_end = -epsilon
        for word, span in zip(words, spans):
            if (not isinstance(span, dict) or not isinstance(span.get("word"), str)
                    or [item.casefold() for item in lyrics_word_tokens(span["word"])] != [word.casefold()]):
                raise ValueError("alignment word text mismatch")
            start = number(span.get("start"), "word start")
            end = number(span.get("end"), "word end")
            fill_end = number(span.get("fillEnd", end), "word fillEnd")
            if (start < 0 or end <= start or start < previous_end - epsilon
                    or fill_end < start - epsilon or fill_end > end + epsilon
                    or base + start < aligned_start - epsilon or base + end > aligned_end + epsilon):
                raise ValueError("invalid alignment word bounds")
            previous_end = end
    return analysis


def read_music_alignment_sidecar(path, lyrics_path):
    """Read only: ordinary v88 cache writes and mark invalidation never touch this file."""
    sidecar = music_alignment_sidecar_path(path)
    if not sidecar.is_file():
        return None
    try:
        payload = json.loads(sidecar.read_text(encoding="utf-8"))
        if not isinstance(payload, dict) or type(payload.get("format")) is not int or payload["format"] != 1:
            return None
        audio_sha = payload.get("audioSha256")
        variants = payload.get("variants")
        if not isinstance(audio_sha, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", audio_sha) or not isinstance(variants, list):
            return None
        meta = music_analysis_cache_meta(path, lyrics_path)
        selected = [item for item in variants if isinstance(item, dict) and item.get("meta") == meta]
        if len(selected) != 1:
            return None
        variant = selected[0]
        lyrics_sha = variant.get("lyricsSha256")
        if (not isinstance(lyrics_sha, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", lyrics_sha)
                or lyrics_sha.lower() != file_sha256(lyrics_path)):
            return None
        analysis = validate_music_alignment_variant(variant, path, lyrics_path)
        if audio_sha.lower() != file_sha256(path) or meta != music_analysis_cache_meta(path, lyrics_path):
            return None
        result = copy.deepcopy(analysis)
        # Validation permits casefold-equivalent words; playback maps exact display tokens.
        for line in result["lines"]:
            for word, span in zip(lyrics_word_tokens(line["text"]), line.get("wordSpans", [])):
                span["word"] = word
        return result
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        return None


def has_acoustic_alignment(analysis):
    if not isinstance(analysis, dict) or not isinstance(analysis.get("lines"), list):
        return False
    return any(
        isinstance(line, dict) and isinstance(line.get("alignment"), dict)
        and line["alignment"].get("quality") == "acoustic_aligned"
        for line in analysis["lines"]
    )


def attach_music_sentence_marks(analysis, marks, language=""):
    """Overlay manual sentence endpoints without changing acoustic or word timings."""
    result = copy.deepcopy(analysis)
    result["lyricsLanguage"] = normalize_lyrics_language(language)
    result["manualMarks"] = copy.deepcopy(marks)
    scoped_language = normalize_lyrics_language(language)
    endpoints = {}
    for mark in marks:
        if (not isinstance(mark, dict) or mark.get("kind") != "sentence"
                or mark.get("role") not in {"start", "end"}
                or normalize_lyrics_language(mark.get("lyricsLanguage", "")) != scoped_language):
            continue
        endpoints.setdefault(mark["lineIndex"], {})[mark["role"]] = mark
    for line in result.get("lines", []):
        if not isinstance(line, dict):
            continue
        for key in ("sentenceStart", "sentenceEnd", "sentenceMarks"):
            line.pop(key, None)
        for role, mark in endpoints.get(line.get("index"), {}).items():
            if mark.get("lineText") and mark["lineText"] != line.get("text"):
                continue
            line["sentenceStart" if role == "start" else "sentenceEnd"] = mark["time"]
            line.setdefault("sentenceMarks", {})[role] = copy.deepcopy(mark)
    return result


def music_lyrics_analysis(relative_path, language=""):
    path = music_path_from_relative(relative_path)
    lyrics_language = normalize_lyrics_language(language)
    lyrics_path = lyrics_path_from_music_path(path, lyrics_language)
    if not lyrics_path:
        raise ValueError("lyrics file was not found")

    aligned = read_music_alignment_sidecar(path, lyrics_path)
    if aligned is not None:
        return attach_music_sentence_marks(aligned, music_lyric_marks_for_path(path), lyrics_language)

    cached = read_music_analysis_cache(path, lyrics_path)
    # Precise results are authoritative only while their independent bindings validate.
    if cached and has_acoustic_alignment(cached):
        cached = None
    if cached:
        cached = dict(cached)
        if lyrics_language:
            cached["lyricsLanguage"] = lyrics_language
        return attach_music_sentence_marks(cached, music_lyric_marks_for_path(path), lyrics_language)

    rows = parsed_timed_lyrics(lyrics_path)
    audio = decoded_music_flux(path)
    hop_seconds = audio["hopSeconds"]
    rms = audio["rms"]
    flux = audio["flux"]
    articulation = audio.get("articulation", flux)
    speech_flow = audio.get("speechFlow", articulation)
    line_timings = []
    for index, row in enumerate(rows):
        start = float(row["time"])
        next_time = float(rows[index + 1]["time"]) if index + 1 < len(rows) else math.nan
        initial_gap = next_time - start if math.isfinite(next_time) else math.nan
        rough_duration = 0.24 if row.get("rest") else lyrics_base_fill_duration(row["text"], initial_gap)
        start_offset = 0.0 if row.get("rest") else line_start_offset(articulation, speech_flow, start, rough_duration, hop_seconds)
        if not row.get("rest"):
            start_offset = line_activity_start_offset(row["text"], speech_flow, start, start_offset, rough_duration, hop_seconds)
        analysis_start = start + start_offset
        if math.isfinite(next_time) and analysis_start > next_time - 0.18:
            analysis_start = start
            start_offset = 0.0
        line_timings.append({
            "start": start,
            "nextRawTime": next_time,
            "analysisStart": analysis_start,
            "startOffset": start_offset,
            "roughDuration": rough_duration,
        })

    for index in range(len(line_timings) - 1):
        next_analysis_start = line_timings[index + 1]["analysisStart"]
        if math.isfinite(next_analysis_start) and line_timings[index]["analysisStart"] > next_analysis_start - 0.18:
            line_timings[index]["analysisStart"] = line_timings[index]["start"]
            line_timings[index]["startOffset"] = 0.0

    lines = []
    for index, row in enumerate(rows):
        timing = line_timings[index]
        start = timing["start"]
        analysis_start = timing["analysisStart"]
        start_offset = timing["startOffset"]
        next_time = line_timings[index + 1]["analysisStart"] if index + 1 < len(line_timings) else math.nan
        if not math.isfinite(next_time):
            next_time = timing["nextRawTime"]
        gap = next_time - analysis_start if math.isfinite(next_time) else math.nan
        if row.get("rest"):
            duration = clamp_number(gap if math.isfinite(gap) else 0.4, 0.18, 1.2)
            wave_end = next_time if math.isfinite(next_time) else min(audio["duration"], analysis_start + duration + 0.4)
            lines.append({
                "index": index,
                "text": "",
                "rest": True,
                "time": round(start, 3),
                "analysisTime": round(analysis_start, 3),
                "startOffset": round(start_offset, 3),
                "duration": round(duration, 3),
                "wordTimes": [],
                "wordSpans": [],
                "peakTimes": [],
                "energyPeakTimes": [],
                "valleyTimes": [],
                "flowValleyTimes": [],
                "pauseBoundaryTimes": [],
                "waveform": lyrics_waveform_window(speech_flow, rms, start - 0.2, wave_end + 0.2, hop_seconds, audio["duration"]),
                "confidence": 1.0,
                "feature": "rest",
            })
            continue
        duration = lyrics_base_fill_duration(row["text"], gap)
        probe_duration = lyrics_duration_probe_window(gap, duration)
        probe_valleys = line_energy_valleys(rms, analysis_start, probe_duration, hop_seconds)
        duration = lyrics_adjust_fill_duration_with_valleys(duration, gap, probe_valleys)
        probe_duration = lyrics_duration_probe_window(gap, duration)
        probe_feature_samples = line_feature_samples(speech_flow, analysis_start, probe_duration, hop_seconds)
        duration = lyrics_adjust_fill_duration_with_activity(row["text"], duration, gap, probe_feature_samples)
        peaks = line_flux_peaks(articulation, analysis_start, duration, hop_seconds, threshold_percent=66, min_distance_seconds=0.075)
        energy_peaks = line_flux_peaks(flux, analysis_start, duration, hop_seconds)
        valleys = line_energy_valleys(rms, analysis_start, duration, hop_seconds)
        flow_valleys = line_feature_valleys(speech_flow, analysis_start, duration, hop_seconds)
        boundary_valleys = sorted([*valleys, *flow_valleys], key=lambda item: item.get("time", 0))
        feature_samples = line_feature_samples(speech_flow, analysis_start, duration, hop_seconds)
        pause_boundaries = lyrics_feature_pause_boundaries(feature_samples, duration)
        boundaries = lyrics_word_boundaries(row["text"], duration, peaks, boundary_valleys, feature_samples)
        word_spans = lyrics_word_spans(row["text"], duration, boundaries, peaks, boundary_valleys, feature_samples, pause_boundaries)
        wave_end = next_time if math.isfinite(next_time) else min(audio["duration"], analysis_start + duration + 0.8)
        waveform = lyrics_waveform_window(
            speech_flow,
            rms,
            min(start, analysis_start) - 0.25,
            max(wave_end, analysis_start + duration) + 0.25,
            hop_seconds,
            audio["duration"]
        )
        lines.append({
            "index": index,
            "text": row["text"],
            "time": round(start, 3),
            "analysisTime": round(analysis_start, 3),
            "startOffset": round(start_offset, 3),
            "duration": round(duration, 3),
            "wordTimes": boundaries,
            "wordSpans": word_spans,
            "peakTimes": [round(item["time"], 3) for item in peaks[:16]],
            "energyPeakTimes": [round(item["time"], 3) for item in energy_peaks[:16]],
            "valleyTimes": [round(item["time"], 3) for item in valleys[:16]],
            "flowValleyTimes": [round(item["time"], 3) for item in flow_valleys[:16]],
            "pauseBoundaryTimes": [round(item["time"], 3) for item in pause_boundaries[:16]],
            "pauseBoundaryDetails": [
                {
                    "time": round(item.get("time", 0.0), 3),
                    "depth": round(item.get("depth", 0.0), 3),
                    "gap": round(item.get("gap", 0.0), 3),
                    "left": round(item.get("left", item.get("time", 0.0)), 3),
                    "right": round(item.get("right", item.get("time", 0.0)), 3),
                }
                for item in pause_boundaries[:16]
            ],
            "waveform": waveform,
            "confidence": round(clamp_number(len(peaks) / max(1, len(lyrics_word_tokens(row["text"]))), 0, 1), 3),
            "feature": "speechFlow",
        })

    analysis = {
        "ok": True,
        "path": music_relative_path(path),
        "lyricsPath": music_relative_path(lyrics_path),
        "lyricsLanguage": lyrics_language,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "method": "rms-edge-speechflow-first-word-pulse-fill-v88",
        "sampleRate": audio["sampleRate"],
        "hopSeconds": hop_seconds,
        "duration": round(audio["duration"], 3),
        "lines": lines,
    }
    write_music_analysis_cache(path, lyrics_path, analysis)
    analysis = dict(analysis)
    return attach_music_sentence_marks(analysis, music_lyric_marks_for_path(path), lyrics_language)


def clean_music_stem(stem):
    name = str(stem or "").replace("_", " ").strip()
    name = re.sub(r"^\d{3,4}[-\s]+", "", name).strip()
    name = re.sub(r"[-\s]+[A-Za-z0-9_-]{11}$", "", name).strip()
    name = re.sub(r"\s+", " ", name)
    return name.strip(" -")


def display_music_name(stem):
    name = clean_music_stem(stem)
    lower = name.casefold()
    title_overrides = (
        ("around the world", "Around the World"),
        ("fire inside", "Fire Inside"),
        ("liquid roller", "Liquid Roller"),
        ("outrun", "Outrun"),
        ("redline", "Redline"),
        ("dancin", "Dancin"),
        ("airborne", "Airborne"),
        ("toxic", "Toxic"),
        ("get lucky", "Get Lucky"),
        ("stasis", "Stasis"),
        ("final step", "Final Step"),
        ("never be alone", "Never Be Alone"),
        ("never slow me down", "Never Slow Me Down"),
        ("house of memories", "House of Memories"),
        ("luminescence", "Luminescence"),
    )
    for fragment, title in title_overrides:
        if fragment in lower:
            return title

    if re.match(r"(?i)^a8\s*-\s*", name):
        suffix = re.sub(r"(?i)^a8\s*-\s*", "", name).strip(" -")
        return suffix or "A8"

    if "asphalt 8" not in lower and "airborne" not in lower:
        return name

    song = re.sub(r"(?i)^asphalt\s*8\s*(?:new\s+song\s*)?", "", name).strip(" -")
    song = re.split(r"(?i)\s+asphalt\s*8\b", song, maxsplit=1)[0].strip(" -")
    song = re.split(r"(?i)\s*-\s*by\b", song, maxsplit=1)[0].strip(" -")
    song = re.split(r"(?i)\s*-\s*dj\b", song, maxsplit=1)[0].strip(" -")
    song = re.split(r"\s+-\s+", song, maxsplit=1)[0].strip(" -")
    song = re.sub(r"(?i)\b(?:official|video|audio|ost|soundtrack)\b.*$", "", song).strip(" -")
    song = re.sub(r"\s+", " ", song).strip(" -")
    return song or name


def music_name_key(name):
    normalized = unicodedata.normalize("NFKC", str(name or "")).casefold()
    return re.sub(r"[\W_]+", "", normalized, flags=re.UNICODE)


def music_path_name_key(path):
    return music_name_key(display_music_name(path.stem))


_MUSIC_LOUDNESS_CALIBRATIONS = None


def music_loudness_calibrations():
    global _MUSIC_LOUDNESS_CALIBRATIONS
    if _MUSIC_LOUDNESS_CALIBRATIONS is not None:
        return _MUSIC_LOUDNESS_CALIBRATIONS

    try:
        payload = json.loads(MUSIC_LOUDNESS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        payload = {}

    result = {}
    tracks_payload = payload.get("tracks") if isinstance(payload, dict) else {}
    if isinstance(tracks_payload, dict):
        for title, raw in tracks_payload.items():
            if not isinstance(raw, dict):
                continue
            key = music_name_key(title)
            try:
                gain_db = float(raw.get("gainDb"))
            except (TypeError, ValueError):
                continue
            if not key or not math.isfinite(gain_db):
                continue
            result[key] = {
                "gainDb": round(max(-12.0, min(12.0, gain_db)), 2),
            }

    _MUSIC_LOUDNESS_CALIBRATIONS = result
    return result


def music_loudness_calibration(name):
    calibration = music_loudness_calibrations().get(music_name_key(name))
    return dict(calibration) if calibration else {}


def builtin_music_source_directory():
    for candidate in (APP_DIR / "public-music", APP_DIR / "music"):
        if candidate.is_dir() and directory_has_media(candidate, MUSIC_EXTENSIONS):
            return candidate
    return APP_DIR / "music"


def builtin_music_files(source=None):
    source = Path(source or builtin_music_source_directory())
    if not source.is_dir():
        return []
    return sorted(
        (
            path
            for path in source.rglob("*")
            if path.is_file() and not path.is_symlink() and path.suffix.lower() in MUSIC_EXTENSIONS
        ),
        key=lambda path: path.name.casefold(),
    )


def builtin_lyrics_files(music_path):
    music_path = Path(music_path)
    candidates = [music_path.with_suffix(suffix) for suffix in (".lrc", ".txt")]
    candidates.extend(
        music_path.with_name(f"{music_path.stem}.{language}{suffix}")
        for language in LYRICS_LANGUAGE_ORDER
        for suffix in (".lrc", ".txt")
    )
    return [path for path in candidates if path.is_file() and not path.is_symlink()]


def builtin_wallpaper_files(source=None):
    source = Path(source or (APP_DIR / "wallpapers"))
    if not source.is_dir():
        return []
    files_by_name = {
        path.name.casefold(): path
        for path in source.iterdir()
        if path.is_file() and not path.is_symlink() and path.suffix.lower() in WALLPAPER_EXTENSIONS
    }
    return [
        files_by_name[name.casefold()]
        for name in BUILTIN_WALLPAPER_NAMES
        if name.casefold() in files_by_name
    ]


def existing_music_by_name_key(target=None):
    target = Path(target or MUSIC_DIR)
    library_dir = (target / "libraries").resolve()
    records = {}
    if not target.is_dir():
        return records
    for path in target.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in MUSIC_EXTENSIONS:
            continue
        try:
            resolved = path.resolve()
        except OSError:
            continue
        if is_path_inside(resolved, library_dir):
            continue
        key = music_path_name_key(path)
        if key and key not in records:
            records[key] = path
    return records


def builtin_media_status(music_source=None, wallpaper_source=None, music_target=None, wallpaper_target=None):
    music_target = Path(music_target or MUSIC_DIR)
    wallpaper_target = Path(wallpaper_target or WALLPAPER_DIR)
    music_sources = builtin_music_files(music_source)
    wallpaper_sources = builtin_wallpaper_files(wallpaper_source)
    existing_music = existing_music_by_name_key(music_target)
    music_keys = {music_path_name_key(path) for path in music_sources if music_path_name_key(path)}
    wallpaper_names = {
        path.name.casefold()
        for path in wallpaper_target.iterdir()
        if wallpaper_target.is_dir() and path.is_file() and path.suffix.lower() in WALLPAPER_EXTENSIONS
    } if wallpaper_target.is_dir() else set()
    present_music = sum(1 for key in music_keys if key in existing_music)
    present_wallpapers = sum(1 for path in wallpaper_sources if path.name.casefold() in wallpaper_names)
    return {
        "ok": True,
        "music": {
            "available": len(music_keys),
            "present": present_music,
            "missing": max(0, len(music_keys) - present_music),
            "directory": str(music_target),
        },
        "wallpapers": {
            "available": len(wallpaper_sources),
            "present": present_wallpapers,
            "missing": max(0, len(wallpaper_sources) - present_wallpapers),
            "directory": str(wallpaper_target),
        },
    }


def sync_builtin_music(source=None, target=None):
    target = Path(target or MUSIC_DIR)
    target.mkdir(parents=True, exist_ok=True)
    existing = existing_music_by_name_key(target)
    added = []
    lyrics_added = []
    errors = []
    for source_path in builtin_music_files(source):
        key = music_path_name_key(source_path)
        if not key:
            continue
        target_path = existing.get(key)
        if target_path is None:
            target_path = target / source_path.name
            try:
                if target_path.exists():
                    raise OSError(f"Target already exists: {target_path.name}")
                shutil.copy2(source_path, target_path)
                existing[key] = target_path
                added.append(display_music_name(source_path.stem))
            except OSError as error:
                errors.append(str(error))
                continue

        for source_lyrics in builtin_lyrics_files(source_path):
            lyrics_suffix = source_lyrics.name[len(source_path.stem):]
            target_lyrics = target_path.with_name(f"{target_path.stem}{lyrics_suffix}")
            if target_lyrics.exists():
                continue
            try:
                shutil.copy2(source_lyrics, target_lyrics)
                lyrics_added.append(target_lyrics.name)
            except OSError as error:
                errors.append(str(error))
    return {"added": added, "lyricsAdded": lyrics_added, "errors": errors}


def sync_builtin_wallpapers(source=None, target=None):
    target = Path(target or WALLPAPER_DIR)
    target.mkdir(parents=True, exist_ok=True)
    existing_names = {
        path.name.casefold()
        for path in target.iterdir()
        if path.is_file() and path.suffix.lower() in WALLPAPER_EXTENSIONS
    }
    added = []
    errors = []
    for source_path in builtin_wallpaper_files(source):
        if source_path.name.casefold() in existing_names:
            continue
        target_path = target / source_path.name
        try:
            shutil.copy2(source_path, target_path)
            existing_names.add(source_path.name.casefold())
            added.append(source_path.name)
        except OSError as error:
            errors.append(str(error))
    return {"added": added, "errors": errors}


def sync_builtin_media(kind, music_source=None, wallpaper_source=None, music_target=None, wallpaper_target=None):
    clean_kind = str(kind or "all").strip().lower()
    if clean_kind not in {"all", "music", "wallpapers"}:
        raise ValueError("Unknown built-in media type.")
    with BUILTIN_MEDIA_SYNC_LOCK:
        changes = {"music": None, "wallpapers": None}
        if clean_kind in {"all", "music"}:
            changes["music"] = sync_builtin_music(music_source, music_target)
        if clean_kind in {"all", "wallpapers"}:
            changes["wallpapers"] = sync_builtin_wallpapers(wallpaper_source, wallpaper_target)
        status = builtin_media_status(music_source, wallpaper_source, music_target, wallpaper_target)
    result = dict(status)
    result["kind"] = clean_kind
    result["changes"] = changes
    result["added"] = sum(len(item.get("added") or []) for item in changes.values() if item)
    result["lyricsAdded"] = len((changes["music"] or {}).get("lyricsAdded") or [])
    result["errors"] = [
        message
        for item in changes.values()
        if item
        for message in item.get("errors") or []
    ]
    return result


def iter_local_music_files():
    ensure_music_dir()
    for root, dirs, files in MUSIC_DIR.walk():
        if root == MUSIC_DIR:
            # Library records enumerate their own files separately.
            dirs[:] = [name for name in dirs if root / name != MUSIC_LIBRARY_DIR]
        for name in files:
            path = root / name
            if path.suffix.lower() in MUSIC_EXTENSIONS and path.is_file() and not is_path_inside(path, MUSIC_LIBRARY_DIR):
                yield path


def local_music_name_keys():
    return {key for path in iter_local_music_files() if (key := music_path_name_key(path))}


def list_music(*, local_keys=None):
    items = []
    for path in iter_local_music_files():
        # A track with unreadable metadata still suppresses its library duplicate.
        if local_keys is not None and (key := music_path_name_key(path)):
            local_keys.add(key)
        try:
            item = music_track_from_path(path)
        except OSError:
            continue
        items.append(item)
    items.sort(key=lambda item: item["modified"], reverse=True)
    return items


def desktop_music_catalog():
    local_keys = set()
    tracks = list_music(local_keys=local_keys)
    return {
        "tracks": tracks,
        "directory": str(MUSIC_DIR),
        "libraries": list_music_libraries(local_keys=local_keys),
        "cookies": youtube_cookie_state(),
        "state": read_music_state(tracks=tracks),
    }


def phone_music_catalog():
    """Reuse the desktop's local tracks without downloads or audio analysis."""
    if not MUSIC_DIR.is_dir():
        return {"tracks": []}
    tracks = list_music()
    if MUSIC_LIBRARY_FILE.is_file():
        for library in list_music_libraries():
            tracks.extend(library.get("tracks") or [])
    arrangement = read_music_state()
    tiers = arrangement.get("tiers", {})
    order = {path: index for index, path in enumerate(arrangement.get("order", []))}
    for track in tracks:
        tier = tiers.get(track.get("path"), "third")
        track["tier"] = tier if tier in {"first", "second", "third"} else "third"
    # Saved order remains stable within each tier; newly added tracks keep their order.
    tracks.sort(key=lambda item: order.get(item.get("path"), len(order)))
    return {"tracks": tracks}


def upload_music(files):
    saved = []
    saved_paths = []
    saved_lyrics = []
    for item in files:
        filename = item.get("filename", "")
        data = item.get("data", b"")
        if not data:
            continue
        suffix = Path(str(filename or "")).suffix.lower()
        if suffix in LYRICS_EXTENSIONS:
            target = lyrics_upload_path(filename)
            write_uploaded_data(target, data)
            saved_lyrics.append({
                "name": target.name,
                "path": music_relative_path(target),
                "type": target.suffix.lower().lstrip("."),
            })
            continue

        target = unique_music_path(filename)
        write_uploaded_data(target, data)
        saved_paths.append(target)
        saved.append(music_track_from_path(target))

    if not saved and not saved_lyrics:
        raise ValueError("no music or lyric files were uploaded")

    downloaded_lyrics = cache_lyrics_for_music_paths(saved_paths)
    tracks = list_music()
    if saved_paths:
        saved = refresh_track_records_for_paths(saved_paths, tracks)

    return {"ok": True, "files": saved, "lyrics": saved_lyrics + downloaded_lyrics, "tracks": tracks}


def read_release_defaults():
    try:
        payload = json.loads(RELEASE_DEFAULTS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        payload = {}
    return payload if isinstance(payload, dict) else {}


def sanitize_console_module_id(value, fallback=None):
    clean = str(value or "").strip().lower()
    if clean in CONSOLE_MODULE_HREFS and console_module_allowed(clean):
        return clean
    if fallback and console_module_allowed(fallback):
        return fallback
    default_id = "workspace" if current_console_edition() == "public" else "wallpaper"
    return default_id if console_module_allowed(default_id) else console_module_ids()[0]


def sanitize_console_module_list(value):
    if not isinstance(value, list):
        return []
    valid_ids = set(console_module_ids())
    result = []
    for item in value:
        clean = str(item or "").strip().lower()
        if clean in valid_ids and clean not in result:
            result.append(clean)
    return result


def normalize_console_state(raw):
    raw = raw if isinstance(raw, dict) else {}
    release_modules = read_release_defaults().get("modules")
    defaults = release_modules if isinstance(release_modules, dict) else {}

    deleted = sanitize_console_module_list(raw.get("deleted", defaults.get("deleted", [])))
    deleted_set = set(deleted)
    deep_archive = [
        item for item in sanitize_console_module_list(raw.get("deepArchive", defaults.get("deepArchive", [])))
        if item not in deleted_set
    ]
    deep_set = set(deep_archive)
    archive = [
        item for item in sanitize_console_module_list(raw.get("archive", defaults.get("archive", [])))
        if item not in deleted_set and item not in deep_set
    ]

    order = [
        item for item in sanitize_console_module_list(raw.get("order", defaults.get("order", [])))
        if item not in deleted_set
    ]
    for module_id in console_module_ids():
        if module_id not in deleted_set and module_id not in order:
            if module_id == "chatgpt" and "workspace" in order:
                order.insert(order.index("workspace") + 1, module_id)
            else:
                order.append(module_id)

    unavailable = deleted_set | set(archive) | deep_set
    visible = [item for item in order if item not in unavailable]
    fallback = visible[0] if visible else (order[0] if order else console_module_ids()[0])
    module_id = sanitize_console_module_id(
        raw.get("lastModule", defaults.get("lastModule", fallback)),
        fallback=fallback,
    )
    if module_id in unavailable:
        module_id = fallback

    return {
        "order": order,
        "archive": archive,
        "deepArchive": deep_archive,
        "deleted": deleted,
        "lastModule": module_id,
        "href": CONSOLE_MODULE_HREFS[module_id],
    }


def read_console_state():
    with CONSOLE_STATE_LOCK:
        try:
            raw = json.loads(CONSOLE_STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raw = {}
        return normalize_console_state(raw)


def write_console_state(payload):
    with CONSOLE_STATE_LOCK:
        current = read_console_state()
        merged = {key: value for key, value in current.items() if key != "href"}
        if isinstance(payload, dict):
            for key in ("order", "archive", "deepArchive", "deleted", "lastModule"):
                if key in payload:
                    merged[key] = payload.get(key)
        current = normalize_console_state(merged)
        stored = {key: value for key, value in current.items() if key != "href"}
        atomic_write_json(CONSOLE_STATE_FILE, stored)
        return {"ok": True, "state": current}


def console_start_url(port):
    # Ordinary launches restore the last visible module. Explicit entry points
    # (such as --document-root) choose their own URL without replacing this state.
    query = console_edition_query()
    href = read_console_state().get("href") or "index.html"
    if href not in CONSOLE_MODULE_HREFS.values() or not console_module_allowed(console_module_id_from_href(href)):
        href = CONSOLE_MODULE_HREFS["wallpaper"]
    module_id = console_module_id_from_href(href)
    return f"http://127.0.0.1:{port}/{href}{query}{'&' if query else '?'}resumeModule={module_id}"


def sanitize_string_map(value):
    if not isinstance(value, dict):
        return {}
    result = {}
    for key, item in value.items():
        clean_key = str(key or "").replace("\\", "/").lstrip("/").strip()
        clean_item = str(item or "").replace("\\", "/").lstrip("/").strip()
        if clean_key and clean_item:
            result[clean_key] = clean_item
    return result


def sanitize_string_list(value):
    if not isinstance(value, list):
        return []
    result = []
    seen = set()
    for item in value:
        clean = str(item or "").replace("\\", "/").lstrip("/").strip()
        if clean and clean not in seen:
            seen.add(clean)
            result.append(clean)
    return result


def sanitize_state_path(value):
    return str(value or "").replace("\\", "/").lstrip("/").strip()


def sanitize_layout_version(value):
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def normalize_music_state(raw):
    raw = raw if isinstance(raw, dict) else {}
    state = {
        "tiers": sanitize_string_map(raw.get("tiers")),
        "order": sanitize_string_list(raw.get("order")),
        "promotedLibraryTracks": sanitize_string_map(raw.get("promotedLibraryTracks")),
    }
    layout_version = sanitize_layout_version(raw.get("layoutVersion"))
    if layout_version:
        state["layoutVersion"] = layout_version
    if "selectedTrackPath" in raw:
        state["selectedTrackPath"] = sanitize_state_path(raw.get("selectedTrackPath"))
    return state


def localize_release_music_state(raw, *, tracks=None):
    state = normalize_music_state(raw)
    if tracks is None:
        tracks = list_music()
    path_by_name = {
        music_name_key(item.get("name")): item.get("path")
        for item in tracks
        if music_name_key(item.get("name")) and item.get("path")
    }

    def local_path(value):
        clean = sanitize_state_path(value)
        key = music_name_key(display_music_name(Path(clean).stem))
        return path_by_name.get(key) or clean

    localized_tiers = {}
    for path, tier in state.get("tiers", {}).items():
        localized_path = local_path(path)
        if localized_path:
            localized_tiers[localized_path] = tier
    state["tiers"] = localized_tiers
    state["order"] = sanitize_string_list([
        local_path(path)
        for path in state.get("order", [])
    ])
    return state


def music_state_matches_broken_release_layout(state, release_state):
    if state.get("tiers") or sanitize_layout_version(state.get("layoutVersion")):
        return False
    release_order = release_state.get("order") or []
    current_order = state.get("order") or []
    if len(release_order) < 3 or len(current_order) < max(3, math.ceil(len(release_order) * 0.75)):
        return False
    release_keys = {
        music_name_key(display_music_name(Path(path).stem))
        for path in release_order
    }
    current_keys = {
        music_name_key(display_music_name(Path(path).stem))
        for path in current_order
    }
    release_keys.discard("")
    current_keys.discard("")
    return len(release_keys & current_keys) >= math.ceil(len(release_keys) * 0.75)


def store_music_state(state, previous=None):
    with MUSIC_STATE_LOCK:
        if isinstance(previous, dict) and previous != state:
            atomic_write_json(MUSIC_STATE_BACKUP_FILE, previous)
        atomic_write_json(MUSIC_STATE_FILE, state)


def read_music_state(*, tracks=None):
    with MUSIC_STATE_LOCK:
        try:
            raw = json.loads(MUSIC_STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raw = None
        state = normalize_music_state(raw)
        if state.get("layoutVersion"):
            return state  # Only unversioned layouts need the release migration.
        release_music = read_release_defaults().get("music")
        release_music = release_music if isinstance(release_music, dict) else {}
        release_state = (localize_release_music_state(release_music) if tracks is None
                         else localize_release_music_state(release_music, tracks=tracks))
        if not isinstance(raw, dict):
            return release_state

        release_layout_version = sanitize_layout_version(release_state.get("layoutVersion"))
        if music_state_matches_broken_release_layout(state, release_state):
            migrated = dict(release_state)
            migrated["promotedLibraryTracks"] = state.get("promotedLibraryTracks", {})
            if state.get("selectedTrackPath"):
                migrated["selectedTrackPath"] = state["selectedTrackPath"]
            store_music_state(migrated, previous=state)
            return migrated

        if release_layout_version and not state.get("layoutVersion"):
            state["layoutVersion"] = release_layout_version
            store_music_state(state, previous=normalize_music_state(raw))
        return state


def music_state_payload_version(payload):
    try:
        return int(payload.get("stateVersion") or 0)
    except (TypeError, ValueError):
        return 0


def write_music_state(payload):
    with MUSIC_STATE_LOCK:
        previous = read_music_state()
        current = dict(previous)
        stale_client = False
        if isinstance(payload, dict):
            if "tiers" in payload:
                next_tiers = sanitize_string_map(payload.get("tiers"))
                if previous.get("tiers") and not next_tiers:
                    stale_client = True
                else:
                    current["tiers"] = next_tiers
            if "order" in payload:
                next_order = sanitize_string_list(payload.get("order"))
                if previous.get("order") and not next_order:
                    stale_client = True
                else:
                    current["order"] = next_order
            if "promotedLibraryTracks" in payload:
                current["promotedLibraryTracks"] = sanitize_string_map(payload.get("promotedLibraryTracks"))
            if "selectedTrackPath" in payload:
                selected = sanitize_state_path(payload.get("selectedTrackPath"))
                can_clear = not previous.get("selectedTrackPath")
                if not selected and not can_clear:
                    # An unloaded/old page can send an empty snapshot on hide.
                    # Only a proven missing track permits clearing a saved choice.
                    try:
                        old_path = (MUSIC_DIR / previous["selectedTrackPath"]).resolve()
                        if is_path_inside(old_path, MUSIC_DIR) and old_path.suffix.lower() in MUSIC_EXTENSIONS:
                            try:
                                old_path.stat()
                            except FileNotFoundError:
                                can_clear = True
                    except (OSError, ValueError):
                        pass
                if selected or can_clear:
                    current["selectedTrackPath"] = selected
                else:
                    stale_client = True
            if "layoutVersion" in payload:
                current["layoutVersion"] = max(
                    sanitize_layout_version(previous.get("layoutVersion")),
                    sanitize_layout_version(payload.get("layoutVersion")),
                )

        if current != previous:
            store_music_state(current, previous=previous)
        return {"ok": not stale_client, "staleClient": stale_client, "state": current}


def read_randomrealm_music_order_json(path, max_bytes=32768):
    path = Path(path)
    if not path.exists():
        return None
    with path.open("rb") as source:
        raw = source.read(max_bytes + 1)
    if len(raw) > max_bytes:
        raise ValueError("Music order sync data is too large.")
    try:
        result = json.loads(raw.decode("utf-8-sig"))
    except (ValueError, UnicodeError) as error:
        raise ValueError("Music order sync data is invalid.") from error
    if not isinstance(result, dict):
        raise ValueError("Music order sync data is invalid.")
    return result


def randomrealm_music_order_request_id(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", value,
    ):
        raise ValueError("Music order sync request ID is invalid.")
    return value


def randomrealm_music_order_sync_status(request_id=""):
    if request_id:
        randomrealm_music_order_request_id(request_id)
    with RANDOMREALM_MUSIC_ORDER_LOCK:
        request = read_randomrealm_music_order_json(RANDOMREALM_MUSIC_ORDER_REQUEST_FILE)
        if request is None:
            return {"ok": True, "status": "idle", "requestId": ""}
        current_id = randomrealm_music_order_request_id(request.get("requestId"))
        if request.get("version") != 1:
            raise ValueError("Music order sync request version is invalid.")
        if request_id and current_id != request_id:
            return {"ok": True, "status": "superseded", "requestId": request_id}
        result = {"ok": True, "status": "pending", "requestId": current_id}
        try:
            receipt = read_randomrealm_music_order_json(RANDOMREALM_MUSIC_ORDER_RECEIPT_FILE)
        except ValueError:
            receipt = None
        # A file write is only a pending request. Require the game's matching receipt.
        if (receipt and receipt.get("version") == 1 and receipt.get("requestId") == current_id
                and receipt.get("status") in {"applied", "rejected"}):
            result["status"] = receipt["status"]
            result["appliedUtc"] = str(receipt.get("appliedUtc") or "")[:64]
        return result


def build_randomrealm_music_order_request():
    # Read current disk state directly; this operation must not migrate or rewrite Music.
    with MUSIC_STATE_LOCK:
        state = read_randomrealm_music_order_json(MUSIC_STATE_FILE, max_bytes=1024 * 1024)
    if state is None or not isinstance(state.get("order"), list) or not isinstance(state.get("tiers"), dict):
        raise ValueError("Save the Music song order before syncing.")
    with RANDOMREALM_MUSIC_CATALOG_FILE.open("rb") as source:
        raw_catalog = source.read(1024 * 1024 + 1)
    if len(raw_catalog) > 1024 * 1024:
        raise ValueError("The game's music catalog is too large.")
    try:
        catalog = json.loads(raw_catalog.decode("utf-8-sig"))
    except (ValueError, UnicodeError) as error:
        raise ValueError("The game's music catalog is invalid.") from error
    if not isinstance(catalog, dict) or catalog.get("version") != 1:
        raise ValueError("The game's music catalog is invalid.")
    tracks = catalog.get("tracks")
    if not isinstance(tracks, list) or len(tracks) != 17:
        raise ValueError("The game must contain the existing 17 songs.")
    by_audio = {}
    ids = set()
    for track in tracks:
        if not isinstance(track, dict):
            raise ValueError("The game's music catalog is invalid.")
        audio = track.get("audioFile")
        track_id = track.get("id")
        audio_sha = track.get("audioSha256")
        if (not isinstance(audio, str) or not audio or "/" in audio or "\\" in audio
                or audio in {".", ".."} or audio in by_audio
                or not isinstance(track_id, str) or not re.fullmatch(r"[0-9a-f]{16}", track_id)
                or track_id in ids or not isinstance(audio_sha, str)
                or not re.fullmatch(r"[0-9a-f]{64}", audio_sha)):
            raise ValueError("The game's music catalog has ambiguous song identities.")
        by_audio[audio] = track
        ids.add(track_id)
    ordered_audio = []
    for audio in state["order"]:
        if not isinstance(audio, str):
            raise ValueError("The saved Music order is invalid.")
        if audio in by_audio:
            if audio in ordered_audio:
                raise ValueError("The saved Music order contains a duplicate song.")
            ordered_audio.append(audio)
    if len(ordered_audio) != 17:
        raise ValueError("The saved Music order does not match all 17 game songs.")
    entries = []
    for tier in (1, 2, 3):
        for audio in ordered_audio:
            saved_tier = state["tiers"].get(audio)
            current_tier = 1 if saved_tier == "first" else 2 if saved_tier == "second" else 3
            if current_tier == tier:
                track = by_audio[audio]
                entries.append({"id": track["id"], "audioSha256": track["audioSha256"],
                                "tier": tier, "order": len(entries)})
    return {"version": 1, "requestId": str(uuid.uuid4()),
            "createdUtc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "catalogSha256": hashlib.sha256(raw_catalog).hexdigest(), "entries": entries}


def request_randomrealm_music_order_sync():
    with RANDOMREALM_MUSIC_ORDER_LOCK:
        status = randomrealm_music_order_sync_status()
        if status["status"] == "pending":
            return status  # Never overwrite an unconsumed request on repeated clicks.
        request = build_randomrealm_music_order_request()
        # Each later manual click is fresh: the game may have reordered or undone it.
        atomic_write_json(RANDOMREALM_MUSIC_ORDER_REQUEST_FILE, request)
        return randomrealm_music_order_sync_status(request["requestId"])


def local_music_path_for_display_name(display_name):
    clean_name = str(display_name or "").strip().casefold()
    if not clean_name:
        return None
    ensure_music_dir()
    for path in MUSIC_DIR.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in MUSIC_EXTENSIONS:
            continue
        if is_path_inside(path.resolve(), MUSIC_LIBRARY_DIR):
            continue
        if display_music_name(path.stem).casefold() == clean_name:
            return path
    return None


def delete_music(relative_path):
    path = music_path_from_relative(relative_path)
    path.unlink()
    return {"ok": True, "deleted": str(path), "tracks": list_music(), "libraries": list_music_libraries()}


def promote_library_music(relative_path):
    source = music_path_from_relative(relative_path)
    if not is_path_inside(source.resolve(), MUSIC_LIBRARY_DIR):
        raise ValueError("only Library tracks can be added to local music")
    display_name = display_music_name(source.stem)
    target = local_music_path_for_display_name(display_name)
    if not target:
        target = unique_music_path(f"{display_name}{source.suffix.lower()}")
        shutil.copy2(source, target)
    try:
        source.unlink()
    except OSError:
        pass
    return {
        "ok": True,
        "file": music_track_from_path(target),
        "tracks": list_music(),
        "libraries": list_music_libraries(),
    }


def validate_music_url(url):
    clean = str(url or "").strip()
    parsed = urllib.parse.urlparse(clean)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("a valid http or https URL is required")
    return clean


def normalize_youtube_video_url(url):
    clean = validate_music_url(url)
    parsed = urllib.parse.urlparse(clean)
    host = (parsed.hostname or "").lower()
    query = urllib.parse.parse_qs(parsed.query)
    video_id = ""

    if host == "youtu.be":
        video_id = parsed.path.strip("/").split("/")[0]
    elif host.endswith("youtube.com"):
        if parsed.path == "/watch":
            video_id = (query.get("v") or [""])[0]
        elif parsed.path.startswith("/shorts/") or parsed.path.startswith("/embed/"):
            video_id = parsed.path.strip("/").split("/")[1] if len(parsed.path.strip("/").split("/")) > 1 else ""

    video_id = str(video_id or "").strip()
    if video_id:
        return f"https://www.youtube.com/watch?v={urllib.parse.quote(video_id, safe='')}"
    return clean


def youtube_cookie_state():
    try:
        stat = YOUTUBE_COOKIE_FILE.stat()
    except OSError:
        return {"available": False, "path": "", "updated": "", "size": 0}
    return {
        "available": True,
        "path": str(YOUTUBE_COOKIE_FILE),
        "updated": datetime.fromtimestamp(stat.st_mtime).isoformat(),
        "size": stat.st_size,
    }


def youtube_cookie_file():
    state = youtube_cookie_state()
    return YOUTUBE_COOKIE_FILE if state["available"] else None


def upload_youtube_cookies(files):
    require_network_music_import()
    if not files:
        raise ValueError("no cookies file was uploaded")
    item = files[0]
    filename = str(item.get("filename") or "").lower()
    data = item.get("data", b"")
    if not data:
        raise ValueError("cookies file is empty")
    if not filename.endswith(".txt"):
        raise ValueError("please upload a cookies.txt file")

    payload = uploaded_data_bytes(data, MAX_COOKIE_UPLOAD_BYTES)
    text = payload.decode("utf-8", errors="replace")
    lowered = text.lower()
    if "youtube.com" not in lowered and ".youtube.com" not in lowered:
        raise ValueError("this cookies file does not appear to contain YouTube cookies")

    ensure_youtube_cookie_dir()
    YOUTUBE_COOKIE_FILE.write_bytes(payload)
    return {"ok": True, "cookies": youtube_cookie_state(), "tracks": list_music()}


def music_url_provider(url):
    host = urllib.parse.urlparse(url).hostname or ""
    host = host.lower()
    if host == "youtu.be" or host.endswith("youtube.com"):
        return "YouTube"
    return host or "URL"


def normalize_youtube_playlist_url(url):
    parsed = urllib.parse.urlparse(url)
    host = (parsed.hostname or "").lower()
    if host == "youtu.be" or host.endswith("youtube.com"):
        query = urllib.parse.parse_qs(parsed.query)
        playlist_id = (query.get("list") or [""])[0].strip()
        if playlist_id:
            return f"https://www.youtube.com/playlist?list={urllib.parse.quote(playlist_id, safe='')}"
    return url


def python_console_executable():
    executable = Path(sys.executable)
    if executable.name.lower() == "pythonw.exe":
        candidate = executable.with_name("python.exe")
        if candidate.exists():
            return str(candidate)
    return str(executable)


def yt_dlp_command():
    downloader = shutil.which("yt-dlp") or shutil.which("yt-dlp.exe")
    if downloader:
        return [downloader]
    completed = subprocess.run(
        [python_console_executable(), "-m", "yt_dlp", "--version"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=15,
        **hidden_subprocess_kwargs(),
    )
    if completed.returncode == 0:
        return [python_console_executable(), "-m", "yt_dlp"]
    return []


def ffmpeg_location():
    ffmpeg = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    if ffmpeg:
        return str(Path(ffmpeg).parent)
    bundled = Path("D:/misc/ffmpeg/ffmpeg-7.1.1-essentials_build/bin/ffmpeg.exe")
    if bundled.exists():
        return str(bundled.parent)
    return ""


def node_js_runtime_arg():
    configured = os.environ.get("CODEX_CONTROL_NODE_RUNTIME", "")
    candidates = [
        configured,
        str(Path.home() / ".cache" / "codex-runtimes" / "codex-primary-runtime" / "dependencies" / "node" / "bin" / "node.exe"),
        shutil.which("node"),
        shutil.which("node.exe"),
    ]
    for item in candidates:
        if item and Path(item).exists():
            return f"node:{item}"
    return ""


def node_js_runtime_config():
    arg = node_js_runtime_arg()
    if not arg:
        return {"deno": {}}
    runtime, path = ([*arg.split(":", 1), None])[:2]
    return {"deno": {}, runtime: {"path": path}}


def friendly_yt_dlp_error(message):
    clean = str(message or "").strip()
    lowered = clean.lower()
    if "sign in to confirm" in lowered and "not a bot" in lowered:
        return "YouTube 要求登录验证。请先在 Music 里导入 YouTube cookies.txt；如果没有 cookies.txt，再勾选使用 Edge 登录状态后重试。"
    if "could not copy chrome cookie database" in lowered or "failed to decrypt" in lowered or "cookie" in lowered and "decrypt" in lowered:
        return "浏览器 cookies 读取失败。请导出 YouTube cookies.txt 后在 Music 里导入，再重试。"
    if "signature solving failed" in lowered or "challenge solver" in lowered or "only images are available" in lowered:
        return "YouTube 需要 JS challenge 解析。Control console 已配置 Node runtime；如果仍失败，请更新 yt-dlp[default] 后重试。"
    return clean


def music_file_snapshot():
    return {
        path.resolve()
        for path in MUSIC_DIR.rglob("*")
        if path.is_file()
    }


def imported_music_files(before):
    after = [
        path
        for path in MUSIC_DIR.rglob("*")
        if path.is_file() and path.suffix.lower() in MUSIC_EXTENSIONS and path.resolve() not in before
    ]
    after.sort(key=lambda item: item.stat().st_mtime, reverse=True)
    tracks = list_music()
    files = []
    for path in after:
        rel = music_relative_path(path)
        match = next((track for track in tracks if track["path"] == rel), None)
        if match:
            files.append(match)
    return files, tracks


def download_music_url_with_python_api(clean_url, use_browser_cookies=False):
    try:
        import yt_dlp
    except ImportError as error:
        raise RuntimeError("yt-dlp is not installed yet") from error

    output_template = str(MUSIC_DIR / "%(title).120B-%(id)s.%(ext)s")
    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": output_template,
        "restrictfilenames": True,
        "noplaylist": True,
        "sleep_interval": 2,
        "max_sleep_interval": 5,
        "postprocessors": [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "192",
            }
        ],
    }
    ffmpeg_path = ffmpeg_location()
    if ffmpeg_path:
        ydl_opts["ffmpeg_location"] = ffmpeg_path
    js_runtime = node_js_runtime_arg()
    if js_runtime:
        ydl_opts["js_runtimes"] = node_js_runtime_config()
    cookie_path = youtube_cookie_file()
    if cookie_path:
        ydl_opts["cookiefile"] = str(cookie_path)
    elif use_browser_cookies:
        ydl_opts["cookiesfrombrowser"] = ("edge", None, None, None)

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        ydl.download([clean_url])


def download_music_url_with_command(clean_url, use_browser_cookies=False):
    downloader = yt_dlp_command()
    if not downloader:
        raise RuntimeError("yt-dlp is not installed yet")

    output_template = str(MUSIC_DIR / "%(title).120B-%(id)s.%(ext)s")
    command = downloader + [
        "--no-playlist",
        "--format",
        "bestaudio/best",
        "--extract-audio",
        "--audio-format",
        "mp3",
        "--audio-quality",
        "192",
        "--restrict-filenames",
        "--sleep-interval",
        "2",
        "--max-sleep-interval",
        "5",
        "--newline",
        "-o",
        output_template,
    ]
    cookie_path = youtube_cookie_file()
    if cookie_path:
        command.extend(["--cookies", str(cookie_path)])
    elif use_browser_cookies:
        command.extend(["--cookies-from-browser", "edge"])
    js_runtime = node_js_runtime_arg()
    if js_runtime:
        command.extend(["--js-runtimes", js_runtime])
    ffmpeg_path = ffmpeg_location()
    if ffmpeg_path:
        command.extend(["--ffmpeg-location", ffmpeg_path])
    command.append(clean_url)

    completed = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=900,
        **hidden_subprocess_kwargs(),
    )
    if completed.returncode != 0:
        details = (completed.stderr or completed.stdout or "").strip().splitlines()
        message = details[-1] if details else "yt-dlp could not import this link"
        raise RuntimeError(message)


def import_music_url(url, use_browser_cookies=False):
    require_network_music_import()
    clean_url = normalize_youtube_video_url(url)

    ensure_music_dir()
    before = music_file_snapshot()
    try:
        download_music_url_with_python_api(clean_url, use_browser_cookies)
    except RuntimeError:
        try:
            download_music_url_with_command(clean_url, use_browser_cookies)
        except Exception as error:
            raise ValueError(friendly_yt_dlp_error(str(error))) from error
    except Exception as error:
        raise ValueError(friendly_yt_dlp_error(str(error))) from error

    files, tracks = imported_music_files(before)
    imported_paths = [(MUSIC_DIR / item["path"]).resolve() for item in files if item.get("path")]
    downloaded_lyrics = cache_lyrics_for_music_paths(imported_paths)
    if downloaded_lyrics:
        tracks = list_music()
        files = refresh_track_records_for_paths(imported_paths, tracks)

    return {
        "ok": True,
        "provider": music_url_provider(clean_url),
        "url": clean_url,
        "files": files,
        "lyrics": downloaded_lyrics,
        "tracks": tracks,
        "directory": str(MUSIC_DIR),
        "cookies": youtube_cookie_state(),
    }


def read_music_library_records():
    ensure_music_library_dir()
    try:
        payload = json.loads(MUSIC_LIBRARY_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(payload, list):
        return []
    records = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        item_id = str(item.get("id") or "").strip()
        if item_id:
            records.append(item)
    return records


def write_music_library_records(records):
    ensure_music_library_dir()
    MUSIC_LIBRARY_FILE.write_text(
        json.dumps(records, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def music_track_from_path(path):
    stat = path.stat()
    rel = music_relative_path(path)
    lyrics_path = lyrics_path_from_music_path(path)
    lyrics_languages = lyrics_language_options_from_music_path(path)
    record = {
        "name": display_music_name(path.stem),
        "path": rel,
        "url": "/music/" + urllib.parse.quote(rel),
        "size": stat.st_size,
        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
        "type": path.suffix.lower().lstrip("."),
    }
    loudness = music_loudness_calibration(record["name"])
    if loudness:
        record["loudnessGainDb"] = loudness["gainDb"]
    if lyrics_path:
        record["lyrics"] = True
        record["lyricsType"] = lyrics_path.suffix.lower().lstrip(".")
        default_language = lyrics_file_language(lyrics_path)
        lyrics_query = {"path": rel}
        if default_language:
            lyrics_query["language"] = default_language
            record["lyricsLanguage"] = default_language
        record["lyricsUrl"] = "/api/music/lyrics?" + urllib.parse.urlencode(lyrics_query)
        if len(lyrics_languages) > 1:
            record["lyricsLanguages"] = [
                {
                    "code": option["code"],
                    "label": option["label"],
                    "lyricsType": option["path"].suffix.lower().lstrip("."),
                    "lyricsUrl": "/api/music/lyrics?" + urllib.parse.urlencode({
                        "path": rel,
                        "language": option["code"],
                    }),
                }
                for option in lyrics_languages
            ]
    return record


def library_tracks_for_record(record, hide_local_duplicates=True, *, local_keys_reader=None):
    clean = str(record.get("path") or "").replace("\\", "/").lstrip("/")
    if not clean:
        return []
    library_dir = (MUSIC_DIR / clean).resolve()
    if not is_path_inside(library_dir, MUSIC_DIR) or not library_dir.exists():
        return []
    local_keys = (local_keys_reader or local_music_name_keys)() if hide_local_duplicates else set()
    tracks = []
    for path in library_dir.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in MUSIC_EXTENSIONS:
            continue
        if hide_local_duplicates:
            key = music_path_name_key(path)
            if key and key in local_keys:
                continue
        try:
            tracks.append(music_track_from_path(path))
        except OSError:
            continue
    tracks.sort(key=lambda item: item["path"])
    return tracks


def prune_duplicate_library_files(library_dir):
    library_dir = Path(library_dir).resolve()
    if not is_path_inside(library_dir, MUSIC_LIBRARY_DIR) or not library_dir.exists():
        return 0

    local_keys = local_music_name_keys()
    removed = 0
    for path in library_dir.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in MUSIC_EXTENSIONS:
            continue
        key = music_path_name_key(path)
        if not key or key not in local_keys:
            continue
        try:
            path.unlink()
            removed += 1
        except OSError:
            continue
    return removed


def public_music_library_record(record, *, local_keys_reader=None):
    public = dict(record)
    tracks = library_tracks_for_record(record, local_keys_reader=local_keys_reader)
    public["count"] = len(tracks)
    public["tracks"] = tracks
    return public


def list_music_libraries(*, local_keys=None):
    with MUSIC_LIBRARY_LOCK:
        records = read_music_library_records()

    def read_catalog_local_keys():
        # Share one live scan within this response; the next request scans again.
        # Resolve lazily so absent/invalid library paths retain their early return.
        nonlocal local_keys
        if local_keys is None:
            local_keys = local_music_name_keys()
        return local_keys

    libraries = [public_music_library_record(record, local_keys_reader=read_catalog_local_keys)
                 for record in records]
    libraries.sort(key=lambda item: item.get("updatedAt") or item.get("createdAt") or "", reverse=True)
    return libraries


def save_music_library_record(record):
    with MUSIC_LIBRARY_LOCK:
        records = read_music_library_records()
        next_records = []
        replaced = False
        for item in records:
            if item.get("id") == record.get("id"):
                next_records.append(record)
                replaced = True
            else:
                next_records.append(item)
        if not replaced:
            next_records.append(record)
        write_music_library_records(next_records)


def update_music_library_record(library_id, **fields):
    with MUSIC_LIBRARY_LOCK:
        records = read_music_library_records()
        updated = None
        for item in records:
            if item.get("id") == library_id:
                item.update(fields)
                item["updatedAt"] = datetime.now(timezone.utc).isoformat()
                updated = item
                break
        if updated:
            write_music_library_records(records)
        return updated


def existing_music_library_for_url(clean_url):
    normalized = normalize_youtube_playlist_url(clean_url)
    for record in read_music_library_records():
        if normalize_youtube_playlist_url(record.get("url") or "") == normalized:
            return record
    return None


def unique_music_library_id(name):
    ensure_music_library_dir()
    base = slugify_english_name(name, "music-library")
    existing = {record.get("id") for record in read_music_library_records()}
    candidate = base
    index = 2
    while candidate in existing or (MUSIC_LIBRARY_DIR / candidate).exists():
        candidate = f"{base}-{index}"
        index += 1
    return candidate


class MusicLibraryImportScheduler:
    """Small daemon worker queue that cannot grow with untrusted requests."""

    def __init__(
        self,
        runner,
        max_workers=MUSIC_LIBRARY_MAX_WORKERS,
        max_pending=MUSIC_LIBRARY_MAX_PENDING,
    ):
        self.runner = runner
        self.max_workers = max(1, int(max_workers))
        self.max_pending = max(1, int(max_pending))
        self.tasks = queue.Queue(maxsize=self.max_pending)
        self.workers = []
        self.start_lock = threading.Lock()

    def _ensure_workers(self):
        with self.start_lock:
            self.workers = [worker for worker in self.workers if worker.is_alive()]
            while len(self.workers) < self.max_workers:
                worker = threading.Thread(
                    target=self._work,
                    name=f"music-library-import-{len(self.workers) + 1}",
                    daemon=True,
                )
                self.workers.append(worker)
                worker.start()

    def _work(self):
        while True:
            task = self.tasks.get()
            try:
                self.runner(*task)
            except Exception:
                # run_music_library_import records failures itself. Keep a worker
                # alive if a test runner or future implementation violates that
                # contract.
                pass
            finally:
                self.tasks.task_done()

    def submit(self, *task):
        self._ensure_workers()
        try:
            # Give newly created workers a brief chance to take their active
            # slots before declaring the eight-item waiting queue full.
            self.tasks.put(task, timeout=0.1)
        except queue.Full:
            return False
        return True

    @property
    def pending_count(self):
        return self.tasks.qsize()


def get_music_library_import_scheduler():
    global MUSIC_LIBRARY_IMPORT_SCHEDULER
    with MUSIC_LIBRARY_IMPORT_SCHEDULER_LOCK:
        if MUSIC_LIBRARY_IMPORT_SCHEDULER is None:
            MUSIC_LIBRARY_IMPORT_SCHEDULER = MusicLibraryImportScheduler(
                run_music_library_import,
            )
        return MUSIC_LIBRARY_IMPORT_SCHEDULER


def fetch_music_library_metadata(downloader, clean_url):
    command = downloader + [
        "--dump-single-json",
        "--flat-playlist",
        "--no-warnings",
        "--playlist-end",
        str(MUSIC_LIBRARY_MAX_PLAYLIST_ENTRIES),
    ]
    cookie_path = youtube_cookie_file()
    if cookie_path:
        command.extend(["--cookies", str(cookie_path)])
    js_runtime = node_js_runtime_arg()
    if js_runtime:
        command.extend(["--js-runtimes", js_runtime])
    command.append(clean_url)
    completed = subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=180,
        **hidden_subprocess_kwargs(),
    )
    if completed.returncode != 0 or not completed.stdout.strip():
        return {}
    try:
        payload = json.loads(completed.stdout)
    except json.JSONDecodeError:
        return {}
    if not isinstance(payload, dict):
        return {}
    entries = payload.get("entries")
    if isinstance(entries, list):
        payload = dict(payload)
        payload["entries"] = entries[:MUSIC_LIBRARY_MAX_PLAYLIST_ENTRIES]
    return payload


def music_library_entry_url(entry):
    if not isinstance(entry, dict):
        return ""
    for key in ("webpage_url", "original_url"):
        value = str(entry.get(key) or "").strip()
        if value.startswith(("http://", "https://")):
            return value
    value = str(entry.get("url") or entry.get("id") or "").strip()
    if not value:
        return ""
    if value.startswith(("http://", "https://")):
        return value
    return f"https://www.youtube.com/watch?v={urllib.parse.quote(value, safe='')}"


def download_music_library_entry(downloader, library_dir, archive_file, index, entry_url):
    output_template = str(library_dir / f"{index:03d}-%(title).120B-%(id)s.%(ext)s")
    command = downloader + [
        "--no-playlist",
        "--ignore-errors",
        "--no-abort-on-error",
        "--format",
        "bestaudio/best",
        "--extract-audio",
        "--audio-format",
        "mp3",
        "--audio-quality",
        "0",
        "--restrict-filenames",
        "--download-archive",
        archive_file,
        "--newline",
        "-o",
        output_template,
    ]
    cookie_path = youtube_cookie_file()
    if cookie_path:
        command.extend(["--cookies", str(cookie_path)])
    js_runtime = node_js_runtime_arg()
    if js_runtime:
        command.extend(["--js-runtimes", js_runtime])
    ffmpeg_path = ffmpeg_location()
    if ffmpeg_path:
        command.extend(["--ffmpeg-location", ffmpeg_path])
    command.append(entry_url)
    return subprocess.run(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=1200,
        **hidden_subprocess_kwargs(),
    )


def _run_music_library_import(library_id, clean_url, requested_name=""):
    downloader = yt_dlp_command()
    if not downloader:
        raise RuntimeError("yt-dlp is not installed yet")

    record = update_music_library_record(library_id, status="grabbing", message="", finishedAt="")
    if not record:
        return

    library_dir = (MUSIC_DIR / record["path"]).resolve()
    library_dir.mkdir(parents=True, exist_ok=True)

    metadata = fetch_music_library_metadata(downloader, clean_url)
    title = str(requested_name or metadata.get("title") or record.get("name") or "Library").strip()
    entries = metadata.get("entries") if isinstance(metadata.get("entries"), list) else []
    entries = entries[:MUSIC_LIBRARY_MAX_PLAYLIST_ENTRIES]
    expected = len(entries)
    update_music_library_record(
        library_id,
        name=title,
        expected=expected,
        status="grabbing",
        message=f"Found {expected} playlist entries." if expected else "",
    )

    archive_file = str(library_dir / ".downloaded.txt")
    source_entries = entries or [{"webpage_url": clean_url}]
    failures = []
    skipped = 0
    removed_duplicates = prune_duplicate_library_files(library_dir)
    for index, entry in enumerate(source_entries, start=1):
        entry_url = music_library_entry_url(entry)
        if not entry_url:
            skipped += 1
            continue
        completed = download_music_library_entry(downloader, library_dir, archive_file, index, entry_url)
        removed_duplicates += prune_duplicate_library_files(library_dir)
        tracks = library_tracks_for_record({"path": record["path"]})
        if completed.returncode != 0:
            details = (completed.stderr or completed.stdout or "").strip().splitlines()
            if details:
                failures.append(details[-1])
        update_music_library_record(
            library_id,
            status="grabbing",
            message=f"Imported {len(tracks)}/{expected or len(source_entries)} tracks.",
            count=len(tracks),
            expected=expected,
        )

    tracks = library_tracks_for_record({"path": record["path"]})
    status = "ready" if tracks or removed_duplicates else "failed"
    message = f"Imported {len(tracks)}/{expected or len(source_entries)} tracks."
    if skipped:
        message += f" Skipped {skipped} entries without URLs."
    if failures:
        message += f" Skipped {len(failures)} unavailable entries."
    if removed_duplicates:
        message += f" Removed {removed_duplicates} local duplicates from Library."
    if not tracks and removed_duplicates and not failures:
        message = f"All imported tracks already exist locally. Removed {removed_duplicates} Library duplicates."
    elif not tracks and failures:
        message = failures[-1]
    elif not tracks:
        message = "yt-dlp could not import this playlist"
    message = friendly_yt_dlp_error(message)
    update_music_library_record(
        library_id,
        status=status,
        message=message,
        count=len(tracks),
        expected=expected,
        finishedAt=datetime.now(timezone.utc).isoformat(),
    )


def run_music_library_import(library_id, clean_url, requested_name=""):
    try:
        _run_music_library_import(library_id, clean_url, requested_name)
    except Exception as error:
        message = friendly_yt_dlp_error(str(error).strip())
        if not message:
            message = f"Music library import failed ({type(error).__name__})."
        update_music_library_record(
            library_id,
            status="failed",
            message=message[:1000],
            finishedAt=datetime.now(timezone.utc).isoformat(),
        )


def import_music_library(url, name=""):
    require_network_music_import()
    clean_url = normalize_youtube_playlist_url(validate_music_url(url))
    ensure_music_library_dir()
    requested_name = str(name or "").strip() or "Library"
    provider = music_url_provider(clean_url)
    now = datetime.now(timezone.utc).isoformat()
    already_running = None

    with MUSIC_LIBRARY_LOCK:
        existing = existing_music_library_for_url(clean_url)
        if existing and existing.get("status") in {"queued", "grabbing"}:
            already_running = dict(existing)
        else:
            if existing:
                library_id = existing["id"]
                rel_path = existing.get("path") or f"libraries/{library_id}"
                record = {
                    **existing,
                    "name": requested_name or existing.get("name") or "Library",
                    "url": clean_url,
                    "provider": provider,
                    "path": rel_path,
                    "status": "queued",
                    "message": "",
                    "finishedAt": "",
                    "updatedAt": now,
                }
            else:
                library_id = unique_music_library_id(requested_name)
                record = {
                    "id": library_id,
                    "name": requested_name,
                    "url": clean_url,
                    "provider": provider,
                    "path": f"libraries/{library_id}",
                    "status": "queued",
                    "message": "",
                    "expected": 0,
                    "count": 0,
                    "createdAt": now,
                    "updatedAt": now,
                    "finishedAt": "",
                }
            records = [item for item in read_music_library_records() if item.get("id") != library_id]
            records.append(record)
            write_music_library_records(records)

    if already_running:
        return {
            "ok": True,
            "library": public_music_library_record(already_running),
            "libraries": list_music_libraries(),
            "tracks": list_music(),
        }

    try:
        scheduler = get_music_library_import_scheduler()
        accepted = scheduler.submit(library_id, clean_url, requested_name)
    except Exception as error:
        finished_at = datetime.now(timezone.utc).isoformat()
        message = "Music import could not start its background worker. Please retry."
        update_music_library_record(
            library_id,
            status="failed",
            message=message,
            finishedAt=finished_at,
        )
        raise ValueError(message) from error
    if not accepted:
        finished_at = datetime.now(timezone.utc).isoformat()
        message = "Music import queue is full. Please wait for an active import to finish and retry."
        update_music_library_record(
            library_id,
            status="failed",
            message=message,
            finishedAt=finished_at,
        )
        raise ValueError(message)

    return {
        "ok": True,
        "library": public_music_library_record(record),
        "libraries": list_music_libraries(),
        "tracks": list_music(),
    }


def ensure_builder_texture_dir():
    BUILDER_TEXTURE_DIR.mkdir(parents=True, exist_ok=True)


def material_source_path_from_relative(relative_path):
    clean = str(relative_path or "").replace("\\", "/").lstrip("/")
    if not clean:
        raise ValueError("material path is required")
    candidate = (MATERIAL_SOURCE_DIR / clean).resolve()
    if not is_path_inside(candidate, MATERIAL_SOURCE_DIR):
        raise ValueError("material path is outside the source folder")
    if not candidate.exists() or not candidate.is_file() or candidate.suffix.lower() not in MATERIAL_CANDIDATE_EXTENSIONS:
        raise ValueError("material file was not found")
    return candidate


def slugify_english_name(value, fallback="item"):
    text = str(value or "")
    text = text.replace("&", " and ")
    text = text.encode("ascii", "ignore").decode("ascii")
    text = re.sub(r"[^A-Za-z0-9]+", "-", text).strip("-").lower()
    return text[:80] or fallback


def safe_material_name(path):
    name = path.name
    if name.lower().endswith(".zip"):
        name = name[:-4]
    if name.lower().endswith(".blend"):
        name = name[:-6]
    return slugify_english_name(Path(name).stem, "material")


def unique_directory(root, name):
    candidate = (root / name).resolve()
    index = 2
    while candidate.exists():
        candidate = (root / f"{name}-{index}").resolve()
        index += 1
    if not is_path_inside(candidate, root):
        raise ValueError("target path is outside the texture folder")
    return candidate


def unique_file_path(root, filename):
    raw_name = Path(str(filename or "")).name
    suffix = Path(raw_name).suffix.lower()
    stem = slugify_english_name(Path(raw_name).stem, "texture")
    candidate = (root / f"{stem}{suffix}").resolve()
    index = 2
    while candidate.exists():
        candidate = (root / f"{stem}-{index}{suffix}").resolve()
        index += 1
    if not is_path_inside(candidate, root):
        raise ValueError("target file is outside the texture folder")
    return candidate


def list_material_candidates(limit=24):
    if not MATERIAL_SOURCE_DIR.exists():
        return []

    items = []
    for path in MATERIAL_SOURCE_DIR.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in MATERIAL_CANDIDATE_EXTENSIONS:
            continue
        try:
            stat = path.stat()
            rel = path.relative_to(MATERIAL_SOURCE_DIR).as_posix()
        except OSError:
            continue
        items.append({
            "name": path.name,
            "path": rel,
            "size": stat.st_size,
            "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
            "type": "package" if path.suffix.lower() in MATERIAL_PACKAGE_EXTENSIONS else "texture",
        })

    items.sort(key=lambda item: item["modified"], reverse=True)
    return items[:limit]


def copy_texture_file(source, destination_dir):
    target = unique_file_path(destination_dir, source.name)
    shutil.copy2(source, target)
    return target


def import_material_candidate(relative_path):
    source = material_source_path_from_relative(relative_path)
    ensure_builder_texture_dir()

    destination = unique_directory(BUILDER_TEXTURE_DIR, safe_material_name(source))
    destination.mkdir(parents=True, exist_ok=False)
    copied = []

    try:
        if source.suffix.lower() in MATERIAL_PACKAGE_EXTENSIONS:
            with zipfile.ZipFile(source) as archive:
                for info, member_name in validated_texture_archive_members(archive):
                    target = unique_file_path(destination, member_name)
                    with archive.open(info) as src, target.open("wb") as dst:
                        shutil.copyfileobj(src, dst)
                    copied.append(target)
        else:
            copied.append(copy_texture_file(source, destination))

        if not copied:
            raise ValueError("no texture files were found in the selected material")
    except Exception:
        shutil.rmtree(destination, ignore_errors=True)
        raise

    return {
        "ok": True,
        "source": str(source),
        "destination": str(destination),
        "files": [
            {
                "name": path.name,
                "path": str(path),
                "size": path.stat().st_size,
            }
            for path in copied
        ],
        "candidates": list_material_candidates(),
    }


def render_texture_upload_folder_name(files):
    valid_names = [
        str(item.get("filename", ""))
        for item in files
        if Path(str(item.get("filename", ""))).suffix.lower() in MATERIAL_CANDIDATE_EXTENSIONS
    ]
    if len(valid_names) == 1:
        name = Path(valid_names[0]).name
        if name.lower().endswith(".zip"):
            name = name[:-4]
        if name.lower().endswith(".blend"):
            name = name[:-6]
        return slugify_english_name(Path(name).stem, "render-textures")
    return "render-textures-" + datetime.now().strftime("%Y%m%d-%H%M%S")


def import_render_textures_upload(files):
    if not files:
        raise ValueError("no files were uploaded")

    ensure_builder_texture_dir()
    destination = unique_directory(BUILDER_TEXTURE_DIR, render_texture_upload_folder_name(files))
    destination.mkdir(parents=True, exist_ok=False)
    copied = []

    try:
        for item in files:
            filename = str(item.get("filename", ""))
            data = item.get("data", b"")
            suffix = Path(filename).suffix.lower()
            if not filename or not data:
                continue

            if suffix in MATERIAL_TEXTURE_EXTENSIONS:
                target = unique_file_path(destination, filename)
                write_uploaded_data(target, data)
                copied.append(target)
                continue

            if suffix in MATERIAL_PACKAGE_EXTENSIONS:
                try:
                    with open_uploaded_data(data) as package, zipfile.ZipFile(package) as archive:
                        for info, member_name in validated_texture_archive_members(archive):
                            target = unique_file_path(destination, member_name)
                            with archive.open(info) as src, target.open("wb") as dst:
                                shutil.copyfileobj(src, dst)
                            copied.append(target)
                except zipfile.BadZipFile as error:
                    raise ValueError(f"{filename} is not a valid zip file") from error

        if not copied:
            raise ValueError("no texture files were found")

        return {
            "ok": True,
            "folder": destination.name,
            "destination": str(destination),
            "target": str(BUILDER_TEXTURE_DIR),
            "files": [
                {
                    "name": path.name,
                    "path": str(path),
                    "size": path.stat().st_size,
                }
                for path in copied
            ],
            "candidates": list_material_candidates(),
        }
    except Exception:
        shutil.rmtree(destination, ignore_errors=True)
        raise


def steamwork_upload_target(target_key):
    targets = {
        "gameContent": ("GameContent", STEAMWORK_GAMECONTENT_DIR),
        "publishTool": ("Publish Tool", STEAMWORK_PUBLISH_TOOL_DIR),
    }
    target = targets.get(str(target_key or ""))
    if not target:
        raise ValueError("unknown Steamwork import target")
    return target


def unique_steamwork_file_path(root, filename):
    raw_name = Path(str(filename or "").replace("\\", "/")).name
    suffix = Path(raw_name).suffix.lower()
    stem = slugify_english_name(Path(raw_name).stem, "steamwork-file")
    candidate = (root / f"{stem}{suffix}").resolve()
    index = 2
    while candidate.exists():
        candidate = (root / f"{stem}-{index}{suffix}").resolve()
        index += 1
    if not is_path_inside(candidate, root):
        raise ValueError("target file is outside the Steamwork folder")
    return candidate


def import_steamwork_files(target_key, files):
    if not files:
        raise ValueError("no files were uploaded")

    target_name, root = steamwork_upload_target(target_key)
    root = root.resolve()
    if not root.exists() or not root.is_dir():
        raise ValueError(f"Steamwork target folder was not found: {root}")
    copied = []

    for item in files:
        filename = str(item.get("filename", ""))
        data = item.get("data", b"")
        if not filename or not data:
            continue
        target = unique_steamwork_file_path(root, filename)
        write_uploaded_data(target, data)
        copied.append(target)

    if not copied:
        raise ValueError("no files were imported")

    return {
        "ok": True,
        "target": target_key,
        "targetName": target_name,
        "destination": str(root),
        "files": [
            {
                "name": path.name,
                "path": str(path),
                "size": path.stat().st_size,
            }
            for path in copied
        ],
    }


STEAMWORK_ASSET_REQUIREMENTS = [
    {
        "id": "header_capsule",
        "category": "Store",
        "name": "Header Capsule",
        "required": True,
        "spec": "920 x 430",
        "target": "Store Page Admin > Graphical Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 920,
        "height": 430,
        "patterns": ["header capsule", "header", "capsule", "920x430"],
    },
    {
        "id": "small_capsule",
        "category": "Store",
        "name": "Small Capsule",
        "required": True,
        "spec": "462 x 174",
        "target": "Store Page Admin > Graphical Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 462,
        "height": 174,
        "patterns": ["small capsule", "small", "462x174"],
    },
    {
        "id": "main_capsule",
        "category": "Store",
        "name": "Main Capsule",
        "required": True,
        "spec": "1232 x 706",
        "target": "Store Page Admin > Graphical Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 1232,
        "height": 706,
        "patterns": ["main capsule", "main", "1232x706"],
    },
    {
        "id": "vertical_capsule",
        "category": "Store",
        "name": "Vertical Capsule",
        "required": True,
        "spec": "748 x 896",
        "target": "Store Page Admin > Graphical Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 748,
        "height": 896,
        "patterns": ["vertical capsule", "vertical", "hero capsule", "748x896"],
    },
    {
        "id": "screenshots",
        "category": "Store",
        "name": "Screenshots",
        "required": True,
        "spec": "5+ files, 1920 x 1080 minimum, 16:9",
        "target": "Store Page Admin > Screenshots",
        "kind": "image-set",
        "dimensionMode": "min16x9",
        "minWidth": 1920,
        "minHeight": 1080,
        "minCount": 5,
        "multiple": True,
        "rootHint": "screenshots",
        "patterns": ["screenshot", "screen"],
    },
    {
        "id": "page_background",
        "category": "Store",
        "name": "Page Background",
        "required": False,
        "spec": "1438 x 810",
        "target": "Store Page Admin > Graphical Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 1438,
        "height": 810,
        "patterns": ["page background", "background", "1438x810"],
    },
    {
        "id": "shortcut_icon",
        "category": "Community",
        "name": "Shortcut Icon",
        "required": True,
        "spec": "256 x 256 or 512 x 512, ICO/PNG",
        "target": "Store Page Admin > Community & Client Icons",
        "kind": "image",
        "dimensionMode": "shortcutIcon",
        "patterns": ["256.ico", "shortcut", "icon", "logo256"],
    },
    {
        "id": "app_icon",
        "category": "Community",
        "name": "App Icon",
        "required": True,
        "spec": "184 x 184 JPG",
        "target": "Store Page Admin > Community & Client Icons",
        "kind": "image",
        "dimensionMode": "appIcon",
        "width": 184,
        "height": 184,
        "patterns": ["app icon", "app", "184"],
    },
    {
        "id": "library_capsule",
        "category": "Library",
        "name": "Library Capsule",
        "required": True,
        "spec": "600 x 900",
        "target": "Steamworks > Edit Library Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 600,
        "height": 900,
        "patterns": ["600x900", "library capsule", "lib", "capsule"],
    },
    {
        "id": "library_header",
        "category": "Library",
        "name": "Library Header",
        "required": True,
        "spec": "920 x 430",
        "target": "Steamworks > Edit Library Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 920,
        "height": 430,
        "patterns": ["library header", "header", "capsule", "920x430"],
    },
    {
        "id": "library_hero",
        "category": "Library",
        "name": "Library Hero",
        "required": True,
        "spec": "3840 x 1240 PNG",
        "target": "Steamworks > Edit Library Assets",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 3840,
        "height": 1240,
        "patterns": ["3840x1240", "hero"],
    },
    {
        "id": "library_logo",
        "category": "Library",
        "name": "Library Logo",
        "required": True,
        "spec": "PNG, 1280 wide and/or 720 tall",
        "target": "Steamworks > Edit Library Assets",
        "kind": "image",
        "dimensionMode": "libraryLogo",
        "patterns": ["1280x720", "library logo", "logo", "icon1280"],
    },
    {
        "id": "trailer",
        "category": "Video",
        "name": "Trailer",
        "required": True,
        "spec": "MP4/MOV/WMV, up to 1920 x 1080, 30/60 fps",
        "target": "Store Page Admin > Trailers",
        "kind": "video",
        "dimensionMode": "video",
        "patterns": ["demo", "trailer", "video", "vedio"],
    },
    {
        "id": "trailer_poster",
        "category": "Video",
        "name": "Custom Trailer Poster",
        "required": False,
        "spec": "1920 x 1080 JPG/PNG, frame from the video",
        "target": "Store Page Admin > Trailers",
        "kind": "image",
        "dimensionMode": "exact",
        "width": 1920,
        "height": 1080,
        "candidateRootHint": "screenshots",
        "candidatePatterns": ["screenshot", "screen"],
        "patterns": ["poster", "thumbnail", "trailer", "1920x1080"],
    },
]


def steamwork_scan_roots():
    primary_candidates = [
        ("store", STEAMWORK_STORE_ASSET_DIR),
        ("screenshots", STEAMWORK_SCREENSHOT_DIR),
        ("video", STEAMWORK_VIDEO_DIR),
    ]
    roots = []
    seen = set()
    for label, path in primary_candidates:
        try:
            resolved = path.resolve()
        except OSError:
            continue
        if not resolved.exists() or not resolved.is_dir() or resolved in seen:
            continue
        if STEAMWORK_ASSET_DIR.exists() and not is_path_inside(resolved, STEAMWORK_ASSET_DIR):
            continue
        roots.append((label, resolved))
        seen.add(resolved)
    if roots:
        return roots
    try:
        root = STEAMWORK_ASSET_DIR.resolve()
    except OSError:
        return roots
    if root.exists() and root.is_dir():
        roots.append(("root", root))
    return roots


def steamwork_asset_path_from_relative(relative_path):
    clean = str(relative_path or "").replace("\\", "/").lstrip("/")
    if not clean:
        raise ValueError("Steamwork asset path is required")
    root = STEAMWORK_ASSET_DIR.resolve()
    candidate = (root / clean).resolve()
    if not is_path_inside(candidate, root):
        raise ValueError("Steamwork asset path is outside the asset folder")
    if not candidate.exists() or not candidate.is_file():
        raise ValueError("Steamwork asset file was not found")
    return candidate


def steamwork_asset_preview_path(relative_path):
    target = steamwork_asset_path_from_relative(relative_path)
    if target.suffix.lower() not in PREVIEWABLE_TEXTURE_EXTENSIONS | {".ico"}:
        raise ValueError("preview is available for image assets only")
    return target


def steamwork_asset_thumbnail_path(relative_path, max_size=(360, 240)):
    source = steamwork_asset_preview_path(relative_path)
    try:
        stat = source.stat()
    except OSError as error:
        raise ValueError("Steamwork asset file was not found") from error

    cache_key = hashlib.sha256(
        f"{source.relative_to(STEAMWORK_ASSET_DIR.resolve()).as_posix()}|{stat.st_mtime_ns}|{stat.st_size}|{max_size[0]}x{max_size[1]}".encode("utf-8")
    ).hexdigest()[:24]
    target = STEAMWORK_THUMB_DIR / f"{cache_key}.jpg"
    if target.exists():
        return target

    try:
        from PIL import Image, ImageOps
    except ImportError as error:
        raise ValueError("thumbnail generation requires Pillow") from error

    try:
        STEAMWORK_THUMB_DIR.mkdir(parents=True, exist_ok=True)
        with Image.open(source) as image:
            image = ImageOps.exif_transpose(image)
            image.thumbnail(max_size, Image.Resampling.LANCZOS)
            if image.mode not in {"RGB", "L"}:
                background = Image.new("RGB", image.size, (36, 48, 63))
                alpha = image.getchannel("A") if "A" in image.getbands() else None
                background.paste(image.convert("RGBA"), mask=alpha)
                image = background
            elif image.mode == "L":
                image = image.convert("RGB")
            image.save(target, format="JPEG", quality=78, optimize=True, progressive=True)
    except OSError as error:
        raise ValueError(f"could not generate Steamwork thumbnail: {error}") from error
    return target


def open_steamwork_asset(relative_path):
    return open_file_resource(steamwork_asset_path_from_relative(relative_path))


def steamwork_requirement_by_id(requirement_id):
    clean_id = str(requirement_id or "").strip()
    for requirement in STEAMWORK_ASSET_REQUIREMENTS:
        if requirement.get("id") == clean_id:
            return requirement
    raise ValueError("unknown Steamwork asset slot")


def steamwork_stage_folder(requirement):
    requirement_id = requirement.get("id", "")
    if requirement_id == "screenshots":
        return STEAMWORK_SCREENSHOT_DIR
    if requirement.get("kind") == "video":
        return STEAMWORK_VIDEO_DIR
    return STEAMWORK_STORE_ASSET_DIR


def steamwork_allowed_stage_extensions(requirement):
    if requirement.get("kind") == "video":
        return STEAMWORK_VIDEO_EXTENSIONS
    return STEAMWORK_IMAGE_EXTENSIONS | {".psd"}


def safe_steamwork_stage_filename(requirement, filename):
    raw_name = Path(str(filename or "").replace("\\", "/")).name
    suffix = Path(raw_name).suffix.lower()
    if suffix not in steamwork_allowed_stage_extensions(requirement):
        raise ValueError("file type does not match this Steamwork asset slot")

    stem = Path(raw_name).stem.strip()
    stem = re.sub(r"[^\w .()\-]+", "-", stem, flags=re.UNICODE).strip(" .-_")
    if not stem:
        stem = "asset"
    prefix = slugify_english_name(requirement.get("name", requirement.get("id", "")), "steamwork-asset")
    if not stem.lower().startswith(prefix.lower()):
        stem = f"{prefix} - {stem}"
    return f"{stem[:120]}{suffix}"


def unique_steamwork_stage_path(root, filename):
    safe_name = Path(str(filename or "").replace("\\", "/")).name
    suffix = Path(safe_name).suffix.lower()
    stem = Path(safe_name).stem
    candidate = (root / safe_name).resolve()
    index = 2
    while candidate.exists():
        candidate = (root / f"{stem}-{index}{suffix}").resolve()
        index += 1
    if not is_path_inside(candidate, root):
        raise ValueError("target file is outside the Steamwork asset folder")
    return candidate


def stage_steamwork_asset_files(requirement_id, files):
    if not files:
        raise ValueError("no files were uploaded")

    requirement = steamwork_requirement_by_id(requirement_id)
    root = steamwork_stage_folder(requirement).resolve()
    if STEAMWORK_ASSET_DIR.exists() and not is_path_inside(root, STEAMWORK_ASSET_DIR):
        raise ValueError("Steamwork asset target is outside the asset folder")
    root.mkdir(parents=True, exist_ok=True)

    saved = []
    for item in files:
        filename = str(item.get("filename", ""))
        data = item.get("data", b"")
        if not filename or not data:
            continue
        safe_name = safe_steamwork_stage_filename(requirement, filename)
        target = unique_steamwork_stage_path(root, safe_name)
        write_uploaded_data(target, data)
        record = steamwork_asset_file_record(target, "staged")
        if record:
            saved.append(record)

    if not saved:
        raise ValueError("no files were staged")

    state = steamwork_assets_state()
    return {
        "ok": True,
        "slot": requirement.get("id"),
        "destination": str(root),
        "files": saved,
        "state": state,
    }


def steamwork_asset_file_record(path, root_label):
    try:
        stat = path.stat()
        rel = path.relative_to(STEAMWORK_ASSET_DIR.resolve()).as_posix()
    except (OSError, ValueError):
        return None

    suffix = path.suffix.lower()
    dimensions = texture_file_dimensions(path) if suffix in PREVIEWABLE_TEXTURE_EXTENSIONS else None
    record = {
        "name": path.name,
        "path": rel,
        "folder": root_label,
        "extension": suffix,
        "size": stat.st_size,
        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
        "type": "video" if suffix in STEAMWORK_VIDEO_EXTENSIONS else "image",
        "preview": suffix in PREVIEWABLE_TEXTURE_EXTENSIONS | {".ico"},
    }
    if dimensions:
        record["width"] = dimensions.get("width")
        record["height"] = dimensions.get("height")
    return record


def list_steamwork_asset_files(limit=500):
    files = []
    seen = set()
    for root_label, root in steamwork_scan_roots():
        for path in root.rglob("*"):
            if len(files) >= limit:
                break
            if not path.is_file() or path.suffix.lower() not in STEAMWORK_ASSET_EXTENSIONS:
                continue
            try:
                resolved = path.resolve()
            except OSError:
                continue
            if resolved in seen:
                continue
            record = steamwork_asset_file_record(resolved, root_label)
            if record:
                files.append(record)
                seen.add(resolved)
    files.sort(key=lambda item: item.get("modified", ""), reverse=True)
    return files


def steamwork_asset_dimensions_ok(requirement, file_record):
    mode = requirement.get("dimensionMode", "")
    suffix = file_record.get("extension", "")
    width = int(file_record.get("width") or 0)
    height = int(file_record.get("height") or 0)

    if mode == "video":
        return suffix in STEAMWORK_VIDEO_EXTENSIONS
    if mode == "exact":
        return width == int(requirement.get("width") or 0) and height == int(requirement.get("height") or 0)
    if mode == "min16x9":
        if width <= 0 or height <= 0:
            return False
        ratio = width / height
        return width >= int(requirement.get("minWidth") or 0) and height >= int(requirement.get("minHeight") or 0) and abs(ratio - (16 / 9)) < 0.04
    if mode == "shortcutIcon":
        if suffix == ".ico":
            return True
        return suffix == ".png" and (width, height) in {(256, 256), (512, 512)}
    if mode == "appIcon":
        return suffix in {".jpg", ".jpeg"} and width == 184 and height == 184
    if mode == "libraryLogo":
        return suffix == ".png" and (width == 1280 or height == 720)
    return False


def steamwork_asset_match_score(requirement, file_record):
    suffix = file_record.get("extension", "")
    kind = requirement.get("kind", "")
    if kind == "video" and suffix not in STEAMWORK_VIDEO_EXTENSIONS:
        return -1
    if kind != "video" and suffix not in STEAMWORK_IMAGE_EXTENSIONS:
        return -1

    haystack = f"{file_record.get('name', '')} {file_record.get('path', '')}".replace("_", " ").replace("-", " ").lower()
    score = 0
    has_match_signal = False
    if steamwork_asset_dimensions_ok(requirement, file_record):
        score += 120
        has_match_signal = True
    if file_record.get("folder") == "staged":
        score += 90
        has_match_signal = True
    if requirement.get("rootHint") and file_record.get("folder") == requirement.get("rootHint"):
        score += 80
        has_match_signal = True
    if file_record.get("folder") == "store" and requirement.get("category") in {"Store", "Library", "Community"}:
        score += 20
    if file_record.get("folder") == "video" and requirement.get("category") == "Video":
        score += 80
        has_match_signal = True

    for pattern in requirement.get("patterns", []):
        clean_pattern = str(pattern).replace("_", " ").replace("-", " ").lower()
        if clean_pattern and clean_pattern in haystack:
            score += 35 if len(clean_pattern) > 4 else 15
            has_match_signal = True

    return score if has_match_signal else -1


def steamwork_asset_reference_score(requirement, file_record):
    suffix = file_record.get("extension", "")
    kind = requirement.get("kind", "")
    if kind == "video":
        return 100 if suffix in STEAMWORK_VIDEO_EXTENSIONS else -1
    if suffix not in STEAMWORK_IMAGE_EXTENSIONS | {".ico"}:
        return -1

    score = 300 if steamwork_asset_dimensions_ok(requirement, file_record) else 0
    if file_record.get("folder") == "staged":
        score += 80
    candidate_root = requirement.get("candidateRootHint") or requirement.get("rootHint")
    if candidate_root and file_record.get("folder") == candidate_root:
        score += 140
    if requirement.get("category") in {"Store", "Library", "Community", "Video"} and file_record.get("folder") in {"store", "root", "staged"}:
        score += 18

    width = int(file_record.get("width") or 0)
    height = int(file_record.get("height") or 0)
    target_width = int(requirement.get("width") or requirement.get("minWidth") or 0)
    target_height = int(requirement.get("height") or requirement.get("minHeight") or 0)
    if width > 0 and height > 0 and target_width > 0 and target_height > 0:
        ratio = width / height
        target_ratio = target_width / target_height
        ratio_delta = abs(math.log(ratio / target_ratio))
        area_delta = abs(math.log((width * height) / (target_width * target_height)))
        score += max(0, 110 - ratio_delta * 180)
        score += max(0, 75 - area_delta * 28)
        if (width >= height) == (target_width >= target_height):
            score += 18
        if width < target_width * 0.25 or height < target_height * 0.25:
            score -= 80
        if abs(ratio - 1) < 0.04 and abs(target_ratio - 1) > 0.2:
            score -= 70

    haystack = f"{file_record.get('name', '')} {file_record.get('path', '')}".replace("_", " ").replace("-", " ").lower()
    if requirement.get("id") == "trailer_poster":
        if suffix == ".ico" or re.search(r"\b(icon|logo)\b", haystack):
            score -= 140
    for pattern in [*requirement.get("patterns", []), *requirement.get("candidatePatterns", [])]:
        clean_pattern = str(pattern).replace("_", " ").replace("-", " ").lower()
        if clean_pattern and clean_pattern in haystack:
            score += 45 if len(clean_pattern) > 4 else 18
    return score


def steamwork_requirement_matches(requirement, files):
    scored = []
    for file_record in files:
        score = steamwork_asset_match_score(requirement, file_record)
        if score <= 0:
            continue
        scored.append((score, file_record))
    scored.sort(key=lambda item: (item[0], item[1].get("modified", "")), reverse=True)
    if requirement.get("multiple"):
        return [item[1] for item in scored[:24]]
    return [scored[0][1]] if scored else []


def steamwork_requirement_candidate_files(requirement, files, matches):
    matched_paths = {item.get("path") for item in matches if item.get("path")}
    category = requirement.get("category")
    kind = requirement.get("kind")
    candidates = []
    for file_record in files:
        suffix = file_record.get("extension", "")
        if file_record.get("path") in matched_paths:
            continue
        score = steamwork_asset_match_score(requirement, file_record)
        if score <= 0:
            score = steamwork_asset_reference_score(requirement, file_record)
            if score < 0:
                continue
        if kind == "video":
            if suffix not in STEAMWORK_VIDEO_EXTENSIONS or file_record.get("folder") != "video":
                continue
        else:
            if suffix not in STEAMWORK_IMAGE_EXTENSIONS | {".psd"}:
                continue
            if requirement.get("id") == "screenshots":
                if file_record.get("folder") != "screenshots":
                    continue
            elif requirement.get("id") == "trailer_poster":
                if file_record.get("folder") not in {"screenshots", "store", "root", "staged"}:
                    continue
            elif category in {"Store", "Library", "Community", "Video"}:
                if file_record.get("folder") not in {"store", "root", "staged"}:
                    continue
        candidates.append((score, file_record))

    candidates.sort(key=lambda item: (item[0], item[1].get("modified", "")), reverse=True)
    return [item[1] for item in candidates[:18]]


def steamwork_requirement_state(requirement, files):
    matches = steamwork_requirement_matches(requirement, files)
    min_count = int(requirement.get("minCount") or 1)
    required = bool(requirement.get("required"))
    enough_matches = len(matches) >= min_count

    if not matches:
        status = "missing" if required else "optional"
        issue = "Missing required asset" if required else "Optional"
    elif not enough_matches:
        status = "missing" if required else "review"
        issue = f"Need {min_count} files"
    else:
        valid_count = sum(1 for item in matches if steamwork_asset_dimensions_ok(requirement, item))
        if valid_count >= min_count:
            status = "ready"
            issue = ""
        else:
            status = "review"
            issue = "File found, check size/format"

    return {
        **requirement,
        "status": status,
        "issue": issue,
        "files": matches,
        "candidates": steamwork_requirement_candidate_files(requirement, files, matches),
    }


def steamwork_assets_state():
    files = list_steamwork_asset_files()
    items = [steamwork_requirement_state(requirement, files) for requirement in STEAMWORK_ASSET_REQUIREMENTS]
    summary = {
        "total": len(items),
        "ready": sum(1 for item in items if item["status"] == "ready"),
        "review": sum(1 for item in items if item["status"] == "review"),
        "missing": sum(1 for item in items if item["status"] == "missing"),
        "optional": sum(1 for item in items if item["status"] == "optional"),
        "files": len(files),
    }
    return {
        "ok": True,
        "root": str(STEAMWORK_ASSET_DIR),
        "storeAssets": str(STEAMWORK_STORE_ASSET_DIR),
        "screenshots": str(STEAMWORK_SCREENSHOT_DIR),
        "videos": str(STEAMWORK_VIDEO_DIR),
        "thumbs": True,
        "items": items,
        "files": files,
        "summary": summary,
    }


def start_hotkey_listener():
    if sys.platform != "win32":
        raise ValueError("Alt+C hotkey listener is only available on Windows")
    if not HOTKEY_LAUNCHER.exists():
        raise ValueError("hotkey launcher is missing")
    subprocess.Popen(
        ["wscript.exe", str(HOTKEY_LAUNCHER)],
        cwd=str(APP_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **hidden_subprocess_kwargs(),
    )
    return {"ok": True}


def startup_folder():
    appdata = os.environ.get("APPDATA")
    if not appdata:
        raise RuntimeError("APPDATA is not available")
    return Path(appdata) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup"


def install_startup_listener():
    if sys.platform != "win32":
        raise ValueError("startup install is only available on Windows")
    if not HOTKEY_LAUNCHER.exists():
        raise ValueError("hotkey launcher is missing")
    folder = startup_folder()
    folder.mkdir(parents=True, exist_ok=True)
    script = folder / STARTUP_SCRIPT_NAME
    launcher = str(HOTKEY_LAUNCHER).replace('"', '""')
    script.write_text(
        'Option Explicit\n'
        'Dim shell\n'
        'Set shell = CreateObject("WScript.Shell")\n'
        f'shell.Run "wscript.exe ""{launcher}""", 0, False\n',
        encoding="utf-8",
    )
    start_hotkey_listener()
    return {"ok": True, "path": str(script)}


def fetch_url(url, timeout=6):
    request = urllib.request.Request(url, headers={"User-Agent": "CodexWorldConsole/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def strip_markup(text):
    text = re.sub(r"<[^>]+>", " ", text or "")
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def direct_event_title(title):
    cleaned = re.sub(r"\s+", " ", title or "").strip()
    cleaned = re.sub(r"^(analysis|comment|commentary|explainer|opinion)\s*:\s*", "", cleaned, flags=re.I)
    cleaned = re.sub(r"^[^:]{1,56}\blive\s*:\s*", "", cleaned, flags=re.I)
    cleaned = cleaned.rstrip(" ?")
    return cleaned[:180]


def parse_datetime(value):
    if not value:
        return datetime.now(timezone.utc).isoformat()
    try:
        parsed = parsedate_to_datetime(value)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc).isoformat()
    except (TypeError, ValueError, IndexError):
        return datetime.now(timezone.utc).isoformat()


def event_datetime(value):
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
    except (AttributeError, ValueError):
        return datetime.now(timezone.utc)


def event_window_days(event):
    severity = int(event.get("severity") or 1)
    if severity >= 5:
        return 21
    if severity >= 4:
        return 7
    return 3


def event_is_recent_enough(event, now):
    published = event_datetime(event.get("published"))
    return published >= now - timedelta(days=event_window_days(event))


def classify_event(text):
    lowered = text.lower()
    if any(word in lowered for word in ["summit", "talks", "meeting", "diplomacy", "president", "minister"]):
        return "diplomacy"
    if any(word in lowered for word in ["war", "strike", "missile", "conflict", "military"]):
        return "security"
    if any(word in lowered for word in ["election", "vote", "parliament", "court"]):
        return "politics"
    if any(word in lowered for word in ["earthquake", "flood", "storm", "heat", "fire"]):
        return "climate"
    if any(word in lowered for word in ["market", "oil", "tariff", "trade", "inflation"]):
        return "economy"
    return "world"


def score_event(text):
    lowered = text.lower()
    score = 1
    for word, weight in IMPORTANT_TERMS.items():
        if word in lowered:
            score += weight
    return min(max(score, 1), 5)


def translation_api_key():
    return (
        os.environ.get("WORLD_CONSOLE_GOOGLE_TRANSLATE_API_KEY")
        or os.environ.get("GOOGLE_TRANSLATE_API_KEY")
        or ""
    ).strip()


def load_translation_cache():
    try:
        if TRANSLATION_CACHE.exists():
            payload = json.loads(TRANSLATION_CACHE.read_text(encoding="utf-8"))
            return payload if isinstance(payload, dict) else {}
    except (OSError, json.JSONDecodeError):
        pass
    return {}


def save_translation_cache(cache):
    try:
        TRANSLATION_CACHE.parent.mkdir(exist_ok=True)
        TRANSLATION_CACHE.write_text(
            json.dumps(cache, ensure_ascii=False, indent=2, sort_keys=True),
            encoding="utf-8",
        )
    except OSError:
        pass


def translation_cache_key(text):
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
    return f"{TRANSLATION_TARGET}:{digest}"


def google_translate_batch(texts, api_key, timeout=10):
    if not texts:
        return []

    url = GOOGLE_TRANSLATE_ENDPOINT + "?" + urllib.parse.urlencode({"key": api_key})
    body = json.dumps({
        "q": texts,
        "target": TRANSLATION_TARGET,
        "format": "text",
    }, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        payload = json.loads(response.read().decode("utf-8"))

    rows = payload.get("data", {}).get("translations", [])
    translated = []
    for row in rows:
        translated.append(html.unescape(row.get("translatedText", "")).strip())
    return translated


def apply_translations(events):
    api_key = translation_api_key()
    if not api_key:
        return events

    cache = load_translation_cache()
    missing = []
    missing_keys = []

    for event in events:
        for field in ("title", "statement", "summary"):
            text = (event.get(field) or "").strip()
            if not text:
                continue
            key = translation_cache_key(text)
            cached = cache.get(key)
            if cached:
                event[f"{field}_zh"] = cached
            else:
                missing.append(text)
                missing_keys.append((event, field, key))

    if missing:
        try:
            for start in range(0, len(missing), 24):
                batch = missing[start:start + 24]
                batch_keys = missing_keys[start:start + 24]
                translations = google_translate_batch(batch, api_key)
                for translated, (event, field, key) in zip(translations, batch_keys):
                    if translated:
                        cache[key] = translated
                        event[f"{field}_zh"] = translated
            save_translation_cache(cache)
        except Exception:
            # Translation is helpful, not required. Keep reports usable if the API is unavailable.
            return events

    return events


def normalize_lookup_text(text):
    return f" {re.sub(r'[^a-z0-9]+', ' ', text.lower()).strip()} "


def lookup_key(key):
    return re.sub(r"[^a-z0-9]+", " ", key.lower()).strip()


def lookup_has(lookup, key):
    normalized_key = lookup_key(key)
    return bool(normalized_key) and f" {normalized_key} " in lookup


def first_lookup_word(text):
    match = re.search(r"[a-z0-9]+", text.lower())
    return match.group(0) if match else ""


def is_question_headline(title):
    stripped = (title or "").strip()
    if "?" in stripped:
        return True
    return first_lookup_word(stripped) in QUESTION_STARTERS


def has_any_lookup_term(lookup, terms):
    return any(lookup_has(lookup, term) for term in terms)


def is_concrete_event(title, summary):
    title_lookup = normalize_lookup_text(title)

    if has_any_lookup_term(title_lookup, NON_EVENT_TITLE_TERMS):
        return False

    if is_question_headline(title):
        return False

    if (
        has_any_lookup_term(title_lookup, HYPOTHETICAL_TITLE_TERMS)
        and not has_any_lookup_term(title_lookup, HYPOTHETICAL_ALLOWED_TERMS)
    ):
        return False

    return has_any_lookup_term(title_lookup, CONCRETE_EVENT_TERMS)


def location_key_weight(key):
    normalized_key = lookup_key(key)
    if normalized_key in LOCATION_KEY_WEIGHTS:
        return LOCATION_KEY_WEIGHTS[normalized_key]
    return 10 if len(normalized_key) > 4 else 5


def score_location_keys(lookup, keys):
    return sum(location_key_weight(key) for key in keys if lookup_has(lookup, key))


def best_scored_location(title, summary):
    title_lookup = normalize_lookup_text(title)
    summary_lookup = normalize_lookup_text(summary)
    title_has_location = any(score_location_keys(title_lookup, keys) for _, _, _, _, keys in LOCATION_HINTS)
    summary_multiplier = 0.25 if title_has_location else 0.65

    best = None
    best_score = 0
    for city, country, lat, lon, keys in LOCATION_HINTS:
        score = score_location_keys(title_lookup, keys)
        score += score_location_keys(summary_lookup, keys) * summary_multiplier
        if score > best_score:
            best = city, country, lat, lon
            best_score = score

    if best and best_score >= 8:
        return best
    return None


def locate_event(title, summary=""):
    title_lookup = normalize_lookup_text(title)
    combined_lookup = normalize_lookup_text(f"{title} {summary}")

    if any(lookup_has(title_lookup, key) for key in [
        "us senate",
        "senate advances",
        "war powers resolution",
        "us imposes sanctions",
        "trump administration",
        "white house",
    ]):
        return "Washington", "United States", 38.9072, -77.0369

    if lookup_has(title_lookup, "taiwan says") or lookup_has(title_lookup, "taiwan s"):
        return "Taipei", "Taiwan", 25.0330, 121.5654

    scored = best_scored_location(title, summary)
    if scored:
        return scored

    if lookup_has(combined_lookup, "trump"):
        return "Washington", "United States", 38.9072, -77.0369
    return "Unplaced", "", None, None


def parse_feed(source, xml_bytes):
    root = ET.fromstring(xml_bytes)
    items = root.findall(".//item")
    if not items:
        items = root.findall("{http://www.w3.org/2005/Atom}entry")

    events = []
    for item in items[:30]:
        title = item.findtext("title") or item.findtext("{http://www.w3.org/2005/Atom}title") or "Untitled report"
        link = item.findtext("link") or ""
        atom_link = item.find("{http://www.w3.org/2005/Atom}link")
        if atom_link is not None:
            link = atom_link.attrib.get("href", link)
        summary = (
            item.findtext("description")
            or item.findtext("summary")
            or item.findtext("{http://www.w3.org/2005/Atom}summary")
            or title
        )
        published = item.findtext("pubDate") or item.findtext("published") or item.findtext("{http://www.w3.org/2005/Atom}published")
        clean_title = strip_markup(title)
        clean_summary = strip_markup(summary)
        if not clean_title:
            continue
        if not is_concrete_event(clean_title, clean_summary):
            continue

        combined = f"{clean_title} {clean_summary}"
        location, country, lat, lon = locate_event(clean_title, clean_summary)
        category = classify_event(combined)
        events.append({
            "id": re.sub(r"[^a-z0-9]+", "-", f"{source}-{clean_title}".lower()).strip("-")[:90],
            "title": clean_title[:180],
            "statement": direct_event_title(clean_title),
            "summary": clean_summary[:300],
            "source": source,
            "url": link,
            "published": parse_datetime(published),
            "location": location,
            "country": country,
            "lat": lat,
            "lon": lon,
            "category": category,
            "severity": score_event(combined),
        })
    return events


def load_events():
    events = []
    seen = set()
    now = datetime.now(timezone.utc)
    for source, url in NEWS_FEEDS:
        try:
            for event in parse_feed(source, fetch_url(url)):
                key = event["title"].lower()
                if key in seen:
                    continue
                if event["severity"] < 3:
                    continue
                if not event_is_recent_enough(event, now):
                    continue
                seen.add(key)
                events.append(event)
        except Exception:
            continue

    if not events:
        return FALLBACK_EVENTS

    events.sort(key=lambda item: (item["severity"], event_datetime(item["published"])), reverse=True)
    return apply_translations(events[:24])


def load_world_geojson():
    if WORLD_CACHE.exists():
        try:
            return json.loads(WORLD_CACHE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            pass

    for url in WORLD_GEOJSON_URLS:
        try:
            data = fetch_url(url, timeout=8)
            parsed = json.loads(data.decode("utf-8"))
            WORLD_CACHE.parent.mkdir(exist_ok=True)
            WORLD_CACHE.write_text(json.dumps(parsed), encoding="utf-8")
            return parsed
        except Exception:
            continue
    return None


def port_is_available(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.08):
            return False
    except OSError:
        return True


def pick_port(start):
    port = start
    while port < start + 30:
        if port_is_available(port):
            return port
        port += 1
    raise RuntimeError("No local port available.")


def running_console_port(start):
    instance = find_running_console(start, USER_DATA_DIR, INSTALLATION_STATE.get("installationId", ""))
    return instance["port"] if instance else None


def browser_candidates():
    candidates = []
    for name in ("msedge.exe", "chrome.exe"):
        found = shutil.which(name)
        if found:
            candidates.append(found)

    local_app = os.environ.get("LOCALAPPDATA", "")
    program_files = [os.environ.get("ProgramFiles", ""), os.environ.get("ProgramFiles(x86)", "")]
    candidates.extend([
        str(Path(program_files[0]) / "Microsoft" / "Edge" / "Application" / "msedge.exe"),
        str(Path(program_files[1]) / "Microsoft" / "Edge" / "Application" / "msedge.exe"),
        str(Path(program_files[0]) / "Google" / "Chrome" / "Application" / "chrome.exe"),
        str(Path(program_files[1]) / "Google" / "Chrome" / "Application" / "chrome.exe"),
        str(Path(local_app) / "Google" / "Chrome" / "Application" / "chrome.exe"),
    ])
    return [item for item in candidates if item and Path(item).exists()]


def start_console_browser(url):
    for browser in browser_candidates():
        try:
            subprocess.Popen(
                [browser, f"--app={url}", "--new-window"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                **hidden_subprocess_kwargs(),
            )
            return
        except OSError:
            continue
    webbrowser.open(url)


def open_console_window(url, *, replace=False):
    host = urllib.parse.urlsplit(url).hostname
    if sys.platform != "win32" or host not in {"127.0.0.1", "localhost", "::1"}:
        # Preserve the original portable/explicit-LAN launch path. The native
        # ownership mechanism is scoped to this Windows PC's loopback entry.
        start_console_browser(url)
        return {"launched": True, "existing": False, "nativeReuse": False}
    with CONSOLE_WINDOW_SESSIONS.launching():
        return launch_or_focus_console_window(
            url, start_console_browser, USER_DATA_DIR, replace=replace,
        )


def main():
    global ACTIVE_SERVER
    parser = argparse.ArgumentParser(description="Codex Console")
    parser.add_argument("--host", default=DEFAULT_HOST)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--edition", choices=tuple(CONSOLE_EDITION_MODULES.keys()), default=current_console_edition())
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--replace-window", action="store_true", help="Replace this Console's registered window after an update")
    parser.add_argument("--document-root", help="Open Console Document with a local library folder")
    args = parser.parse_args()
    CONSOLE_CONFIG["edition"] = sanitize_console_edition(args.edition)

    def startup_url(port):
        if args.document_root:
            query = console_edition_query()
            return f"http://127.0.0.1:{port}/workspace.html{query}{'&' if query else '?'}consoleView=document"
        return console_start_url(port)

    local_host = "127.0.0.1" if args.host in ("0.0.0.0", "::") else args.host
    server = None
    server_thread = None
    with StartupLock(USER_DATA_DIR, args.port):
        if args.document_root:
            DOCUMENT_LIBRARY.select(args.document_root)
        instance = find_running_console(
            args.port, USER_DATA_DIR, INSTALLATION_STATE.get("installationId", ""),
        ) if local_host == "127.0.0.1" else None
        replace_window = args.replace_window
        if instance:
            port = instance["port"]
            if compare_versions(APP_VERSION, instance["runtime"]["version"]) > 0:
                # An old release without handoff support must be updated normally;
                # never leave it running and bind a second backend to another port.
                retire_older_instance(instance, APP_VERSION)
                replace_window = True
            else:
                if not args.no_browser:
                    # This short-lived launcher does not own the running
                    # server's session guard. Reuse its window; never close it
                    # and let that backend mistake replacement for final exit.
                    return open_console_window(startup_url(port), replace=False)
                return
        else:
            port = pick_port(args.port)
        url = startup_url(port).replace("127.0.0.1", local_host, 1)
        server = ConsoleHTTPServer((args.host, port), ConsoleHandler)
        ACTIVE_SERVER = server
        server_thread = threading.Thread(target=server.serve_forever, daemon=True)
        try:
            atomic_write_json(CACHE_DIR / "console-active-instance.json", {
                "port": port, "instanceId": RUNTIME_INSTANCE_ID,
            })
            server_thread.start()
            IMAGE_MANAGER_WATCH.start()
            WORKFLOW_SERVICE.start()
            SUBSCRIPTION_BROKER.start()
            WORKFLOW_SERVICE.codex_work.start()
            try:
                CHAT_RELAY_BROKER.start()
            except (OSError, ValueError, sqlite3.Error):
                # A missing or invalid opt-in transport never prevents Console
                # from starting and never grants browser access on its own.
                CHAT_RELAY_BROKER.close()
            threading.Thread(target=PHONE_COMPANION.restore, name="console-phone-startup-restore", daemon=True).start()
            # Keep the gate until the browser window is registered; the pending
            # record also suppresses duplicates during a slow Edge cold start.
            if not args.no_browser:
                open_console_window(url, replace=replace_window)
        except BaseException:
            IMAGE_MANAGER_WATCH.close()
            SUBSCRIPTION_BROKER.close()
            CHAT_RELAY_BROKER.close()
            CONSOLE_REPOSITORY_CATALOG.close()
            if server_thread.is_alive():
                server.shutdown()
            CONSOLE_WINDOW_SESSIONS.stop()
            server.server_close()
            ACTIVE_SERVER = None
            raise

    if sys.stdout:
        print()
        print("Codex Console is running.")
        print(f"URL: {url}")
        if args.host in ("0.0.0.0", "::"):
            print(f"LAN mode is enabled on port {port}. Use your PC LAN IP from Android.")
        print("Press Ctrl+C to stop it.")
        print()

    try:
        while server_thread.is_alive():
            server_thread.join(0.5)
    except KeyboardInterrupt:
        server.shutdown()
    finally:
        IMAGE_MANAGER_WATCH.close()
        SUBSCRIPTION_BROKER.close()
        CHAT_RELAY_BROKER.close()
        CONSOLE_REPOSITORY_CATALOG.close()
        WORKFLOW_SERVICE.shutdown()
        PHONE_COMPANION.shutdown()
        CONSOLE_WINDOW_SESSIONS.stop()
        server.server_close()
        ACTIVE_SERVER = None


if __name__ == "__main__":
    if sys.platform != "win32":
        print("This launcher is tuned for Windows, but the page itself is portable.")
    main()
