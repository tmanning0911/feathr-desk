importScripts("addresses-ct.js", "identity.js", "cadence-seed.js");

const ALARM_NAME = "freshSessionEvery1m";
const HOLD_WATCH_ALARM = "freshSessionHoldWatch";
const COMMENT_CADENCE_ALARM = "freshSessionCommentCadence";
/**
 * Back-to-back fills. Next tick starts as soon as this one finishes.
 * CDP off. Soft wipe only on *confirmed* Press & Hold. No quit strand.
 */
const RUNS_PER_MINUTE = 2;
/** Short settle so the next fill starts as soon as the page is ready. */
const GAP_BETWEEN_RUNS_MS = 1200;
/** Re-arm as soon as the tick finishes. */
const TICK_REARM_MS = 1200;
/** Prep wipe rarely — cookie churn heats hold rate. */
const PREP_WIPE_MIN_INTERVAL_MS = 180000;
let lastPrepWipeAt = 0;
/** After a real hold wipe, sit cold before the next fill (prevention, not thrash). */
const HOLD_POST_WIPE_PAUSE_MS = 120000;
/** Unique hold “episode” if no prior seen within this window (polls debounce). */
const HOLD_EPISODE_GAP_MS = 60000;
/** After this many hold wipes in one SW life, take a long cool-down (IP heat). */
const HOLD_WIPE_STREAK_COOL_AFTER = 2;
const HOLD_WIPE_STREAK_COOL_MS = 240000;
let holdWipeStreak = 0;
/**
 * Circuit breaker: after this many hold wipes without a successful fill,
 * STOP wiping and just attempt fills. False hold detection was freezing
 * runCount at 1520 by wiping a clean sign form forever.
 */
const HOLD_WIPE_SUSPEND_AFTER = 2;
const HOLD_WIPE_SUSPEND_MS = 10 * 60 * 1000;
let holdWipeSuspendedUntil = 0;

function holdWipeIsSuspended() {
  return Date.now() < holdWipeSuspendedUntil;
}

function suspendHoldWipes(why) {
  holdWipeSuspendedUntil = Date.now() + HOLD_WIPE_SUSPEND_MS;
  holdWipeStreak = 0;
  return chrome.storage.session.set({
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastRunError: `Hold-wipe SUSPENDED ${Math.round(HOLD_WIPE_SUSPEND_MS / 60000)}m (${why}) — filling through`,
    holdWipeSuspendedUntil
  });
}
/**
 * NEVER attach chrome.debugger for geo on the hot path.
 * CDP leaves the green “started debugging this browser” banner and is a
 * strong HUMAN/PX automation signal — primary cause of Press & Hold.
 */
const USE_CDP_GEO = false;
/** Never use CDP mouse/touch to “solve” hold — wipe+reload instead. */
const USE_CDP_HOLD = false;
/**
 * Avoid CDP Input.dispatchMouseEvent for Continue/Sign clicks.
 * Continuous debugger attach was lighting the green banner every cycle → holds.
 * Fall back to in-page .click() / fill helpers.
 */
const USE_CDP_CLICKS = false;
/** How long to wait for the "Verify your address" modal to appear. */
const VERIFY_APPEAR_MS = 4500;
// This petition has no address-verify step. Leave the wait off.
const ADDRESS_VERIFY_PAUSED = true;
const VERIFY_POLL_MS = 350;
/** Extra wait when we hit 502 / Bad Gateway / Cloudflare. */
const GATEWAY_BACKOFF_MS = [8000, 15000, 30000];
/** Escalating holds when bot / challenge / rate-limit signals appear (NOT for Press & Hold). */
const BOT_HOLD_MS = [90000, 180000, 300000, 480000];
/** Soft pause — breaks automation rhythm without killing ~1–2/min. */
const SOFT_HOLD_EVERY = 25;
const SOFT_HOLD_MS_MIN = 20000;
const SOFT_HOLD_MS_MAX = 35000;
/** How often to re-check for Press & Hold while auto-run is on. */
const HOLD_WATCH_MS = 20000;
/** Local companion (LaunchAgent) — quit+relaunch Chrome when auto-run stops/sticks. */
const RESTART_HOOK_BASE = "http://127.0.0.1:8766";
/**
 * Press & Hold is session/cookie-tied on Change.org. Completing it is slow and flaky;
 * wipe+reload usually avoids the widget. NEVER quit Chrome from hold-dead-end
 * (quit stranded autoRun for hours). Soft-cool + suspend wipes instead.
 */
const HOLD_DEAD_END_RESTART_AFTER = Number.POSITIVE_INFINITY;
/** After this many wipe escapes, take a soft cool (no Chrome quit). */
const HOLD_DEAD_END_SOFT_COOL_AFTER = 8;
const HOLD_DEAD_END_SOFT_COOL_MS = 180000;
/**
 * Trusted-hold rounds before wipe. 0 = wipe immediately (Change.org hold is
 * session-tied; completing it stalls auto-run for 45s+ and still fails often).
 */
const HOLD_CLEAR_ROUNDS_BEFORE_WIPE = 0;
/** If we ever attempt a clear, keep it short — trustedPressAndHold must honor this. */
const HOLD_QUICK_CLEAR_MS = 8000;
/** Debounce duplicate restart POSTs from the service worker. */
const RESTART_REQUEST_COOLDOWN_MS = 90000;
/** Debounce wipe-escape so hold watch + fill don't double-wipe. */
const HOLD_WIPE_COOLDOWN_MS = 4000;
/**
 * Periodic session refresh (SOFT wipe only — not full Chrome quit).
 * Full quit stranded Work-profile autoRun: companion only relaunches
 * FreshSessionChrome while Work kept autoRun=false for hours.
 * Soft wipe every ~N fills; min interval keeps multi-hour runs stable.
 */
const FRESH_CHROME_EVERY_N_RUNS = 90;
/** Floor between periodic soft session refreshes (~1.5h). */
const FRESH_CHROME_MIN_INTERVAL_MS = 90 * 60 * 1000;
let lastHoldWipeAt = 0;

let tickRunning = false;
let tickStartedAt = 0;
/** Force-unlock a hung tick so autoRun can't strand forever. */
const TICK_STALE_MS = 75000;
let gatewayStrikes = 0;
let botHoldStrikes = 0;
let holdClearRunning = false;
let holdClearStartedAt = 0;
let holdDeadEndStrikes = 0;
let lastRestartRequestAt = 0;
const AUTO_RUN_WATCHDOG_ALARM = "freshSessionAutoRunWatchdog";
/** If autoRun on but no progress this long, re-arm + kick a tick. */
const AUTO_RUN_STALL_MS = 90000;
/** Session flag: comment-cadence (or similar) paused auto-run on purpose — don't relaunch. */
let suppressBrowserRestart = false;

const DEFAULTS = {
  autoWipe: false,
  autoRun: false,
  keepAwake: true,
  /** When auto-run stops/sticks, ask companion to quit Chrome and reopen clean. */
  restartOnStop: true,
  autoRunTabId: null,
  formUrl: null,
  exclude: [
    "accounts.google.com",
    "mail.google.com",
    "drive.google.com",
    "docs.google.com",
    "calendar.google.com",
    "login.microsoftonline.com",
    "github.com",
    "chatgpt.com",
    "claude.ai"
  ]
};

/** tabId -> last hostname we saw */
const lastHostByTab = new Map();

const NORWALK_PETITION_HOME =
  "https://www.ipetitions.com/p/tell-mayor-smyth-and-the-city-of-norwalk-to-invest-4-millio/";
const NORWALK_PETITION_ORIGIN = "https://www.ipetitions.com";
const NORWALK_PETITION_TAB_URLS = [
  "*://www.ipetitions.com/p/*",
  "*://ipetitions.com/p/*",
  "*://www.ipetitions.com/petition/*",
  "*://ipetitions.com/petition/*",
  "*://www.change.org/p/*",
  "*://change.org/p/*"
];
const NORWALK_PETITION_URL_RE =
  /(?:ipetitions\.com\/(?:p|petition)\/tell-mayor-smyth|change\.org\/p\/tell-mayor-smyth)/i;

/** Fire-and-forget POST/GET to the local Fresh Session companion. */
async function companionFetch(path, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const res = await fetch(`${RESTART_HOOK_BASE}${path}`, {
      method: body == null ? "GET" : "POST",
      headers: body == null ? undefined : { "Content-Type": "application/json" },
      body: body == null ? undefined : JSON.stringify(body),
      signal: ctrl.signal
    });
    const text = await res.text();
    try {
      return { ok: res.ok, status: res.status, json: JSON.parse(text) };
    } catch {
      return { ok: res.ok, status: res.status, text };
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

/** Tell companion auto-run is alive (stall watchdog uses this). */
async function companionHeartbeat(reason, armed) {
  return companionFetch("/heartbeat", {
    reason: reason || "tick",
    armed: !!armed,
    t: Date.now()
  });
}

/** Quick companion liveness check (GET /health). */
async function companionIsUp() {
  const res = await companionFetch("/health");
  return !!(res?.ok && (res.json?.ok !== false || res.json?.service));
}

/**
 * Ask companion to quit Chrome cleanly, clear stuck change.org cookies, relaunch.
 * Sets resumeAfterRestart so enable-autorun / onStartup brings the cycle back.
 * If companion is down / restart fails, restores autoRun so we don't strand the loop.
 */
async function requestBrowserRestart(reason, { force = false } = {}) {
  const why = String(reason || "stop");
  let priorAutoRun = true;
  let priorTabId = null;
  try {
    const settings = await getSettings();
    priorAutoRun = !!settings.autoRun;
    priorTabId = settings.autoRunTabId ?? null;
    if (!force && settings.restartOnStop === false) {
      return { ok: false, skipped: true, reason: "restartOnStop-disabled" };
    }
    if (!force && suppressBrowserRestart) {
      return { ok: false, skipped: true, reason: "suppressed" };
    }
    const now = Date.now();
    if (!force && now - lastRestartRequestAt < RESTART_REQUEST_COOLDOWN_MS) {
      return { ok: false, skipped: true, reason: "cooldown" };
    }

    // Don't turn autoRun off if companion can't relaunch us.
    if (!(await companionIsUp())) {
      await chrome.storage.session.set({
        lastRunAt: now,
        lastRunOk: false,
        lastRunError: `Companion down — skipped Chrome restart (${why}); keeping auto-run`
      });
      try {
        await wipeOrigin(NORWALK_PETITION_ORIGIN);
      } catch {
        /* ignore */
      }
      return { ok: false, skipped: true, reason: "companion-down", companionDown: true };
    }

    lastRestartRequestAt = now;

    await chrome.storage.sync.set({
      resumeAfterRestart: true,
      lastRestartReason: why,
      lastRestartRequestedAt: now,
      // Leave auto-run off until enable-autorun / ensurePetitionAutoRun after relaunch
      autoRun: false,
      autoRunTabId: null
    });
    await chrome.storage.session.set({
      lastRunAt: now,
      lastRunOk: false,
      lastRunError: `Browser restart requested — ${why}`
    });
    // Clear stuck petition-site state while Chrome can still use browsingData APIs.
    try {
      await wipeOrigin(NORWALK_PETITION_ORIGIN);
    } catch {
      /* companion also tries sqlite clear after quit */
    }
    await companionHeartbeat(why, false);
    const res = await companionFetch("/restart", { reason: why, t: now });
    if (!res?.ok) {
      // Companion rejected / timed out — restore auto-run so we don't sit idle.
      await chrome.storage.sync.set({
        autoRun: priorAutoRun !== false,
        autoRunTabId: priorTabId,
        resumeAfterRestart: false
      });
      await syncAutoRun({
        ...(await getSettings()),
        autoRun: priorAutoRun !== false,
        autoRunTabId: priorTabId
      });
      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: false,
        lastRunError: `Companion restart failed — restored auto-run (${why})`
      });
      return { ok: false, companion: res, reason: why, restoredAutoRun: true };
    }
    return { ok: true, companion: res, reason: why };
  } catch (err) {
    try {
      await chrome.storage.sync.set({
        autoRun: priorAutoRun !== false,
        autoRunTabId: priorTabId,
        resumeAfterRestart: false
      });
      await syncAutoRun({
        ...(await getSettings()),
        autoRun: priorAutoRun !== false,
        autoRunTabId: priorTabId
      });
    } catch {
      /* ignore restore errors */
    }
    return { ok: false, error: String(err?.message || err), reason: why, restoredAutoRun: true };
  }
}

/**
 * Durable Press & Hold bypass: wipe Change.org cookies/storage and reload the form.
 * Proven path — fresh session usually never shows the hold widget.
 */
async function escapeHoldWithWipe(tabId, formUrl, origin, reason) {
  const now = Date.now();
  const cool = now - lastHoldWipeAt < HOLD_WIPE_COOLDOWN_MS;
  const why = String(reason || "hold-wipe");
  const targetUrl =
    normalizeFormUrl(formUrl) ||
    normalizeFormUrl(NORWALK_PETITION_HOME) ||
    NORWALK_PETITION_ORIGIN;
  const wipeOriginUrl = origin || originFromUrl(targetUrl) || NORWALK_PETITION_ORIGIN;

  await chrome.storage.session.set({
    lastRunAt: now,
    lastRunOk: false,
    lastRunError: cool
      ? `Press & Hold — wipe cooldown (${why})`
      : `Press & Hold — wiping site storage + reload (${why})`
  });

  let wipe = null;
  if (!cool) {
    lastHoldWipeAt = now;
    try {
      wipe = await wipeOrigin(wipeOriginUrl, { tabId: tabId || undefined });
    } catch (err) {
      try {
        wipe = await wipeOriginFast(wipeOriginUrl);
      } catch (err2) {
        wipe = { ok: false, error: String(err2?.message || err2 || err) };
      }
    }
  }

  if (tabId != null) {
    try {
      await chrome.tabs.update(tabId, { url: targetUrl });
      await waitForTabComplete(tabId, 20000);
      await sleep(400);
    } catch {
      /* tab may be gone */
    }
  }

  await chrome.storage.session.set({
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastHoldWipeAt: lastHoldWipeAt,
    lastWipe: wipe
      ? {
          verified: !!wipe.verified,
          hard: !!wipe.hard,
          cookiesRemoved: wipe.cookiesRemoved || 0,
          via: wipe.via || null,
          error: wipe.error || null
        }
      : { cooled: true },
    lastRunError: `Press & Hold escaped via wipe+reload (${why}) — next cycle starts clean`
  });

  return {
    ok: true,
    escaped: true,
    wiped: !cool,
    cooled: cool,
    wipe,
    formUrl: targetUrl,
    reason: why
  };
}

/**
 * After wipe escapes fail repeatedly: soft cool + suspend (never quit Chrome).
 * Quit stranded Work/FreshSessionChrome autoRun for hours.
 */
async function noteHoldDeadEnd(detail, { tabId, formUrl, origin } = {}) {
  // Always try wipe+reload first — do not sit on the hold widget.
  let escaped = null;
  try {
    escaped = await escapeHoldWithWipe(
      tabId,
      formUrl,
      origin,
      detail || "hold-dead-end"
    );
  } catch {
    /* continue to strike count */
  }

  holdDeadEndStrikes += 1;
  await chrome.storage.session.set({
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastRunError:
      detail ||
      `Press & Hold wipe-escape (${holdDeadEndStrikes}/${HOLD_DEAD_END_SOFT_COOL_AFTER})`
  });

  if (holdDeadEndStrikes >= HOLD_DEAD_END_SOFT_COOL_AFTER) {
    holdDeadEndStrikes = 0;
    await suspendHoldWipes("hold-dead-end-soft-cool");
    await startBotHold(
      "Hold dead-end soft cool (no quit)",
      HOLD_DEAD_END_SOFT_COOL_MS
    );
    return { restarted: false, softCooled: true, escaped };
  }
  return { restarted: false, escaped };
}

function resetHoldDeadEndStrikes() {
  holdDeadEndStrikes = 0;
}

/**
 * Instrument Press & Hold appearances so we can prove prevention (not just wipe).
 * `episodes` = unique hold popups (debounced); `polls` = raw detections.
 */
async function noteHoldSeen(trigger, extra = {}) {
  const now = Date.now();
  const cur = await chrome.storage.session.get({
    holdStats: {
      seen: 0,
      episodes: 0,
      polls: 0,
      wiped: 0,
      byTrigger: {},
      lastSeenAt: 0,
      lastTrigger: null,
      windowStartedAt: now,
      cyclesSinceHold: 0,
      cyclesTotal: 0,
      debuggerAttachedAtSeen: 0
    }
  });
  const hs = cur.holdStats || {};
  const by = { ...(hs.byTrigger || {}) };
  const key = String(trigger || "unknown").slice(0, 64);
  by[key] = (by[key] || 0) + 1;
  let debuggerAttached = false;
  try {
    const targets = (await chrome.debugger.getTargets?.()) || [];
    debuggerAttached = targets.some((t) => t.attached && t.tabId != null);
  } catch {
    debuggerAttached = !!extra.debuggerAttached;
  }
  const last = hs.lastSeenAt || 0;
  const isNewEpisode = !last || now - last >= HOLD_EPISODE_GAP_MS;
  const next = {
    seen: (hs.episodes || hs.seen || 0) + (isNewEpisode ? 1 : 0),
    episodes: (hs.episodes || hs.seen || 0) + (isNewEpisode ? 1 : 0),
    polls: (hs.polls || 0) + 1,
    wiped: hs.wiped || 0,
    byTrigger: by,
    lastSeenAt: now,
    lastTrigger: key,
    windowStartedAt: hs.windowStartedAt || now,
    cyclesSinceHold: isNewEpisode ? 0 : hs.cyclesSinceHold || 0,
    cyclesTotal: hs.cyclesTotal || 0,
    debuggerAttachedAtSeen:
      (hs.debuggerAttachedAtSeen || 0) + (debuggerAttached && isNewEpisode ? 1 : 0),
    lastExtra: {
      ...extra,
      debuggerAttached,
      isNewEpisode,
      at: now
    }
  };
  await chrome.storage.session.set({ holdStats: next });
  return next;
}

async function noteHoldWiped() {
  const cur = await chrome.storage.session.get({ holdStats: null });
  if (!cur.holdStats) return;
  await chrome.storage.session.set({
    holdStats: { ...cur.holdStats, wiped: (cur.holdStats.wiped || 0) + 1 }
  });
}

async function noteCycleCompleted(ok) {
  const cur = await chrome.storage.session.get({
    holdStats: {
      seen: 0,
      episodes: 0,
      polls: 0,
      wiped: 0,
      byTrigger: {},
      lastSeenAt: 0,
      lastTrigger: null,
      windowStartedAt: Date.now(),
      cyclesSinceHold: 0,
      cyclesTotal: 0,
      debuggerAttachedAtSeen: 0
    }
  });
  const hs = cur.holdStats || {};
  await chrome.storage.session.set({
    holdStats: {
      ...hs,
      cyclesTotal: (hs.cyclesTotal || 0) + 1,
      cyclesSinceHold: (hs.cyclesSinceHold || 0) + 1,
      lastCycleOk: !!ok,
      lastCycleAt: Date.now()
    }
  });
}

async function getHoldStats() {
  const { holdStats } = await chrome.storage.session.get({ holdStats: null });
  return holdStats || {
    seen: 0,
    episodes: 0,
    polls: 0,
    wiped: 0,
    byTrigger: {},
    lastSeenAt: 0,
    lastTrigger: null,
    windowStartedAt: Date.now(),
    cyclesSinceHold: 0,
    cyclesTotal: 0,
    debuggerAttachedAtSeen: 0
  };
}

/**
 * Wipe petition-site cookies/storage + land on petition before every fill cycle.
 * Uses fast cookie wipe (hold escape still does hard wipe) so ~4/min stays feasible.
 */
