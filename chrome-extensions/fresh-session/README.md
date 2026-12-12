# Fresh Session

Chrome MV3 extension: wipe site cookies/storage, autofill a Norwalk CT identity, and optionally **auto-run every 1 minute** while keeping the laptop awake.

## Install / update

1. `chrome://extensions` → **Developer mode**
2. **Load unpacked** → this folder (or **Reload** after changes)

## Auto-run (every 1 min)

1. Open your game / form tab
2. Open the extension → turn on **Auto-run every 1 minute**
3. Leave **Keep laptop awake** on (default)
4. Badge shows **1m** while running
5. Leave the lid open; Chrome will try to prevent display sleep

Runs wipe+fill (or fill-only on never-wipe hosts like Google Forms) on the pinned tab each minute.

## Restart on stop (companion)

When auto-run **stops** (tab closed, intentional stop, Press & Hold dead end, or heartbeat stall), the extension POSTs to a local companion which:

1. Quits Google Chrome cleanly  
2. Clears stuck `change.org` cookies  
3. Relaunches Chrome with the Norwalk petition + `enable-autorun.html`

- Watcher: `scripts/fresh-session-watch.py` → `http://127.0.0.1:8766`
- Relaunch: `scripts/fresh-session-relaunch.sh`
- LaunchAgent template: `scripts/com.ois.fresh-session-watch.plist` → install as `~/Library/LaunchAgents/com.ois.fresh-session-watch.plist`

Sync flag `restartOnStop` (default **true**) can disable the hook. Comment-cadence pauses suppress relaunch.

## Limits

Closing the lid, Force Sleep, or low battery can still put the Mac to sleep. Keep-awake only works while Chrome is running.
