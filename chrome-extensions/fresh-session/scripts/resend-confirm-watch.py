#!/usr/bin/env python3
"""OIS petition confirm watcher (Change.org + iPetitions).

Polls Resend receiving for holyrosary confirm messages and immediately
GETs each confirm/verify link:

- Change.org: …/signatures/confirm?token=…
- iPetitions: …/signatures/verify/<uuid>/

- No Dialpad / SMS
- No Gmail forward
- Confirm GETs only

Env:
  RESEND_API_KEY           optional (else holy-rosary-fights-back/.env)
  OIS_CONFIRM_POLL_SEC     default 10
  OIS_CONFIRM_STATE        default ~/Library/Application Support/ois-resend-confirm/state.json
  OIS_CONFIRM_LOG          default /tmp/resend-confirm-watch.log
  OIS_CONFIRM_CDP_PORT     default 9229 (Chrome CDP fallback for Cloudflare 403)
  OIS_CONFIRM_BATCH        default 2
  OIS_CONFIRM_PACE_SEC     default 2.5
"""
from __future__ import annotations

import base64
import json
import os
import re
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo

ET = ZoneInfo("America/New_York")
UA_RESEND = "HolyRosaryFightsBack/1.0 (+https://holyrosaryfightsbacktn.com)"
# Change.org treats bot-like UAs differently: OISConfirmWatch/1.0 was getting
# 302 → petition home (no promote) while still looking "successful". Use a
# normal browser UA so confirm lands on promote_or_share.
UA_GET = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
CONFIRM_SUBJ = re.compile(
    r"confirm your (?:email|signature)|signature will be removed|thanks for signing",
    re.I,
)
CONFIRM_URL = re.compile(
    r"https://www\.change\.org/[^\s\"'<>]+/signatures/confirm\?token=[a-f0-9-]+"
    r"|https://(?:www\.)?ipetitions\.com/signatures/verify/[a-f0-9-]+/?",
    re.I,
)
CLICK_URL = re.compile(r"https://click\.e\.change\.org/[^\s\"'<>]+", re.I)

POLL_SEC = max(5, int(os.getenv("OIS_CONFIRM_POLL_SEC", "10")))
BATCH_SIZE = max(1, int(os.getenv("OIS_CONFIRM_BATCH", "2")))
PACE_SEC = max(0.5, float(os.getenv("OIS_CONFIRM_PACE_SEC", "2.5")))
CDP_PORT = int(os.getenv("OIS_CONFIRM_CDP_PORT", "9229"))
FEED_PORT = int(os.getenv("OIS_CONFIRM_FEED_PORT", "8771"))
BLOCKED_DOMAINS = ("mfcgc.org", "shakespeareonthesound.org")
KICK = threading.Event()
LAST_STATUS: dict[str, Any] = {"status": "starting"}
HOME = Path.home()
STATE_PATH = Path(
    os.getenv(
        "OIS_CONFIRM_STATE",
        str(HOME / "Library/Application Support/ois-resend-confirm/state.json"),
    )
)
LOG_PATH = Path(os.getenv("OIS_CONFIRM_LOG", "/tmp/resend-confirm-watch.log"))
ENV_CANDIDATES = [
    Path("/Users/taylormanning/Gmail Manager/holy-rosary-fights-back/.env"),
    Path(__file__).resolve().parents[3] / "holy-rosary-fights-back" / ".env",
]


def now_et() -> str:
    return datetime.now(ET).strftime("%Y-%m-%d %H:%M:%S %Z")


def load_api_key() -> str:
    env = os.getenv("RESEND_API_KEY", "").strip()
    if env:
        return env
    for p in ENV_CANDIDATES:
        if not p.exists():
            continue
        m = re.search(r"^RESEND_API_KEY\s*=\s*(.+)$", p.read_text(), re.M)
        if m:
            return m.group(1).strip().strip("\"'")
    raise SystemExit("RESEND_API_KEY missing")


def log_row(obj: dict[str, Any]) -> None:
    LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    with LOG_PATH.open("a") as f:
        f.write(json.dumps(obj, ensure_ascii=False) + "\n")


def load_state() -> dict[str, Any]:
    if STATE_PATH.exists():
        try:
            return json.loads(STATE_PATH.read_text())
        except Exception:
            pass
    return {"clicked_ids": [], "stats": {"fresh": 0, "already": 0, "failed": 0}}