async function prepChangeOrgCycle(tabId, origin, formUrl) {
  const targetUrl =
    normalizeFormUrl(formUrl) ||
    normalizeFormUrl(NORWALK_PETITION_HOME) ||
    NORWALK_PETITION_ORIGIN;
  const wipeOriginUrl = origin || originFromUrl(targetUrl) || NORWALK_PETITION_ORIGIN;
  const now = Date.now();
  const skipWipe =
    now - lastPrepWipeAt < PREP_WIPE_MIN_INTERVAL_MS ||
    now - lastHoldWipeAt < HOLD_POST_WIPE_PAUSE_MS ||
    holdWipeIsSuspended();
  let wipe = null;
  if (!skipWipe) {
    try {
      wipe = await withTimeout(wipeOriginFast(wipeOriginUrl), 6000, "prep-wipe-fast");
      lastPrepWipeAt = Date.now();
    } catch (err) {
      try {
        wipe = await withTimeout(
          wipeOrigin(wipeOriginUrl, { tabId: tabId || undefined }),
          10000,
          "prep-wipe-hard"
        );
        lastPrepWipeAt = Date.now();
      } catch (err2) {
        wipe = { ok: false, error: String(err2?.message || err2 || err) };
      }
    }
  } else {
    wipe = { ok: true, skipped: true, via: "prep-skipped-recent" };
  }
  if (tabId != null) {
    let alreadyHome = false;
    try {
      const tab = await chrome.tabs.get(tabId);
      const u = String(tab?.url || "");
      alreadyHome =
        NORWALK_PETITION_URL_RE.test(u) &&
        !/\/psf\/|promote_or_share|\/sign\/?$/i.test(u);
    } catch {
      /* navigate */
    }
    if (!alreadyHome) {
      try {
        await withTimeout(navigateHomeClean(tabId, targetUrl), 12000, "prep-nav");
        await sleep(150);
      } catch {
        try {
          await chrome.tabs.update(tabId, { url: targetUrl });
          await waitForTabComplete(tabId, 12000);
          await sleep(150);
        } catch {
          /* ignore */
        }
      }
    }
  }
  await chrome.storage.session.set({
    lastWipeAt: Date.now(),
    lastWipe: wipe
      ? {
          verified: !!wipe.verified,
          hard: !!wipe.hard,
          fast: !!wipe.fast,
          skipped: !!wipe.skipped,
          cookiesRemoved: wipe.cookiesRemoved || 0,
          via: wipe.via || "prep-cycle-fast",
          error: wipe.error || null
        }
      : null,
    lastRunError: `Pre-cycle wipe (${wipe?.via || "done"}) — starting fill`
  });
  return { ok: true, wipe, formUrl: targetUrl, skippedWipe: !!skipWipe };
}

/**
 * Every N successful runs: soft wipe + stay in-process (multi-hour uptime).
 * Do NOT quit Chrome here — that set autoRun=false on Work while companion
 * only relaunched dedicated profile → hours of stranded idle.
 */
async function maybePeriodicFreshChrome(runCount) {
  const n = Number(runCount) || 0;
  if (n <= 0 || n % FRESH_CHROME_EVERY_N_RUNS !== 0) {
    return { ok: false, skipped: true, reason: "not-due" };
  }
  const { lastFreshChromeAt = 0 } = await chrome.storage.session.get({
    lastFreshChromeAt: 0
  });
  const now = Date.now();
  if (now - Number(lastFreshChromeAt || 0) < FRESH_CHROME_MIN_INTERVAL_MS) {
    return { ok: false, skipped: true, reason: "min-interval" };
  }
  await chrome.storage.session.set({
    lastFreshChromeAt: now,
    lastRunAt: now,
    lastRunOk: true,
    lastRunError: `Periodic soft session refresh after ${n} runs (no Chrome quit)`
  });
  try {
    await wipeOriginFast(NORWALK_PETITION_ORIGIN);
  } catch {
    try {
      await wipeOrigin(NORWALK_PETITION_ORIGIN);
    } catch {
      /* ignore */
    }
  }
  // Keep autoRun armed; do not break the tick.
  return { ok: true, soft: true, skippedRestart: true, periodic: true, runCount: n };
}

/** Prefer the live Norwalk petition tab for auto-run after reload/startup. */
async function findNorwalkPetitionTab() {
  const tabs = await chrome.tabs.query({});
  const preferHost = /ipetitions\.com/i.test(NORWALK_PETITION_HOME)
    ? /ipetitions\.com/i
    : /change\.org/i;
  const candidates = tabs.filter(
    (t) =>
      t.url &&
      NORWALK_PETITION_URL_RE.test(t.url) &&
      !/\/psf\/|promote_or_share|dashboard|\/sign\/?$/i.test(t.url)
  );
  const preferred = candidates.find((t) => preferHost.test(t.url));
  if (preferred) return preferred;
  if (candidates[0]) return candidates[0];
  // Chip-in / share / confirm funnel still counts — leave it before pinning auto-run
  const loose = tabs.filter(
    (t) => t.url && NORWALK_PETITION_URL_RE.test(t.url) && !/dashboard/i.test(t.url)
  );
  return loose.find((t) => preferHost.test(t.url)) || loose[0] || null;
}

/** After extension reload, re-pin auto-run onto the open petition tab. */
async function ensurePetitionAutoRun() {
  try {
    let tab = await findNorwalkPetitionTab();
    if (!tab?.id) return { ok: false, reason: "no-petition-tab" };
    if (/\/psf\/|promote_or_share/i.test(String(tab.url || ""))) {
      await chrome.tabs.update(tab.id, { url: NORWALK_PETITION_HOME });
      await sleep(600);
      try {
        tab = await chrome.tabs.get(tab.id);
      } catch {
        /* keep prior */
      }
    }
    // Cool-downs from failed clears must not leave autorun parked for minutes.
    try {
      await clearBotHold();
    } catch {
      /* ignore */
    }
    const formUrl =
      normalizeFormUrl(tab.url) ||
      normalizeFormUrl(NORWALK_PETITION_HOME) ||
      (await getSettings()).formUrl;
    const patch = {
      autoRun: true,
      keepAwake: true,
      autoRunTabId: tab.id,
      formUrl,
      resumeAfterRestart: false
    };
    await chrome.storage.sync.set(patch);
    suppressBrowserRestart = false;
    resetHoldDeadEndStrikes();
    const settings = await getSettings();
    await syncAutoRun(settings);
    // Clear Press & Hold / "internet bot" Verify while ticks continue.
    try {
      waitHoldClearThenReady(tab.id, hostFromUrl(tab.url || ""), { maxRounds: 2 }).catch(
        () => {}
      );
    } catch {
      /* ignore */
    }
    runScheduledTick();
    return { ok: true, tabId: tab.id, formUrl: patch.formUrl };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.sync.get(null);
  const next = { ...DEFAULTS, ...cur };
  if (!Array.isArray(next.exclude)) next.exclude = DEFAULTS.exclude;
  await chrome.storage.sync.set(next);
  await setGeoSpoof({
    latitude: 41.1176,
    longitude: -73.4082,
    city: "Norwalk",
    state: "CT",
    zip: "06854"
  });
  await syncAutoRun(next);
  // Reload wipes the in-memory alarm; re-attach to the open petition tab.
  await ensurePetitionAutoRun();
});

chrome.runtime.onStartup.addListener(async () => {
  const settings = await getSettings();
  const stored = await chrome.storage.local.get("geoSpoof");
  if (!stored.geoSpoof) {
    await setGeoSpoof({
      latitude: 41.1176,
      longitude: -73.4082,
      city: "Norwalk",
      state: "CT",
      zip: "06854"
    });
  }
  await syncAutoRun(settings);
  const syncFlags = await chrome.storage.sync.get({ resumeAfterRestart: false });
  // Always re-pin when auto-run should be on (SW wake / companion relaunch).
  if (settings.autoRun || syncFlags.resumeAfterRestart) {
    await ensurePetitionAutoRun();
  }
});

/**
 * MV3 SW can die mid-tick; on every wake re-arm alarms and kick if autoRun is on.
 * Also recovers resumeAfterRestart so a companion relaunch can't leave autoRun=false.
 */
async function restoreAutoRunAfterSwWake() {
  try {
    const settings = await getSettings();
    const flags = await chrome.storage.sync.get({ resumeAfterRestart: false });
    if (!settings.autoRun && !flags.resumeAfterRestart) {
      return { ok: false, reason: "autoRun-off" };
    }
    tickRunning = false;
    holdClearRunning = false;
    await ensurePetitionAutoRun();
    await companionHeartbeat("sw-wake", true);
    runScheduledTick().catch(() => {});
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

async function scheduleAutoRunWatchdog() {
  try {
    // One-shot every ~25s (periodInMinutes alone is too coarse for hung ticks).
    await chrome.alarms.create(AUTO_RUN_WATCHDOG_ALARM, {
      when: Date.now() + 25000
    });
  } catch {
    /* ignore */
  }
}

async function runAutoRunWatchdog() {
  try {
    const settings = await getSettings();
    const flags = await chrome.storage.sync.get({ resumeAfterRestart: false });
    // Recover stranded autoRun=false after a restart request that never resumed.
    if (!settings.autoRun && flags.resumeAfterRestart) {
      await ensurePetitionAutoRun();
      await companionHeartbeat("watchdog-resume", true);
      return;
    }
    if (!settings.autoRun) return;
    // Keep companion stall-watch armed for multi-hour runs.
    await companionHeartbeat("watchdog", true);
    // Hung tick (e.g. debugger/wipe) — unlock even if lastRunAt was recently touched.
    const tickAge = tickStartedAt ? Date.now() - tickStartedAt : 0;
    if (tickRunning && tickAge > TICK_STALE_MS) {
      tickRunning = false;
      holdClearRunning = false;
      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: false,
        lastRunError: `Tick hung ${Math.round(tickAge / 1000)}s — force unlock + retry`
      });
      await syncAutoRun(settings);
      runScheduledTick().catch(() => {});
      return;
    }
    const { lastRunAt = 0 } = await chrome.storage.session.get({ lastRunAt: 0 });
    const stall = Date.now() - Number(lastRunAt || 0);
    if (lastRunAt && stall < AUTO_RUN_STALL_MS) return;
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: false,
      lastRunError: `Auto-run stall watchdog (${Math.round(stall / 1000)}s) — re-arming tick`
    });
    tickRunning = false;
    holdClearRunning = false;
    await ensurePetitionAutoRun();
    runScheduledTick().catch(() => {});
  } finally {
    const live = await getSettings().catch(() => ({ autoRun: false }));
    const flags = await chrome.storage.sync
      .get({ resumeAfterRestart: false })
      .catch(() => ({ resumeAfterRestart: false }));
    if (live.autoRun || flags.resumeAfterRestart) {
      scheduleAutoRunWatchdog().catch(() => {});
    }
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timeout:${label || "op"}:${ms}`)),
        ms
      );
    })
  ]).finally(() => clearTimeout(timer));
}

// Boot path (reload / idle wake) — not only onInstalled/onStartup.
// Immediately suspend hold-wipes so a stuck wipe loop cannot freeze runCount.
suspendHoldWipes("sw-boot-unstick").catch(() => {});
restoreAutoRunAfterSwWake().catch(() => {});
scheduleAutoRunWatchdog().catch(() => {});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && (changes.autoWipe || changes.autoRun)) {
    getSettings().then(async (s) => updateBadge(s, await getRunCount()));
  }
  if (area === "local" && changes.runCount) {
    getSettings().then((s) => updateBadge(s, changes.runCount.newValue));
  }
});

function updateBadge(settings, runCount) {
  if (settings.autoRun) {
    const n = Number(runCount) || 0;
    const text = n > 999 ? "999+" : String(n);
    chrome.action.setBadgeText({ text });
    chrome.action.setBadgeBackgroundColor({ color: "#002269" });
  } else if (settings.autoWipe) {
    chrome.action.setBadgeText({ text: "ON" });
    chrome.action.setBadgeBackgroundColor({ color: "#002269" });
  } else {
    chrome.action.setBadgeText({ text: "" });
  }
}

async function getRunCount() {
  const { runCount } = await chrome.storage.local.get({ runCount: 0 });
  return Number(runCount) || 0;
}

async function bumpRunCount() {
  const next = (await getRunCount()) + 1;
  await chrome.storage.local.set({ runCount: next });
  const settings = await getSettings();
  updateBadge(settings, next);
  return next;
}

async function resetRunCount() {
  await chrome.storage.local.set({ runCount: 0 });
  const settings = await getSettings();
  updateBadge(settings, 0);
  return 0;
}

/** —— Paced comment cadence (~10 comments / 8 hours) —— */
async function getCommentCadence() {
  const { commentCadence } = await chrome.storage.local.get({ commentCadence: null });
  const base = {
    ...COMMENT_CADENCE_DEFAULTS,
    queue: [],
    skipped: [],
    done: [],
    lastBatchAt: null,
    nextBatchAt: null,
    lastBatchResults: [],
    batchRunning: false
  };
  return commentCadence && typeof commentCadence === "object"
    ? { ...base, ...commentCadence }
    : base;
}

async function setCommentCadenceState(patch) {
  const cur = await getCommentCadence();
  const next = { ...cur, ...patch };
  await chrome.storage.local.set({ commentCadence: next });
  return next;
}

function enrichCadenceIdentity(row, runCount) {
  const city = row.city || "Norwalk";
  const state = row.state || "CT";
  const zip = row.zip || "06854";
  const street = row.street || row.address1 || null;
  const geo =
    row.latitude != null && row.longitude != null
      ? { latitude: row.latitude, longitude: row.longitude }
      : coordsFor(city);
  return {
    firstName: row.firstName,
    lastName: row.lastName,
    email: String(row.email || "").toLowerCase(),
    street,
    address1: street,
    city,
    state,
    stateName: "Connecticut",
    zip,
    location: street ? `${street}, ${city}, ${state} ${zip}` : `${city}, ${state} ${zip}`,
    latitude: geo.latitude,
    longitude: geo.longitude,
    phase: row.phase || "cadence",
    addressValidated: row.addressValidated != null ? !!row.addressValidated : true,
    addressValidation: row.addressValidation || "cadence-seed",
    comment: row.comment ? String(row.comment) : null,
    commentEvery: 1,
    commentSlot: true,
    cadence: true,
    runCountHint: runCount
  };
}

async function seedCommentCadence({ onlyIfEmpty = false } = {}) {
  const cur = await getCommentCadence();
  if (onlyIfEmpty && Array.isArray(cur.queue) && cur.queue.length) {
    return { ok: true, skippedSeed: true, cadence: cur };
  }
  const queue = [];
  const skipped = [];
  for (const row of COMMENT_CADENCE_SEED) {
    const enriched = enrichCadenceIdentity(row, await getRunCount());
    if (row.status === "skip_already_signed") {
      skipped.push({ ...enriched, status: row.status, note: row.note || null });
      continue;
    }
    queue.push({ ...enriched, status: "queued" });
    try {
      await markEmailUsed(enriched.email);
    } catch {
      /* ignore */
    }
    if (enriched.comment) {
      try {
        await markCommentUsed(enriched.comment);
      } catch {
        /* ignore */
      }
    }
  }
  const next = await setCommentCadenceState({
    queue,
    skipped,
    enabled: cur.enabled,
    seededAt: Date.now()
  });
  return {
    ok: true,
    queued: queue.length,
    skipped: skipped.length,
    cadence: next
  };
}

async function takeNextCadenceIdentity(runCount) {
  const cur = await getCommentCadence();
  if (cur.queue?.length) {
    const next = cur.queue[0];
    const rest = cur.queue.slice(1);
    await setCommentCadenceState({ queue: rest });
    const id = enrichCadenceIdentity(next, runCount);
    if (!id.comment && cur.forceComment !== false) {
      id.comment = await pickSupportComment();
    }
    // Prefer a real CT street from the corpus when seed lacked one (do not burn emails)
    if (!id.street) {
      try {
        let addr = null;
        let validated = { ok: false };
        for (let i = 0; i < 5; i++) {
          addr = pickAddress(runCount);
          validated = validateAddress(addr);
          if (validated.ok && addr?.street) break;
        }
        if (addr?.street) {
          id.street = String(addr.street).trim();
          id.address1 = id.street;
          id.city = addr.city || id.city;
          id.state = addr.state || id.state;
          id.zip = addr.zip || id.zip;
          id.location = `${id.street}, ${id.city}, ${id.state} ${id.zip}`;
          if (addr.lat != null && addr.lng != null) {
            id.latitude = addr.lat;
            id.longitude = addr.lng;
          } else {
            const g = coordsFor(id.city);
            id.latitude = g.latitude;
            id.longitude = g.longitude;
          }
          id.addressValidated = !!validated.ok;
          id.addressValidation = validated.reason || "cadence-addr";
        }
      } catch {
        /* keep seed city/zip */
      }
    }
    return id;
  }
  // Generate fresh holyrosary identity with forced comment
  const identity = await generateIdentity(runCount);
  if (!identity.comment) {
    identity.comment = await pickSupportComment();
  }
  identity.cadence = true;
  identity.commentEvery = 1;
  identity.commentSlot = true;
  return identity;
}

async function scheduleNextCommentCadence(fromMs = Date.now()) {
  const cur = await getCommentCadence();
  const interval = Number(cur.intervalMs) || COMMENT_CADENCE_DEFAULTS.intervalMs;
  const when = fromMs + interval;
  await setCommentCadenceState({ nextBatchAt: when });
  try {
    await chrome.alarms.clear(COMMENT_CADENCE_ALARM);
    await chrome.alarms.create(COMMENT_CADENCE_ALARM, { when });
  } catch {
    /* ignore */
  }
  return when;
}

async function runCommentCadenceBatch({ limit } = {}) {
  const cur = await getCommentCadence();
  if (cur.batchRunning) {
    return { ok: false, error: "batch already running", cadence: cur };
  }
  const batchSize = Math.max(1, Math.min(Number(limit) || cur.batchSize || 10, 10));
  await setCommentCadenceState({ batchRunning: true, enabled: true });

  // Pause fast auto-run so cadence owns the petition tab
  const settings = await getSettings();
  const priorAutoRun = !!settings.autoRun;
  if (cur.pauseAutoRun !== false && settings.autoRun) {
    await chrome.storage.sync.set({ autoRun: false });
    await syncAutoRun({ ...settings, autoRun: false });
  }

  const results = [];
  let tab = await findNorwalkPetitionTab();
  if (!tab?.id) {
    tab = await chrome.tabs.create({
      url: COMMENT_CADENCE_DEFAULTS.petitionUrl,
      active: true
    });
    await sleep(2500);
  } else {
    await chrome.tabs.update(tab.id, {
      active: true,
      url: COMMENT_CADENCE_DEFAULTS.petitionUrl
    });
    await sleep(1500);
  }

  try {
    for (let i = 0; i < batchSize; i++) {
      try {
        tab = await chrome.tabs.get(tab.id);
      } catch {
        tab = await findNorwalkPetitionTab();
        if (!tab?.id) break;
      }
      const host = hostFromUrl(tab.url || COMMENT_CADENCE_DEFAULTS.petitionUrl);
      const origin = originFromUrl(tab.url || COMMENT_CADENCE_DEFAULTS.petitionUrl);
      const runCountBefore = await getRunCount();
      const identity = await takeNextCadenceIdentity(runCountBefore);

      // Soft wipe between identities so Change.org doesn't glue sessions
      try {
        await wipeOrigin(origin || NORWALK_PETITION_ORIGIN, { tabId: tab.id });
        await chrome.tabs.update(tab.id, { url: COMMENT_CADENCE_DEFAULTS.petitionUrl });
        await waitForTabComplete(tab.id);
        await sleep(800);
      } catch {
        /* continue */
      }

      const fill = await fillSubmitResetTab(
        tab,
        host,
        origin,
        settings.exclude,
        COMMENT_CADENCE_DEFAULTS.petitionUrl,
        { forcedIdentity: identity }
      );
      const entry = {
        at: Date.now(),
        ok: !!fill?.ok,
        email: identity.email,
        name: `${identity.firstName} ${identity.lastName}`,
        comment: identity.comment,
        error: fill?.error || null,
        runCount: fill?.runCount ?? null
      };
      results.push(entry);
      const done = [...((await getCommentCadence()).done || []), entry].slice(-200);
      await setCommentCadenceState({ done, lastBatchResults: results });

      if (i < batchSize - 1) {
        const gap = randBetween(
          Number(cur.gapMsMin) || 45000,
          Number(cur.gapMsMax) || 90000
        );
        await sleep(gap);
      }
    }
  } finally {
    const nextBatchAt = await scheduleNextCommentCadence(Date.now());
    await setCommentCadenceState({
      batchRunning: false,
      lastBatchAt: Date.now(),
      nextBatchAt,
      priorAutoRun
    });
  }

  return {
    ok: true,
    attempted: results.length,
    succeeded: results.filter((r) => r.ok).length,
    results,
    nextBatchAt: (await getCommentCadence()).nextBatchAt,
    priorAutoRun
  };
}

function originFromUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

function hostFromUrl(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname;
  } catch {
    return null;
  }
}

function isExcluded(hostname, exclude) {
  if (!hostname) return true;
  const list = exclude || [];
  return list.some((entry) => {
    const e = String(entry || "").trim().toLowerCase();
    if (!e) return false;
    const h = hostname.toLowerCase();
    return h === e || h.endsWith("." + e);
  });
}

function registrableDomain(hostname) {
  const h = String(hostname || "")
    .toLowerCase()
    .replace(/^\./, "");
  if (!h || h === "localhost") return h;
  const parts = h.split(".").filter(Boolean);
  if (parts.length <= 2) return h;
  // Simple eTLD+1 (good enough for change.org / google.com style hosts)
  const multi = new Set(["co.uk", "com.au", "co.jp", "com.br"]);
  const last2 = parts.slice(-2).join(".");
  if (multi.has(last2) && parts.length >= 3) return parts.slice(-3).join(".");
  return last2;
}

function cookieRemoveUrl(cookie) {
  const domain = String(cookie.domain || "").replace(/^\./, "");
  const scheme = cookie.secure ? "https" : "http";
  const path = cookie.path || "/";
  return `${scheme}://${domain}${path}`;
}

