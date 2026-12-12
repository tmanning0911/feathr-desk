(async () => {
  const out = document.getElementById("out");
  const log = (s) => {
    out.textContent = s;
    document.title = s.slice(0, 180);
  };
  try {
    const s = await chrome.runtime.sendMessage({ type: "getStatus" });
    const line = [
      `vProbe`,
      `autoRun=${s?.autoRun}`,
      `tab=${s?.autoRunTabId}`,
      `runCount=${s?.runCount}`,
      `lastOk=${s?.lastRunOk}`,
      `lastAt=${s?.lastRunAt || ""}`,
      `err=${(s?.lastRunError || "").slice(0, 80)}`,
      `hold=${s?.botHold?.active ? Math.round((s.botHold.remaining || 0) / 1000) + "s" : "no"}`,
      `url=${(s?.url || "").slice(0, 60)}`
    ].join(" | ");
    log(line);
    // Keep refreshing so AppleScript / humans can watch advancement
    setInterval(async () => {
      try {
        const n = await chrome.runtime.sendMessage({ type: "getStatus" });
        const l = [
          `autoRun=${n?.autoRun}`,
          `runCount=${n?.runCount}`,
          `lastOk=${n?.lastRunOk}`,
          `lastAt=${n?.lastRunAt || ""}`,
          `err=${(n?.lastRunError || "").slice(0, 70)}`
        ].join(" | ");
        log(l);
      } catch (e) {
        log(String(e?.message || e));
      }
    }, 15000);
  } catch (err) {
    log(String(err?.message || err));
  }
})();
