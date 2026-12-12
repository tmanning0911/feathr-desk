(async () => {
  const out = document.getElementById("out");
  const lines = [];
  const log = (s) => {
    lines.push(String(s));
    out.textContent = lines.join("\n");
  };

  const PETITION =
    "https://www.change.org/p/tell-mayor-smyth-and-the-city-of-norwalk-to-invest-4-million-in-children-s-mental-health";
  const ORIGIN = "https://www.change.org";

  try {
    log("1) Clear bot cool-down…");
    await chrome.runtime.sendMessage({ type: "setBotHold", clear: true });

    log("2) Find or open Norwalk petition tab…");
    let tabs = await chrome.tabs.query({});
    let tab =
      tabs.find(
        (t) =>
          t.url &&
          /change\.org\/p\/tell-mayor-smyth/i.test(t.url) &&
          !/dashboard/i.test(t.url)
      ) || null;
    if (!tab?.id) {
      tab = await chrome.tabs.create({ url: PETITION, active: true });
      await new Promise((r) => setTimeout(r, 2500));
    } else {
      await chrome.tabs.update(tab.id, { active: true, url: PETITION });
      try {
        await chrome.windows.update(tab.windowId, { focused: true });
      } catch {
        /* ignore */
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    log(`   tab ${tab.id} · ${tab.url || PETITION}`);

    log("3) Hard wipe change.org cookies/storage…");
    const wipe = await chrome.runtime.sendMessage({
      type: "wipeOrigin",
      origin: ORIGIN,
      tabId: tab.id
    });
    log(`   wipe: ${JSON.stringify(wipe || {}, null, 2)}`);

    log("4) Reload petition on clean session…");
    await chrome.tabs.update(tab.id, { url: PETITION });
    await new Promise((r) => setTimeout(r, 3500));
    try {
      tab = await chrome.tabs.get(tab.id);
    } catch {
      /* keep */
    }

    log("5) ensurePetitionAutoRun…");
    const auto = await chrome.runtime.sendMessage({ type: "ensurePetitionAutoRun" });
    log(`   auto: ${JSON.stringify(auto || {}, null, 2)}`);

    log("6) clearBotNow (90s hold window)…");
    const clear = await chrome.runtime.sendMessage({
      type: "clearBotNow",
      holdMs: 90000
    });
    log(`   clear: ${JSON.stringify(clear || {}, null, 2)}`);

    log("7) Snapshot status…");
    const status = await chrome.runtime.sendMessage({ type: "getStatus" });
    log(
      `   autoRun=${status?.autoRun} tab=${status?.autoRunTabId} runCount=${status?.runCount} lastOk=${status?.lastRunOk} lastErr=${status?.lastRunError || ""} lastAt=${status?.lastRunAt || ""}`
    );

    log("\nDONE — watch runCount / lastRunAt advance over the next minute.");
  } catch (err) {
    log(`FAIL: ${err?.message || err}`);
  }
})();