function isRelatedTrackerHost(cookieDomain, siteBase) {
  const d = String(cookieDomain || "")
    .toLowerCase()
    .replace(/^\./, "");
  if (!d) return false;
  if (d === siteBase || d.endsWith("." + siteBase)) return true;
  // HUMAN / PerimeterX only — never sweep cloudflare.com / akamai globally
  const trackers = [
    "perimeterx.net",
    "px-cloud.net",
    "px-cdn.net",
    "pxchk.net",
    "humansecurity.com",
    "humanwebservices.com"
  ];
  return trackers.some((t) => d === t || d.endsWith("." + t));
}

function isPxCookieName(name) {
  return /^_px|_px\d|pxvid|pxcts|__px/i.test(String(name || ""));
}

function cookieBelongsToWipe(cookie, siteBase) {
  const d = String(cookie.domain || "")
    .toLowerCase()
    .replace(/^\./, "");
  if (d === siteBase || d.endsWith("." + siteBase)) return true;
  if (isRelatedTrackerHost(cookie.domain, siteBase)) return true;
  return false;
}

async function countSiteCookies(siteBase) {
  try {
    const all = await chrome.cookies.getAll({});
    let site = 0;
    let px = 0;
    const samples = [];
    for (const c of all) {
      if (!cookieBelongsToWipe(c, siteBase)) continue;
      const d = String(c.domain || "")
        .toLowerCase()
        .replace(/^\./, "");
      const onSite = d === siteBase || d.endsWith("." + siteBase);
      if (onSite) site += 1;
      else px += 1;
      if (samples.length < 8) samples.push(`${c.name}@${c.domain}`);
    }
    return { total: site + px, site, px, samples };
  } catch {
    return { total: -1, site: -1, px: -1, samples: [] };
  }
}

async function removeMatchingCookies(siteBase) {
  let removed = 0;
  const all = await chrome.cookies.getAll({});
  for (const c of all) {
    if (!cookieBelongsToWipe(c, siteBase)) continue;
    const opts = { url: cookieRemoveUrl(c), name: c.name };
    if (c.storeId) opts.storeId = c.storeId;
    if (c.partitionKey) opts.partitionKey = c.partitionKey;
    try {
      const ok = await chrome.cookies.remove(opts);
      if (ok) removed += 1;
    } catch {
      /* ignore */
    }
  }
  return removed;
}

/**
 * Fast wipe for the auto cycle: cookies (+ localStorage via browsingData) only.
 * Skips cache/IDB/serviceWorkers/in-page scripts — those were the slow "not clearing" stall.
 */
async function wipeOriginFast(origin) {
  if (!origin) return { ok: false, error: "No origin" };
  let base = null;
  try {
    base = registrableDomain(new URL(origin).hostname);
  } catch {
    return { ok: false, error: "Bad origin" };
  }
  const origins = [
    ...new Set([
      origin,
      `https://${base}`,
      `http://${base}`,
      `https://www.${base}`,
      `http://www.${base}`
    ])
  ];
  try {
    if (chrome.browsingData?.remove) {
      await chrome.browsingData.remove(
        { origins, since: 0 },
        { cookies: true, localStorage: true }
      );
    }
  } catch {
    /* cookies API below is enough */
  }
  let cookiesRemoved = 0;
  try {
    cookiesRemoved = await removeMatchingCookies(base);
  } catch {
    /* ignore */
  }
  return {
    ok: true,
    origin,
    base,
    cookiesRemoved,
    verified: false,
    fast: true,
    via: "cookies-fast"
  };
}

/**
 * Hard wipe: origin storage + site eTLD+1 cookies + HUMAN/PX cookies.
 * Chrome: browsingData + cookies API. Safari: cookies API + in-page storage clear
 * (browsingData / debugger are not available in Safari Web Extensions).
 */
async function wipeOrigin(origin, { tabId } = {}) {
  if (!origin) return { ok: false, error: "No origin" };

  let host = null;
  let base = null;
  try {
    const u = new URL(origin);
    host = u.hostname;
    base = registrableDomain(host);
  } catch {
    return { ok: false, error: "Bad origin" };
  }

  const before = await countSiteCookies(base);
  const hasBrowsingData =
    typeof chrome !== "undefined" &&
    chrome.browsingData &&
    typeof chrome.browsingData.remove === "function";

  const origins = [
    ...new Set(
      [
        origin,
        `https://${base}`,
        `http://${base}`,
        `https://www.${base}`,
        `http://www.${base}`,
        host !== base ? `https://${host}` : null,
        host !== base ? `http://${host}` : null
      ].filter(Boolean)
    )
  ];

  if (hasBrowsingData) {
    const dataTypes = {
      cacheStorage: true,
      cookies: true,
      fileSystems: true,
      indexedDB: true,
      localStorage: true,
      serviceWorkers: true,
      webSQL: true,
      cache: true
    };
    try {
      await chrome.browsingData.remove({ origins, since: 0 }, dataTypes);
    } catch {
      try {
        const { cache, ...rest } = dataTypes;
        await chrome.browsingData.remove({ origins, since: 0 }, rest);
      } catch (err) {
        // Fall through to cookies-only path (Safari / restricted browsers)
        console.warn("browsingData.remove failed, using cookies path", err);
      }
    }
  }

  let cookiesRemoved = 0;
  try {
    cookiesRemoved += await removeMatchingCookies(base);
  } catch {
    /* ignore */
  }

  // In-page storage clear — critical on Safari where browsingData is missing
  if (tabId != null) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: async () => {
          try {
            localStorage.clear();
          } catch {
            /* ignore */
          }
          try {
            sessionStorage.clear();
          } catch {
            /* ignore */
          }
          try {
            document.cookie.split(";").forEach((c) => {
              const name = c.split("=")[0]?.trim();
              if (!name) return;
              document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
              document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=${location.hostname}`;
              const parts = location.hostname.split(".");
              if (parts.length >= 2) {
                const root = parts.slice(-2).join(".");
                document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;domain=.${root}`;
              }
            });
          } catch {
            /* ignore */
          }
          try {
            if (indexedDB?.databases) {
              const dbs = await indexedDB.databases();
              await Promise.all(
                (dbs || []).map(
                  (db) =>
                    new Promise((resolve) => {
                      if (!db?.name) return resolve();
                      const req = indexedDB.deleteDatabase(db.name);
                      req.onsuccess = req.onerror = req.onblocked = () => resolve();
                    })
                )
              );
            }
          } catch {
            /* ignore */
          }
          try {
            if (window.caches?.keys) {
              const keys = await caches.keys();
              await Promise.all(keys.map((k) => caches.delete(k)));
            }
          } catch {
            /* ignore */
          }
        }
      });
    } catch {
      /* tab may be mid-navigation */
    }
  }

  try {
    cookiesRemoved += await removeMatchingCookies(base);
  } catch {
    /* ignore */
  }
  const after = await countSiteCookies(base);
  const verified = after.total === 0;
  const dropped = before.total >= 0 && after.total >= 0 ? before.total - after.total : cookiesRemoved;

  return {
    ok: verified || dropped > 0 || cookiesRemoved > 0,
    origin,
    base,
    originsCleared: origins.length,
    cookiesRemoved,
    before,
    after,
    dropped,
    hard: true,
    verified,
    via: hasBrowsingData ? "browsingData+cookies" : "cookies+script (Safari)",
    error: verified
      ? null
      : after.total > 0
        ? `Hard wipe ran; ${after.total} cookie(s) still present (${(after.samples || []).slice(0, 4).join(", ")})`
        : null
  };
}

async function getSettings() {
  const cur = await chrome.storage.sync.get(DEFAULTS);
  return {
    autoWipe: !!cur.autoWipe,
    autoRun: !!cur.autoRun,
    keepAwake: cur.keepAwake !== false,
    restartOnStop: cur.restartOnStop !== false,
    autoRunTabId: cur.autoRunTabId ?? null,
    formUrl: cur.formUrl || null,
    exclude: Array.isArray(cur.exclude) ? cur.exclude : DEFAULTS.exclude
  };
}

/** Prefer a clean form URL (Google Forms viewform; Change.org petition home). */
function normalizeFormUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (/google\.[^/]+$/i.test(u.hostname) || u.hostname.includes("google.com")) {
      if (/\/forms\//i.test(u.pathname)) {
        u.pathname = u.pathname
          .replace(/\/formResponse\/?$/i, "/viewform")
          .replace(/\/closedform\/?$/i, "/viewform");
        if (!/\/viewform/i.test(u.pathname) && /\/forms\/d\/e\/[^/]+/i.test(u.pathname)) {
          u.pathname = u.pathname.replace(/\/?$/, "") + "/viewform";
        }
        u.hash = "";
      }
    }
    // Change.org: keep /p/<slug> petition home; drop thank/share/auth junk
    if (/(^|\.)change\.org$/i.test(u.hostname)) {
      const m = u.pathname.match(/^(\/p\/[^/]+)/i);
      if (m) {
        u.pathname = m[1];
      }
      // Strip tracking / post-sign noise; keep recruiter only if already present in saved form
      [...u.searchParams.keys()].forEach((k) => {
        if (/thank|signed|share|donate|comment|auth|login|next/i.test(k)) {
          u.searchParams.delete(k);
        }
      });
      u.hash = "";
    }
    // iPetitions: keep /p/<slug> or /petition/<slug>; drop /sign and share UTMs
    if (/(^|\.)ipetitions\.com$/i.test(u.hostname)) {
      const m = u.pathname.match(/^(\/(?:p|petition)\/[^/]+)/i);
      if (m) {
        u.pathname = m[1].replace(/\/?$/, "/");
      }
      [...u.searchParams.keys()].forEach((k) => {
        if (/utm_|share_|thank|signed|auth|login|next|fbclid|gclid/i.test(k)) {
          u.searchParams.delete(k);
        }
      });
      u.hash = "";
    }
    // ipt.io short links: keep path code only
    if (/(^|\.)ipt\.io$/i.test(u.hostname)) {
      u.search = "";
      u.hash = "";
      if (!u.pathname.endsWith("/")) u.pathname += "/";
    }
    return u.toString();
  } catch {
    return null;
  }
}

function isThankYouUrl(url) {
  if (!url) return false;
  return /formResponse|thank|confirmation|submitted|\/signed|already.?signed|share[_-]?petition|take.?the.?next.?step/i.test(
    url
  );
}

/** Change.org post-sign screens (share / donate / comment) even when URL barely changes. */
async function pageLooksPostSign(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const t = `${document.title || ""}\n${(document.body?.innerText || "").slice(0, 3500)}`;
        return (
          /thank you for (signing|your signature)/i.test(t) ||
          /you('ve| have) signed/i.test(t) ||
          /already signed/i.test(t) ||
          /share this petition/i.test(t) ||
          /take the next step/i.test(t) ||
          /leave a comment/i.test(t) ||
          /i can'?t do anything now/i.test(t) ||
          /help promote this petition/i.test(t)
        );
      }
    });
    return !!results?.[0]?.result;
  } catch {
    return false;
  }
}

/**
 * Tap a share control without posting to social.
 * Prefer Copy link / "I'll share instead" / generic Share — never Facebook/Twitter/WhatsApp send.
 */
async function nudgeShareWithoutPosting(tabId) {
  const beforeTabs = new Set((await chrome.tabs.query({})).map((t) => t.id).filter(Boolean));
  try {
    const nav = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      func: () => {
        const label = (el) =>
          `${el.textContent || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""} ${el.getAttribute("data-testid") || ""}`
            .replace(/\s+/g, " ")
            .trim();
        const nodes = [...document.querySelectorAll("a[href], button, [role='button'], [data-testid]")];
        // 1) Copy link — counts as share, no social login
        for (const el of nodes) {
          const text = label(el);
          if (!text || text.length > 80) continue;
          if (/copy\s*(link|url)|copy\s+to\s+clipboard|^copy$/i.test(text)) {
            try {
              el.click();
              return { ok: true, kind: "copy-link", text: text.slice(0, 60) };
            } catch {
              /* try next */
            }
          }
        }
        // 2) "I'll share instead" / Share this petition / Share (not channel-specific)
        for (const el of nodes) {
          const text = label(el);
          if (!text || text.length > 90) continue;
          if (/facebook|twitter|x\.com|whatsapp|messenger|reddit|linkedin|mailto|email|sms|text message|chip in|donate/i.test(text)) {
            continue;
          }
          if (
            /i[’']?ll share instead|share instead|share this petition|^share$|share now|help (us )?share/i.test(
              text
            )
          ) {
            try {
              el.click();
              return { ok: true, kind: "share-ui", text: text.slice(0, 60) };
            } catch {
              /* try next */
            }
          }
        }
        return { ok: false };
      }
    });
    const hit = (nav || []).map((r) => r?.result).find((r) => r?.ok);
    if (hit?.ok) {
      await sleep(500);
      // Close any social tabs the click spawned — we don't actually share there
      try {
        const after = await chrome.tabs.query({});
        for (const t of after) {
          if (!t?.id || beforeTabs.has(t.id)) continue;
          if (/facebook\.com|twitter\.com|x\.com|whatsapp\.|linkedin\.|reddit\.|mailto:/i.test(String(t.url || ""))) {
            try {
              await chrome.tabs.remove(t.id);
            } catch {
              /* ignore */
            }
          }
        }
      } catch {
        /* ignore */
      }
      // If a share sheet / copy toast appeared, soft-dismiss
      try {
        await cdpClickButtonByLabel(tabId, "^close$|^done$|^ok$|dismiss|not now");
      } catch {
        /* ignore */
      }
      return hit;
    }
  } catch {
    /* ignore */
  }
  return { ok: false };
}

/** Dismiss Change.org share/donate/comment gates so wipe can proceed. */
/**
 * Change.org post-sign funnel: chip-in → amplify/video → share.
 * Must await + multi-pass — fire-and-forget before wipe leaves the cycle stuck.
 */
async function dismissPostSignModals(tabId, rounds = 4) {
  const skipLabels = [
    "sorry[,\\u2019']?\\s*i can[\\u2019']?t do anything right now",
    "i can[\\u2019']?t do anything right now",
    "no[,\\u2019']?\\s*i[\\u2019']?ll share instead",
    "i can[\\u2019']?t do anything",
    "skip for now",
    "^skip$",
    "not now",
    "no thanks",
    "maybe later",
    "continue without",
    "^close$",
    "^dismiss$"
    // NOTE: do not match bare "Continue" — on chip-in that advances donate, not skip
  ];
  const clicked = [];
  for (let round = 0; round < rounds; round++) {
    let advanced = false;

    // Prefer navigating the skip <a href> — CDP text clicks often miss these links
    try {
      const nav = await chrome.scripting.executeScript({
        target: { tabId, allFrames: false },
        func: () => {
          const want =
            /sorry[,’']?\s*i can[’']?t do anything|i can[’']?t do anything right now|share instead|skip for now|^skip$|not now|no thanks|maybe later|continue without|no[, ]?i[’']?ll pass|i[’']?ll pass|^close$|^dismiss$/i;
          const nodes = [...document.querySelectorAll("a[href], button, [role='button'], [data-testid]")];
          for (const el of nodes) {
            const text = `${el.textContent || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("data-testid") || ""}`
              .replace(/\s+/g, " ")
              .trim();
            if (!text || text.length > 120) continue;
            if (!want.test(text)) continue;
            if (/sign in|log in|create account|facebook|google|apple|yes,? i[’']?ll chip|chip in \$\d|add your voice/i.test(text)) {
              continue;
            }
            const href = el.getAttribute("href") || el.href || "";
            if (href && /^https?:/i.test(href)) {
              return { ok: true, text: text.slice(0, 60), href };
            }
            try {
              el.click();
              return { ok: true, text: text.slice(0, 60), href: null };
            } catch {
              /* ignore */
            }
          }
          // Fallback: any /psf/ exit link that is not chip-in/donate
          for (const a of document.querySelectorAll("a[href]")) {
            const href = a.getAttribute("href") || "";
            const text = (a.textContent || "").replace(/\s+/g, " ").trim();
            if (/chip|donate|membership|share on|facebook|twitter|whatsapp/i.test(text + href)) continue;
            if (/signatures\/confirm|\/p\/[^/]+\/?(?:\?|$)/i.test(href) || /skip|can.?t do|not now/i.test(text)) {
              if (/^https?:/i.test(href) || href.startsWith("/")) {
                return { ok: true, text: (text || "psf-exit").slice(0, 60), href: a.href || href };
              }
            }
          }
          return { ok: false };
        }
      });
      const hit = (nav || []).map((r) => r?.result).find((r) => r?.ok);
      if (hit?.href) {
        await chrome.tabs.update(tabId, { url: hit.href });
        clicked.push(hit.text || "skip-href");
        advanced = true;
        await sleep(900);
      } else if (hit?.ok) {
        clicked.push(hit.text || "skip-click");
        advanced = true;
        await sleep(700);
      }
    } catch {
      /* ignore */
    }

    if (!advanced) {
      for (const re of skipLabels) {
        try {
          const hit = await cdpClickButtonByLabel(tabId, re);
          if (hit?.ok) {
            clicked.push(hit.text || re);
            advanced = true;
            await sleep(700);
            break;
          }
        } catch {
          /* try next label */
        }
      }
    }
    if (!advanced) break;
    // Leave PSF funnel ASAP
    try {
      const t = await chrome.tabs.get(tabId);
      if (!/\/psf\/|\/promote/i.test(String(t?.url || ""))) break;
    } catch {
      break;
    }
  }
  return { ok: clicked.length > 0, clicked };
}

/**
 * After wipe: land on petition/form home fast.
 * One navigation + short wait (no double reload unless needed).
 */
async function navigateHomeClean(tabId, homeUrl) {
  if (!homeUrl) throw new Error("No home URL to return to");
  const u = new URL(homeUrl);
  u.searchParams.set("_fs", String(Date.now()));
  await chrome.tabs.update(tabId, { url: u.toString() });
  try {
    await waitForTabComplete(tabId, 8000);
  } catch {
    /* continue — page may already be usable */
  }
  await sleep(150);
  return { ok: true, homeUrl };
}

function isNoTabError(err) {
  return /no tab with id/i.test(String(err?.message || err || ""));
}

async function tabAlive(tabId) {
  if (tabId == null) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    return !!(tab && tab.id != null);
  } catch {
    return false;
  }
}

/**
 * Prefer re-pinning the Norwalk petition over quitting Chrome.
 * Full browser restart only if we cannot recover a live petition tab.
 */
async function recoverAutoRunAfterMissingTab(reason) {
  await chrome.storage.session.set({
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastRunError: `${reason} — re-pinning petition (no Chrome restart yet)`
  });
  let recovered = await ensurePetitionAutoRun();
  if (recovered?.ok) return { ok: true, via: "ensure", recovered };

  // Open a fresh petition tab, then pin auto-run onto it.
  try {
    const tab = await chrome.tabs.create({ url: NORWALK_PETITION_HOME, active: true });
    await sleep(800);
    recovered = await ensurePetitionAutoRun();
    if (recovered?.ok) return { ok: true, via: "create+ensure", tabId: tab?.id, recovered };
  } catch {
    /* fall through */
  }

  await chrome.storage.session.set({
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastRunError: `${reason} — petition recover failed; requesting Chrome restart`
  });
  await requestBrowserRestart(reason);
  return { ok: false, via: "restart", reason };
}

/** Drop pinned auto-run tab if it was closed so we stop hammering a dead id. */
async function clearStaleAutoRunTab(deadTabId) {
  try {
    const settings = await getSettings();
    if (settings.autoRunTabId == null) return;
    if (deadTabId != null && settings.autoRunTabId !== deadTabId) return;
    const alive = await tabAlive(settings.autoRunTabId);
    if (alive) return;
    const wasRunning = !!settings.autoRun;
    const deadId = settings.autoRunTabId;
    await chrome.storage.sync.set({ autoRunTabId: null, autoRun: false });
    await syncAutoRun({ ...settings, autoRun: false, autoRunTabId: null });
    if (wasRunning) {
      await recoverAutoRunAfterMissingTab(`tab-closed-${deadId}`);
    }
  } catch {
    /* ignore */
  }
}

async function findPetitionTab() {
  const settings = await getSettings();
  if (settings.autoRunTabId != null) {
    try {
      const tab = await chrome.tabs.get(settings.autoRunTabId);
      if (tab?.url && originFromUrl(tab.url)) {
        return {
          tab,
          origin: originFromUrl(tab.url),
          host: hostFromUrl(tab.url)
        };
      }
    } catch {
      /* fall through */
    }
  }
  if (settings.formUrl) {
    const want = normalizeFormUrl(settings.formUrl);
    const tabs = await chrome.tabs.query({});
    const hit = tabs.find((t) => t.url && normalizeFormUrl(t.url) === want);
    if (hit) {
      return { tab: hit, origin: originFromUrl(hit.url), host: hostFromUrl(hit.url) };
    }
  }
  const petitions = await chrome.tabs.query({ url: NORWALK_PETITION_TAB_URLS });
  const live = petitions.find(
    (t) =>
      t.url &&
      NORWALK_PETITION_URL_RE.test(t.url) &&
      !/\/psf\/|\/promote|\/actions|\/dashboard|\/sign\/?$/i.test(t.url)
  );
  if (live) {
    return { tab: live, origin: originFromUrl(live.url), host: hostFromUrl(live.url) };
  }
  return { tab: null, origin: null, host: null };
}

async function getActiveHttpTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const origin = tab?.url ? originFromUrl(tab.url) : null;
  const host = tab?.url ? hostFromUrl(tab.url) : null;
  if (origin && /^https?:/i.test(tab.url || "")) {
    return { tab, origin, host };
  }
  // Popup / extensions page active — fall back to saved petition tab
  return findPetitionTab();
}

