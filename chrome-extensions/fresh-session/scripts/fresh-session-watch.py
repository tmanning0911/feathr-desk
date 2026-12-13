#!/usr/bin/env python3
"""Local companion for Fresh Session Chrome.

- HTTP 127.0.0.1:8766  GET /health  POST /restart  POST /heartbeat
- On stop/stuck signal (or missed heartbeats), quit Chrome cleanly and relaunch
  via fresh-session-relaunch.sh so injection can start clean again.
"""

from __future__ import annotations

import json
import os
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HOST = "127.0.0.1"
PORT = 8766
EXT_DIR = Path("/Users/taylormanning/Gmail Manager/chrome-extensions/fresh-session")
RELAUNCH = EXT_DIR / "scripts" / "fresh-session-relaunch.sh"
STATE_PATH = Path("/tmp/fresh-session-watch-state.json")
LOG_PATH = Path("/tmp/fresh-session-watch.log")
PROBE_PATH = Path("/tmp/fresh-session-probe.json")

MIN_RESTART_GAP_SEC = 120
STALL_SEC = 180

_lock = threading.Lock()
_restart_pending = False
_state = {
    "started_at": time.time(),
    "last_heartbeat_at": None,
    "last_heartbeat_reason": None,
    "armed": False,
    "last_restart_at": None,
    "last_restart_reason": None,
    "restart_count": 0,
    "last_error": None,
}


def log(msg: str) -> None:
    # LaunchAgent StandardOutPath already captures stdout into LOG_PATH — print once.
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S %Z')} {msg}"
    print(line, flush=True)


def save_state() -> None:
    try:
        STATE_PATH.write_text(json.dumps(_state, indent=2), encoding="utf-8")
    except OSError:
        pass


def can_restart_now() -> tuple[bool, str]:
    last = _state.get("last_restart_at")
    if last is None:
        return True, "ok"
    gap = time.time() - float(last)
    if gap < MIN_RESTART_GAP_SEC:
        return False, f"cooldown {int(MIN_RESTART_GAP_SEC - gap)}s"
    return True, "ok"


def schedule_relaunch(reason: str) -> dict:
    """Queue at most one relaunch; stamped under lock to avoid double Chrome quits."""
    global _restart_pending
    with _lock:
        ok, why = can_restart_now()
        if not ok or _restart_pending:
            msg = "pending" if _restart_pending else why
            log(f"restart not scheduled ({msg}) reason={reason}")
            return {"ok": False, "skipped": True, "reason": msg}
        _restart_pending = True
        _state["last_restart_at"] = time.time()
        _state["last_restart_reason"] = reason
        _state["restart_count"] = int(_state.get("restart_count") or 0) + 1
        _state["armed"] = False
        save_state()

    def _runner() -> None:
        global _restart_pending
        log(f"relaunch triggered reason={reason}")
        try:
            proc = subprocess.run(
                ["/bin/zsh", str(RELAUNCH), reason],
                capture_output=True,
                text=True,
                timeout=180,
                check=False,
            )
            out = (proc.stdout or "")[-2000:]
            err = (proc.stderr or "")[-1000:]
            if proc.returncode != 0:
                _state["last_error"] = err or out or f"exit {proc.returncode}"
                log(f"relaunch FAILED rc={proc.returncode} err={err[:300]}")
            else:
                _state["last_error"] = None
                log(f"relaunch OK reason={reason}")
            save_state()
        except Exception as e:  # noqa: BLE001
            _state["last_error"] = str(e)
            save_state()
            log(f"relaunch exception: {e}")
        finally:
            with _lock:
                _restart_pending = False

    threading.Thread(target=_runner, daemon=True).start()
    return {"ok": True, "accepted": True, "reason": reason}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        log("http " + (fmt % args))

    def _read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:  # noqa: BLE001
            return {}

    def _send(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        if path in ("/", "/health"):
            self._send(
                200,
                {
                    "ok": True,
                    "service": "ois-fresh-session-watch",
                    "armed": bool(_state.get("armed")),
                    "last_heartbeat_at": _state.get("last_heartbeat_at"),
                    "last_restart_at": _state.get("last_restart_at"),
                    "last_restart_reason": _state.get("last_restart_reason"),
                    "restart_count": _state.get("restart_count"),
                    "stall_sec": STALL_SEC,
                },
            )
            return
        if path == "/state":
            self._send(200, {"ok": True, "state": _state})
            return
        if path == "/probe":
            try:
                payload = json.loads(PROBE_PATH.read_text(encoding="utf-8"))
            except Exception:  # noqa: BLE001
                payload = None
            self._send(200, {"ok": True, "probe": payload})
            return
        self._send(404, {"ok": False, "error": "not_found"})

    def do_POST(self) -> None:  # noqa: N802
        path = urlparse(self.path).path
        data = self._read_json()

        if path == "/probe":
            payload = dict(data or {})
            payload["received_at"] = time.time()
            try:
                PROBE_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            except OSError as e:
                self._send(500, {"ok": False, "error": str(e)})
                return
            log(f"probe saved ip={payload.get('ip')} runCount={payload.get('runCount')}")
            self._send(200, {"ok": True, "saved": True})
            return

        if path == "/heartbeat":
            armed = data.get("armed")
            with _lock:
                _state["last_heartbeat_at"] = time.time()
                _state["last_heartbeat_reason"] = data.get("reason") or "tick"
                if isinstance(armed, bool):
                    _state["armed"] = armed
                save_state()
            self._send(200, {"ok": True, "armed": _state["armed"]})
            return

        if path == "/restart":
            reason = str(data.get("reason") or "extension-stop")
            if data.get("dry_run"):
                self._send(200, {"ok": True, "dry_run": True, "reason": reason})
                return
            self._send(200, schedule_relaunch(reason))
            return

        if path == "/arm":
            with _lock:
                _state["armed"] = bool(data.get("armed", True))
                _state["last_heartbeat_at"] = time.time()
                save_state()
            self._send(200, {"ok": True, "armed": _state["armed"]})
            return

        self._send(404, {"ok": False, "error": "not_found"})


def stall_watch_loop() -> None:
    log(f"stall watcher on (stall_sec={STALL_SEC})")
    while True:
        time.sleep(15)
        try:
            with _lock:
                armed = bool(_state.get("armed"))
                last_hb = _state.get("last_heartbeat_at")
            if not armed or last_hb is None:
                continue
            silent = time.time() - float(last_hb)
            if silent < STALL_SEC:
                continue
            chrome_up = (
                subprocess.run(
                    ["pgrep", "-x", "Google Chrome"],
                    capture_output=True,
                    check=False,
                ).returncode
                == 0
            )
            if not chrome_up:
                with _lock:
                    _state["armed"] = False
                    save_state()
                continue
            log(f"stall detected silent={int(silent)}s — requesting relaunch")
            with _lock:
                _state["armed"] = False
                save_state()
            schedule_relaunch(f"heartbeat-stall-{int(silent)}s")
        except Exception as e:  # noqa: BLE001
            log(f"stall loop error: {e}")


def main() -> None:
    if not RELAUNCH.is_file():
        raise SystemExit(f"missing relaunch script: {RELAUNCH}")
    os.chmod(RELAUNCH, 0o755)
    save_state()
    threading.Thread(target=stall_watch_loop, daemon=True).start()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    log(f"listening on http://{HOST}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
