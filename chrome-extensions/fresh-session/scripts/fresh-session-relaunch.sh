#!/bin/zsh
# Quit Google Chrome cleanly, clear stuck change.org site state, relaunch fresh.
# Used by fresh-session-watch.py when auto-run stops / gets stuck.
set -euo pipefail

EXT_ID="logokmckaihjdjamicbocbmjgilpbfgc"
EXT_DIR="/Users/taylormanning/Gmail Manager/chrome-extensions/fresh-session"
PETITION_URL="https://www.change.org/p/tell-mayor-smyth-and-the-city-of-norwalk-to-invest-4-million-in-children-s-mental-health"
ENABLE_URL="chrome-extension://${EXT_ID}/enable-autorun.html"
CHROME_APP="/Applications/Google Chrome.app"
CHROME_BIN="${CHROME_APP}/Contents/MacOS/Google Chrome"
PROFILE_DIR="${HOME}/Library/Application Support/Google/Chrome"
COOKIES_DB="${PROFILE_DIR}/Default/Cookies"
LOG_DIR="/tmp"
LOG="${LOG_DIR}/fresh-session-relaunch.log"
REASON="${1:-manual}"
DRY_RUN="${FRESH_SESSION_RELAUNCH_DRY_RUN:-0}"

mkdir -p "${LOG_DIR}"
ts() { date '+%Y-%m-%d %H:%M:%S %Z'; }
log() { echo "$(ts) $*" | tee -a "${LOG}"; }

log "relaunch begin reason=${REASON} dry_run=${DRY_RUN}"

chrome_pids() {
  pgrep -x "Google Chrome" 2>/dev/null || true
}

wait_chrome_gone() {
  local i=0
  while (( i < 60 )); do
    local pids
    pids="$(chrome_pids)"
    if [[ -z "${pids}" ]]; then
      # Also wait briefly for helper orphans tied to a dead browser
      sleep 1
      pids="$(chrome_pids)"
      [[ -z "${pids}" ]] && return 0
    fi
    sleep 1
    i=$((i + 1))
  done
  return 1
}

kill_chrome_orphans() {
  # Main browser first, then leftover Helpers that can keep Cookies locked.
  local pids
  pids="$(chrome_pids)"
  if [[ -n "${pids}" ]]; then
    log "force-terminating leftover Google Chrome pids: ${pids}"
    kill ${pids} 2>/dev/null || true
    sleep 2
    pids="$(chrome_pids)"
    if [[ -n "${pids}" ]]; then
      log "SIGKILL leftover Google Chrome pids: ${pids}"
      kill -9 ${pids} 2>/dev/null || true
    fi
  fi
  # Helpers (GPU/renderer) sometimes outlive the main process and hold DB locks.
  local helpers
  helpers="$(pgrep -f 'Google Chrome Helper' 2>/dev/null || true)"
  if [[ -n "${helpers}" ]]; then
    log "terminating leftover Chrome Helper pids"
    kill ${helpers} 2>/dev/null || true
    sleep 1
    helpers="$(pgrep -f 'Google Chrome Helper' 2>/dev/null || true)"
    if [[ -n "${helpers}" ]]; then
      kill -9 ${helpers} 2>/dev/null || true
    fi
  fi
}

clear_change_org_cookies() {
  local db="${COOKIES_DB}"
  if [[ ! -f "${db}" ]]; then
    log "cookies db missing — skip clear"
    return 0
  fi
  if ! command -v sqlite3 >/dev/null 2>&1; then
    log "sqlite3 missing — skip cookie clear"
    return 0
  fi
  # Chrome must be fully quit before touching Cookies — retry while WAL unlocks.
  local before after attempt
  before="?"
  for attempt in 1 2 3 4 5 6 7 8; do
    before="$(sqlite3 "${db}" "SELECT COUNT(*) FROM cookies WHERE host_key LIKE '%change.org%';" 2>/dev/null || echo "?")"
    if sqlite3 "${db}" "DELETE FROM cookies WHERE host_key LIKE '%change.org%';" 2>/dev/null; then
      after="$(sqlite3 "${db}" "SELECT COUNT(*) FROM cookies WHERE host_key LIKE '%change.org%';" 2>/dev/null || echo "?")"
      log "cleared change.org cookies: before=${before} after=${after} attempt=${attempt}"
      return 0
    fi
    log "cookie db locked — retry ${attempt}/8"
    sleep 1
  done
  log "cookie delete failed after retries — continuing"
  return 0
}

if [[ "${DRY_RUN}" == "1" ]]; then
  log "DRY RUN — would quit Chrome, clear change.org cookies, relaunch with petition + enable-autorun"
  exit 0
fi

# 1) Quit cleanly via AppleScript (lets Chrome flush profile)
if pgrep -x "Google Chrome" >/dev/null 2>&1; then
  log "asking Google Chrome to quit"
  osascript -e 'tell application "Google Chrome" to quit' >/dev/null 2>&1 || true
  if ! wait_chrome_gone; then
    log "Chrome still alive after quit wait — cleaning orphans"
    kill_chrome_orphans
    wait_chrome_gone || log "WARNING: Chrome may still be partially running"
  fi
else
  log "Chrome was not running"
fi

# Extra settle so Cookies DB unlocks
sleep 2
kill_chrome_orphans
sleep 2
# Wait until nothing has the Cookies DB open (best-effort)
if command -v lsof >/dev/null 2>&1; then
  wait_i=0
  while (( wait_i < 10 )); do
    if ! lsof "${COOKIES_DB}" >/dev/null 2>&1; then
      break
    fi
    log "Cookies DB still open — waiting"
    sleep 1
    wait_i=$((wait_i + 1))
  done
fi

# 2) Clear stuck site cookies for change.org
clear_change_org_cookies

# 3) Relaunch Chrome with a clean window: petition + autorun enable page
if [[ ! -x "${CHROME_BIN}" ]]; then
  log "ERROR: Chrome binary missing at ${CHROME_BIN}"
  exit 1
fi

log "launching Chrome (fresh window)"
# --new-window avoids attaching to a zombie session; profile stays Default so the unpacked extension loads.
open -a "Google Chrome" --args --new-window "${PETITION_URL}" "${ENABLE_URL}"

# Wait until Chrome is up, then poke enable-autorun once more in case first load raced extension SW
sleep 5
if pgrep -x "Google Chrome" >/dev/null 2>&1; then
  log "Chrome is up — opening enable-autorun again"
  open -a "Google Chrome" "${ENABLE_URL}"
else
  log "ERROR: Chrome failed to stay up after relaunch"
  exit 1
fi

# Final orphan check — helpers are fine; duplicate main browsers are not expected here
main_count="$(pgrep -x "Google Chrome" 2>/dev/null | wc -l | tr -d ' ')"
log "relaunch done reason=${REASON} main_chrome_pids=${main_count}"
exit 0