async function getTargetTab(preferredTabId) {
  if (preferredTabId != null) {
    try {
      const tab = await chrome.tabs.get(preferredTabId);
      if (tab?.url && originFromUrl(tab.url)) {
        return {
          tab,
          origin: originFromUrl(tab.url),
          host: hostFromUrl(tab.url)
        };
      }
    } catch (err) {
      if (isNoTabError(err)) {
        await clearStaleAutoRunTab(preferredTabId);
      }
    }
  }
  return getActiveHttpTab();
}

async function injectFill(tabId) {
  if (!(await tabAlive(tabId))) {
    throw new Error(`No tab with id: ${tabId}`);
  }
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["bot-clear.js", "fill.js"]
  });
}

async function injectBotClear(tabId) {
  if (!(await tabAlive(tabId))) {
    throw new Error(`No tab with id: ${tabId}`);
  }
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    files: ["bot-clear.js"]
  });
}

async function getBotClearMemory(host) {
  const { botClearMemory } = await chrome.storage.local.get({ botClearMemory: {} });
  const map = botClearMemory && typeof botClearMemory === "object" ? botClearMemory : {};
  const key = String(host || "").toLowerCase();
  return Array.isArray(map[key]) ? map[key] : [];
}

async function rememberBotClear(host, strategy) {
  if (!host || !strategy?.selector) return;
  const key = String(host).toLowerCase();
  const { botClearMemory } = await chrome.storage.local.get({ botClearMemory: {} });
  const map = botClearMemory && typeof botClearMemory === "object" ? { ...botClearMemory } : {};
  const list = Array.isArray(map[key]) ? [...map[key]] : [];
  const idx = list.findIndex(
    (t) => t.kind === strategy.kind && t.selector === strategy.selector
  );
  const next = {
    kind: strategy.kind,
    selector: strategy.selector,
    holdMs: strategy.holdMs || 32000,
    label: strategy.label || "",
    hits: (idx >= 0 ? Number(list[idx].hits) || 0 : 0) + 1,
    lastOk: Date.now()
  };
  if (idx >= 0) list.splice(idx, 1);
  list.unshift(next);
  map[key] = list.slice(0, 12);
  await chrome.storage.local.set({ botClearMemory: map });
  return next;
}

/**
 * Show a red aim ring at viewport coords so we can see if the click is on the Hold button.
 */
async function showHoldAim(tabId, x, y) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: (cx, cy) => {
        document.getElementById("__fs_hold_aim")?.remove();
        const d = document.createElement("div");
        d.id = "__fs_hold_aim";
        d.style.cssText = [
          "position:fixed",
          `left:${Math.round(cx) - 14}px`,
          `top:${Math.round(cy) - 14}px`,
          "width:28px",
          "height:28px",
          "border:3px solid #ff0033",
          "border-radius:50%",
          "background:rgba(255,0,51,0.25)",
          "z-index:2147483647",
          "pointer-events:none",
          "box-shadow:0 0 0 2px #fff"
        ].join(";");
        (document.documentElement || document.body).appendChild(d);
        setTimeout(() => d.remove(), 8000);
      },
      args: [x, y]
    });
  } catch {
    /* ignore */
  }
}

/** Re-read #px-captcha / Hold coords immediately before pressing (layout shifts). */
async function remasureHoldPoint(tabId, preferredHold) {
  try {
    await injectBotClear(tabId);
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (ms) => {
        const fn = window.__freshSessionLocateHold;
        return typeof fn === "function" ? fn(ms) : { found: false };
      },
      args: [preferredHold]
    });
    return results?.[0]?.result || null;
  } catch {
    return null;
  }
}

/**
 * Trusted press-and-hold via Chrome debugger (isTrusted mouse + touch).
 * CDP coords must be main-frame viewport CSS pixels.
 */
async function trustedPressAndHold(tabId, x, y, holdMs) {
  const hasDebugger =
    typeof chrome !== "undefined" &&
    chrome.debugger &&
    typeof chrome.debugger.attach === "function";
  if (!hasDebugger) {
    // Safari Web Extensions: no CDP debugger — fall back to in-page synthetic hold
    try {
      await injectBotClear(tabId);
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: async (ms, cx, cy) => {
          const fn = window.__freshSessionClearBot;
          if (typeof fn === "function") {
            return fn({ memory: [], holdMs: ms });
          }
          // Last resort: elementFromPoint + pointer events
          const el = document.elementFromPoint(cx, cy);
          if (!el) return { ok: false, error: "no element at point" };
          const end = Date.now() + Math.max(30000, Number(ms) || 90000);
          el.dispatchEvent(
            new PointerEvent("pointerdown", {
              bubbles: true,
              cancelable: true,
              clientX: cx,
              clientY: cy,
              pointerId: 1,
              pointerType: "mouse",
              buttons: 1
            })
          );
          while (Date.now() < end) {
            el.dispatchEvent(
              new PointerEvent("pointermove", {
                bubbles: true,
                cancelable: true,
                clientX: cx + (Math.random() - 0.5),
                clientY: cy + (Math.random() - 0.5),
                pointerId: 1,
                pointerType: "mouse",
                buttons: 1
              })
            );
            await new Promise((r) => setTimeout(r, 80));
          }
          el.dispatchEvent(
            new PointerEvent("pointerup", {
              bubbles: true,
              cancelable: true,
              clientX: cx,
              clientY: cy,
              pointerId: 1,
              pointerType: "mouse",
              buttons: 0
            })
          );
          return { ok: true, method: "synthetic-safari" };
        },
        args: [holdMs || 90000, Math.round(x), Math.round(y)]
      });
      const best = (results || []).map((r) => r?.result).find((r) => r?.ok);
      return {
        ok: !!best?.ok,
        holdMs: Number(holdMs) || 90000,
        method: "safari-synthetic",
        error: best?.ok ? null : "Safari has no debugger; synthetic hold attempted"
      };
    } catch (err) {
      return {
        ok: false,
        error: String(err?.message || err),
        method: "safari-synthetic"
      };
    }
  }

  const target = { tabId };
  // Honor short holdMs (wipe-first path). Only use the old 45s HUMAN floor for long clears.
  const requestedHold = Number(holdMs);
  const maxMs =
    Number.isFinite(requestedHold) && requestedHold > 0 && requestedHold < 30000
      ? Math.max(4000, requestedHold)
      : Math.max(45000, requestedHold || 90000);
  const minHoldBeforeClearCheck =
    maxMs < 30000
      ? Math.min(maxMs, Math.max(2500, Math.floor(maxMs * 0.55)))
      : Math.min(42000, Math.max(35000, Math.floor(maxMs * 0.45)));
  let attachedHere = false;

  const mouse = (params) =>
    chrome.debugger.sendCommand(target, "Input.dispatchMouseEvent", {
      pointerType: "mouse",
      modifiers: 0,
      ...params
    });

  const touch = (type, tx, ty) =>
    chrome.debugger.sendCommand(target, "Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd" || type === "touchCancel"
          ? []
          : [
              {
                x: Math.round(tx),
                y: Math.round(ty),
                id: 0,
                force: 0.55,
                radiusX: 3.5,
                radiusY: 3.5
              }
            ]
    });

  try {
    try {
      await chrome.debugger.attach(target, "1.3");
      attachedHere = true;
    } catch (err) {
      const msg = String(err?.message || err);
      if (!/already attached/i.test(msg)) throw err;
    }

    try {
      const tab = await chrome.tabs.get(tabId);
      await chrome.tabs.update(tabId, { active: true });
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
    } catch {
      /* ignore */
    }

    // Fresh measure — page may have scrolled since locate
    const fresh = await remasureHoldPoint(tabId, maxMs);
    let cx = Math.round(Number(fresh?.found ? fresh.x : x));
    let cy = Math.round(Number(fresh?.found ? fresh.y : y));
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx < 0 || cy < 0) {
      return { ok: false, error: `bad coords (${x},${y})`, method: "debugger" };
    }

    await showHoldAim(tabId, cx, cy);
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: false,
      lastRunError: `Aiming Hold @ (${cx},${cy}) via ${fresh?.via || "coords"} — press+touch…`
    });
    await sleep(200);

    // Approach with mouse (hover path)
    await mouse({ type: "mouseMoved", x: cx - 40, y: cy - 30, button: "none", buttons: 0 });
    await sleep(70);
    await mouse({ type: "mouseMoved", x: cx - 12, y: cy - 8, button: "none", buttons: 0 });
    await sleep(60);
    await mouse({ type: "mouseMoved", x: cx, y: cy, button: "none", buttons: 0 });
    await sleep(100);

    // Press: mouse + touch together (HUMAN often keys off touch/pointer)
    let touchOk = true;
    try {
      await touch("touchStart", cx, cy);
    } catch {
      touchOk = false;
    }
    await mouse({
      type: "mousePressed",
      x: cx,
      y: cy,
      button: "left",
      buttons: 1,
      clickCount: 1
    });

    const started = Date.now();
    const end = started + maxMs;
    let lastPoll = 0;
    let clearedEarly = false;

    while (Date.now() < end) {
      const jx = cx + (Math.random() - 0.5) * 1.2;
      const jy = cy + (Math.random() - 0.5) * 1.2;
      await mouse({
        type: "mouseMoved",
        x: Math.round(jx),
        y: Math.round(jy),
        button: "left",
        buttons: 1
      });
      if (touchOk) {
        try {
          await touch("touchMove", jx, jy);
        } catch {
          touchOk = false;
        }
      }
      await sleep(80);

      const heldMs = Date.now() - started;
      if (heldMs - lastPoll < 2000) continue;
      lastPoll = heldMs;

      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: false,
        lastRunError: `Holding @ (${cx},${cy})… ${Math.round(heldMs / 1000)}s${touchOk ? " +touch" : ""}`
      });

      if (heldMs < minHoldBeforeClearCheck) continue;

      let health;
      try {
        health = await inspectPageHealth(tabId);
      } catch {
        continue;
      }

      // Mid-hold the label often becomes a blank progress pill — that is NOT clear.
      // Only release early when the challenge widget is truly gone (double-check).
      if (!health.holdBtn && health.ok && health.reason !== "challenge") {
        await sleep(1200);
        let confirm;
        try {
          confirm = await inspectPageHealth(tabId);
        } catch {
          continue;
        }
        if (!confirm.holdBtn && confirm.ok && confirm.reason !== "challenge") {
          clearedEarly = true;
          await sleep(500);
          break;
        }
      }
    }

    await mouse({
      type: "mouseReleased",
      x: cx,
      y: cy,
      button: "left",
      buttons: 0,
      clickCount: 1
    });
    if (touchOk) {
      try {
        await touch("touchEnd", cx, cy);
      } catch {
        /* ignore */
      }
    }

    return {
      ok: true,
      holdMs: Date.now() - started,
      clearedEarly,
      x: cx,
      y: cy,
      touch: touchOk,
      via: fresh?.via || null,
      method: "debugger-mouse-touch"
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), method: "debugger" };
  } finally {
    if (attachedHere) {
      try {
        await chrome.debugger.detach(target);
      } catch {
        /* ignore */
      }
    }
  }
}

/**
 * Locate Hold using main-frame viewport coords only (safe for CDP).
 * Subframe-local coords are discarded — parent iframe rect is used instead.
 */
async function locateHoldForCdp(tabId, preferredHold) {
  await injectBotClear(tabId);

  // 1) Main frame locate (buttons + captcha iframes with correct viewport coords)
  let mainLocate = null;
  try {
    const mainResults = await chrome.scripting.executeScript({
      target: { tabId },
      func: (ms) => {
        const fn = window.__freshSessionLocateHold;
        if (typeof fn !== "function") return { found: false, error: "locate missing" };
        return fn(ms);
      },
      args: [preferredHold]
    });
    mainLocate = mainResults?.[0]?.result || null;
  } catch (err) {
    mainLocate = { found: false, error: String(err?.message || err) };
  }

  if (mainLocate?.found && mainLocate.x != null && !mainLocate.crossOriginFrame) {
    return mainLocate;
  }

  // 2) Subframes: is Hold present inside an iframe? Then click the parent iframe box.
  let subframeNeedsIframeClick = false;
  try {
    const frameResults = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (ms) => {
        let inFrame = false;
        try {
          inFrame = window !== window.top;
        } catch {
          inFrame = true;
        }
        if (!inFrame) return { inFrame: false, found: false };
        const fn = window.__freshSessionLocateHold;
        const hit = typeof fn === "function" ? fn(ms) : null;
        const targets =
          typeof window.__freshSessionFindHoldTargets === "function"
            ? window.__freshSessionFindHoldTargets()
            : [];
        const text = (document.body?.innerText || "").slice(0, 2000);
        const hasText = /press\s*(&|and)?\s*hold|hold to verify|keep holding/i.test(text);
        return {
          inFrame: true,
          found: !!(hit?.found || targets?.length || hasText),
          label: hit?.label || targets?.[0]?.label || null,
          // Do NOT return x/y — they are iframe-local and wrong for CDP
          reason: hit?.reason || null
        };
      },
      args: [preferredHold]
    });
    subframeNeedsIframeClick = (frameResults || []).some((r) => r?.result?.found);
  } catch {
    /* ignore */
  }

  if (subframeNeedsIframeClick || mainLocate?.reason === "cross-origin-frame") {
    try {
      const iframeResults = await chrome.scripting.executeScript({
        target: { tabId },
        func: (ms) => {
          const fn = window.__freshSessionLocateHold;
          // Force path: locateHold already prefers buttons; call iframe helper via full locate
          // by temporarily having no buttons — use vendor/iframe branch from locate
          if (typeof fn !== "function") return { found: false };
          const r = fn(ms);
          if (r?.found && (r.via === "iframe" || r.via === "vendor-root" || r.label === "captcha-iframe")) {
            return r;
          }
          // Explicit iframe scan
          const iframes = [...document.querySelectorAll("iframe")];
          let best = null;
          for (const f of iframes) {
            const rect = f.getBoundingClientRect();
            if (rect.width < 50 || rect.height < 40) continue;
            const meta = `${f.src || ""} ${f.title || ""} ${f.id || ""} ${f.className || ""}`;
            let score = /captcha|px-|human|hold|challenge/i.test(meta) ? 100 : 40;
            if (rect.width * rect.height > (best?.area || 0)) {
              const cx = rect.left + rect.width / 2;
              best = {
                found: true,
                ok: true,
                x: Math.round(cx),
                y: Math.round(rect.top + rect.height * 0.58),
                width: rect.width,
                height: rect.height,
                area: rect.width * rect.height,
                score,
                label: "captcha-iframe",
                via: "iframe-forced",
                holdMs: ms,
                kind: "hold",
                points: [
                  { x: Math.round(cx), y: Math.round(rect.top + rect.height * 0.45) },
                  { x: Math.round(cx), y: Math.round(rect.top + rect.height * 0.58) },
                  { x: Math.round(cx), y: Math.round(rect.top + rect.height * 0.72) }
                ]
              };
            }
          }
          return best || { found: false, reason: "no-iframe" };
        },
        args: [preferredHold]
      });
      const iframeLocate = iframeResults?.[0]?.result;
      if (iframeLocate?.found) return iframeLocate;
    } catch {
      /* ignore */
    }
  }

  return mainLocate?.found ? mainLocate : { found: false, reason: mainLocate?.reason || "no-hold-button" };
}

/**
 * Try to clear hold-to-verify / checkbox / verify buttons.
 * Prefers trusted CDP press-and-hold for "Press & Hold" challenges.
 */
async function clearBotOnTab(tabId, host, { holdMs, skipTrustedHold = false } = {}) {
  if (!(await tabAlive(tabId))) {
    return { ok: false, error: `No tab with id: ${tabId}`, cleared: false };
  }
  await injectBotClear(tabId);
  const memory = await getBotClearMemory(host);
  const preferredHold = holdMs || 90000;
  // Prevention: CDP Input.dispatch* is itself a hold trigger — never use on hot path.
  if (
    !USE_CDP_HOLD ||
    skipTrustedHold ||
    (Number.isFinite(Number(holdMs)) && Number(holdMs) > 0 && Number(holdMs) < 30000)
  ) {
    const health = await inspectPageHealth(tabId);
    if (health.holdBtn || isHoldChallengeHealth(health)) {
      await noteHoldSeen("clearBot-skip-cdp", { holdBtn: !!health.holdBtn });
    }
    return {
      ok: false,
      cleared: false,
      skippedTrustedHold: true,
      stillChallenged: !!(health.holdBtn || health.reason === "challenge"),
      health,
      via: "skip-trusted-hold"
    };
  }

  const locate = await locateHoldForCdp(tabId, preferredHold);

  let trusted = null;
  if (locate?.found && locate.x != null && locate.y != null) {
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: false,
      lastRunError: `Found "${locate.label || "Hold"}" via ${locate.via || "dom"} @ (${Math.round(locate.x)},${Math.round(locate.y)}) — pressing…`
    });

    const points = Array.isArray(locate.points) && locate.points.length
      ? locate.points
      : [
          { x: locate.x, y: locate.y },
          { x: locate.x, y: locate.y + Math.min(36, (locate.height || 80) * 0.12) },
          { x: locate.x, y: locate.y - Math.min(24, (locate.height || 80) * 0.08) }
        ];

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      trusted = await trustedPressAndHold(
        tabId,
        pt.x,
        pt.y,
        i === 0 ? preferredHold : Math.min(50000, preferredHold)
      );

      if (!trusted?.ok) {
        await chrome.storage.session.set({
          lastRunAt: Date.now(),
          lastRunOk: false,
          lastRunError: `Hold press failed: ${trusted?.error || "unknown"} @ (${pt.x},${pt.y})`
        });
        continue;
      }

      await sleep(1200);
      const afterTrusted = await inspectPageHealth(tabId);
      if (trusted.ok && !afterTrusted.holdBtn && (afterTrusted.ok || trusted.clearedEarly)) {
        const strategy = {
          kind: "hold",
          selector: locate.selector,
          holdMs: trusted.holdMs || preferredHold,
          label: locate.label || "Press & Hold"
        };
        await rememberBotClear(host, strategy);
        botHoldStrikes = Math.max(0, botHoldStrikes - 1);
        await sleep(1500);
        return {
          ok: true,
          cleared: true,
          via: "trusted-hold",
          strategy,
          stillChallenged: !!afterTrusted.holdBtn,
          health: afterTrusted,
          waitMs: 1500,
          trusted,
          locate
        };
      }
      if (!afterTrusted.holdBtn && afterTrusted.ok) break;
    }
  } else {
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: false,
      lastRunError: `No Hold button coords found (${locate?.reason || "none"}) — cannot press`
    });
  }

  // 3) Fallback: in-page synthetic clear (checkboxes / verify / JS hold)
  let best = null;
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: async (mem, ms) => {
      const fn = window.__freshSessionClearBot;
      if (typeof fn !== "function") return { ok: false, error: "clearBot missing" };
      return fn({ memory: mem, holdMs: ms });
    },
    args: [memory, locate?.found ? 8000 : Math.min(preferredHold, 35000)]
  });

  for (const row of results || []) {
    const r = row?.result;
    if (!r) continue;
    if (r.ok && (r.cleared || r.strategy)) {
      best = r;
      if (r.cleared) break;
    }
    if (!best) best = r;
  }

  // If synthetic left us challenged, retry trusted with CDP-safe coords only
  if (!best?.cleared) {
    const cdpLocate = locate?.found ? locate : await locateHoldForCdp(tabId, preferredHold);
    if (cdpLocate?.found && cdpLocate.x != null && cdpLocate.y != null && !cdpLocate.crossOriginFrame) {
      trusted = await trustedPressAndHold(
        tabId,
        cdpLocate.x,
        cdpLocate.y,
        cdpLocate.holdMs || preferredHold
      );
      await sleep(2000);
      const health2 = await inspectPageHealth(tabId);
      if (trusted.ok && (health2.ok || !health2.holdBtn)) {
        const strategy = {
          kind: "hold",
          selector: cdpLocate.selector,
          holdMs: trusted.holdMs || preferredHold,
          label: cdpLocate.label || "Press & Hold"
        };
        await rememberBotClear(host, strategy);
        botHoldStrikes = Math.max(0, botHoldStrikes - 1);
        return {
          ok: true,
          cleared: true,
          via: "trusted-hold-retry",
          strategy,
          stillChallenged: false,
          health: health2,
          waitMs: 2000,
          trusted,
          locate: cdpLocate
        };
      }
    }
  }

  if (best?.strategy && best.cleared) {
    await rememberBotClear(host, best.strategy);
  }

  const waitMs = best?.cleared
    ? randBetween(2500, 5000)
    : best?.strategy || locate?.found
      ? randBetween(4000, 7000)
      : 0;
  if (waitMs) {
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: !!best?.cleared,
      lastRunError: best?.cleared
        ? `Bot cleared (${best.via}) — waited ${Math.round(waitMs / 1000)}s`
        : `Bot clear attempted (${best?.via || (trusted?.ok ? "trusted-hold" : "none")}) — waiting ${Math.round(waitMs / 1000)}s`
    });
    await sleep(waitMs);
  }

  const health = await inspectPageHealth(tabId);
  if (best?.cleared && health.ok) {
    botHoldStrikes = Math.max(0, botHoldStrikes - 1);
  }

  return {
    ok: !!(best?.cleared && health.ok),
    cleared: !!best?.cleared,
    via: best?.via || (trusted?.ok ? "trusted-hold" : null),
    strategy: best?.strategy || (locate?.found ? locate : null),
    stillChallenged: !health.ok,
    health,
    waitMs,
    trusted,
    locate
  };
}

