#!/usr/bin/env python3
"""OIS Change.org confirm-only watcher.

Polls Resend receiving for holyrosary "confirm your email" messages and
immediately GETs each signatures/confirm?token=… link.

- No Dialpad / SMS
- No Gmail forward
- Confirm GETs only

Env:
  RESEND_API_KEY           optional (else holy-rosary-fights-back/.env)
  OIS_CONFIRM_POLL_SEC     default 20
  OIS_CONFIRM_STATE        default ~/Library/Application Support/ois-resend-confirm/state.json
  OIS_CONFIRM_LOG          default /tmp/resend-confirm-watch.log
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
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
CONFIRM_SUBJ = re.compile(r"confirm your email|signature will be removed", re.I)
CONFIRM_URL = re.compile(
    r"https://www\.change\.org/[^\s\"'<>]+/signatures/confirm\?token=[a-f0-9-]+",
    re.I,
)
CLICK_URL = re.compile(r"https://click\.e\.change\.org/[^\s\"'<>]+", re.I)

POLL_SEC = max(5, int(os.getenv("OIS_CONFIRM_POLL_SEC", "20")))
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
    """Return promote_or_share | failed_token | petition_home | hold | other."""
    blob = " ".join([*(hops or []), final or ""]).lower()
    if "failed_token" in blob or "sign_confirm_error=failed_token" in blob:
        return "failed_token"
    if "promote_or_share" in blob or "/psf/" in blob:
        return "promote_or_share"
    if "press" in blob and "hold" in blob:
        return "hold"
    if "change.org/p/" in blob and "confirm" not in blob:
        return "petition_home"
    return "other"


def get_confirm(url: str) -> dict[str, Any]:
    cap = CaptureRedirect()
    opener = build_opener(cap)
    req = Request(
        url,
        headers={
            "User-Agent": UA_GET,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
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
        }

    rclass = classify_confirm(final, cap.hops)
    err = None
    # Real success = share/thanks redirect. Petition-home-only was a false positive
    # under the old bot UA (302 home without promote, no failed_token).
    if rclass == "promote_or_share":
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
        "hops": list(cap.hops),
    }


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
            if CONFIRM_SUBJ.search(subj):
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


def process_one(key: str, it: dict[str, Any], st: dict[str, Any]) -> dict[str, Any]:
    eid = it["id"]
    addr = it.get("to")
    if isinstance(addr, list):
        addr = addr[0] if addr else ""
    created = it.get("created_at")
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
    }
    st.setdefault("clicked_ids", [])
    if eid not in st["clicked_ids"]:
        st["clicked_ids"].append(eid)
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
            "clicked": len(clicked),
            "sms": False,
            "forward": False,
        }
    )
    print(
        f"{now_et()} confirm-watch start poll={POLL_SEC}s clicked={len(clicked)}",
        flush=True,
    )

    while True:
        try:
            st = load_state()
            clicked = set(st.get("clicked_ids") or [])
            items = list_recent_confirms(key, pages=2)
            pending = [it for it in items if it["id"] not in clicked]
            # Process newest first
            pending.sort(key=lambda x: x.get("created_at") or "", reverse=True)
            for it in pending:
                row = process_one(key, it, st)
                save_state(st)
                print(
                    f"{now_et()} {row.get('status')} lag_s={row.get('lag_s')} {row.get('addr')}",
                    flush=True,
                )
                clicked.add(it["id"])
        except Exception as exc:
            log_row({"ts": now_et(), "event": "loop_error", "error": str(exc)})
            print(f"{now_et()} ERROR {exc}", flush=True)
        time.sleep(POLL_SEC)


if __name__ == "__main__":
    raise SystemExit(main())
