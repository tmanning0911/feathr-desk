# Shared env for Fresh Session dedicated Chrome (sourced by launcher + relaunch).
# shellcheck shell=zsh

export FRESH_SESSION_EXT_ID="${FRESH_SESSION_EXT_ID:-logokmckaihjdjamicbocbmjgilpbfgc}"
export FRESH_SESSION_EXT_DIR="${FRESH_SESSION_EXT_DIR:-/Users/taylormanning/Gmail Manager/chrome-extensions/fresh-session}"
export FRESH_SESSION_USER_DATA_DIR="${FRESH_SESSION_USER_DATA_DIR:-${HOME}/Library/Application Support/FreshSessionChrome}"
export FRESH_SESSION_DEBUG_PORT="${FRESH_SESSION_DEBUG_PORT:-9222}"
export FRESH_SESSION_PETITION_URL="${FRESH_SESSION_PETITION_URL:-https://www.change.org/p/tell-mayor-smyth-and-the-city-of-norwalk-to-invest-4-million-in-children-s-mental-health}"
export FRESH_SESSION_ENABLE_URL="${FRESH_SESSION_ENABLE_URL:-chrome-extension://${FRESH_SESSION_EXT_ID}/enable-autorun.html}"
export FRESH_SESSION_CHROME_BIN="${FRESH_SESSION_CHROME_BIN:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