/**
 * While auto-run is on: if real Press & Hold is visible, wipe+reload.
 * Do NOT treat generic page “challenge”/captcha HTML as hold (false wipe thrash).
 */
async function ensureNoHoldChallenge(tabId, host) {
  if (!tabId || holdClearRunning) return { ok: true, skipped: true };
  if (holdWipeIsSuspended()) return { ok: true, skipped: true, reason: "hold-wipe-suspended" };
  try {
    if (await pageHasOpenSignForm(tabId)) {
      return { ok: true, skipped: true, reason: "sign-form-open" };
    }
  } catch {
    /* ignore */
  }

  let needsClear = false;
  try {
    const health = await inspectPageHealth(tabId);
    if (health.holdBtn || isHoldChallengeHealth(health)) needsClear = true;
  } catch {
    /* ignore */
  }

  // Do NOT use locateHoldForCdp here — it false-positives on generic
  // captcha/challenge HTML and causes wipe thrash → more real holds.
  if (!needsClear) return { ok: true, cleared: false };

  holdClearRunning = true;
  try {
    // Wipe-first — do not spend 45s+ on CDP hold from the watcher.
    const settings = await getSettings();
    const escaped = await escapeHoldWithWipe(
      tabId,
      settings.formUrl || NORWALK_PETITION_HOME,
      host ? `https://${host}` : NORWALK_PETITION_ORIGIN,
      "hold-watch-wipe"
    );
    return {
      ok: false,
      cleared: false,
      holdWiped: true,
      via: "wipe+reload",
      escaped,
      stillChallenged: false
    };
  } finally {
    holdClearRunning = false;
  }
}

async function scheduleHoldWatch() {
  try {
    await chrome.alarms.create(HOLD_WATCH_ALARM, {
      when: Date.now() + HOLD_WATCH_MS
    });
  } catch {
    /* ignore */
  }
}

async function clearHoldWatch() {
  try {
    await chrome.alarms.clear(HOLD_WATCH_ALARM);
  } catch {
    /* ignore */
  }
}

async function runHoldWatchTick() {
  const settings = await getSettings();
  if (!settings.autoRun) {
    await clearHoldWatch();
    return;
  }
  // Fill cycle owns: hold → clear → submit. Don't fight it with a parallel hold/refresh.
  if (!tickRunning && !holdClearRunning) {
    try {
      const { tab, host } = await getTargetTab(settings.autoRunTabId);
      if (tab?.id) {
        await waitHoldClearThenReady(tab.id, host, { maxRounds: 1 });
      }
    } catch {
      /* ignore watch errors */
    }
  }
  // Keep watching while auto-run is on
  if ((await getSettings()).autoRun) await scheduleHoldWatch();
}

async function setGeoSpoof(identity) {
  const geoSpoof = {
    latitude: identity?.latitude ?? 41.1176,
    longitude: identity?.longitude ?? -73.4082,
    city: identity?.city || "Norwalk",
    state: identity?.state || "CT",
    zip: identity?.zip || "06854",
    updatedAt: Date.now()
  };
  await chrome.storage.session.set({ geoSpoof });
  await chrome.storage.local.set({ geoSpoof });
  return geoSpoof;
}

/** DevTools-grade override — same as Sensors → Location. Shows a debug banner. */
async function attachDebuggerGeo(tabId, identity) {
  const latitude = identity?.latitude ?? 41.1176;
  const longitude = identity?.longitude ?? -73.4082;
  const accuracy = 50;
  const target = { tabId };
  try {
    await withTimeout(
      (async () => {
        try {
          await chrome.debugger.attach(target, "1.3");
        } catch (err) {
          const msg = String(err?.message || err);
          if (!/already attached/i.test(msg)) {
            /* may already be attached */
          }
        }
        await chrome.debugger.sendCommand(target, "Emulation.setGeolocationOverride", {
          latitude,
          longitude,
          accuracy
        });
        try {
          await chrome.debugger.sendCommand(target, "Emulation.setTimezoneOverride", {
            timezoneId: "America/New_York"
          });
        } catch {
          /* ignore */
        }
        try {
          await chrome.debugger.sendCommand(target, "Emulation.setLocaleOverride", {
            locale: "en-US"
          });
        } catch {
          /* ignore */
        }
      })(),
      6000,
      "debugger-geo"
    );
    return {
      ok: true,
      latitude,
      longitude,
      city: identity?.city || "Norwalk",
      method: "debugger"
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), method: "debugger" };
  }
}

async function detachDebuggerGeo(tabId) {
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    /* ignore */
  }
}

async function injectGeo(tabId, identity) {
  await setGeoSpoof(identity);
  // Prefer page-world patch ONLY — CDP debugger is a HUMAN/PX hold trigger.
  let dbg = { ok: false, method: "skipped-cdp", skipped: true };
  if (USE_CDP_GEO) {
    dbg = await attachDebuggerGeo(tabId, identity);
  } else {
    // Ensure we are not left attached from an older build.
    try {
      await detachDebuggerGeo(tabId);
    } catch {
      /* ignore */
    }
  }

  const latitude = identity?.latitude ?? 41.1176;
  const longitude = identity?.longitude ?? -73.4082;
  const city = identity?.city || "Norwalk";

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      injectImmediately: true,
      world: "MAIN",
      func: (lat, lng, label, dbgOk) => {
        const coords = {
          latitude: lat,
          longitude: lng,
          altitude: null,
          accuracy: 20,
          altitudeAccuracy: null,
          heading: null,
          speed: null
        };
        const makePos = () => ({ coords: Object.assign({}, coords), timestamp: Date.now() });
        const geo = {
          getCurrentPosition(success, error) {
            try {
              if (typeof success === "function") setTimeout(() => success(makePos()), 0);
            } catch (e) {
              if (typeof error === "function") error({ code: 2, message: String(e) });
            }
          },
          watchPosition(success, error) {
            const id = Math.floor(Math.random() * 1e9);
            try {
              if (typeof success === "function") setTimeout(() => success(makePos()), 0);
            } catch (e) {
              if (typeof error === "function") error({ code: 2, message: String(e) });
            }
            return id;
          },
          clearWatch() {}
        };
        try {
          Object.defineProperty(navigator, "geolocation", {
            configurable: true,
            enumerable: true,
            get() {
              return geo;
            }
          });
        } catch {
          try {
            navigator.geolocation.getCurrentPosition = geo.getCurrentPosition.bind(geo);
            navigator.geolocation.watchPosition = geo.watchPosition.bind(geo);
            navigator.geolocation.clearWatch = geo.clearWatch.bind(geo);
          } catch {
            /* ignore */
          }
        }
        window.__freshSessionGeo = {
          latitude: lat,
          longitude: lng,
          city: label,
          spoofed: true,
          debugger: !!dbgOk
        };
      },
      args: [latitude, longitude, city, !!dbg.ok]
    });
  } catch {
    /* ignore */
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      injectImmediately: true,
      files: ["geo-injector.js"]
    });
  } catch {
    /* ignore */
  }

  return dbg;
}

async function applyLocationToPage(tabId, identity) {
  await withTimeout(injectGeo(tabId, identity), 10000, "inject-geo");
  await withTimeout(injectFill(tabId), 8000, "inject-fill");

  // Change.org: click location, fill, wait, fill again (fields mount after click)
  const run = async () => {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (id) => {
        if (typeof window.__freshSessionDoFill === "function") {
          return window.__freshSessionDoFill(id);
        }
        return { ok: false };
      },
      args: [identity]
    });
  };

  await withTimeout(run(), 15000, "fill-pass-1");
  await sleep(500);
  await withTimeout(injectFill(tabId), 8000, "inject-fill-2");
  await withTimeout(run(), 15000, "fill-pass-2");
  await sleep(400);
  const fill = await withTimeout(sendFill(tabId, identity), 15000, "send-fill");
  // Full verify wait happens in fillSubmitResetTab (completeAddressVerification)
  return { ...fill };
}

function waitForTabComplete(tabId, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const timer = setTimeout(async () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      if (finished) return;
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab?.status === "complete") {
          finished = true;
          resolve();
          return;
        }
      } catch {
        /* ignore */
      }
      reject(new Error("Timed out waiting for page load"));
    }, timeoutMs);

    function done() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    }

    function onUpdated(id, info) {
      if (id !== tabId) return;
      if (info.status === "complete") done();
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (finished) return;
        if (tab?.status === "complete") {
          setTimeout(async () => {
            if (finished) return;
            try {
              const t = await chrome.tabs.get(tabId);
              if (t?.status === "complete") done();
            } catch {
              /* ignore */
            }
          }, 400);
        }
      })
      .catch(() => {});
  });
}

/** Soft reload often leaves Change.org / Cloudflare stuck; bypassCache = hard refresh. */
async function hardRefreshTab(tabId, timeoutMs = 20000) {
  await chrome.tabs.reload(tabId, { bypassCache: true });
  await waitForTabComplete(tabId, timeoutMs);
  await sleep(900);
}

function isPageStuckError(err) {
  const m = String(err?.message || err || "");
  return /Cannot access contents of the page|Extension context invalidated|The tab was closed|No tab with id|Frame with ID|Receiving end does not exist|Could not establish connection|filler missing|Could not fill page|Timed out waiting for page load|chrome-error|ERR_|Page crashed|Script failed|Cannot access a chrome|The extensions gallery cannot be scripted|502|503|504|Bad Gateway|Gateway Time|rate.?limit|Cloudflare/i.test(
    m
  );
}

async function inspectPageHealth(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const url = tab?.url || "";
    if (
      /^chrome-error:/i.test(url) ||
      /^chrome:\/\//i.test(url) ||
      url === "about:blank" ||
      /net::ERR_/i.test(url)
    ) {
      return { ok: false, reason: "browser-error", detail: url };
    }

    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const title = (document.title || "").trim();
        const text = (document.body?.innerText || "").slice(0, 2500);
        const html = (document.documentElement?.innerHTML || "").slice(0, 4000);
        const blob = `${title}\n${text}\n${html}`;
        const gateway =
          /\b502\b/.test(blob) ||
          /\b503\b/.test(blob) ||
          /\b504\b/.test(blob) ||
          /Bad Gateway/i.test(blob) ||
          /Gateway Time-?out/i.test(blob) ||
          /Service Temporarily Unavailable/i.test(blob) ||
          /Internal Server Error/i.test(blob) ||
          /error code:\s*5\d\d/i.test(blob) ||
          /cf-error|cloudflare/i.test(title) ||
          (/Attention Required/i.test(title) && /cloudflare/i.test(blob));
        // Prefer visible page TEXT for hold copy. Matching against full HTML/JS
        // falsely wipes a clean sign form (stuck runCount) — "captcha"/PX strings
        // live in bundles even when the widget is not shown.
        const challenge =
          /Just a moment/i.test(title) ||
          /Checking your browser/i.test(text) ||
          /Enable JavaScript and cookies/i.test(text) ||
          /verify you are human/i.test(text) ||
          /are you a robot/i.test(text) ||
          /internet\s*bot/i.test(text) ||
          /just\s*checking/i.test(text) ||
          /prove\s+that\s+you('?re| are)\s+human/i.test(text) ||
          /unusual activity/i.test(text) ||
          /rate.?limit/i.test(text) ||
          /too many (requests|attempts)/i.test(text) ||
          /access denied/i.test(text) ||
          /hold to verify/i.test(text) ||
          /hold to confirm/i.test(text) ||
          /press\s*(&|and)?\s*hold/i.test(text) ||
          /confirm you are\s*(a\s*)?human/i.test(text) ||
          /\bbold\s*hold\b/i.test(text) ||
          /(^|\n)\s*hold\s*(\n|$)/i.test(text);
        // Also flag visible Hold / Press & Hold buttons in the DOM
        let holdBtn = false;
        try {
          const nodes = [
            ...document.querySelectorAll(
              'button, [role="button"], a, div, span, label, #px-captcha, [class*="captcha"], [class*="human"], [id*="captcha"]'
            )
          ];
          for (const el of nodes) {
            const t = (el.getAttribute("aria-label") || el.textContent || "")
              .replace(/\s+/g, " ")
              .trim();
            const style = window.getComputedStyle(el);
            if (style.display === "none" || style.visibility === "hidden") continue;
            const r = el.getBoundingClientRect();
            if (r.width < 8 || r.height < 8) continue;
            // Mid-hold: HUMAN replaces label with a blank progress pill — still challenged.
            const busy =
              el.getAttribute("aria-busy") === "true" ||
              /progress|holding|loading|spinner/i.test(
                `${el.className || ""} ${el.getAttribute("aria-label") || ""}`
              );
            const isHold =
              (t && t.length <= 60 &&
                (/press\s*(&|and)?\s*hold/i.test(t) ||
                  /^(hold|holding|hold!|hold\.)$/i.test(t) ||
                  /hold to verify|hold to confirm|bold hold/i.test(t))) ||
              (busy && r.width >= 80 && r.height >= 28);
            if (!isHold) continue;
            holdBtn = true;
            break;
          }
          if (!holdBtn) {
            // Only count PX widget if VISIBLE and on-screen (hidden nodes stay in DOM).
            const px = document.querySelector(
              "#px-captcha, [id*='px-captcha'], [class*='px-captcha'], [class*='human-challenge']"
            );
            if (px) {
              const style = window.getComputedStyle(px);
              const r = px.getBoundingClientRect();
              if (
                style.display !== "none" &&
                style.visibility !== "hidden" &&
                r.width >= 40 &&
                r.height >= 30 &&
                r.bottom > 0 &&
                r.top < window.innerHeight
              ) {
                holdBtn = true;
              }
            }
          }
          // Blank-pill / iframe heuristics only when visible TEXT says Press & Hold
          // (not HTML/JS bundles — those caused wipe loops on a clean sign form).
          if (!holdBtn) {
            const challengeHint =
              /press\s*(&|and)?\s*hold|hold to verify|before we continue|internet\s*bot|keep holding/i.test(
                text
              );
            if (challengeHint) {
              for (const el of document.querySelectorAll(
                'button, [role="button"], div[class*="btn"], div[class*="hold"]'
              )) {
                const t = (el.textContent || "").replace(/\s+/g, " ").trim();
                const r = el.getBoundingClientRect();
                if (r.width < 120 || r.height < 36 || r.height > 120) continue;
                if (t.length > 24) continue;
                const style = window.getComputedStyle(el);
                if (style.display === "none" || style.visibility === "hidden") continue;
                holdBtn = true;
                break;
              }
            }
            if (!holdBtn && challengeHint) {
              for (const f of document.querySelectorAll("iframe")) {
                const meta = `${f.src || ""} ${f.title || ""} ${f.id || ""} ${f.className || ""}`;
                if (!/captcha|px-|human|hold|challenge|perimeter/i.test(meta)) continue;
                const r = f.getBoundingClientRect();
                const style = window.getComputedStyle(f);
                if (style.display === "none" || style.visibility === "hidden") continue;
                if (r.width >= 50 && r.height >= 40) {
                  holdBtn = true;
                  break;
                }
              }
            }
          }
        } catch {
          /* ignore */
        }
        return {
          readyState: document.readyState,
          title,
          gateway: !!gateway,
          challenge: !!(challenge || holdBtn),
          holdBtn: !!holdBtn
        };
      }
    });
    const info = results?.[0]?.result;
    if (!info) return { ok: false, reason: "no-inject" };
    if (info.gateway) return { ok: false, reason: "gateway", detail: info.title, holdBtn: !!info.holdBtn };
    if (info.challenge) {
      return {
        ok: false,
        reason: "challenge",
        detail: info.title,
        holdBtn: !!info.holdBtn
      };
    }
    return { ok: true, detail: info.title, holdBtn: !!info.holdBtn };
  } catch (err) {
    return { ok: false, reason: "script-blocked", detail: String(err?.message || err) };
  }
}

async function tabNeedsHardRefresh(tabId) {
  const health = await inspectPageHealth(tabId);
  return !health.ok;
}

async function recoverFromGateway(tabId, formUrl) {
  const waitMs = GATEWAY_BACKOFF_MS[Math.min(gatewayStrikes, GATEWAY_BACKOFF_MS.length - 1)];
  gatewayStrikes += 1;
  await chrome.storage.session.set({
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastRunError: `502/gateway — waiting ${Math.round(waitMs / 1000)}s then hard refresh`
  });
  await sleep(waitMs);
  try {
    if (formUrl) {
      await chrome.tabs.update(tabId, { url: formUrl });
      await waitForTabComplete(tabId, 25000);
      await sleep(1200);
    } else {
      await hardRefreshTab(tabId, 25000);
    }
  } catch {
    await hardRefreshTab(tabId, 25000);
  }
  const health = await inspectPageHealth(tabId);
  if (health.ok) {
    gatewayStrikes = Math.max(0, gatewayStrikes - 1);
  }
  return health;
}

/**
 * Press & Hold / HUMAN challenge — never hard-refresh the page for these.
 * Refreshing mid-hold wipes the widget and undoes the hold.
 * Require holdBtn or hold-specific copy — generic /captcha/ in page HTML is a
 * false positive that caused wipe-thrash → MORE real Press & Hold.
 */
function isHoldChallengeHealth(health) {
  if (!health) return false;
  if (health.holdBtn) return true;
  const detail = String(health.detail || "");
  return /press\s*(&|and)?\s*hold|hold to verify|internet\s*bot|px-captcha|confirm you are\s*(a\s*)?human/i.test(
    detail
  );
}

/** Visible First/Last/Email form = fillable; do not wipe for phantom holds. */
async function pageHasOpenSignForm(tabId) {
  if (!tabId) return false;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const inputs = [...document.querySelectorAll("input")].filter((el) => {
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden") return false;
          const r = el.getBoundingClientRect();
          return r.width >= 40 && r.height >= 12;
        });
        const blob = (el) =>
          `${el.name || ""} ${el.id || ""} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${el.autocomplete || ""}`;
        const hasFirst = inputs.some((i) => /first/i.test(blob(i)));
        const hasLast = inputs.some((i) => /last/i.test(blob(i)));
        const hasEmail = inputs.some(
          (i) => i.type === "email" || /email/i.test(blob(i))
        );
        return (hasFirst && hasLast) || (hasEmail && (hasFirst || hasLast));
      }
    });
    return !!results?.[0]?.result;
  } catch {
    return false;
  }
}

async function awaitHoldClearIdle() {
  let n = 0;
  while (holdClearRunning && n < 120) {
    await sleep(500);
    n += 1;
  }
}

/**
 * Try a short Press & Hold clear; if still up, wipe cookies + reload (durable bypass).
 * Completing long holds is flaky and triggers restart thrash — prefer escape.
 */
