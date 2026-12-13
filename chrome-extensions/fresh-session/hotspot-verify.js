(async () => {
  const out = document.getElementById("out");
  const lines = [];
  const log = (s) => {
    lines.push(String(s));
    out.textContent = lines.join("\n");
    document.title = lines[lines.length - 1].slice(0, 160);
  };

  const PETITION =
    "https://www.change.org/p/tell-mayor-smyth-and-the-city-of-norwalk-to-invest-4-million-in-children-s-mental-health";
  const ORIGIN = "https://www.change.org";
  const COMPANION = "http://127.0.0.1:8766";

  const postProbe = async (payload) => {
    try {
      await fetch(`${COMPANION}/probe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      log(`probe post failed: ${err?.message || err}`);
    }
  };

  try {
    log("1) Egress IP…");
    let ip = null;
    let warp = null;
    try {
      ip = (await (await fetch("https://api.ipify.org?format=json")).json()).ip;
    } catch {
      ip = (await (await fetch("https://icanhazip.com")).text()).trim();
    }
    try {
      const trace = await (await fetch("https://www.cloudflare.com/cdn-cgi/trace")).text();
      const m = /(?:^|\n)warp=([^\n]+)/.exec(trace);
      warp = m ? m[1] : null;
      if (!ip) {
        const im = /(?:^|\n)ip=([^\n]+)/.exec(trace);
        ip = im ? im[1] : null;
      }
    } catch {
      /* ignore */
    }
    log(`   ip=${ip} warp=${warp}`);

    log("2) Soft wipe change.org (no Chrome quit)…");
    await chrome.runtime.sendMessage({ type: "setBotHold", clear: true });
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
    }
    const wipe = await chrome.runtime.sendMessage({
      type: "wipeOrigin",
      origin: ORIGIN,
      tabId: tab.id
    });
    log(`   wipe ok=${wipe?.ok !== false} via=${wipe?.via || wipe?.error || "?"}`);

    log("3) Reload petition + resume autoRun…");
    await chrome.tabs.update(tab.id, { url: PETITION, active: true });
    await new Promise((r) => setTimeout(r, 3000));
    const auto = await chrome.runtime.sendMessage({ type: "ensurePetitionAutoRun" });
    log(`   autoRun ok=${auto?.ok} tab=${auto?.tabId}`);

    await chrome.runtime.sendMessage({ type: "resetHoldStats" }).catch(() => {});

    log("4) Status snapshot…");
    const s = await chrome.runtime.sendMessage({ type: "getStatus" });
    const hs = s?.holdStats || {};
    const cycles = hs.cyclesTotal || 0;
    const episodes = hs.episodes != null ? hs.episodes : hs.seen || 0;
    const holdPerCycle = cycles > 0 ? Number((episodes / cycles).toFixed(2)) : null;
    const payload = {
      profile: "FreshSessionChrome",
      ip,
      warp,
      autoRun: s?.autoRun,
      runCount: s?.runCount,
      lastOk: s?.lastRunOk,
      lastError: s?.lastRunError || null,
      holdEpisodes: episodes,
      cycles,
      holdPerCycle,
      cdp: s?.cdp || null,
      wipeVia: wipe?.via || null,
      autoOk: !!auto?.ok,
      at: new Date().toISOString()
    };
    await postProbe(payload);
    log(
      `DONE ip=${ip} runCount=${s?.runCount} autoRun=${s?.autoRun} holdEp=${episodes} cycles=${cycles} hold/cycle=${holdPerCycle ?? "n/a"} cdp=${s?.cdp ? `${s.cdp.geo ? 1 : 0}${s.cdp.hold ? 1 : 0}${s.cdp.clicks ? 1 : 0}` : "?"}`
    );
  } catch (err) {
    const msg = String(err?.message || err);
    log(`FAIL: ${msg}`);
    await postProbe({ ok: false, error: msg, at: new Date().toISOString() });
  }
})();
