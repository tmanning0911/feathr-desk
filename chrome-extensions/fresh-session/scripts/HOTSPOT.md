# Fresh Session on phone hotspot

**Goal:** FreshSessionChrome only on phone hotspot IP (cleaner vs home/office IP heat). Keep Work Chrome off that path. CDP stays off on the live run.

## Ryan — enable (short)

1. **Turn Cloudflare WARP OFF** (menu bar cloud icon → Disconnect). WARP masks every app behind a Cloudflare IP (`warp=on`); hotspot will not change egress until WARP is off.
2. **Personal Hotspot** on your phone (Settings → Personal Hotspot).
3. On the Mac: join that hotspot on **Wi‑Fi**. Confirm you’re not still on home Wi‑Fi (home looks like `192.168.1.x` / AlticeGateway; iPhone hotspot is usually `172.20.10.x`).
4. Keep Work Chrome off the hotspot IP:
   - **Best:** plug Mac into **Ethernet** for Work, Wi‑Fi = phone hotspot, **or**
   - Quit Work Chrome for the session.
5. In Terminal:

```bash
cd "/Users/taylormanning/Gmail Manager/chrome-extensions/fresh-session/scripts"

# Optional: require your phone’s exact SSID
export FRESH_SESSION_HOTSPOT_SSID='Ryan’s iPhone'   # use your real hotspot name

# Optional: quit Work Chrome so only FreshSession uses the hotspot IP
export FRESH_SESSION_QUIT_WORK=1

./start-fresh-session-hotspot.sh
```

6. Confirm: `curl -s https://api.ipify.org; echo` shows a **carrier** IP (not Cloudflare `104.28.x`), then in Fresh Session: Auto-run ON / runCount advancing.
7. When done: leave hotspot, reconnect normal Wi‑Fi, reopen Work Chrome / WARP if you use them.

## Notes

- One Wi‑Fi = one public IP for every app. You cannot put only one Chrome on hotspot without a second interface (Ethernet) or quitting the other Chrome.
- Companion KeepAlive still applies; periodic refresh is **soft wipe** (no Chrome quit strand).
- Live run keeps CDP / remote-debugging **off**. First-time dedicated profile may bootstrap the extension once via a short CDP `loadUnpacked` (Chrome 137+ ignores `--load-extension`), then relaunches with CDP off.
- Verify helper: open `chrome-extension://logokmckaihjdjamicbocbmjgilpbfgc/hotspot-verify.html` (soft wipe + IP + runCount → `/tmp/fresh-session-probe.json`).