async function waitHoldClearThenReady(
  tabId,
  host,
  { maxRounds = HOLD_CLEAR_ROUNDS_BEFORE_WIPE, formUrl = null, origin = null, wipeIfStuck = true } = {}
) {
  if (!tabId) return { ok: true, skipped: true };

  await awaitHoldClearIdle();

  // Circuit breaker / clean form: never wipe — fill through (unstick runCount).
  if (holdWipeIsSuspended()) {
    return { ok: true, skipped: true, reason: "hold-wipe-suspended" };
  }
  try {
    if (await pageHasOpenSignForm(tabId)) {
      return { ok: true, skipped: true, reason: "sign-form-open" };
    }
  } catch {
    /* continue with health check */
  }

  let health;
  try {
    health = await inspectPageHealth(tabId);
  } catch {
    return { ok: false, reason: "health-check-failed" };
  }

  if (health.ok && !health.holdBtn) {
    return { ok: true, cleared: false, health };
  }

  // Real gateway (502) — caller handles; don't refresh here
  if (health.reason === "gateway" && !health.holdBtn) {
    return { ok: false, reason: "gateway", health };
  }

  // Only real Press & Hold / HUMAN widget — not generic “challenge”/captcha HTML.
  const needsHold = health.holdBtn || isHoldChallengeHealth(health);

  if (!needsHold) {
    return { ok: !!health.ok, reason: health.reason, health };
  }

  await noteHoldSeen("waitHold-detected", {
    reason: health.reason,
    holdBtn: !!health.holdBtn,
    detail: String(health.detail || "").slice(0, 80)
  });

  // Still look like a sign form under a false holdBtn? Prefer fill over wipe.
  try {
    if (await pageHasOpenSignForm(tabId)) {
      return { ok: true, skipped: true, reason: "sign-form-open-override" };
    }
  } catch {
    /* ignore */
  }

  // Optional short clear rounds (usually 0 — wipe-first); CDP hold disabled.
  for (let round = 0; round < maxRounds; round++) {
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: false,
      lastRunError: `Press & Hold — quick clear ${round + 1}/${maxRounds} (${HOLD_QUICK_CLEAR_MS / 1000}s), else wipe…`
    });

    if (!(await tabAlive(tabId))) {
      return { ok: false, reason: "no-tab" };
    }

    let result;
    try {
      result = await clearBotOnTab(tabId, host, { holdMs: HOLD_QUICK_CLEAR_MS });
    } catch (err) {
      if (isNoTabError(err)) return { ok: false, reason: "no-tab" };
      throw err;
    }
    await sleep(800);

    const after = await inspectPageHealth(tabId);
    if (!after.holdBtn && (after.ok || result.cleared)) {
      resetHoldDeadEndStrikes();
      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: true,
        lastRunError: `Press & Hold cleared (${result.via || "hold"}) — submitting next`
      });
      return { ok: true, cleared: true, via: result.via, health: after };
    }
  }

  if (wipeIfStuck) {
    if (holdWipeIsSuspended()) {
      return { ok: true, skipped: true, reason: "hold-wipe-suspended" };
    }
    const escaped = await escapeHoldWithWipe(
      tabId,
      formUrl,
      origin || (host ? `https://${host}` : NORWALK_PETITION_ORIGIN),
      "hold-uncleared-wipe"
    );
    await noteHoldWiped();
    holdDeadEndStrikes += 1;
    holdWipeStreak += 1;
    // After repeated wipes with no fill success, stop wiping — fill through.
    if (holdWipeStreak >= HOLD_WIPE_SUSPEND_AFTER) {
      await suspendHoldWipes(`streak=${holdWipeStreak}`);
      return {
        ok: true,
        skipped: true,
        reason: "hold-wipe-suspended-after-streak",
        wipe: escaped
      };
    }
    // Cool down after wipe so the next load isn't immediately re-challenged.
    let pause = HOLD_POST_WIPE_PAUSE_MS;
    if (holdWipeStreak >= HOLD_WIPE_STREAK_COOL_AFTER) {
      pause = HOLD_WIPE_STREAK_COOL_MS;
      holdWipeStreak = 0;
      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: false,
        lastRunError: `Press & Hold streak — cooling ${Math.round(pause / 1000)}s (IP heat)`
      });
    }
    await sleep(pause);
    return {
      ok: false,
      reason: "hold-wiped",
      escaped: true,
      wipe: escaped,
      strikes: holdDeadEndStrikes,
      pausedMs: pause
    };
  }

  return { ok: false, reason: "hold-uncleared" };
}

/** If the page is dead / unscriptable / 502, hard refresh (or navigate to formUrl). */
async function recoverPageIfNeeded(tabId, formUrl) {
  const health = await inspectPageHealth(tabId);
  if (health.ok) {
    gatewayStrikes = 0;
    return { recovered: false };
  }

  // Never hard-refresh / navigate away during Press & Hold — that clears the widget mid-hold
  if (isHoldChallengeHealth(health) || health.holdBtn) {
    let host = null;
    try {
      const tab = await chrome.tabs.get(tabId);
      host = hostFromUrl(tab?.url || "");
    } catch {
      /* ignore */
    }
    let formUrl = null;
    let origin = null;
    try {
      const tab = await chrome.tabs.get(tabId);
      formUrl = normalizeFormUrl(tab?.url) || NORWALK_PETITION_HOME;
      origin = originFromUrl(tab?.url) || NORWALK_PETITION_ORIGIN;
    } catch {
      formUrl = NORWALK_PETITION_HOME;
      origin = NORWALK_PETITION_ORIGIN;
    }
    const cleared = await waitHoldClearThenReady(tabId, host, {
      maxRounds: HOLD_CLEAR_ROUNDS_BEFORE_WIPE,
      formUrl,
      origin,
      wipeIfStuck: true
    });
    if (cleared.ok) {
      return { recovered: true, reason: "bot-cleared", via: cleared.via };
    }
    if (cleared.reason === "hold-wiped") {
      return { recovered: true, reason: "hold-wiped", via: "wipe+reload" };
    }
    return { recovered: false, reason: "hold-pending" };
  }

  if (health.reason === "gateway" || health.reason === "challenge") {
    // Non-hold challenge (e.g. Cloudflare interstitial) — try soft clear once, else gateway recover
    if (health.reason === "challenge") {
      let host = null;
      try {
        const tab = await chrome.tabs.get(tabId);
        host = hostFromUrl(tab?.url || "");
      } catch {
        /* ignore */
      }
      const cleared = await clearBotOnTab(tabId, host, { holdMs: 90000 });
      if (cleared.ok) {
        return { recovered: true, reason: "bot-cleared", via: cleared.via };
      }
      // Still challenged but looks like Hold — do not refresh
      if (cleared.locate?.found || /hold/i.test(String(health.detail || ""))) {
        return { recovered: false, reason: "hold-pending" };
      }
    }
    const after = await recoverFromGateway(tabId, formUrl);
    if (!after.ok) {
      throw new Error(
        after.reason === "gateway"
          ? "502 Bad Gateway — Change.org is overloaded. Slowing down."
          : "Cloudflare challenge page — hard refresh and wait, or solve it once."
      );
    }
    return { recovered: true, reason: health.reason };
  }

  try {
    if (formUrl) {
      await chrome.tabs.update(tabId, { url: formUrl });
      await waitForTabComplete(tabId, 20000);
      await sleep(900);
    } else {
      await hardRefreshTab(tabId);
    }
  } catch {
    await hardRefreshTab(tabId);
  }
  const again = await inspectPageHealth(tabId);
  if (!again.ok) {
    if (again.reason === "gateway" || again.reason === "challenge") {
      const after = await recoverFromGateway(tabId, formUrl);
      if (!after.ok) {
        throw new Error("502 Bad Gateway — Change.org is overloaded. Slowing down.");
      }
      return { recovered: true, reason: "gateway" };
    }
    throw new Error("Page still broken after hard refresh — open the form and try again.");
  }
  return { recovered: true, reason: health.reason };
}

async function withHardRefreshRetry(tabId, formUrl, fn) {
  try {
    await recoverPageIfNeeded(tabId, formUrl);
    return await fn();
  } catch (err) {
    if (!isPageStuckError(err)) throw err;
    try {
      if (/502|Bad Gateway|gateway|overloaded/i.test(String(err?.message || err)) &&
          !/hold|press\s*(&|and)?\s*hold/i.test(String(err?.message || err))) {
        await recoverFromGateway(tabId, formUrl);
      } else if (/hold|press\s*(&|and)?\s*hold/i.test(String(err?.message || err))) {
        // Don't refresh — hold must finish on this page
        let host = null;
        try {
          const tab = await chrome.tabs.get(tabId);
          host = hostFromUrl(tab?.url || "");
        } catch {
          /* ignore */
        }
        await waitHoldClearThenReady(tabId, host, { maxRounds: 2 });
      } else if (formUrl) {
        await chrome.tabs.update(tabId, { url: formUrl });
        await waitForTabComplete(tabId, 20000);
        await sleep(900);
      } else {
        await hardRefreshTab(tabId);
      }
    } catch {
      await hardRefreshTab(tabId);
    }
    await recoverPageIfNeeded(tabId, formUrl);
    return await fn();
  }
}

async function sendFill(tabId, identity, attempts = 8) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      await injectFill(tabId);
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (id) => {
          if (typeof window.__freshSessionDoFill === "function") {
            return window.__freshSessionDoFill(id);
          }
          return { ok: false, total: 0, error: "filler missing" };
        },
        args: [identity]
      });

      const merged = {
        ok: true,
        filled: {
          firstName: 0,
          lastName: 0,
          email: 0,
          city: 0,
          state: 0,
          zip: 0,
          cityStateZip: 0
        },
        total: 0,
        frames: 0,
        matched: []
      };
      for (const r of results || []) {
        const v = r?.result;
        if (!v || !v.ok) continue;
        merged.frames += 1;
        merged.total += v.total || 0;
        if (v.filled) {
          for (const k of Object.keys(merged.filled)) {
            merged.filled[k] += v.filled[k] || 0;
          }
        }
        if (Array.isArray(v.matched)) merged.matched.push(...v.matched);
      }
      return merged;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  throw lastErr || new Error("Could not fill page");
}

async function runInTab(tabId, fnName, attempts = 6) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      await injectFill(tabId);
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (name) => {
          const fn = window[name];
          if (typeof fn === "function") return fn();
          return { ok: false, error: name + " missing" };
        },
        args: [fnName]
      });
      const hit = (results || []).map((r) => r.result).find((v) => v && v.ok);
      if (hit) return hit;
      lastErr = new Error((results || [])[0]?.result?.error || "action failed");
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return { ok: false, error: String(lastErr?.message || lastErr || "action failed") };
}

async function locateInMainFrame(tabId, fnName) {
  await injectFill(tabId);
  const results = await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    world: "ISOLATED",
    func: (name) => {
      const fn = window[name];
      if (typeof fn === "function") return fn();
      return { ok: false, error: name + " missing" };
    },
    args: [fnName]
  });
  return (results || []).map((r) => r?.result).find((r) => r && r.ok && r.x != null) || null;
}

/** True when Change.org guest sign widget still shows yellow Continue (name/email step). */
async function pageHasSignFormContinue(tabId) {
  try {
    const loc = await locateInMainFrame(tabId, "__freshSessionLocateSignFormContinue");
    return !!(loc && loc.ok);
  } catch {
    return false;
  }
}

/** CDP-click Change.org guest "Continue" after name/email fill. */
async function trustedClickSignFormContinue(tabId) {
  try {
    let last = null;
    for (let i = 0; i < 4; i++) {
      if (!USE_CDP_CLICKS) {
        last = await pageClickByLabel(tabId, "^\\s*continue\\s*$");
      } else {
        last = await cdpClickButtonByLabel(tabId, "^\\s*continue\\s*$");
      }
      await sleep(900);
      if (!(await pageHasSignFormContinue(tabId))) {
        return {
          ok: true,
          ...(last || {}),
          method: USE_CDP_CLICKS ? "cdp-sign-continue" : "page-sign-continue",
          clicks: i + 1
        };
      }
      if (USE_CDP_CLICKS) {
        const loc = await locateInMainFrame(tabId, "__freshSessionLocateSignFormContinue");
        if (loc) {
          last = await trustedClickAt(tabId, loc.x, loc.y);
          await sleep(800);
          if (!(await pageHasSignFormContinue(tabId))) {
            return {
              ok: true,
              text: loc.text,
              x: loc.x,
              y: loc.y,
              method: "cdp-sign-continue-fallback",
              clicks: i + 1
            };
          }
        }
      }
    }
    return {
      ok: false,
      ...(last || {}),
      method: USE_CDP_CLICKS ? "cdp-sign-continue" : "page-sign-continue",
      error: "Continue still on screen after retries"
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), method: "sign-continue" };
  }
}

/** Locate Sign Petition / Submit / Continue — page click preferred (no CDP banner). */
async function trustedClickSubmit(tabId) {
  try {
    if (await pageHasSignFormContinue(tabId)) {
      return trustedClickSignFormContinue(tabId);
    }
    if (!USE_CDP_CLICKS) {
      const pageSign = await pageClickByLabel(tabId, "^sign(\\s+this)?\\s+petition$");
      if (pageSign?.ok) {
        await sleep(400);
        return { ...pageSign, method: "page-sign-label" };
      }
      return runInTab(tabId, "__freshSessionDoSubmit");
    }
    const byLabel = await cdpClickButtonByLabel(tabId, "^sign(\\s+this)?\\s+petition$");
    if (byLabel?.ok) {
      await sleep(400);
      return { ...byLabel, method: "cdp-sign-label" };
    }
    const loc = await locateInMainFrame(tabId, "__freshSessionLocateSubmit");
    if (!loc) {
      return runInTab(tabId, "__freshSessionDoSubmit");
    }
    const click = await trustedClickAt(tabId, loc.x, loc.y);
    await sleep(500);
    if (click.ok) {
      await sleep(200);
      await trustedClickAt(tabId, loc.x, loc.y);
    }
    return {
      ok: !!click.ok,
      text: loc.text,
      x: loc.x,
      y: loc.y,
      method: "cdp-submit",
      click
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), method: "submit" };
  }
}

/** True when the "Verify your address" UI is on the page. */
async function pageHasVerifyAddress(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: "ISOLATED",
      func: () => {
        const text = document.body?.innerText || "";
        if (/verify your address/i.test(text)) return true;
        const nodes = document.querySelectorAll("h1, h2, h3, h4, [role='heading']");
        return [...nodes].some((el) => /^verify your address$/i.test((el.textContent || "").trim()));
      }
    });
    return (results || []).some((r) => r?.result === true);
  } catch {
    return false;
  }
}

/** Wait until verify modal shows (or timeout). */
async function waitForVerifyAddressModal(tabId, timeoutMs = VERIFY_APPEAR_MS) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await pageHasVerifyAddress(tabId)) {
      return { ok: true, waitedMs: Date.now() - start };
    }
    await sleep(VERIFY_POLL_MS);
  }
  return { ok: false, waitedMs: Date.now() - start, reason: "verify-modal-timeout" };
}

async function ensureDebuggerAttached(tabId) {
  if (!USE_CDP_CLICKS && !USE_CDP_GEO && !USE_CDP_HOLD) {
    throw new Error("cdp-disabled-for-hold-prevention");
  }
  const target = { tabId };
  let attachedHere = false;
  try {
    await chrome.debugger.attach(target, "1.3");
    attachedHere = true;
  } catch (err) {
    if (!/already attached/i.test(String(err?.message || err))) throw err;
  }
  return { target, attachedHere };
}

/** Non-CDP click by label — preferred to avoid HUMAN/PX debugger detection. */
async function pageClickByLabel(tabId, labelRegexSource) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: (src) => {
        const re = new RegExp(src, "i");
        const nodes = [
          ...document.querySelectorAll(
            "button, [role='button'], input[type='submit'], input[type='button'], a"
          )
        ];
        for (const el of nodes) {
          const text = (
            (el.textContent || "") +
            " " +
            (el.value || "") +
            " " +
            (el.getAttribute("aria-label") || "")
          )
            .replace(/\s+/g, " ")
            .trim();
          if (!re.test(text)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          el.focus?.();
          el.click();
          return { ok: true, label: text.slice(0, 60), via: "page-click" };
        }
        return { ok: false, reason: "no-matching-button" };
      },
      args: [labelRegexSource]
    });
    const hit = (results || []).map((r) => r?.result).find((r) => r?.ok);
    return hit || { ok: false, reason: "no-frame-hit" };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/** Find a button by exact/near label entirely in the page via CDP (avoids iframe/coord drift). */
async function cdpFindButtonCenter(tabId, labelRegexSource) {
  const { target, attachedHere } = await ensureDebuggerAttached(tabId);
  try {
    const evalResult = await chrome.debugger.sendCommand(target, "Runtime.evaluate", {
      expression: `(() => {
        const re = new RegExp(${JSON.stringify(labelRegexSource)}, "i");
        const nodes = [...document.querySelectorAll("button, [role='button'], input[type='submit'], a")];
        const hits = [];
        for (const el of nodes) {
          const text = ((el.textContent || "") + " " + (el.value || "") + " " + (el.getAttribute("aria-label") || ""))
            .replace(/\\s+/g, " ")
            .trim();
          if (!re.test(text)) continue;
          if (/continue with|sign in|log in|google|facebook|apple|cancel|back/i.test(text)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 20 || r.height < 12) continue;
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || style.pointerEvents === "none") continue;
          el.scrollIntoView({ block: "center", inline: "nearest" });
          const r2 = el.getBoundingClientRect();
          hits.push({
            text: text.slice(0, 60),
            x: Math.round(r2.left + r2.width / 2),
            y: Math.round(r2.top + r2.height / 2),
            disabled: !!(el.disabled || el.getAttribute("aria-disabled") === "true"),
            w: Math.round(r2.width),
            h: Math.round(r2.height)
          });
        }
        // Prefer Sign petition (verify step) / exact Continue, then shortest label
        hits.sort((a, b) => {
          const rank = (t) =>
            /sign(\s+this)?\s+petition/i.test(t) ? 0 : /^continue$/i.test(t) ? 1 : 2;
          const ar = rank(a.text);
          const br = rank(b.text);
          if (ar !== br) return ar - br;
          return a.text.length - b.text.length;
        });
        return hits[0] || null;
      })()`,
      returnByValue: true
    });
    return {
      hit: evalResult?.result?.value || null,
      target,
      attachedHere
    };
  } catch (err) {
    if (attachedHere) {
      try {
        await chrome.debugger.detach(target);
      } catch {
        /* ignore */
      }
    }
    throw err;
  }
}

/** Single trusted CDP click at viewport CSS coords (React ignores synthetic clicks). */
async function trustedClickAt(tabId, x, y, { keepAttached = false } = {}) {
  if (!USE_CDP_CLICKS) {
    return { ok: false, error: "cdp-clicks-disabled", skipped: true };
  }
  const hasDebugger =
    typeof chrome !== "undefined" &&
    chrome.debugger &&
    typeof chrome.debugger.attach === "function";
  if (!hasDebugger || x == null || y == null) {
    return { ok: false, error: "no-debugger-or-coords" };
  }
  const cx = Math.round(Number(x));
  const cy = Math.round(Number(y));
  let attachedHere = false;
  let target = { tabId };
  try {
    const att = await ensureDebuggerAttached(tabId);
    target = att.target;
    attachedHere = att.attachedHere;
    try {
      const tab = await chrome.tabs.get(tabId);
      await chrome.tabs.update(tabId, { active: true });
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
    } catch {
      /* ignore focus */
    }
    await sleep(80);
    const mouse = (params) =>
      chrome.debugger.sendCommand(target, "Input.dispatchMouseEvent", {
        pointerType: "mouse",
        modifiers: 0,
        ...params
      });
    await mouse({ type: "mouseMoved", x: cx, y: cy, button: "none", buttons: 0 });
    await sleep(30);
    await mouse({
      type: "mousePressed",
      x: cx,
      y: cy,
      button: "left",
      buttons: 1,
      clickCount: 1
    });
    await sleep(50);
    await mouse({
      type: "mouseReleased",
      x: cx,
      y: cy,
      button: "left",
      buttons: 0,
      clickCount: 1
    });
    return { ok: true, x: cx, y: cy, method: "cdp-click" };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), method: "cdp-click" };
  } finally {
    if (attachedHere && !keepAttached) {
      try {
        await chrome.debugger.detach(target);
      } catch {
        /* ignore */
      }
    }
  }
}

/** Find Continue via CDP in-page query, then trusted-click it. */
async function cdpClickButtonByLabel(tabId, labelRegexSource) {
  try {
    const found = await cdpFindButtonCenter(tabId, labelRegexSource);
    if (!found.hit) {
      if (found.attachedHere) {
        try {
          await chrome.debugger.detach(found.target);
        } catch {
          /* ignore */
        }
      }
      return { ok: false, error: "button-not-found", label: labelRegexSource };
    }
    const click = await trustedClickAt(tabId, found.hit.x, found.hit.y);
    return {
      ok: !!click.ok,
      text: found.hit.text,
      x: found.hit.x,
      y: found.hit.y,
      disabled: found.hit.disabled,
      method: "cdp-find-click",
      click
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), method: "cdp-find-click" };
  }
}

