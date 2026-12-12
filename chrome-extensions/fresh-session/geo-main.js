/**
 * Page (MAIN) world — runs at document_start.
 * Installs Norwalk CT geo immediately, then accepts updates via postMessage.
 * Not blocked by page CSP the way inline <script> tags are.
 */
(function () {
  let current = {
    latitude: 41.1176,
    longitude: -73.4082,
    city: "Norwalk"
  };

  function makeGeo(lat, lng) {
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
    return {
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
  }

  function install(lat, lng, city) {
    current = {
      latitude: Number(lat) || 41.1176,
      longitude: Number(lng) || -73.4082,
      city: city || "Norwalk"
    };
    const geo = makeGeo(current.latitude, current.longitude);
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
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const orig = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (desc) => {
          if (desc && String(desc.name).toLowerCase() === "geolocation") {
            return Promise.resolve({ state: "granted", onchange: null });
          }
          return orig(desc);
        };
      }
    } catch {
      /* ignore */
    }
    window.__freshSessionGeo = Object.assign({ spoofed: true }, current);
  }

  // Default Norwalk before anything else on the page runs
  install(current.latitude, current.longitude, current.city);

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "fresh-session" || data.type !== "GEO_SPOOF") return;
    install(data.latitude, data.longitude, data.city);
  });
})();
