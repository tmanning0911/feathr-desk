(async () => {
  const out = document.getElementById("out");
  const log = (s) => {
    out.textContent = String(s);
  };
  try {
    const wantReload = /[?&]reload=1(?:&|$)/.test(location.search || "");
    if (wantReload) {
      log("Reloading extension…");
      chrome.runtime.reload();
      return;
    }
    const res = await chrome.runtime.sendMessage({ type: "ensurePetitionAutoRun" });
    if (!res?.ok) {
      log(res?.reason || res?.error || "ensurePetitionAutoRun failed");
      return;
    }
    log(`Auto-run ON · tab ${res.tabId} · ${res.formUrl || ""}`);
  } catch (err) {
    log(String(err?.message || err));
  }
})();
