(async () => {
  const out = document.getElementById("out");
  const log = (s) => {
    out.textContent = s;
    document.title = s.slice(0, 180);
  };
  const fmt = (s) => {
    const hs = s?.holdStats || {};
    const cycles = hs.cyclesTotal || 0;
    const episodes = hs.episodes != null ? hs.episodes : hs.seen || 0;
    const polls = hs.polls || 0;
    const holdPerCycle = cycles > 0 ? (episodes / cycles).toFixed(2) : "n/a";
    const since = hs.cyclesSinceHold ?? "?";
    return [
      `vProbe`,
      `autoRun=${s?.autoRun}`,
      `runCount=${s?.runCount}`,
      `lastOk=${s?.lastRunOk}`,
      `holdEp=${episodes}`,
      `polls=${polls}`,
      `cycles=${cycles}`,
      `hold/cycle=${holdPerCycle}`,
      `sinceHold=${since}`,
      `cdp=${s?.cdp ? `${s.cdp.geo ? 1 : 0}${s.cdp.hold ? 1 : 0}${s.cdp.clicks ? 1 : 0}` : "?"}`,
      `err=${(s?.lastRunError || "").slice(0, 40)}`
    ].join(" | ");
  };
  try {
    // Reset window stats once per probe open so we can measure post-change hold rate.
    if (/[?&]resetHold=1(?:&|$)/.test(location.search || "")) {
      await chrome.runtime.sendMessage({ type: "resetHoldStats" });
    }
    const s = await chrome.runtime.sendMessage({ type: "getStatus" });
    log(fmt(s));
    setInterval(async () => {
      try {
        const n = await chrome.runtime.sendMessage({ type: "getStatus" });
        log(fmt(n));
      } catch (e) {
        log(String(e?.message || e));
      }
    }, 10000);
  } catch (err) {
    log(String(err?.message || err));
  }
})();