def save_state(st: dict[str, Any]) -> None:
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    st["updated_at"] = datetime.now(ET).isoformat()
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(st, indent=2))
    tmp.replace(STATE_PATH)


def resend_get(key: str, path: str) -> dict[str, Any]:
    raw = subprocess.check_output(
        [
            "curl",
            "-sS",
            "-H",
            f"Authorization: Bearer {key}",
            "-H",
            "Accept: application/json",
            "-H",
            f"User-Agent: {UA_RESEND}",
            "https://api.resend.com" + path,
        ],
        text=True,
        timeout=60,
    )
    return json.loads(raw)


class CaptureRedirect(HTTPRedirectHandler):
    def __init__(self) -> None:
        super().__init__()
        self.final: str | None = None
        self.hops: list[str] = []

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001
        loc = headers.get("Location") or newurl
        self.hops.append(str(loc))
        self.final = newurl
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def classify_confirm(final: str | None, hops: list[str] | None = None) -> str:
    """Return promote_or_share | verified | failed_token | petition_home | hold | other."""
    hops_l = [str(h).lower() for h in (hops or [])]
    blob = " ".join([*hops_l, (final or "").lower()])
    if "failed_token" in blob or "sign_confirm_error=failed_token" in blob:
        return "failed_token"
    # iPetitions success: …/verified/ then petition home
    if any("/verified/" in h for h in hops_l) or "/signatures/verify/" in blob and "/verified/" in blob:
        return "verified"
    if "promote_or_share" in blob or "/psf/" in blob:
        return "promote_or_share"
    if "press" in blob and "hold" in blob:
        return "hold"
    if ("change.org/p/" in blob or "ipetitions.com/p/" in blob) and "confirm" not in blob and "verify" not in blob:
        return "petition_home"
    return "other"


def _result_from_redirect(
    final: str | None, hops: list[str], code: int | None, via: str
) -> dict[str, Any]:
    rclass = classify_confirm(final, hops)
    err = None
    # Change.org success = promote_or_share. iPetitions success = /verified/ hop.
    if rclass in ("promote_or_share", "verified"):
        status = "confirmed_fresh"
    elif rclass == "failed_token":
        err = "failed_token"
        status = "already_used_or_invalid"
    elif code and int(code) >= 400:
        err = f"http_{code}"
        status = "failed"
    elif rclass == "petition_home":
        err = "confirm_without_promote"
        status = "confirm_no_promote"
    else:
        err = f"unexpected_redirect:{rclass}"
        status = "failed"
    return {
        "http": code,
        "final_url": final,
        "error": err,
        "status": status,
        "redirect_class": rclass,
        "hops": list(hops),
        "via": via,
    }


class _CdpWs:
    """Minimal CDP websocket client (no external deps)."""

    def __init__(self, url: str, timeout: float = 30.0) -> None:
        u = urlparse(url)
        host = u.hostname or "127.0.0.1"
        port = u.port or 80
        path = u.path or "/"
        if u.query:
            path += "?" + u.query
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "\r\n"
        ).encode("ascii")
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.sock.settimeout(timeout)
        self.sock.sendall(req)
        buf = b""
        while b"\r\n\r\n" not in buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise RuntimeError("CDP WS handshake closed")
            buf += chunk
        self._id = 0

    def send_text(self, text: str) -> None:
        data = text.encode("utf-8")
        header = bytearray([0x81])
        n = len(data)
        mask = os.urandom(4)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", n))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", n))
        header.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        self.sock.sendall(header + masked)

    def recv_text(self) -> str:
        def read_exact(n: int) -> bytes:
            out = b""
            while len(out) < n:
                chunk = self.sock.recv(n - len(out))
                if not chunk:
                    raise RuntimeError("CDP WS closed")
                out += chunk
            return out

        b0, b1 = read_exact(2)
        op = b0 & 0x0F
        masked = b1 & 0x80
        ln = b1 & 0x7F
        if ln == 126:
            ln = struct.unpack("!H", read_exact(2))[0]
        elif ln == 127:
            ln = struct.unpack("!Q", read_exact(8))[0]
        mask = read_exact(4) if masked else None
        payload = bytearray(read_exact(ln))
        if mask:
            for i in range(len(payload)):
                payload[i] ^= mask[i % 4]
        if op == 0x8:
            raise RuntimeError("CDP WS close")
        if op != 0x1:
            return self.recv_text()
        return payload.decode("utf-8", "replace")

    def call(
        self,
        method: str,
        params: dict[str, Any] | None = None,
        sessionId: str | None = None,
    ) -> dict[str, Any]:
        self._id += 1
        msg: dict[str, Any] = {"id": self._id, "method": method}
        if params is not None:
            msg["params"] = params
        if sessionId:
            msg["sessionId"] = sessionId
        self.send_text(json.dumps(msg))
        while True:
            data = json.loads(self.recv_text())
            if data.get("id") == self._id:
                return data

    def close(self) -> None:
        try:
            self.sock.close()
        except Exception:
            pass


