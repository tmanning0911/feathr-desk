#!/bin/zsh
# Connect Cloudflare WARP. Note: WARP cannot select Memphis as a city.
# Check exit city afterward with: curl -s https://ipinfo.io/json

set -e
if ! command -v warp-cli >/dev/null 2>&1; then
  echo "warp-cli not found. Install Cloudflare WARP from https://10.0.0.1/"
  exit 1
fi

echo "Connecting Cloudflare WARP…"
warp-cli connect
sleep 2
warp-cli status
echo
echo "Exit IP / city (WARP picks the PoP — usually NOT Memphis):"
curl -s https://ipinfo.io/json
echo
echo
echo "For a real Memphis IP, use a VPN that lists Memphis or Nashville (TN),"
echo "e.g. ExpressVPN / NordVPN / Surfshark city servers — WARP cannot do city pick."
