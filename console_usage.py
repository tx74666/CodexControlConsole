"""Read a weekly window from the installed Codex app-server. No chat or purchase."""
import json
import math
from pathlib import Path
import subprocess
import threading
import time

_LOCK = threading.Lock()
_WEEK = 7 * 24 * 60


def weekly_window(result, now):
    """Expose only the account window, never the account ID or credit ledger."""
    if not isinstance(result, dict):
        return None
    buckets = result.get("rateLimitsByLimitId")
    bucket = buckets.get("codex") if isinstance(buckets, dict) else None
    if not isinstance(bucket, dict):
        bucket = result.get("rateLimits")
    if not isinstance(bucket, dict) or bucket.get("limitId") not in ("codex", None):
        return None
    for name in ("primary", "secondary"):
        window = bucket.get(name)
        if not isinstance(window, dict) or window.get("windowDurationMins") != _WEEK:
            continue
        used, reset = window.get("usedPercent"), window.get("resetsAt")
        if type(used) not in (float, int) or not 0 <= used <= 100 or not math.isfinite(used):
            continue
        if reset is not None and (type(reset) is not int or reset <= now or reset > 253402300799):
            continue
        plan = bucket.get("planType")
        if plan not in ("pro", "plus", "free", "team", "business", "enterprise", "edu", "go"):
            plan = None
        return {"usedPercent": used, "resetsAt": reset, "checkedAt": now, "plan": plan}
    return None


def _exchange(proc):
    def send(message):
        proc.stdin.write(json.dumps(message).encode() + b"\n")
        proc.stdin.flush()

    send({"id": 1, "method": "initialize", "params": {
        "clientInfo": {"name": "codex_console_usage", "title": "Codex Console", "version": "1.2.16"}}})
    initialized = False
    for _ in range(100):
        line = proc.stdout.readline(1024 * 1024)
        if not line or not line.endswith(b"\n"):
            return None
        response = json.loads(line)
        if not isinstance(response, dict) or "error" in response:
            return None
        if response.get("id") == 1 and not initialized and "result" in response:
            initialized = True
            send({"method": "initialized"})
            send({"id": 2, "method": "account/rateLimits/read"})
        elif response.get("id") == 2 and initialized:
            return weekly_window(response.get("result"), int(time.time()))
    return None


def read_weekly_usage(executable):
    if not executable or not _LOCK.acquire(blocking=False):
        return {"weekly": None}
    try:
        path = Path(executable)
        if not path.is_absolute() or path.name.lower() != "codex.exe" or not path.is_file():
            return {"weekly": None}
        with subprocess.Popen([str(path), "app-server", "--listen", "stdio://"], cwd=path.parent,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as proc:
            # Close only this short-lived helper, never the desktop app's server.
            timeout = threading.Timer(15, proc.kill)
            timeout.start()
            try:
                return {"weekly": _exchange(proc)}
            finally:
                try:
                    proc.stdin.close()
                    proc.wait(timeout=2)
                except (OSError, subprocess.TimeoutExpired):
                    proc.kill()
                finally:
                    timeout.cancel()
    except (OSError, ValueError, subprocess.SubprocessError):
        return {"weekly": None}
    finally:
        _LOCK.release()
