/**
 * Isolated world @ document_start.
 * Pushes spoof coords into the page via postMessage (MAIN geo-main.js listens).
 */
(function () {
  const DEFAULT = { latitude: 41.1176, longitude: -73.4082, city: "Norwalk" };

  function publish(cfg) {
    const payload = {
      source: "fresh-session",
      type: "GEO_SPOOF",
      latitude: cfg.latitude,
      longitude: cfg.longitude,
      city: cfg.city || "Norwalk"
    };
    try {
      window.postMessage(payload, "*");
    } catch {
      /* ignore */
    }
    // Retry a few times — MAIN script may load in either order
    let n = 0;
    const t = setInterval(() => {
      try {
        window.postMessage(payload, "*");
      } catch {
        /* ignore */
      }
      if (++n >= 8) clearInterval(t);
    }, 50);
  }

  async function run() {
    let cfg = DEFAULT;
    try {
      const data = await chrome.storage.session.get("geoSpoof");
      if (data.geoSpoof && data.geoSpoof.latitude != null) cfg = data.geoSpoof;
      else {
        const local = await chrome.storage.local.get("geoSpoof");
        if (local.geoSpoof && local.geoSpoof.latitude != null) cfg = local.geoSpoof;
      }
    } catch {
      /* defaults */
    }
    publish(cfg);
  }

  run();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "session" && area !== "local") return;
    if (!changes.geoSpoof || !changes.geoSpoof.newValue) return;
    publish(changes.geoSpoof.newValue);
  });
})();
