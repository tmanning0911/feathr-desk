#!/bin/zsh
# Launch a dedicated Chrome instance JUST for Fresh Session (separate user-data-dir).
# Does NOT quit the normal Work Chrome profile.
# Branded Chrome 137+ ignores --load-extension — bootstrap once via CDP
# Extensions.loadUnpacked, then relaunch with CDP OFF for the live run.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=fresh-session-chrome-env.sh
source "${SCRIPT_DIR}/fresh-session-chrome-env.sh"

mkdir -p "${FRESH_SESSION_USER_DATA_DIR}"
LOG="/tmp/fresh-session-chrome-launch.log"
ts() { date '+%Y-%m-%d %H:%M:%S %Z'; }
log() { echo "$(ts) $*" | tee -a "${LOG}"; }

BOOTSTRAP_PORT="${FRESH_SESSION_BOOTSTRAP_PORT:-9229}"

if [[ ! -x "${FRESH_SESSION_CHROME_BIN}" ]]; then
  log "ERROR: Chrome missing at ${FRESH_SESSION_CHROME_BIN}"
  exit 1
fi

chrome_dedicated_up() {
  pgrep -f -- "--user-data-dir=${FRESH_SESSION_USER_DATA_DIR}" >/dev/null 2>&1
}

extension_installed() {
  python3 - "$FRESH_SESSION_USER_DATA_DIR" "$FRESH_SESSION_EXT_DIR" <<'PY'
import json, os, sys
ud, ext = sys.argv[1], os.path.abspath(sys.argv[2])
paths = [
    os.path.join(ud, "Default", "Secure Preferences"),
    os.path.join(ud, "Default", "Preferences"),
]
needle = os.path.abspath(ext)
for p in paths:
    if not os.path.exists(p):
        continue
    try:
        d = json.load(open(p))
    except Exception:
        continue
    sett = (d.get("extensions") or {}).get("settings") or {}
    for meta in sett.values():
        path = os.path.abspath(str((meta or {}).get("path") or ""))
        man = (meta or {}).get("manifest") or {}
        name = man.get("name") if isinstance(man, dict) else ""
        if path == needle or "Fresh Session" in str(name):
            sys.exit(0)
sys.exit(1)
PY
}

quit_dedicated() {
  # Quit only processes on this user-data-dir (not Work Chrome).
  pgrep -f -- "--user-data-dir=${FRESH_SESSION_USER_DATA_DIR}" | while read -r p; do
    kill "$p" 2>/dev/null || true
  done
  sleep 2
  pgrep -f -- "--user-data-dir=${FRESH_SESSION_USER_DATA_DIR}" | while read -r p; do
    kill -9 "$p" 2>/dev/null || true
  done
  sleep 1
  rm -f "${FRESH_SESSION_USER_DATA_DIR}/SingletonLock" \
        "${FRESH_SESSION_USER_DATA_DIR}/SingletonSocket" \
        "${FRESH_SESSION_USER_DATA_DIR}/SingletonCookie" 2>/dev/null || true
}

launch_chrome() {
  local with_bootstrap="$1"
  setopt noglob
  local -a ARGS=(
    --user-data-dir="${FRESH_SESSION_USER_DATA_DIR}"
    --no-first-run
    --no-default-browser-check
    --disable-default-apps
    --disable-sync
  )
  if [[ "${with_bootstrap}" == "1" ]]; then
    ARGS+=(--remote-debugging-port="${BOOTSTRAP_PORT}" "--remote-allow-origins=*"
           --enable-unsafe-extension-debugging)
    log "  bootstrap CDP on :${BOOTSTRAP_PORT} (install only)"
  elif [[ "${FRESH_SESSION_ENABLE_CDP:-0}" == "1" ]]; then
    ARGS+=(--remote-debugging-port="${FRESH_SESSION_DEBUG_PORT}" "--remote-allow-origins=*")
    log "  CDP enabled on port ${FRESH_SESSION_DEBUG_PORT}"
  else
    log "  debug-port=OFF (live run — PX detects remote-debugging)"
  fi
  "${FRESH_SESSION_CHROME_BIN}" \
    "${ARGS[@]}" \
    "${FRESH_SESSION_PETITION_URL}" \
    "${FRESH_SESSION_ENABLE_URL}" \
    >>/tmp/fresh-session-chrome-stdout.log 2>&1 &
  unsetopt noglob
}

if chrome_dedicated_up; then
  if extension_installed; then
    log "FreshSessionChrome already running — opening petition + enable-autorun"
    "${FRESH_SESSION_CHROME_BIN}" \
      --user-data-dir="${FRESH_SESSION_USER_DATA_DIR}" \
      --no-first-run \
      --no-default-browser-check \
      --disable-default-apps \
      --new-window \
      "${FRESH_SESSION_PETITION_URL}" \
      "${FRESH_SESSION_ENABLE_URL}" \
      >/dev/null 2>&1 &
    exit 0
  fi
  log "Dedicated Chrome up but extension missing — restarting to bootstrap"
  quit_dedicated
fi

log "starting dedicated Fresh Session Chrome"
log "  user-data-dir=${FRESH_SESSION_USER_DATA_DIR}"
log "  extension=${FRESH_SESSION_EXT_DIR}"

if ! extension_installed; then
  log "extension not in profile — CDP bootstrap (Chrome 137+ ignores --load-extension)"
  launch_chrome 1
  sleep 5
  if ! chrome_dedicated_up; then
    log "ERROR — bootstrap Chrome failed to start"
    tail -20 /tmp/fresh-session-chrome-stdout.log 2>/dev/null | tee -a "${LOG}" || true
    exit 1
  fi
  if ! python3 "${SCRIPT_DIR}/install-extension-cdp.py" \
      --port "${BOOTSTRAP_PORT}" \
      --ext "${FRESH_SESSION_EXT_DIR}" | tee -a "${LOG}"; then
    log "ERROR — Extensions.loadUnpacked failed"
    quit_dedicated
    exit 1
  fi
  log "extension installed — quitting bootstrap instance (CDP off for live)"
  quit_dedicated
fi

launch_chrome 0
sleep 5
if chrome_dedicated_up; then
  log "OK — dedicated Chrome is up (pid $(pgrep -f -- "--user-data-dir=${FRESH_SESSION_USER_DATA_DIR}" | head -1))"
  if extension_installed; then
    log "OK — Fresh Session extension present in dedicated profile"
  else
    log "WARN — Chrome up but extension still missing from preferences"
  fi
else
  log "ERROR — dedicated Chrome failed to start (check /tmp/fresh-session-chrome-stdout.log)"
  tail -20 /tmp/fresh-session-chrome-stdout.log 2>/dev/null | tee -a "${LOG}" || true
  exit 1
fi