async function locateAndTrustedClickContinue(tabId) {
  try {
    await injectFill(tabId);
    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: false },
      world: "ISOLATED",
      func: async () => {
        if (typeof window.__freshSessionLocateVerifyContinue === "function") {
          return await window.__freshSessionLocateVerifyContinue();
        }
        return { ok: false, error: "locateVerifyContinue missing" };
      }
    });
    const loc = (results || []).map((r) => r?.result).find((r) => r && r.ok && r.x != null);
    if (!loc) return { ok: false, error: "continue-not-found", results: (results || []).map((r) => r?.result) };
    const click = await trustedClickAt(tabId, loc.x, loc.y);
    await sleep(700);
    const still = await pageHasVerifyAddress(tabId);
    return {
      ok: click.ok && !still,
      text: loc.text,
      x: loc.x,
      y: loc.y,
      click,
      stillVerify: still
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/** Drive "Verify your address" Places autocomplete (type + pick suggestion). */
async function runVerifyAddress(tabId, identity, attempts = 4) {
  let last = { ok: false, skipped: true };
  for (let i = 0; i < attempts; i++) {
    try {
      await injectFill(tabId);
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        world: "ISOLATED",
        func: async (id) => {
          if (typeof window.__freshSessionDoVerifyAddress === "function") {
            return await window.__freshSessionDoVerifyAddress(id);
          }
          return { ok: false, error: "verifyAddress missing" };
        },
        args: [identity]
      });
      const resultsList = (results || []).map((r) => r.result).filter(Boolean);
      let picked = resultsList.find((v) => v && v.picked) || null;
      const skipped = resultsList.find((v) => v.ok && v.skipped);

      // CDP-click the Places suggestion first (synthetic pick often ignored)
      const sug = picked?.suggestion;
      if (sug && sug.x != null && sug.y != null) {
        await trustedClickAt(tabId, sug.x, sug.y);
        await sleep(700);
      }

      // CDP-click Sign petition / Continue using returned coords, then locator fallback
      if (picked || (await pageHasVerifyAddress(tabId))) {
        const contPts = [picked?.continue, picked?.continueAlt].filter((c) => c && c.x != null);
        for (const c of contPts) {
          await trustedClickAt(tabId, c.x, c.y);
          await sleep(700);
          if (!(await pageHasVerifyAddress(tabId))) {
            return {
              ok: true,
              picked: picked?.picked || true,
              continue: { ok: true, text: c.text, method: "cdp-coords" }
            };
          }
        }

        await sleep(400);
        let trusted = await locateAndTrustedClickContinue(tabId);
        if (!trusted.ok && (await pageHasVerifyAddress(tabId))) {
          await sleep(500);
          // Change.org verify step often labels the CTA "Sign petition"
          trusted = await cdpClickButtonByLabel(
            tabId,
            String.raw`sign(\s+this)?\s+petition|^\s*continue\s*$|continue to`
          );
          if (trusted.ok) {
            await sleep(800);
            if (!(await pageHasVerifyAddress(tabId))) {
              return {
                ok: true,
                picked: picked?.picked || true,
                continue: { ok: true, text: trusted.text, method: "cdp-sign-petition" },
                trustedContinue: trusted
              };
            }
          }
          await sleep(400);
          trusted = await locateAndTrustedClickContinue(tabId);
        }
        if (trusted.ok || !(await pageHasVerifyAddress(tabId))) {
          return {
            ok: true,
            picked: picked?.picked || true,
            continue: { ok: true, text: trusted.text, method: "cdp" },
            trustedContinue: trusted
          };
        }
        last = {
          ...(picked || {}),
          ok: false,
          error: "Sign/Continue CDP click did not advance",
          trustedContinue: trusted
        };
      }

      if (picked?.ok && !(await pageHasVerifyAddress(tabId))) return picked;
      if (skipped && !(await pageHasVerifyAddress(tabId))) return skipped;
      if (skipped) last = { ok: false, skipped: false, reason: "modal-still-open", ...skipped };
      else last = resultsList.find((v) => v && !v.skipped) || resultsList[0] || last;
    } catch (err) {
      last = { ok: false, error: String(err?.message || err) };
    }
    await sleep(900);
  }
  return last;
}

/**
 * Wait for verify modal if it appears, complete Places pick, retry until done.
 * Does not navigate/wipe — caller must finish this before home refresh.
 */
async function completeAddressVerification(tabId, identity) {
  if (ADDRESS_VERIFY_PAUSED) {
    return { ok: true, skipped: true, reason: "address-verify-paused" };
  }
  // Modal often mounts a beat after fill / first submit click
  const appeared = await waitForVerifyAddressModal(tabId, VERIFY_APPEAR_MS);
  if (!appeared.ok) {
    // One more quick check — maybe already cleared or not required
    const quick = await runVerifyAddress(tabId, identity, 1);
    if (quick?.ok && (quick.picked || quick.skipped)) return quick;
    return { ok: true, skipped: true, reason: "no-verify-modal", waitedMs: appeared.waitedMs };
  }

  await sleep(600);
  let last = { ok: false };
  for (let round = 0; round < 6; round++) {
    last = await runVerifyAddress(tabId, identity, 3);
    const continued = !!(last?.continue?.ok || last?.picked);
    if (last?.ok && continued) {
      await sleep(1000);
      // Confirm modal is gone (Continue actually advanced)
      if (!(await pageHasVerifyAddress(tabId))) return last;
      // Modal still up — Continue didn't stick; try again
      await sleep(700);
      continue;
    }
    if (last?.ok && last.skipped && !(await pageHasVerifyAddress(tabId))) return last;
    await sleep(1200);
  }
  // Still on verify page = failure (don't wipe)
  if (await pageHasVerifyAddress(tabId)) {
    return {
      ok: false,
      error: "Continue not advancing past address verify",
      ...(last || {})
    };
  }
  return last;
}

async function sleep(ms) {
  await new Promise((r) => setTimeout(r, ms));
}

function randBetween(min, max) {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function isBotSignal(text) {
  return /bot|captcha|challenge|rate.?limit|too many|unusual activity|access denied|blocked|verify you are human|are you a robot|just a moment|checking your browser|cf-challenge|attention required/i.test(
    String(text || "")
  );
}

async function getBotHold() {
  const { botHoldUntil, botHoldReason } = await chrome.storage.session.get([
    "botHoldUntil",
    "botHoldReason"
  ]);
  const until = Number(botHoldUntil) || 0;
  const remaining = Math.max(0, until - Date.now());
  return {
    active: remaining > 0,
    until,
    remaining,
    reason: botHoldReason || null
  };
}

async function startBotHold(reason, ms) {
  const holdMs = Math.max(5000, Number(ms) || BOT_HOLD_MS[0]);
  const until = Date.now() + holdMs;
  await chrome.storage.session.set({
    botHoldUntil: until,
    botHoldReason: reason || "Bot hold",
    lastRunAt: Date.now(),
    lastRunOk: false,
    lastRunError: `${reason || "Bot hold"} — paused ${Math.round(holdMs / 1000)}s`
  });
  return { until, holdMs, reason };
}

async function clearBotHold() {
  botHoldStrikes = 0;
  await chrome.storage.session.set({
    botHoldUntil: 0,
    botHoldReason: null
  });
}

async function escalateBotHold(reason) {
  const ms = BOT_HOLD_MS[Math.min(botHoldStrikes, BOT_HOLD_MS.length - 1)];
  botHoldStrikes += 1;
  return startBotHold(reason, ms);
}

/**
 * Full loop: fill Norwalk CT location → Submit → wipe/scrap → open original form link.
 */
async function fillSubmitResetTab(
  tab,
  host,
  origin,
  exclude,
  preferredFormUrl,
  { forcedIdentity = null } = {}
) {
  if (!tab?.id || !origin) {
    return { ok: false, error: "Open a normal http(s) page first." };
  }

  try {
    // Remember the original form link (not the thank-you page).
    let formUrl =
      normalizeFormUrl(preferredFormUrl) ||
      normalizeFormUrl((await getSettings()).formUrl) ||
      null;
    if (!formUrl && tab.url && !isThankYouUrl(tab.url)) {
      formUrl = normalizeFormUrl(tab.url);
      await chrome.storage.sync.set({ formUrl });
    }
    if (!formUrl) {
      formUrl = normalizeFormUrl(tab.url);
    }

    // If we're already on a thank-you page, jump back to the form first.
    if (formUrl && isThankYouUrl(tab.url)) {
      await chrome.tabs.update(tab.id, { url: formUrl });
      await waitForTabComplete(tab.id);
      await sleep(700);
    }

    await recoverPageIfNeeded(tab.id, formUrl);

    // Pre-cycle cookie wipe on petition hosts (skip if hold-wipe just ran).
    // Use post-wipe pause window (not the 4s debounce) so we don't double-wipe
    // right after escaping hold — that re-summons PX and freezes runCount.
    let prepWipe = null;
    const recentlyHoldWiped = Date.now() - lastHoldWipeAt < HOLD_POST_WIPE_PAUSE_MS;
    if (
      !recentlyHoldWiped &&
      !isExcluded(host, exclude) &&
      /(change\.org|ipetitions\.com)/i.test(String(host || origin || ""))
    ) {
      try {
        prepWipe = await prepChangeOrgCycle(tab.id, origin, formUrl || NORWALK_PETITION_HOME);
      } catch {
        /* continue — fill may still work */
      }
    }

    // 1) Spoof geo + fill location
    const runCountBefore = await getRunCount();
    const identity = forcedIdentity || (await generateIdentity(runCountBefore));
    if (forcedIdentity && !identity.comment) {
      try {
        identity.comment = await pickSupportComment();
      } catch {
        /* ignore */
      }
    }

    const fillResult = await withHardRefreshRetry(tab.id, formUrl, () =>
      applyLocationToPage(tab.id, identity)
    );
    await sleep(400);

    // 1a) Change.org guest: yellow Continue under name/email (must click before address/sign)
    let guestContinue = null;
    if (await pageHasSignFormContinue(tab.id)) {
      guestContinue = await trustedClickSignFormContinue(tab.id);
      await sleep(600);
      if (!guestContinue.ok && (await pageHasSignFormContinue(tab.id))) {
        await chrome.storage.session.set({
          lastRunAt: Date.now(),
          lastRunOk: false,
          lastRunError: "Sign-form Continue not advancing — NOT wiping"
        });
        return {
          ok: false,
          error: "Change.org Continue (after name/email) did not advance",
          continueBlocked: true,
          identity,
          fill: fillResult,
          guestContinue,
          host
        };
      }
    }

    // 1b) Address verify is paused on this petition (no verify-your-address step).
    let verifyResult = { ok: true, skipped: true, reason: "address-verify-paused" };
    if (!ADDRESS_VERIFY_PAUSED && (await pageHasVerifyAddress(tab.id))) {
      verifyResult = await completeAddressVerification(tab.id, identity);
      if (verifyResult && verifyResult.ok === false && !verifyResult.skipped) {
        await chrome.storage.session.set({
          lastRunAt: Date.now(),
          lastRunOk: false,
          lastRunError: `Address verify failed — NOT wiping. ${verifyResult.error || verifyResult.reason || ""}`.trim()
        });
        return {
          ok: false,
          error: "Address verification incomplete — not wiping/refreshing yet",
          verifyBlocked: true,
          identity,
          fill: fillResult,
          guestContinue,
          verify: verifyResult,
          host
        };
      }
      await sleep(300);
    } else if (!ADDRESS_VERIFY_PAUSED) {
      // Short wait in case verify mounts after Continue
      await sleep(700);
      if (await pageHasVerifyAddress(tab.id)) {
        verifyResult = await completeAddressVerification(tab.id, identity);
      } else {
        verifyResult = { ok: true, skipped: true, reason: "no-verify-modal" };
      }
    }

    // 2) Quick hold clear, else wipe+reload (durable — avoid sitting on the widget)
    const preHold = await waitHoldClearThenReady(tab.id, host, {
      maxRounds: HOLD_CLEAR_ROUNDS_BEFORE_WIPE,
      formUrl,
      origin,
      wipeIfStuck: true
    });
    if (!preHold.ok && (preHold.reason === "hold-uncleared" || preHold.reason === "hold-wiped")) {
      // waitHoldClearThenReady already wiped when reason=hold-wiped; only count strikes / rare restart
      let dead = { restarted: false, escaped: preHold.wipe || null };
      if (preHold.reason === "hold-wiped") {
        holdDeadEndStrikes += 1;
        if (holdDeadEndStrikes >= HOLD_DEAD_END_SOFT_COOL_AFTER) {
          holdDeadEndStrikes = 0;
          await suspendHoldWipes("hold-wiped-soft-cool");
          await startBotHold(
            "Hold wipe streak soft cool (no quit)",
            HOLD_DEAD_END_SOFT_COOL_MS
          );
          dead = { restarted: false, softCooled: true, escaped: preHold.wipe || null };
        }
      } else {
        dead = await noteHoldDeadEnd("Press & Hold still up — wipe+reload escape", {
          tabId: tab.id,
          formUrl,
          origin
        });
      }
      return {
        ok: false,
        error: dead?.restarted
          ? "Press & Hold dead end — requesting Chrome restart"
          : "Press & Hold escaped via wipe+reload — retrying next cycle",
        holdBlocked: true,
        holdWiped: true,
        restartRequested: !!dead?.restarted,
        identity,
        fill: fillResult,
        guestContinue,
        verify: verifyResult,
        host,
        wipeEscape: dead?.escaped || preHold.wipe || null
      };
    }

    // If Continue still there, hit it again before Sign
    if (await pageHasSignFormContinue(tab.id)) {
      guestContinue = await trustedClickSignFormContinue(tab.id);
      await sleep(800);
    }

    let submitResult = await trustedClickSubmit(tab.id);
    await sleep(700);
    // Modal can appear after first submit click — finish verify before anything else
    if (!ADDRESS_VERIFY_PAUSED && (await pageHasVerifyAddress(tab.id))) {
      const verifyAfter = await completeAddressVerification(tab.id, identity);
      if (verifyAfter && !verifyAfter.skipped) {
        verifyResult = verifyAfter;
        if (verifyAfter.ok === false) {
          await chrome.storage.session.set({
            lastRunAt: Date.now(),
            lastRunOk: false,
            lastRunError: "Address verify after submit failed — NOT wiping"
          });
          return {
            ok: false,
            error: "Address verification after submit incomplete — not wiping",
            verifyBlocked: true,
            identity,
            fill: fillResult,
            verify: verifyResult,
            submit: submitResult,
            host
          };
        }
        await sleep(500);
        submitResult = await trustedClickSubmit(tab.id);
        await sleep(500);
      }
    }
    // One more Sign attempt if first CDP click was soft-fail
    if (!submitResult?.ok) {
      await sleep(400);
      submitResult = await trustedClickSubmit(tab.id);
    }

    const targetUrl =
      normalizeFormUrl(formUrl) ||
      normalizeFormUrl((await getSettings()).formUrl) ||
      normalizeFormUrl(tab.url);
    if (!targetUrl) {
      throw new Error("No original form URL saved — open the petition/form and run again.");
    }
    await chrome.storage.sync.set({ formUrl: targetUrl });

    // Brief wait for /psf/ navigation, one soft skip attempt, then hard leave.
    // Do NOT linger — chip-in burns the next cycle and tab memory.
    for (let w = 0; w < 4; w++) {
      try {
        const t = await chrome.tabs.get(tab.id);
        if (/\/psf\/|\/promote/i.test(String(t?.url || ""))) break;
      } catch {
        /* ignore */
      }
      await sleep(200);
    }
    try {
      const t = await chrome.tabs.get(tab.id);
      if (/\/psf\/|\/promote/i.test(String(t?.url || ""))) {
        // Tap share / copy-link without posting to social, then soft-skip chip-in
        try {
          await nudgeShareWithoutPosting(tab.id);
        } catch {
          /* ignore */
        }
        await dismissPostSignModals(tab.id, 2);
      }
    } catch {
      /* ignore */
    }
    // Hard leave every time we're still on the funnel
    try {
      const t = await chrome.tabs.get(tab.id);
      if (/\/psf\/|\/promote_or_share|\/promote\?/i.test(String(t?.url || ""))) {
        await chrome.tabs.update(tab.id, { url: targetUrl });
        await sleep(300);
      }
    } catch {
      /* ignore */
    }

    // Prep next identity for the *next* cycle — don't fill it now
    const nextIdentity = await generateIdentity(runCountBefore + 1);
    await setGeoSpoof(nextIdentity);
    await chrome.storage.session.set({
      lastIdentity: nextIdentity,
      pendingIdentity: nextIdentity
    });

    // Cookies-only wipe → home (full hard wipe was too slow / hung the tab)
    let resetHow = "cookiesFast+home";
    let wipeResult = null;
    const skipWipe = isExcluded(host, exclude);
    if (!skipWipe) {
      try {
        wipeResult = await wipeOriginFast(origin);
        resetHow = "cookiesFast+home";
        await chrome.storage.session.set({
          lastWipeAt: Date.now(),
          lastWipe: {
            verified: false,
            fast: true,
            cookiesRemoved: wipeResult.cookiesRemoved || 0,
            before: null,
            after: null,
            base: wipeResult.base || null,
            error: wipeResult.error || null
          }
        });
      } catch (err) {
        wipeResult = { ok: false, error: String(err?.message || err) };
        resetHow = "cookiesFast-failed+home";
      }
    } else {
      resetHow = "skipWipe+home";
    }

    await navigateHomeClean(tab.id, targetUrl);

    const runCount = await bumpRunCount();
    await chrome.storage.session.set({
      lastIdentity: nextIdentity,
      lastRunAt: Date.now(),
      lastRunOk: true,
      lastRunError: null
    });

    return {
      ok: true,
      identity,
      nextIdentity,
      fill: fillResult,
      nextFill: null,
      submitted: !!submitResult?.ok,
      submit: submitResult,
      resetHow,
      wipe: wipeResult,
      formUrl: targetUrl,
      host,
      runCount,
      geo: {
        latitude: identity.latitude,
        longitude: identity.longitude,
        city: identity.city
      }
    };
  } catch (err) {
    // Last resort: hard refresh so the next auto-run tick can continue
    try {
      if (tab?.id != null && isPageStuckError(err)) {
        const settings = await getSettings();
        await recoverPageIfNeeded(tab.id, settings.formUrl || null);
      }
    } catch {
      /* ignore recovery failure */
    }
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: false,
      lastRunError: String(err?.message || err)
    });
    return { ok: false, error: String(err?.message || err), runCount: await getRunCount() };
  }
}

async function fillTab(tab) {
  if (!tab?.id || !tab.url || !originFromUrl(tab.url)) {
    return { ok: false, error: "Open a normal http(s) page first." };
  }
  const stored = await chrome.storage.session.get("pendingIdentity");
  const identity = stored.pendingIdentity || (await generateIdentity(await getRunCount()));
  const settings = await getSettings();
  try {
    const fillResult = await withHardRefreshRetry(tab.id, settings.formUrl || null, () =>
      applyLocationToPage(tab.id, identity)
    );
    const runCount = await bumpRunCount();
    await chrome.storage.session.set({
      lastIdentity: identity,
      lastRunAt: Date.now(),
      lastRunOk: true,
      lastRunError: null
    });
    return {
      ok: true,
      identity,
      fill: fillResult || null,
      host: hostFromUrl(tab.url),
      runCount
    };
  } catch (err) {
    await chrome.storage.session.set({
      lastRunAt: Date.now(),
      lastRunOk: false,
      lastRunError: String(err?.message || err)
    });
    return { ok: false, error: String(err?.message || err), runCount: await getRunCount() };
  }
}

async function wipeAndFillTab(tab, host, origin, exclude) {
  // Prefer the full submit+reset cycle for game testing.
  return fillSubmitResetTab(tab, host, origin, exclude);
}

async function setKeepAwake(on) {
  try {
    if (on) {
      // Keeps display + system from sleeping while Chrome is running.
      await chrome.power.requestKeepAwake("display");
    } else {
      await chrome.power.releaseKeepAwake();
    }
  } catch {
    /* power API unavailable */
  }
}

async function syncAutoRun(settings) {
  const runCount = await getRunCount();
  updateBadge(settings, runCount);
  if (settings.autoRun) {
    // Period + near-term fire so we can sustain ~4/min (alarms alone are ~1/min).
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
    try {
      await chrome.alarms.create(`${ALARM_NAME}Soon`, {
        when: Date.now() + 2000
      });
    } catch {
      /* ignore */
    }
    await scheduleAutoRunWatchdog();
    await setKeepAwake(!!settings.keepAwake);
    // Parallel Press & Hold watcher — runs alongside fill ticks
    await scheduleHoldWatch();
    companionHeartbeat("autoRun-on", true).catch(() => {});
  } else {
    await chrome.alarms.clear(ALARM_NAME);
    try {
      await chrome.alarms.clear(`${ALARM_NAME}Soon`);
    } catch {
      /* ignore */
    }
    try {
      await chrome.alarms.clear(AUTO_RUN_WATCHDOG_ALARM);
    } catch {
      /* ignore */
    }
    await clearHoldWatch();
    await setKeepAwake(false);
    companionHeartbeat("autoRun-off", false).catch(() => {});
  }
}

// Each fill kicks the LaunchAgent confirmer. That job opens the link in Chrome.
async function confirmVerificationEmails() {
  try {
    const res = await fetch("http://127.0.0.1:8771/confirm?n=2", { cache: "no-store" });
    if (!res.ok) return { opened: 0 };
    return await res.json();
  } catch {
    return { opened: 0 };
  }
}