def get_confirm_cdp(url: str, port: int = CDP_PORT) -> dict[str, Any]:
    """Navigate verify URL in FreshSession Chrome — bypasses Cloudflare bot blocks."""
    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{port}/json/version", timeout=5
        ) as resp:
            ver = json.loads(resp.read().decode())
        browser_ws = ver.get("webSocketDebuggerUrl")
        if not browser_ws:
            raise RuntimeError("no browser websocket")
        ws = _CdpWs(browser_ws, timeout=35.0)
        try:
            created = ws.call("Target.createTarget", {"url": url})
            tid = (created.get("result") or {}).get("targetId")
            if not tid:
                raise RuntimeError(f"createTarget failed: {created}")
            attached = ws.call(
                "Target.attachToTarget", {"targetId": tid, "flatten": True}
            )
            sid = (attached.get("result") or {}).get("sessionId")
            if not sid:
                raise RuntimeError(f"attach failed: {attached}")
            ws.call("Page.enable", sessionId=sid)
            final = url
            hops: list[str] = []
            for _ in range(12):
                time.sleep(0.45)
                ev = ws.call(
                    "Runtime.evaluate",
                    {
                        "expression": "JSON.stringify({href:location.href,title:document.title})",
                        "returnByValue": True,
                    },
                    sessionId=sid,
                )
                raw = ((ev.get("result") or {}).get("result") or {}).get("value") or "{}"
                try:
                    page = json.loads(raw)
                except Exception:
                    page = {"href": raw, "title": ""}
                href = page.get("href") or ""
                title = page.get("title") or ""
                if re.search(r"counted|verified", title, re.I):
                    hops.append(href or title)
                    final = href or final
                    break
                if href and href != final:
                    hops.append(href)
                    final = href
                low = (href or "").lower()
                if "/verified/" in low or (
                    "ipetitions.com/p/" in low and "/signatures/verify/" not in low
                ):
                    time.sleep(0.4)
                    ev2 = ws.call(
                        "Runtime.evaluate",
                        {"expression": "location.href", "returnByValue": True},
                        sessionId=sid,
                    )
                    href2 = (
                        ((ev2.get("result") or {}).get("result") or {}).get("value")
                        or href
                    )
                    if href2 and href2 != final:
                        hops.append(href2)
                        final = href2
                    break
            try:
                ws.call("Target.closeTarget", {"targetId": tid})
            except Exception:
                pass
            return _result_from_redirect(final, hops, 200, via="cdp")
        finally:
            ws.close()
    except Exception as e:
        return {
            "http": None,
            "final_url": url,
            "error": f"cdp:{e}",
            "status": "failed",
            "redirect_class": "network_error",
            "hops": [],
            "via": "cdp",
        }


def get_confirm_urllib(url: str) -> dict[str, Any]:
    cap = CaptureRedirect()
    opener = build_opener(cap)
    headers = {
        "User-Agent": UA_GET,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
    }
    if "ipetitions.com" in url.lower():
        headers["Referer"] = "https://www.ipetitions.com/"
    req = Request(url, headers=headers)
    try:
        with opener.open(req, timeout=45) as resp:
            final = cap.final or resp.geturl()
            code = resp.getcode()
    except HTTPError as e:
        final = cap.final or getattr(e, "url", url)
        code = e.code
    except URLError as e:
        return {
            "http": None,
            "final_url": url,
            "error": str(e),
            "status": "failed",
            "redirect_class": "network_error",
            "hops": [],
            "via": "urllib",
        }
    return _result_from_redirect(final, list(cap.hops), code, via="urllib")


