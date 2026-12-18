(async () => {
  const out = document.getElementById("out");
  const log = (s) => {
    out.textContent = String(s);
  };
  try {
    // Close duplicate clear-hold / enable-autorun tabs so they don't steal focus.
    try {
      const me = (await chrome.tabs.getCurrent())?.id;
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) {
        if (!t.id || t.id === me) continue;
        const u = String(t.url || "");
        if (/clear-hold\.html|enable-autorun\.html/i.test(u)) {
          chrome.tabs.remove(t.id).catch(() => {});
        }
      }
    } catch {
      /* ignore */
    }
    // Drop any cool-down that would pause autorun, then hold ~90s through the blank pill.
    await chrome.runtime.sendMessage({ type: "setBotHold", clear: true });
    await chrome.runtime.sendMessage({ type: "ensurePetitionAutoRun" });
    const res = await chrome.runtime.sendMessage({ type: "clearBotNow", holdMs: 90000 });
    log(
      res?.cleared
        ? `Cleared via ${res.via || "hold"}`
        : JSON.stringify(res || { ok: false }, null, 2)
    );
  } catch (err) {
    log(String(err?.message || err));
  }
})();