async function runScheduledTick() {
  if (tickRunning) {
    if (tickStartedAt && Date.now() - tickStartedAt > TICK_STALE_MS) {
      tickRunning = false;
      holdClearRunning = false;
    } else {
      return;
    }
  }
  tickRunning = true;
  tickStartedAt = Date.now();
  try {
    const settings = await getSettings();
    if (!settings.autoRun) return;
    companionHeartbeat("scheduled-tick", true).catch(() => {});

    // Bot / challenge hold — sit out until it clears
    const hold = await getBotHold();
    if (hold.active) {
      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: false,
        lastRunError: `Holding ${Math.ceil(hold.remaining / 1000)}s — ${hold.reason || "bot cool-down"}`
      });
      return;
    }

    // Re-assert keep-awake each tick (service worker may have restarted).
    if (settings.keepAwake) await setKeepAwake(true);

    // Prefer pinned tab; if it died, stop auto-run cleanly (don't chase a dead id)
    if (settings.autoRunTabId != null && !(await tabAlive(settings.autoRunTabId))) {
      await clearStaleAutoRunTab(settings.autoRunTabId);
      return;
    }

    const { tab, origin, host } = await getTargetTab(settings.autoRunTabId);
    if (!tab?.id || !origin) {
      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: false,
        lastRunError: "Pinned game tab missing — open it and turn Auto-run on again."
      });
      return;
    }

    // Nudge the tab so the machine looks active.
    try {
      if (!(await tabAlive(tab.id))) {
        await clearStaleAutoRunTab(tab.id);
        return;
      }
      await chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
    } catch (err) {
      if (isNoTabError(err)) {
        await clearStaleAutoRunTab(tab.id);
        return;
      }
      /* ignore focus errors */
    }

    // 3 fills per minute: run this many cycles back-to-back each alarm tick
    for (let i = 0; i < RUNS_PER_MINUTE; i++) {
      const live = await getSettings();
      if (!live.autoRun) break;

      // Manual cool-down only (gateway). Press & Hold is cleared live — don't stop the batch.
      const liveHold = await getBotHold();
      if (liveHold.active && !/Press & Hold|hold-pending|Press & Hold hit/i.test(String(liveHold.reason || ""))) {
        break;
      }

      const target = await getTargetTab(live.autoRunTabId);
      if (!target.tab?.id || !target.origin) break;
      if (!(await tabAlive(target.tab.id))) {
        await clearStaleAutoRunTab(target.tab.id);
        break;
      }

      // Hold → wipe-first only (no clear rounds). If wiped, cool off and end tick.
      try {
        const pre = await waitHoldClearThenReady(target.tab.id, target.host, {
          maxRounds: HOLD_CLEAR_ROUNDS_BEFORE_WIPE,
          formUrl: live.formUrl || NORWALK_PETITION_HOME,
          origin: target.origin,
          wipeIfStuck: true
        });
        if (pre?.reason === "hold-wiped") {
          try {
            await noteCycleCompleted(false);
          } catch {
            /* ignore */
          }
          break;
        }
      } catch (err) {
        if (isNoTabError(err)) {
          await clearStaleAutoRunTab(target.tab.id);
          break;
        }
      }

      let result;
      try {
        result = await fillSubmitResetTab(
          target.tab,
          target.host,
          target.origin,
          live.exclude,
          live.formUrl
        );
      } catch (err) {
        if (isNoTabError(err)) {
          await clearStaleAutoRunTab(target.tab.id);
          break;
        }
        result = { ok: false, error: String(err?.message || err) };
      }

      const errText = String(result?.error || "");
      if (result?.holdWiped || /wipe\+reload|hold-wiped|escaped via wipe/i.test(errText)) {
        try {
          await noteCycleCompleted(false);
        } catch {
          /* ignore */
        }
        // Wipe already done — cool off; don't hammer the same IP with instant retries.
        await sleep(HOLD_POST_WIPE_PAUSE_MS);
        break;
      }
      if (
        result &&
        result.ok === false &&
        (/502|Bad Gateway|gateway|Cloudflare|challenge|overloaded|hold|bot|human|captcha/i.test(
          errText
        ) ||
          isBotSignal(errText))
      ) {
        if (isNoTabError(errText)) {
          await clearStaleAutoRunTab(target.tab.id);
          break;
        }
        if (/hold|Press & Hold|internet\s*bot|px-captcha/i.test(errText)) {
          try {
            await escapeHoldWithWipe(
              target.tab.id,
              live.formUrl || NORWALK_PETITION_HOME,
              target.origin,
              "autorun-hold-error-wipe"
            );
            await noteHoldWiped();
          } catch (err) {
            if (isNoTabError(err)) {
              await clearStaleAutoRunTab(target.tab.id);
              break;
            }
          }
          await sleep(HOLD_POST_WIPE_PAUSE_MS);
          break;
        }
        // Gateway / hard Cloudflare → cool-down
        if (/502|Bad Gateway|gateway|overloaded|Cloudflare/i.test(errText)) {
          await escalateBotHold("Rate limit / gateway");
          break;
        }
        if (i < RUNS_PER_MINUTE - 1) await sleep(GAP_BETWEEN_RUNS_MS);
        continue;
      }

      try {
        await noteCycleCompleted(!!result?.ok);
      } catch {
        /* ignore */
      }
      try {
        await confirmVerificationEmails();
      } catch {
        /* confirm feed down — keep signing */
      }

      if (result?.ok) {
        botHoldStrikes = Math.max(0, botHoldStrikes - 1);
        holdWipeStreak = 0;
        holdWipeSuspendedUntil = 0;
        resetHoldDeadEndStrikes();
        const count = await getRunCount();
        // Periodic soft session refresh (no Chrome quit) — keep tick running.
        try {
          const fresh = await maybePeriodicFreshChrome(count);
          // Only break if a real browser relaunch was accepted (legacy / dead-end path).
          if (fresh?.ok && !fresh?.skipped && !fresh?.soft && !fresh?.skippedRestart) {
            break;
          }
        } catch {
          /* keep cycling */
        }
        if (count > 0 && count % SOFT_HOLD_EVERY === 0) {
          const softMs = randBetween(SOFT_HOLD_MS_MIN, SOFT_HOLD_MS_MAX);
          await startBotHold(`Soft hold after ${count} fills`, softMs);
          break;
        }
      }

      if (result?.restartRequested) {
        break;
      }

      if (i < RUNS_PER_MINUTE - 1) {
        await sleep(GAP_BETWEEN_RUNS_MS);
      }
    }
  } catch (err) {
    if (isNoTabError(err)) {
      await clearStaleAutoRunTab();
    }
    try {
      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: false,
        lastRunError: isNoTabError(err)
          ? "Tab closed — auto-run stopped. Re-open petition and enable Auto-run."
          : String(err?.message || err)
      });
    } catch {
      /* ignore */
    }
  } finally {
    tickRunning = false;
    // Re-arm soon so rate isn't capped at one alarm/minute.
    getSettings()
      .then((s) => {
        if (!s.autoRun) return null;
        return chrome.alarms.create(`${ALARM_NAME}Soon`, {
          when: Date.now() + TICK_REARM_MS
        });
      })
      .catch(() => {});
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME || alarm.name === `${ALARM_NAME}Soon`) {
    runScheduledTick().catch(() => {});
    return;
  }
  if (alarm.name === AUTO_RUN_WATCHDOG_ALARM) {
    runAutoRunWatchdog().catch(() => {});
    return;
  }
  if (alarm.name === HOLD_WATCH_ALARM) {
    runHoldWatchTick().catch(() => {});
    return;
  }
  if (alarm.name === COMMENT_CADENCE_ALARM) {
    getCommentCadence()
      .then((c) => {
        if (c.enabled) return runCommentCadenceBatch({ limit: c.batchSize || 10 });
        return null;
      })
      .catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === "wipeOrigin") {
      sendResponse(await wipeOrigin(msg.origin, { tabId: msg.tabId }));
      return;
    }
    if (msg?.type === "wipeCurrentTab") {
      const { tab, origin, host } = await getActiveHttpTab();
      const settings = await getSettings();
      if (!origin) {
        sendResponse({ ok: false, error: "Open a normal http(s) page first." });
        return;
      }
      if (isExcluded(host, settings.exclude)) {
        sendResponse({ ok: false, error: `Excluded: ${host}`, excluded: true });
        return;
      }
      const result = await wipeOrigin(origin, { tabId: tab?.id });
      await chrome.storage.session.set({
        lastWipeAt: Date.now(),
        lastWipe: {
          verified: !!result.verified,
          cookiesRemoved: result.cookiesRemoved || 0,
          before: result.before?.total ?? null,
          after: result.after?.total ?? null,
          base: result.base || null,
          error: result.error || null
        }
      });
      if (msg.reload && tab?.id != null) {
        await chrome.tabs.reload(tab.id);
      }
      sendResponse({ ...result, host, reloaded: !!msg.reload });
      return;
    }
    if (msg?.type === "fillCurrentTab") {
      const { tab } = await getActiveHttpTab();
      sendResponse(await fillTab(tab));
      return;
    }
    if (msg?.type === "wipeAndFill" || msg?.type === "fillSubmitReset") {
      const { tab, origin, host } = await getActiveHttpTab();
      const settings = await getSettings();
      if (tab?.url && !isThankYouUrl(tab.url)) {
        const formUrl = normalizeFormUrl(tab.url);
        if (formUrl) await chrome.storage.sync.set({ formUrl });
      }
      const latest = await getSettings();
      sendResponse(
        await fillSubmitResetTab(tab, host, origin, settings.exclude, latest.formUrl)
      );
      return;
    }
    if (msg?.type === "ensurePetitionAutoRun") {
      sendResponse(await ensurePetitionAutoRun());
      return;
    }
    if (msg?.type === "setAutoRun") {
      let tab = null;
      if (msg.tabId != null) {
        try {
          tab = await chrome.tabs.get(msg.tabId);
        } catch {
          tab = null;
        }
      }
      if (!tab) {
        ({ tab } = await getActiveHttpTab());
      }
      const autoRun = !!msg.autoRun;
      const keepAwake = msg.keepAwake !== false;
      const existing = await getSettings();
      const wasRunning = !!existing.autoRun;
      const formUrl =
        tab?.url && !isThankYouUrl(tab.url)
          ? normalizeFormUrl(tab.url)
          : existing.formUrl;
      const patch = {
        autoRun,
        keepAwake,
        autoRunTabId: autoRun && tab?.id != null ? tab.id : null,
        formUrl: formUrl || existing.formUrl
      };
      await chrome.storage.sync.set(patch);
      const settings = await getSettings();
      await syncAutoRun(settings);
      if (autoRun) {
        suppressBrowserRestart = false;
        resetHoldDeadEndStrikes();
        runScheduledTick();
      } else if (wasRunning && !suppressBrowserRestart && msg.skipRestart !== true) {
        // Intentional stop → clean Chrome relaunch so the next cycle starts fresh
        await requestBrowserRestart(msg.reason || "intentional-stop");
      }
      sendResponse({
        ok: true,
        autoRun,
        keepAwake,
        autoRunTabId: patch.autoRunTabId,
        formUrl: patch.formUrl,
        host: tab?.url ? hostFromUrl(tab.url) : null,
        restartOnStop: settings.restartOnStop
      });
      return;
    }
    if (msg?.type === "requestBrowserRestart") {
      sendResponse(
        await requestBrowserRestart(msg.reason || "manual", { force: !!msg.force })
      );
      return;
    }
    if (msg?.type === "resetRunCount") {
      const runCount = await resetRunCount();
      sendResponse({ ok: true, runCount });
      return;
    }
    if (msg?.type === "botHoldSeen" || msg?.type === "holdChallengeHit") {
      // Page saw Press & Hold — instrument + wipe-first (no CDP solve).
      const tabId = _sender?.tab?.id;
      const host = msg.host || (_sender?.tab?.url ? hostFromUrl(_sender.tab.url) : null);
      await noteHoldSeen("content-script", {
        label: msg.strategy?.label || msg.label || null,
        cleared: !!msg.cleared
      });

      if (msg.cleared && msg.host && msg.strategy) {
        await rememberBotClear(msg.host, msg.strategy);
      }

      // Never wipe from content-script during autoRun — was freezing runCount.
      // Fill tick owns hold; content script only instruments.
      if (holdWipeIsSuspended() || Date.now() - lastHoldWipeAt < HOLD_POST_WIPE_PAUSE_MS) {
        sendResponse({ ok: true, cooled: true, suspended: holdWipeIsSuspended() });
        return;
      }
      const settingsLive = await getSettings();
      if (settingsLive.autoRun) {
        sendResponse({ ok: true, deferred: true, autoRunOwnsHold: true });
        return;
      }

      if (tabId && (msg.needsTrusted || !msg.cleared || msg?.type === "holdChallengeHit")) {
        if (!tickRunning) {
          waitHoldClearThenReady(tabId, host, {
            maxRounds: HOLD_CLEAR_ROUNDS_BEFORE_WIPE,
            formUrl: NORWALK_PETITION_HOME,
            origin: host ? `https://${host}` : NORWALK_PETITION_ORIGIN,
            wipeIfStuck: true
          }).catch(() => {});
        }
        sendResponse({ ok: true, clearing: !tickRunning, deferred: !!tickRunning });
        return;
      }

      await chrome.storage.session.set({
        lastRunAt: Date.now(),
        lastRunOk: !!msg.cleared,
        lastRunError: msg.cleared
          ? `Auto-held "${msg.strategy?.label || "Hold"}" — cleared`
          : `Press & Hold seen — "${msg.strategy?.label || "Hold"}"`
      });
      sendResponse({ ok: true });
      return;
    }
    if (msg?.type === "clearBotNow") {
      const settings = await getSettings();
      const { tab, host } = await getTargetTab(settings.autoRunTabId);
      if (!tab?.id) {
        sendResponse({ ok: false, error: "Open a normal http(s) page first." });
        return;
      }
      // Focus petition tab so CDP mouse/touch actually hits the page (not the popup)
      try {
        await chrome.tabs.update(tab.id, { active: true });
        if (tab.windowId != null) {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
      } catch {
        /* ignore */
      }
      await sleep(250);
      const result = await clearBotOnTab(tab.id, host, {
        holdMs: Number(msg.holdMs) > 0 ? Number(msg.holdMs) : undefined
      });
      const memory = await getBotClearMemory(host);
      sendResponse({
        ...result,
        host,
        learned: memory.length,
        tabId: tab.id,
        tabUrl: tab.url || null,
        aim: result.trusted
          ? { x: result.trusted.x, y: result.trusted.y, touch: result.trusted.touch }
          : null,
        locateDetail: result.locate
          ? {
              found: !!result.locate.found,
              label: result.locate.label,
              via: result.locate.via,
              x: result.locate.x,
              y: result.locate.y,
              reason: result.locate.reason
            }
          : null
      });
      return;
    }
    if (msg?.type === "setBotHold") {
      if (msg.clear) {
        await clearBotHold();
        sendResponse({ ok: true, cleared: true, hold: await getBotHold() });
        return;
      }
      const ms = Number(msg.ms) > 0 ? Number(msg.ms) : 300000;
      const hold = await startBotHold(msg.reason || "Manual hold", ms);
      sendResponse({ ok: true, hold });
      return;
    }
    if (msg?.type === "getStatus") {
      const { tab, origin, host } = await getActiveHttpTab();
      const settings = await getSettings();
      const stored = await chrome.storage.session.get([
        "lastIdentity",
        "lastRunAt",
        "lastRunOk",
        "lastRunError",
        "botHoldUntil",
        "botHoldReason",
        "lastWipe",
        "lastWipeAt"
      ]);
      const runCount = await getRunCount();
      const hold = await getBotHold();
      const holdStats = await getHoldStats();
      const learned = host ? await getBotClearMemory(host) : [];
      let cookieProbe = null;
      if (host) {
        try {
          cookieProbe = await countSiteCookies(registrableDomain(host));
        } catch {
          cookieProbe = null;
        }
      }
      const cadence = await getCommentCadence();
      sendResponse({
        autoWipe: settings.autoWipe,
        autoRun: settings.autoRun,
        keepAwake: settings.keepAwake,
        restartOnStop: settings.restartOnStop,
        autoRunTabId: settings.autoRunTabId,
        formUrl: settings.formUrl,
        exclude: settings.exclude,
        host,
        origin,
        excluded: isExcluded(host, settings.exclude),
        url: tab?.url || null,
        lastIdentity: stored.lastIdentity || null,
        lastRunAt: stored.lastRunAt || null,
        lastRunOk: stored.lastRunOk,
        lastRunError: stored.lastRunError || null,
        lastWipe: stored.lastWipe || null,
        lastWipeAt: stored.lastWipeAt || null,
        cookieProbe,
        runCount,
        botHold: hold,
        holdStats,
        holdWipeSuspendedUntil,
        cdp: { geo: USE_CDP_GEO, hold: USE_CDP_HOLD, clicks: USE_CDP_CLICKS },
        botLearned: learned.length,
        commentCadence: {
          enabled: !!cadence.enabled,
          queue: cadence.queue?.length || 0,
          done: cadence.done?.length || 0,
          nextBatchAt: cadence.nextBatchAt || null,
          batchRunning: !!cadence.batchRunning
        }
      });
      return;
    }
    if (msg?.type === "resetHoldStats") {
      const fresh = {
        seen: 0,
        episodes: 0,
        polls: 0,
        wiped: 0,
        byTrigger: {},
        lastSeenAt: 0,
        lastTrigger: null,
        windowStartedAt: Date.now(),
        cyclesSinceHold: 0,
        cyclesTotal: 0,
        debuggerAttachedAtSeen: 0
      };
      await chrome.storage.session.set({ holdStats: fresh });
      sendResponse({ ok: true, holdStats: fresh });
      return;
    }
    if (msg?.type === "seedCommentCadence") {
      sendResponse(await seedCommentCadence({ onlyIfEmpty: !!msg.onlyIfEmpty }));
      return;
    }
    if (msg?.type === "getCommentCadenceStatus") {
      sendResponse({ ok: true, cadence: await getCommentCadence() });
      return;
    }
    if (msg?.type === "setCommentCadence") {
      const patch = {};
      if (typeof msg.enabled === "boolean") patch.enabled = msg.enabled;
      if (msg.batchSize != null) patch.batchSize = Number(msg.batchSize) || 10;
      if (msg.intervalMs != null) patch.intervalMs = Number(msg.intervalMs);
      const next = await setCommentCadenceState(patch);
      if (next.enabled) {
        // Pause fast auto-run while cadence owns pacing — do NOT relaunch Chrome
        const settings = await getSettings();
        if (next.pauseAutoRun !== false && settings.autoRun) {
          suppressBrowserRestart = true;
          await chrome.storage.sync.set({ autoRun: false });
          await syncAutoRun({ ...settings, autoRun: false });
        }
        if (!next.nextBatchAt || next.nextBatchAt < Date.now()) {
          await scheduleNextCommentCadence(Date.now());
        }
      } else {
        try {
          await chrome.alarms.clear(COMMENT_CADENCE_ALARM);
        } catch {
          /* ignore */
        }
      }
      sendResponse({ ok: true, cadence: await getCommentCadence() });
      return;
    }
    if (msg?.type === "runCommentCadenceBatch") {
      sendResponse(
        await runCommentCadenceBatch({
          limit: msg.limit != null ? Number(msg.limit) : undefined
        })
      );
      return;
    }
    sendResponse({ ok: false, error: "Unknown message" });
  })().catch((err) => {
    try {
      sendResponse({
        ok: false,
        error: isNoTabError(err)
          ? "Tab was closed — reopen the petition and try again."
          : String(err?.message || err)
      });
    } catch {
      /* channel closed */
    }
  });
  return true;
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  if (details.transitionType === "reload") return;

  const settings = await getSettings();
  if (!settings.autoWipe) return;

  const nextHost = hostFromUrl(details.url);
  const nextOrigin = originFromUrl(details.url);
  if (!nextHost || !nextOrigin) return;

  const prevHost = lastHostByTab.get(details.tabId);
  lastHostByTab.set(details.tabId, nextHost);

  if (!prevHost || prevHost === nextHost) return;
  if (isExcluded(prevHost, settings.exclude)) return;

  const prevOrigin = `https://${prevHost}`;
  try {
    await wipeOrigin(prevOrigin, { tabId: details.tabId });
  } catch {
    /* ignore */
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  lastHostByTab.delete(tabId);
  const settings = await getSettings();
  if (settings.autoRun && settings.autoRunTabId === tabId) {
    // Don't quit Chrome just because the pinned tab closed — re-pin first.
    await chrome.storage.sync.set({ autoRun: false, autoRunTabId: null });
    await syncAutoRun({ ...settings, autoRun: false });
    await recoverAutoRunAfterMissingTab(`tab-removed-${tabId}`);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url) {
    const host = hostFromUrl(tab.url);
    if (host) lastHostByTab.set(tabId, host);
  }

  // Auto-run: on each refresh, spoof geolocation to the pending/current place (Norwalk-heavy).
  if (changeInfo.status !== "complete") return;
  try {
    const settings = await getSettings();
    if (!settings.autoRun || settings.autoRunTabId !== tabId) return;
    const stored = await chrome.storage.session.get(["pendingIdentity", "lastIdentity"]);
    const identity =
      stored.pendingIdentity ||
      stored.lastIdentity ||
      (await generateIdentity(await getRunCount()));
    // Default toward Norwalk if somehow missing coords
    if (!identity.latitude) {
      identity.latitude = 41.1176;
      identity.longitude = -73.4082;
      identity.city = identity.city || "Norwalk";
    }
    await injectGeo(tabId, identity);
  } catch {
    /* ignore */
  }
});
