#!/bin/zsh
# Launch a dedicated Chrome instance JUST for Fresh Session (separate user-data-dir).
# Does NOT quit the normal Work Chrome profile.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=fresh-session-chrome-env.sh
source "${SCRIPT_DIR}/fresh-session-chrome-env.sh"

mkdir -p "${FRESH_SESSION_USER_DATA_DIR}"
LOG="/tmp/fresh-session-chrome-launch.log"
ts() { date '+%Y-%m-%d %H:%M:%S %Z'; }
log() { echo "$(ts) $*" | tee -a "${LOG}"; }

if [[ ! -x "${FRESH_SESSION_CHROME_BIN}" ]]; then
  log "ERROR: Chrome missing at ${FRESH_SESSION_CHROME_BIN}"
  exit 1
fi

# If this dedicated instance is already up, just open petition + enable.
# Match Chrome's --user-data-dir=...FreshSessionChrome (not Slack/Cursor paths).
chrome_dedicated_up() {
  pgrep -f -- "--user-data-dir=${FRESH_SESSION_USER_DATA_DIR}" >/dev/null 2>&1
}
if chrome_dedicated_up; then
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

log "starting dedicated Fresh Session Chrome"
log "  user-data-dir=${FRESH_SESSION_USER_DATA_DIR}"
log "  load-extension=${FRESH_SESSION_EXT_DIR}"
log "  debug-port=OFF (PX detects remote-debugging; enable only via FRESH_SESSION_ENABLE_CDP=1)"

# No --remote-debugging-port by default: open CDP port is a bot fingerprint.
# --load-extension keeps the unpacked build pinned in this profile only.
setopt noglob
ARGS=(
  --user-data-dir="${FRESH_SESSION_USER_DATA_DIR}"
  --no-first-run
  --no-default-browser-check
  --disable-default-apps
  --disable-sync
  --load-extension="${FRESH_SESSION_EXT_DIR}"
)
if [[ "${FRESH_SESSION_ENABLE_CDP:-0}" == "1" ]]; then
  ARGS+=(--remote-debugging-port="${FRESH_SESSION_DEBUG_PORT}" "--remote-allow-origins=*")
  log "  CDP enabled on port ${FRESH_SESSION_DEBUG_PORT}"
fi
"${FRESH_SESSION_CHROME_BIN}" \
  "${ARGS[@]}" \
  "${FRESH_SESSION_PETITION_URL}" \
  "${FRESH_SESSION_ENABLE_URL}" \
  >>/tmp/fresh-session-chrome-stdout.log 2>&1 &
unsetopt noglob

sleep 5
if chrome_dedicated_up; then
  log "OK — dedicated Chrome is up (pid $(pgrep -f -- "--user-data-dir=${FRESH_SESSION_USER_DATA_DIR}" | head -1))"
else
  log "ERROR — dedicated Chrome failed to start (check /tmp/fresh-session-chrome-stdout.log)"
  tail -20 /tmp/fresh-session-chrome-stdout.log 2>/dev/null | tee -a "${LOG}" || true
  exit 1
fi