def get_confirm(url: str) -> dict[str, Any]:
    """iPetitions only counts in Fresh Session Chrome. Change.org can use HTTP first."""
    if "ipetitions.com" in url.lower():
        return get_confirm_cdp(url)
    result = get_confirm_urllib(url)
    err = str(result.get("error") or "")
    need_cdp = err.startswith("http_403") or result.get("redirect_class") == "network_error"
    if not need_cdp:
        return result
    cdp = get_confirm_cdp(url)
    if cdp.get("status") == "confirmed_fresh":
        return cdp
    if cdp.get("redirect_class") != "network_error" and cdp.get("status") != "failed":
        return cdp
    if cdp.get("status") in ("already_used_or_invalid", "confirm_no_promote"):
        return cdp
    # Keep urllib 403 (retryable) but note CDP attempt
    out = dict(result)
    out["cdp_error"] = cdp.get("error")
    return out


def list_recent_confirms(key: str, pages: int = 3) -> list[dict[str, Any]]:
    """Newest-first confirm emails from the first few receiving pages."""
    out: list[dict[str, Any]] = []
    after = None
    for _ in range(pages):
        path = "/emails/receiving?limit=100"
        if after:
            path += f"&after={after}"
        data = resend_get(key, path)
        items = data.get("data") or []
        if not items:
            break
        for it in items:
            subj = it.get("subject") or ""
            fr = str(it.get("from") or "")
            # Skip iPetitions "Thanks for signing! Share…" nurture — not a verify link.
            if re.search(r"thanks for signing.*share", subj, re.I):
                continue
            if CONFIRM_SUBJ.search(subj) or (
                "ipetitions.com" in fr.lower() and re.search(r"confirm your signature", subj, re.I)
            ):
                out.append(it)
        after = items[-1]["id"]
    return out


def extract_confirm_url(detail: dict[str, Any]) -> str | None:
    blob = f"{detail.get('html') or ''}\n{detail.get('text') or ''}"
    m = CONFIRM_URL.search(blob)
    if m:
        return m.group(0)
    m = CLICK_URL.search(blob)
    return m.group(0) if m else None


def message_blocked(it: dict[str, Any]) -> bool:
    blob = json.dumps(
        [it.get("to"), it.get("cc"), it.get("bcc"), it.get("from")],
        default=str,
    ).lower()
    return any(domain in blob for domain in BLOCKED_DOMAINS)


def process_one(key: str, it: dict[str, Any], st: dict[str, Any]) -> dict[str, Any]:
    eid = it["id"]
    addr = it.get("to")
    if isinstance(addr, list):
        addr = addr[0] if addr else ""
    created = it.get("created_at")
    if message_blocked(it):
        row = {
            "ts": now_et(),
            "email_id": eid,
            "subject": it.get("subject"),
            "status": "skipped",
            "error": "blocked_domain",
        }
        st.setdefault("clicked_ids", [])
        if eid not in st["clicked_ids"]:
            st["clicked_ids"].append(eid)
        log_row(row)
        return row
    detail = resend_get(key, f"/emails/receiving/{eid}")
    url = extract_confirm_url(detail)
    if not url:
        row = {
            "ts": now_et(),
            "email_id": eid,
            "addr": addr,
            "subject": it.get("subject"),
            "created_at": created,
            "status": "failed",
            "error": "no_confirm_url",
        }
        st.setdefault("stats", {}).setdefault("failed", 0)
        st["stats"]["failed"] = int(st["stats"]["failed"]) + 1
        st.setdefault("clicked_ids", [])
        if eid not in st["clicked_ids"]:
            st["clicked_ids"].append(eid)
        log_row(row)
        return row

    result = get_confirm(url)
    lag_s = None
    if created:
        try:
            created_dt = datetime.fromisoformat(created.replace("Z", "+00:00"))
            lag_s = round((datetime.now(timezone.utc) - created_dt).total_seconds(), 1)
        except Exception:
            pass

    row = {
        "ts": now_et(),
        "email_id": eid,
        "addr": addr,
        "subject": it.get("subject"),
        "created_at": created,
        "url": url,
        "http": result.get("http"),
        "final_url": result.get("final_url"),
        "error": result.get("error"),
        "status": result.get("status"),
        "redirect_class": result.get("redirect_class"),
        "hops": result.get("hops") or [],
        "lag_s": lag_s,
        "via": result.get("via"),
    }
    if result.get("cdp_error"):
        row["cdp_error"] = result.get("cdp_error")
    # Cloudflare / network 403s are retryable — do not burn the email id.
    retryable = str(result.get("error") or "").startswith("http_403") or result.get(
        "redirect_class"
    ) == "network_error"
    st.setdefault("clicked_ids", [])
    if not retryable and eid not in st["clicked_ids"]:
        st["clicked_ids"].append(eid)
    if retryable:
        row["retryable"] = True
    stats = st.setdefault(
        "stats", {"fresh": 0, "already": 0, "failed": 0, "no_promote": 0}
    )
    if row["status"] == "confirmed_fresh":
        stats["fresh"] = int(stats.get("fresh") or 0) + 1
    elif str(row["status"]).startswith("already"):
        stats["already"] = int(stats.get("already") or 0) + 1
    elif row["status"] == "confirm_no_promote":
        stats["no_promote"] = int(stats.get("no_promote") or 0) + 1
    else:
        stats["failed"] = int(stats.get("failed") or 0) + 1
    st["last_click"] = row
    log_row(row)
    return row


