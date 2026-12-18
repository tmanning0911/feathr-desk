#!/bin/zsh
# Quit ONLY the dedicated Fresh Session Chrome instance, clear change.org cookies
# in that profile, and relaunch it. Leaves the normal Work Chrome alone.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=fresh-session-chrome-env.sh
source "${SCRIPT_DIR}/fresh-session-chrome-env.sh"

EXT_ID="${FRESH_SESSION_EXT_ID}"
EXT_DIR="${FRESH_SESSION_EXT_DIR}"
PETITION_URL="${FRESH_SESSION_PETITION_URL}"
ENABLE_URL="${FRESH_SESSION_ENABLE_URL}"
CHROME_BIN="${FRESH_SESSION_CHROME_BIN}"
PROFILE_DIR="${FRESH_SESSION_USER_DATA_DIR}"
COOKIES_DB="${PROFILE_DIR}/Default/Cookies"
DEBUG_PORT="${FRESH_SESSION_DEBUG_PORT}"
LOG_DIR="/tmp"
LOG="${LOG_DIR}/fresh-session-relaunch.log"
REASON="${1:-manual}"
DRY_RUN="${FRESH_SESSION_RELAUNCH_DRY_RUN:-0}"

mkdir -p "${LOG_DIR}" "${PROFILE_DIR}"
ts() { date '+%Y-%m-%d %H:%M:%S %Z'; }
log() { echo "$(ts) $*" | tee -a "${LOG}"; }

log "relaunch begin reason=${REASON} dry_run=${DRY_RUN} profile=${PROFILE_DIR}"

# Only PIDs whose argv mentions our dedicated --user-data-dir=...
dedicated_chrome_pids() {
  pgrep -f -- "--user-data-dir=${PROFILE_DIR}" 2>/dev/null || true
}

wait_dedicated_gone() {
  local i=0
  while (( i < 60 )); do
    local pids
    pids="$(dedicated_chrome_pids)"
    [[ -z "${pids}" ]] && return 0
    sleep 1
    i=$((i + 1))
  done
  return 1
}

kill_dedicated() {
  local pids
  pids="$(dedicated_chrome_pids)"
  if [[ -n "${pids}" ]]; then
    log "terminating FreshSessionChrome pids: ${pids}"
    kill ${pids} 2>/dev/null || true
    sleep 2
    pids="$(dedicated_chrome_pids)"
    if [[ -n "${pids}" ]]; then
      log "SIGKILL FreshSessionChrome pids: ${pids}"
      kill -9 ${pids} 2>/dev/null || true
    fi
  fi
}

clear_petition_cookies() {
  local db="${COOKIES_DB}"
  if [[ ! -f "${db}" ]]; then
    log "cookies db missing — skip clear (${db})"
    return 0
  fi
  if ! command -v sqlite3 >/dev/null 2>&1; then
    log "sqlite3 missing — skip cookie clear"
    return 0
  fi
  local before after attempt
  before="?"
  for attempt in 1 2 3 4 5 6 7 8; do
    before="$(sqlite3 "${db}" "SELECT COUNT(*) FROM cookies WHERE host_key LIKE '%change.org%' OR host_key LIKE '%ipetitions.com%' OR host_key LIKE '%ipt.io%';" 2>/dev/null || echo "?")"
    if sqlite3 "${db}" "DELETE FROM cookies WHERE host_key LIKE '%change.org%' OR host_key LIKE '%ipetitions.com%' OR host_key LIKE '%ipt.io%';" 2>/dev/null; then
      after="$(sqlite3 "${db}" "SELECT COUNT(*) FROM cookies WHERE host_key LIKE '%change.org%' OR host_key LIKE '%ipetitions.com%' OR host_key LIKE '%ipt.io%';" 2>/dev/null || echo "?")"
      log "cleared petition cookies (change.org/ipetitions/ipt.io): before=${before} after=${after} attempt=${attempt}"
      # Also wipe Local Storage folder for petition origins if present
      rm -rf "${PROFILE_DIR}/Default/Local Storage/leveldb" 2>/dev/null || true
      return 0
    fi
    log "cookie db locked — retry ${attempt}/8"
    sleep 1
  done
  log "cookie delete failed after retries — continuing"
  return 0
}

if [[ "${DRY_RUN}" == "1" ]]; then
  log "DRY RUN — would quit FreshSessionChrome only, clear cookies, relaunch dedicated"
  exit 0
fi

# 1) Quit dedicated instance only (Work Chrome stays up)
if dedicated_chrome_pids >/dev/null && [[ -n "$(dedicated_chrome_pids)" ]]; then
  log "asking dedicated Chrome to quit (osascript best-effort + kill)"
  # Prefer SIGTERM on dedicated PIDs — AppleScript quit would hit ALL Chromes.
  kill_dedicated
  wait_dedicated_gone || log "WARNING: dedicated Chrome may still be partially running"
else
  log "dedicated FreshSessionChrome was not running"
fi

sleep 2
kill_dedicated
sleep 1

if command -v lsof >/dev/null 2>&1 && [[ -f "${COOKIES_DB}" ]]; then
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

# 2) Clear stuck site cookies in dedicated profile
clear_petition_cookies

# 3) Relaunch dedicated Chrome only
if [[ ! -x "${CHROME_BIN}" ]]; then
  log "ERROR: Chrome binary missing at ${CHROME_BIN}"
  exit 1
fi

# No remote-debugging-port by default — open CDP is a PX bot fingerprint.
log "launching dedicated Fresh Session Chrome via start script (CDP off unless FRESH_SESSION_ENABLE_CDP=1)"
if ! "${SCRIPT_DIR}/start-fresh-session-chrome.sh"; then
  log "ERROR: dedicated Chrome failed to stay up after relaunch"
  exit 1
fi

main_count="$(dedicated_chrome_pids | wc -l | tr -d ' ')"
log "relaunch done reason=${REASON} dedicated_pids=${main_count} (Work Chrome untouched)"
exit 0
