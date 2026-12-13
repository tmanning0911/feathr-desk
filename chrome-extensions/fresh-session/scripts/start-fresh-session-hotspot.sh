#!/bin/zsh
# Fresh Session on phone hotspot — dedicated Chrome ONLY (CDP off).
# Work Chrome should NOT share this path (same Mac Wi‑Fi = same IP).
# Prefer: Ethernet/home Wi‑Fi for Work, OR quit Work while hotspot is active.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=fresh-session-chrome-env.sh
source "${SCRIPT_DIR}/fresh-session-chrome-env.sh"

LOG="/tmp/fresh-session-hotspot.log"
ts() { date '+%Y-%m-%d %H:%M:%S %Z'; }
log() { echo "$(ts) $*" | tee -a "${LOG}"; }

wifi_ssid() {
  # Best-effort current Wi‑Fi SSID (macOS).
  /System/Library/PrivateFrameworks/Apple80211.framework/Versions/Current/Resources/airport -I 2>/dev/null \
    | awk -F': ' '/ SSID/ {print $2; exit}' \
    || networksetup -getairportnetwork en0 2>/dev/null | sed 's/.*: //' \
    || echo ""
}

SSID="$(wifi_ssid)"
HINT="${FRESH_SESSION_HOTSPOT_SSID:-}"
log "Wi‑Fi SSID='${SSID:-unknown}'"

if [[ -n "${HINT}" ]]; then
  if [[ "${SSID}" != "${HINT}" ]]; then
    log "ERROR: expected hotspot SSID '${HINT}' but Mac is on '${SSID:-none}'"
    log "  Connect Mac Wi‑Fi to your phone hotspot, then re-run."
    exit 2
  fi
  log "OK — on configured hotspot SSID"
else
  # Soft check: common Personal Hotspot name patterns
  if [[ ! "${SSID}" =~ [Ii][Pp]hone|[Hh]otspot|[Aa]ndroid|[Rr]yan|[Tt]aylor ]]; then
    log "WARN: SSID '${SSID}' may not be a phone hotspot."
    log "  Set FRESH_SESSION_HOTSPOT_SSID='YourPhoneName' to require it."
  fi
fi

# Same Wi‑Fi = same public IP for every Chrome. Keep Work off this path.
WORK_MAIN="$(pgrep -f 'Google Chrome.app/Contents/MacOS/Google Chrome' 2>/dev/null | while read -r p; do
  ps -p "$p" -o args= 2>/dev/null | rg -q 'FreshSessionChrome' || echo "$p"
done | head -1)"

if [[ -n "${WORK_MAIN}" ]]; then
  if [[ "${FRESH_SESSION_QUIT_WORK:-0}" == "1" ]]; then
    log "Quitting Work Google Chrome (FRESH_SESSION_QUIT_WORK=1) so only FreshSession uses hotspot IP"
    # Quit the default Work profile only — never pkill (would also kill FreshSessionChrome).
    osascript -e 'tell application "Google Chrome" to quit' 2>/dev/null || true
    sleep 4
  else
    log "WARN: Work Chrome is running — it will share the hotspot IP."
    log "  Best: quit Work Chrome, or put Work on Ethernet and Wi‑Fi=hotspot only for this session."
    log "  Or re-run with: FRESH_SESSION_QUIT_WORK=1 $0"
  fi
fi

# Never open CDP on hotspot path (PX signal).
export FRESH_SESSION_ENABLE_CDP=0
log "Launching dedicated FreshSessionChrome (CDP off)…"
exec "${SCRIPT_DIR}/start-fresh-session-chrome.sh"