class _FeedHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split("?", 1)[0]
        if path == "/confirm":
            KICK.set()
            body = {"ok": True, "kicked": True, "last": LAST_STATUS}
        elif path == "/health":
            body = {"ok": True, "last": LAST_STATUS}
        else:
            self.send_response(404)
            self.end_headers()
            return
        raw = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, fmt: str, *args: Any) -> None:
        return


def serve_feed() -> None:
    try:
        ThreadingHTTPServer(("127.0.0.1", FEED_PORT), _FeedHandler).serve_forever()
    except Exception as exc:
        print(f"{now_et()} feed-error {exc}", flush=True)


def main() -> int:
    key = load_api_key()
    st = load_state()
    clicked = set(st.get("clicked_ids") or [])
    # Seed from legacy /tmp state if present and ours is empty-ish
    legacy = Path("/tmp/resend-confirm-click-state.json")
    if legacy.exists() and len(clicked) < 100:
        try:
            leg = json.loads(legacy.read_text())
            for eid in leg.get("clicked_ids") or []:
                clicked.add(eid)
            st["clicked_ids"] = sorted(clicked)
            save_state(st)
        except Exception:
            pass

    log_row(
        {
            "ts": now_et(),
            "event": "watch_start",
            "poll_sec": POLL_SEC,
            "batch": BATCH_SIZE,
            "pace_sec": PACE_SEC,
            "cdp_port": CDP_PORT,
            "python": sys.executable,
            "clicked": len(clicked),
            "feed_port": FEED_PORT,
            "sms": False,
            "forward": False,
        }
    )
    threading.Thread(target=serve_feed, name="confirm-feed", daemon=True).start()
    print(
        f"{now_et()} confirm-watch start poll={POLL_SEC}s batch={BATCH_SIZE} "
        f"pace={PACE_SEC}s python={sys.executable} clicked={len(clicked)}",
        flush=True,
    )

    while True:
        try:
            st = load_state()
            clicked = set(st.get("clicked_ids") or [])
            items = list_recent_confirms(key, pages=2)
            pending = [it for it in items if it["id"] not in clicked]
            # Process newest first — small batches avoid Cloudflare 403 stampede
            pending.sort(key=lambda x: x.get("created_at") or "", reverse=True)
            pending = pending[:BATCH_SIZE]
            for it in pending:
                row = process_one(key, it, st)
                save_state(st)
                print(
                    f"{now_et()} {row.get('status')} lag_s={row.get('lag_s')} "
                    f"{row.get('redirect_class')} via={row.get('via')} {row.get('addr')}",
                    flush=True,
                )
                if not row.get("retryable"):
                    clicked.add(it["id"])
                LAST_STATUS.clear()
                LAST_STATUS.update(
                    {
                        "status": row.get("status"),
                        "via": row.get("via"),
                        "redirect_class": row.get("redirect_class"),
                        "ts": row.get("ts"),
                    }
                )
                # Pace verifies — ipetitions.com / CF rate-limits bursts
                time.sleep(PACE_SEC)
        except Exception as exc:
            log_row({"ts": now_et(), "event": "loop_error", "error": str(exc)})
            print(f"{now_et()} ERROR {exc}", flush=True)
        KICK.wait(POLL_SEC)
        KICK.clear()


if __name__ == "__main__":
    raise SystemExit(main())
