/**
 * Detect + clear common bot / human-check UI (Press & Hold, verify clicks, checkboxes).
 * Learns successful selectors per host.
 * Note: reinject refreshes helpers; watcher starts once per page.
 */
(function () {
  const RELOAD = true; // always refresh function implementations on reinject
  if (window.__freshSessionBotClearLoaded && !RELOAD) return;
  window.__freshSessionBotClearLoaded = true;

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 8 && r.height > 8 && r.bottom > 0 && r.right > 0;
  }

  function labelOf(el) {
    return [
      el.getAttribute?.("aria-label"),
      el.getAttribute?.("aria-labelledby")
        ? (() => {
            try {
              const id = el.getAttribute("aria-labelledby");
              return id
                ? [...id.split(/\s+/)]
                    .map((i) => document.getElementById(i)?.textContent || "")
                    .join(" ")
                : "";
            } catch {
              return "";
            }
          })()
        : "",
      el.getAttribute?.("title"),
      el.getAttribute?.("value"),
      el.getAttribute?.("name"),
      el.getAttribute?.("id"),
      el.getAttribute?.("data-testid"),
      el.className && String(el.className),
      el.textContent
    ]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);
  }

  function shortOwnLabel(el) {
    const aria = (el.getAttribute("aria-label") || "").trim();
    if (aria && aria.length <= 60) return aria;
    const val = (el.getAttribute("value") || "").trim();
    if (val && val.length <= 60) return val;
    const kids = [...el.childNodes];
    const simple =
      kids.length === 0 ||
      kids.every(
        (n) =>
          n.nodeType === 3 ||
          (n.nodeType === 1 && ["SPAN", "B", "STRONG", "I", "EM", "SVG", "PATH", "DIV"].includes(n.tagName))
      );
    if (simple) {
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (t && t.length <= 60) return t;
    }
    return "";
  }

  function cssPath(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) {
      try {
        return `#${CSS.escape(el.id)}`;
      } catch {
        return `#${el.id}`;
      }
    }
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      let part = cur.tagName.toLowerCase();
      if (cur.classList?.length) {
        const cls = [...cur.classList]
          .filter((c) => c && !/^(ng-|css-|ember-|jsx-)/.test(c))
          .slice(0, 2);
        if (cls.length) {
          try {
            part += "." + cls.map((c) => CSS.escape(c)).join(".");
          } catch {
            part += "." + cls.join(".");
          }
        }
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = [...parent.children].filter((c) => c.tagName === cur.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
      depth += 1;
    }
    return parts.join(" > ");
  }

  function centerPoint(el) {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      width: r.width,
      height: r.height
    };
  }

  /**
   * CDP Input.dispatchMouseEvent needs main-frame viewport CSS coords.
   * getBoundingClientRect() inside an iframe is iframe-local — convert when same-origin.
   */
  function mainViewportPoint(el) {
    const r = el.getBoundingClientRect();
    let x = r.left + r.width / 2;
    let y = r.top + r.height / 2;
    let crossOriginFrame = false;
    try {
      let w = window;
      while (w !== w.top) {
        const fe = w.frameElement;
        if (!fe) {
          crossOriginFrame = true;
          break;
        }
        const fr = fe.getBoundingClientRect();
        x += fr.left;
        y += fr.top;
        w = w.parent;
      }
    } catch {
      crossOriginFrame = true;
    }
    return {
      x: Math.round(x),
      y: Math.round(y),
      width: r.width,
      height: r.height,
      crossOriginFrame,
      inFrame: (() => {
        try {
          return window !== window.top;
        } catch {
          return true;
        }
      })()
    };
  }

  function firePointer(el, type, x, y) {
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: x,
      clientY: y,
      screenX: x,
      screenY: y,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons: type === "pointerup" || type === "mouseup" || type === "touchend" ? 0 : 1
    };
    try {
      el.dispatchEvent(new PointerEvent(type, init));
    } catch {
      /* older */
    }
    if (type === "pointerdown") {
      el.dispatchEvent(new MouseEvent("mousedown", init));
      try {
        const touch = new Touch({
          identifier: 1,
          target: el,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y,
          radiusX: 2.5,
          radiusY: 2.5,
          force: 0.5
        });
        el.dispatchEvent(
          new TouchEvent("touchstart", {
            bubbles: true,
            cancelable: true,
            touches: [touch],
            targetTouches: [touch],
            changedTouches: [touch]
          })
        );
      } catch {
        /* Touch ctor unsupported */
      }
    }
    if (type === "pointerup") {
      el.dispatchEvent(new MouseEvent("mouseup", init));
      el.dispatchEvent(new MouseEvent("click", init));
      try {
        const touch = new Touch({
          identifier: 1,
          target: el,
          clientX: x,
          clientY: y,
          pageX: x,
          pageY: y
        });
        el.dispatchEvent(
          new TouchEvent("touchend", {
            bubbles: true,
            cancelable: true,
            touches: [],
            targetTouches: [],
            changedTouches: [touch]
          })
        );
      } catch {
        /* ignore */
      }
    }
    if (type === "pointermove") {
      el.dispatchEvent(new MouseEvent("mousemove", init));
    }
  }

  async function pressAndHold(el, holdMs) {
    const { x, y } = centerPoint(el);
    try {
      el.scrollIntoView({ block: "center", inline: "center" });
    } catch {
      /* ignore */
    }
    await sleep(120);
    const pt = centerPoint(el);
    const cx = pt.x;
    const cy = pt.y;
    el.focus?.();
    try {
      el.setPointerCapture?.(1);
    } catch {
      /* ignore */
    }
    firePointer(el, "pointerdown", cx, cy);
    const end = Date.now() + holdMs;
    while (Date.now() < end) {
      // tiny jitter — HUMAN/PX watch for hold + micro-movement
      firePointer(el, "pointermove", cx + (Math.random() - 0.5) * 2, cy + (Math.random() - 0.5) * 2);
      await sleep(50);
    }
    firePointer(el, "pointerup", cx, cy);
    try {
      el.releasePointerCapture?.(1);
    } catch {
      /* ignore */
    }
    return { ok: true, holdMs, x: cx, y: cy };
  }

  function clickEl(el) {
    const { x, y } = centerPoint(el);
    el.focus?.();
    firePointer(el, "pointerdown", x, y);
    firePointer(el, "pointerup", x, y);
    try {
      el.click();
    } catch {
      /* ignore */
    }
    return { ok: true };
  }

  function checkEl(el) {
    if (el.type === "checkbox" || el.getAttribute("role") === "checkbox") {
      if (el.checked || el.getAttribute("aria-checked") === "true") {
        return { ok: true, already: true };
      }
      clickEl(el);
      return { ok: true };
    }
    return clickEl(el);
  }

  // Match HUMAN Security / PerimeterX "Press & Hold" and plain Hold buttons
  const HOLD_LABEL_RE =
    /press\s*(&|and)?\s*hold|hold\s*(to|and|&)?\s*(verify|confirm|continue|prove|unlock)|keep\s*holding|long[\s-]?press|hold\s*here|hold\s*button|bold\s*hold|squeeze\s*to|slide\s*to\s*(verify|confirm)|^(hold|holding|hold!|hold\.)$/i;
  const HOLD_STRICT_RE =
    /press\s*(&|and)?\s*hold|hold\s*to\s*(verify|confirm)|^(hold|holding|hold!|hold\.)$|bold\s*hold/i;
  const VERIFY_CLICK_RE =
    /^(i'?m not a robot|not a robot|verify|verify you('?re| are) human|confirm you('?re| are) human|continue|proceed|i am human|human check|prove you('?re| are) human|start verification|begin verification)\b/i;
  /** HUMAN interstitial: "Just checking—you're not an internet bot" → Verify (often needs hold). */
  const INTERNET_BOT_CHALLENGE_RE =
    /internet\s*bot|just\s*checking|prove\s+that\s+you('?re| are)\s+human|click\s+below\s+to\s+prove/i;
  const CHECKBOX_RE =
    /i'?m not a robot|not a robot|verify you|human check|captcha|i am human/i;

  function isBoldLook(el) {
    try {
      const style = window.getComputedStyle(el);
      const w = String(style.fontWeight || "");
      if (w === "bold" || w === "bolder") return true;
      const n = parseInt(w, 10);
      if (!Number.isNaN(n) && n >= 600) return true;
      if (el.closest("b, strong")) return true;
      if (/bold|heavy|emphasis|primary|cta|hold/i.test(el.className || "")) return true;
    } catch {
      /* ignore */
    }
    return false;
  }

  function isInteractive(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "BUTTON" || tag === "A" || tag === "LABEL") return true;
    if (tag === "INPUT") {
      const t = (el.type || "").toLowerCase();
      return ["button", "submit", "checkbox"].includes(t);
    }
    if (el.getAttribute("role") === "button" || el.getAttribute("role") === "checkbox") return true;
    if (el.onclick || el.getAttribute("tabindex") != null) return true;
    if (/btn|button|hold|captcha|challenge/i.test(`${el.className || ""} ${el.id || ""}`)) return true;
    return false;
  }

  function vendorHoldRoots() {
    return [
      ...document.querySelectorAll(
        [
          "#px-captcha",
          "[id*='px-captcha']",
          "[id*='px_captcha']",
          "[class*='px-captcha']",
          "[class*='captcha-container']",
          "[id*='human-captcha']",
          "[class*='human-challenge']",
          "[data-testid*='captcha']",
          "iframe[src*='captcha']",
          "iframe[src*='px-cdn']",
          "iframe[src*='human']",
          "iframe[title*='captcha' i]",
          "iframe[title*='hold' i]"
        ].join(",")
      )
    ].filter(visible);
  }

  /** Walk open shadow roots for Hold labels (HUMAN often nests UI). */
  function deepFindHoldInShadows(root, depth) {
    if (!root || depth > 6) return null;
    try {
      const nodes = root.querySelectorAll
        ? root.querySelectorAll("button, [role='button'], div, span, a, p")
        : [];
      for (const el of nodes) {
        if (!visible(el)) continue;
        const t = shortOwnLabel(el) || labelOf(el);
        if (HOLD_STRICT_RE.test(t) || /press\s*(&|and)?\s*hold/i.test(t)) {
          return { el, label: t.slice(0, 60), score: 130, bold: isBoldLook(el) };
        }
        if (el.shadowRoot) {
          const hit = deepFindHoldInShadows(el.shadowRoot, depth + 1);
          if (hit) return hit;
        }
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  /**
   * #px-captcha is the real HUMAN widget — prefer it over any random "Hold" text.
   * Returns main-viewport coords safe for CDP.
   */
  function locatePxCaptchaWidget(preferredHoldMs) {
    const base = Math.max(30000, Number(preferredHoldMs) || 90000);
    const roots = vendorHoldRoots();
    for (const el of roots) {
      if (el.tagName === "IFRAME") {
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        return {
          ok: true,
          found: true,
          x: Math.round(cx),
          y: Math.round(r.top + r.height * 0.58),
          width: r.width,
          height: r.height,
          holdMs: base,
          selector: cssPath(el),
          label: "px-captcha-iframe",
          score: 200,
          kind: "hold",
          via: "px-iframe",
          inFrame: false,
          crossOriginFrame: false,
          points: [
            { x: Math.round(cx), y: Math.round(r.top + r.height * 0.42) },
            { x: Math.round(cx), y: Math.round(r.top + r.height * 0.55) },
            { x: Math.round(cx), y: Math.round(r.top + r.height * 0.68) }
          ]
        };
      }
      // Prefer deepest clickable inside #px-captcha, else the root itself
      const shadowHit = el.shadowRoot ? deepFindHoldInShadows(el.shadowRoot, 0) : null;
      const inner =
        shadowHit?.el ||
        [...el.querySelectorAll("button, [role='button'], div, span")].find((n) => {
          const t = shortOwnLabel(n) || labelOf(n);
          return HOLD_STRICT_RE.test(t) || /press\s*(&|and)?\s*hold/i.test(t);
        }) ||
        el;
      try {
        inner.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      } catch {
        try {
          inner.scrollIntoView({ block: "center" });
        } catch {
          /* ignore */
        }
      }
      const pt = mainViewportPoint(inner);
      if (pt.crossOriginFrame) continue;
      const r = inner.getBoundingClientRect();
      return {
        ok: true,
        found: true,
        x: pt.x,
        y: pt.y,
        width: r.width,
        height: r.height,
        holdMs: base,
        selector: cssPath(el),
        label: shadowHit?.label || shortOwnLabel(inner) || "px-captcha",
        score: 200,
        kind: "hold",
        via: "px-captcha",
        inFrame: false,
        crossOriginFrame: false,
        points: [
          { x: pt.x, y: pt.y },
          { x: pt.x, y: Math.round(r.top + r.height * 0.65) },
          { x: pt.x, y: Math.round(r.top + r.height * 0.4) }
        ]
      };
    }
    return null;
  }

  function candidateNodes() {
    const fromVendor = [];
    for (const root of vendorHoldRoots()) {
      if (root.tagName === "IFRAME") continue; // can't reach cross-origin iframe DOM
      fromVendor.push(
        ...root.querySelectorAll(
          'button, [role="button"], div, span, a, input[type="button"], label'
        )
      );
      fromVendor.push(root);
    }
    const general = [
      ...document.querySelectorAll(
        'button, [role="button"], input[type="button"], input[type="submit"], input[type="checkbox"], [role="checkbox"], a, div[role="button"], span[role="button"], label, div[class*="hold" i], div[class*="captcha" i], span[class*="hold" i]'
      )
    ];
    return [...new Set([...fromVendor, ...general])].filter(visible);
  }

  function holdScore(el, label) {
    const t = String(label || "").trim();
    if (t.length > 80) return 0;
    let score = 0;
    if (/press\s*&\s*hold/i.test(t)) score += 120;
    else if (/press\s*and\s*hold/i.test(t)) score += 115;
    else if (/^(hold|holding|hold!|hold\.)$/i.test(t)) score += 100;
    else if (HOLD_STRICT_RE.test(t)) score += 90;
    else if (HOLD_LABEL_RE.test(t)) score += 60;
    else if (/px-captcha|human-challenge|captcha/i.test(el.id + " " + (el.className || ""))) score += 50;
    else return 0;
    if (isBoldLook(el)) score += 20;
    if (isInteractive(el)) score += 25;
    const r = el.getBoundingClientRect();
    if (r.width >= 80 && r.height >= 36) score += 15;
    if (r.width >= 120 && r.height >= 48) score += 10;
    return score;
  }

  function findHoldTargets() {
    const hits = candidateNodes()
      .map((el) => {
        const own = shortOwnLabel(el);
        const label = (own || labelOf(el)).slice(0, 80);
        const score = holdScore(el, label);
        return { el, label, score, bold: isBoldLook(el) };
      })
      .filter(({ score }) => score >= 50)
      .sort((a, b) => b.score - a.score || a.label.length - b.label.length);

    const seen = new Set();
    const out = [];
    for (const hit of hits) {
      if (seen.has(hit.el)) continue;
      if (out.some((o) => o.el.contains(hit.el))) continue;
      seen.add(hit.el);
      out.push(hit);
    }
    return out.slice(0, 10);
  }

  function findVerifyClicks() {
    return candidateNodes()
      .map((el) => ({ el, label: labelOf(el) }))
      .filter(({ el, label }) => {
        if (HOLD_LABEL_RE.test(label) || HOLD_STRICT_RE.test(label)) return false;
        if (el.tagName === "INPUT" && el.type === "checkbox") return false;
        return VERIFY_CLICK_RE.test(label);
      })
      .filter(({ label }) => label.length < 80)
      .slice(0, 12);
  }

  function findCheckboxes() {
    return candidateNodes()
      .map((el) => ({ el, label: labelOf(el) }))
      .filter(({ el, label }) => {
        const isBox =
          (el.tagName === "INPUT" && el.type === "checkbox") ||
          el.getAttribute("role") === "checkbox";
        if (!isBox) return false;
        return CHECKBOX_RE.test(label);
      })
      .slice(0, 8);
  }

  function pageHasHoldChallengeText() {
    const title = (document.title || "").trim();
    const text = (document.body?.innerText || "").slice(0, 4000);
    const blob = `${title}\n${text}`;
    // Do NOT match bare "before we continue" — Change.org marketing copy
    // false-triggers wipe loops on a clean sign form (runCount stuck).
    return (
      /press\s*(&|and)?\s*hold/i.test(blob) ||
      /hold to verify/i.test(blob) ||
      /hold to confirm/i.test(blob) ||
      /confirm you are\s*(a\s*)?human/i.test(blob) ||
      /\bbold\s*hold\b/i.test(blob) ||
      /keep holding/i.test(blob) ||
      INTERNET_BOT_CHALLENGE_RE.test(blob)
    );
  }

  /** Visible guest sign form = page is fillable; do not treat as hold. */
  function pageHasOpenSignForm() {
    try {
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
    } catch {
      return false;
    }
  }

  function pageStillChallenged() {
    const title = (document.title || "").trim();
    const text = (document.body?.innerText || "").slice(0, 4000);
    const blob = `${title}\n${text}`;
    return (
      /Just a moment/i.test(title) ||
      /Checking your browser/i.test(blob) ||
      /verify you are human/i.test(blob) ||
      /are you a robot/i.test(blob) ||
      /internet\s*bot/i.test(blob) ||
      pageHasHoldChallengeText() ||
      /unusual activity/i.test(blob) ||
      /Enable JavaScript and cookies/i.test(blob) ||
      (/please try again/i.test(blob) && /hold|verify/i.test(blob))
    );
  }

  function pageHasChallengeUi() {
    if (findHoldTargets().length) return true;
    if (vendorHoldRoots().length) return true;
    if (findVerifyClicks().length) return true;
    if (findCheckboxes().length) return true;
    return pageStillChallenged();
  }

  /** Captcha / HUMAN often lives in a cross-origin iframe — hold the iframe center. */
  function locateCaptchaIframe(preferredHoldMs) {
    const challenge = pageHasHoldChallengeText();
    const iframes = [...document.querySelectorAll("iframe")].filter(visible);
    let best = null;
    for (const f of iframes) {
      const meta = `${f.src || ""} ${f.title || ""} ${f.id || ""} ${f.name || ""} ${f.className || ""}`;
      let score = 0;
      if (/px-captcha|human\.security|perimeterx|human-captcha|client\.px/i.test(meta)) score += 120;
      else if (/captcha|challenge|hold|arkose|hcaptcha|funcaptcha/i.test(meta)) score += 80;
      else if (challenge) {
        // Overlay iframe with no useful src (blob/about:blank) during Hold challenge
        const r0 = f.getBoundingClientRect();
        if (r0.width >= 140 && r0.height >= 60) score += 55;
        else continue;
      } else continue;
      const r = f.getBoundingClientRect();
      if (r.width < 50 || r.height < 40) continue;
      if (r.width >= 200) score += 15;
      if (r.height >= 80) score += 10;
      // Prefer iframes near viewport center (typical modal)
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const dx = Math.abs(cx - window.innerWidth / 2);
      const dy = Math.abs(cy - window.innerHeight / 2);
      if (dx < window.innerWidth * 0.35 && dy < window.innerHeight * 0.4) score += 20;
      if (!best || score > best.score) {
        best = {
          ok: true,
          found: true,
          // Hold button is usually mid/lower in the widget
          x: Math.round(cx),
          y: Math.round(r.top + r.height * 0.58),
          width: r.width,
          height: r.height,
          holdMs: Math.max(90000, Number(preferredHoldMs) || 90000),
          selector: cssPath(f),
          label: "captcha-iframe",
          bold: false,
          score,
          kind: "hold",
          via: "iframe",
          inFrame: false,
          crossOriginFrame: false,
          points: [
            { x: Math.round(cx), y: Math.round(r.top + r.height * 0.45) },
            { x: Math.round(cx), y: Math.round(r.top + r.height * 0.58) },
            { x: Math.round(cx), y: Math.round(r.top + r.height * 0.7) }
          ]
        };
      }
    }
    return best;
  }

  /** Return best hold target geometry for trusted CDP mouse hold (background). */
  function locateHoldTarget(preferredHoldMs) {
    const base = Math.max(30000, Number(preferredHoldMs) || 90000);
    const inTop = (() => {
      try {
        return window === window.top;
      } catch {
        return false;
      }
    })();

    // 1) HUMAN #px-captcha first — most reliable target on Change.org
    if (inTop) {
      const px = locatePxCaptchaWidget(base);
      if (px?.found) return px;
    }

    const targets = findHoldTargets();
    if (targets.length) {
      const top = targets[0];
      try {
        top.el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
      } catch {
        try {
          top.el.scrollIntoView({ block: "center", inline: "center" });
        } catch {
          /* ignore */
        }
      }
      const pt = mainViewportPoint(top.el);
      // Cross-origin iframe local coords are useless for CDP — parent must click the iframe
      if (pt.crossOriginFrame) {
        return {
          ok: false,
          found: false,
          reason: "cross-origin-frame",
          inFrame: true,
          label: top.label.slice(0, 60),
          score: top.score
        };
      }
      const holdMs =
        top.score >= 100 || /press\s*(&|and)?\s*hold/i.test(top.label)
          ? Math.max(base, 90000)
          : Math.max(base, 60000);
      return {
        ok: true,
        found: true,
        x: pt.x,
        y: pt.y,
        width: pt.width,
        height: pt.height,
        holdMs,
        selector: cssPath(top.el),
        label: top.label.slice(0, 60),
        bold: !!top.bold,
        score: top.score,
        kind: "hold",
        via: pt.inFrame ? "button-framed" : "button",
        inFrame: pt.inFrame,
        crossOriginFrame: false
      };
    }

    // Iframe / vendor roots only make sense in the top document
    if (inTop) {
      const iframeHit = locateCaptchaIframe(base);
      if (iframeHit) {
        iframeHit.holdMs = base;
        return iframeHit;
      }

      const roots = vendorHoldRoots().filter((el) => el.tagName !== "IFRAME");
      if (roots.length) {
        const el = roots[0];
        try {
          el.scrollIntoView({ block: "center", inline: "center" });
        } catch {
          /* ignore */
        }
        const pt = mainViewportPoint(el);
        return {
          ok: true,
          found: true,
          x: pt.x,
          y: pt.y,
          width: pt.width,
          height: pt.height,
          holdMs: base,
          selector: cssPath(el),
          label: "px-captcha-root",
          bold: false,
          score: 80,
          kind: "hold",
          via: "vendor-root",
          inFrame: false,
          crossOriginFrame: false
        };
      }
    }

    // Shadow-only Hold (no #px-captcha id)
    const deep = deepFindHoldInShadows(document, 0);
    if (deep?.el) {
      const pt = mainViewportPoint(deep.el);
      if (!pt.crossOriginFrame) {
        return {
          ok: true,
          found: true,
          x: pt.x,
          y: pt.y,
          width: pt.width,
          height: pt.height,
          holdMs: base,
          selector: cssPath(deep.el),
          label: deep.label,
          score: deep.score,
          kind: "hold",
          via: "shadow",
          inFrame: false,
          crossOriginFrame: false
        };
      }
    }

    return {
      ok: false,
      found: false,
      reason: "no-hold-button",
      inFrame: !inTop,
      challengeText: pageHasHoldChallengeText()
    };
  }

  async function tryLearned(memory) {
    const tips = Array.isArray(memory) ? memory : [];
    const tried = [];
    for (const tip of tips.slice(0, 8)) {
      if (!tip?.selector) continue;
      let el = null;
      try {
        el = document.querySelector(tip.selector);
      } catch {
        continue;
      }
      if (!el || !visible(el)) continue;
      // Change.org / HUMAN Press & Hold often needs ~30s+
      const holdMs = Math.max(30000, Number(tip.holdMs) || 32000);
      if (tip.kind === "hold") {
        await pressAndHold(el, holdMs);
        tried.push({ kind: "hold", selector: tip.selector, holdMs, learned: true });
      } else if (tip.kind === "checkbox") {
        checkEl(el);
        tried.push({ kind: "checkbox", selector: tip.selector, learned: true });
      } else {
        clickEl(el);
        tried.push({ kind: "click", selector: tip.selector, learned: true });
      }
      await sleep(900);
      if (!pageStillChallenged()) {
        return { ok: true, cleared: true, via: "learned", strategy: tried[tried.length - 1], tried };
      }
    }
    return { ok: false, tried };
  }

  async function discoverAndClear(preferredHoldMs) {
    const baseHoldMs = Math.max(30000, Number(preferredHoldMs) || 32000);
    const tried = [];

    for (const hit of findHoldTargets()) {
      const { el, label, bold, score } = hit;
      const selector = cssPath(el);
      const holdMs =
        score >= 100 || /press\s*(&|and)?\s*hold/i.test(label)
          ? Math.max(baseHoldMs, 32000)
          : Math.max(baseHoldMs, 30000);
      const held = await pressAndHold(el, holdMs);
      tried.push({
        kind: "hold",
        selector,
        holdMs,
        label: label.slice(0, 60),
        bold: !!bold,
        score,
        x: held.x,
        y: held.y
      });
      await sleep(1500);
      if (!pageStillChallenged()) {
        return {
          ok: true,
          cleared: true,
          via: /press\s*(&|and)?\s*hold/i.test(label) ? "press-and-hold" : bold ? "bold-hold" : "hold",
          strategy: {
            kind: "hold",
            selector,
            holdMs,
            label: label.slice(0, 60),
            bold: !!bold,
            x: held.x,
            y: held.y
          },
          tried
        };
      }
    }

    for (const { el, label } of findCheckboxes()) {
      const selector = cssPath(el);
      checkEl(el);
      tried.push({ kind: "checkbox", selector, label: label.slice(0, 60) });
      await sleep(1000);
      if (!pageStillChallenged()) {
        return {
          ok: true,
          cleared: true,
          via: "checkbox",
          strategy: { kind: "checkbox", selector, label: label.slice(0, 60) },
          tried
        };
      }
    }

    for (const { el, label } of findVerifyClicks()) {
      const selector = cssPath(el);
      clickEl(el);
      tried.push({ kind: "click", selector, label: label.slice(0, 60) });
      await sleep(1000);
      if (!pageStillChallenged()) {
        return {
          ok: true,
          cleared: true,
          via: "click",
          strategy: { kind: "click", selector, label: label.slice(0, 60) },
          tried
        };
      }
    }

    const holdTry = tried.find((t) => t.kind === "hold");
    if (holdTry) {
      await sleep(1500);
      return {
        ok: true,
        cleared: !pageStillChallenged(),
        via: "hold-attempted",
        strategy: holdTry,
        tried,
        stillChallenged: pageStillChallenged(),
        needsTrusted: true
      };
    }

    return {
      ok: false,
      cleared: false,
      via: "none",
      tried,
      stillChallenged: pageStillChallenged(),
      hasUi: pageHasChallengeUi(),
      needsTrusted: pageHasHoldChallengeText() || !!vendorHoldRoots().length
    };
  }

  async function clearBot(opts = {}) {
    const memory = opts.memory || window.__freshSessionBotMemory || [];
    const holdMs = Math.max(30000, Number(opts.holdMs) || 32000);

    if (!pageHasChallengeUi() && !pageStillChallenged()) {
      return { ok: true, cleared: true, via: "already-clear", strategy: null, tried: [] };
    }

    const learned = await tryLearned(memory);
    if (learned.ok && learned.cleared) return learned;

    const discovered = await discoverAndClear(holdMs);
    await sleep(Math.max(800, Math.min(holdMs, 2500)));
    discovered.stillChallenged = pageStillChallenged();
    if (discovered.ok && !discovered.stillChallenged) discovered.cleared = true;
    // Always attach locate info so background can do a trusted CDP hold
    discovered.locate = locateHoldTarget(holdMs);
    return discovered;
  }

  window.__freshSessionClearBot = clearBot;
  window.__freshSessionLocateHold = locateHoldTarget;
  window.__freshSessionBotHasChallenge = () => pageHasChallengeUi() || pageStillChallenged();
  window.__freshSessionFindHoldTargets = () =>
    findHoldTargets().map(({ label, bold, score }) => ({
      label: label.slice(0, 60),
      bold,
      score
    }));
  window.__freshSessionScanHold = () => {
    const targets = findHoldTargets();
    return {
      ok: true,
      count: targets.length,
      challengeText: pageHasHoldChallengeText(),
      targets: targets.slice(0, 5).map((t) => ({
        label: t.label.slice(0, 60),
        bold: t.bold,
        score: t.score
      }))
    };
  };

  let watchBusy = false;
  let lastAutoHoldAt = 0;
  let lastHitNotifyAt = 0;
  const AUTO_HOLD_COOLDOWN_MS = 38000; // don't restart mid ~30s hold

  function notifyHoldHit(payload) {
    try {
      chrome.runtime.sendMessage({ type: "holdChallengeHit", host: location.hostname, ...payload });
    } catch {
      /* ignore */
    }
  }

  async function maybeAutoHold() {
    if (watchBusy) return;
    if (Date.now() - lastAutoHoldAt < AUTO_HOLD_COOLDOWN_MS) return;
    // Clean sign form open → never ping background (was freezing runCount via wipe).
    if (pageHasOpenSignForm() && !pageHasHoldChallengeText()) return;
    const hasText = pageHasHoldChallengeText();
    const targets = findHoldTargets().filter((t) => t.score >= 80);
    if (!hasText && !targets.length) return;

    // Ping background for ~32s trusted hold — don't double-hold with synthetic events
    if (Date.now() - lastHitNotifyAt < 2500) return;
    lastHitNotifyAt = Date.now();
    lastAutoHoldAt = Date.now();
    const top = targets[0];
    notifyHoldHit({
      needsTrusted: true,
      cleared: false,
      strategy: top
        ? {
            kind: "hold",
            selector: cssPath(top.el),
            holdMs: top.score >= 100 ? 35000 : 32000,
            label: top.label.slice(0, 60),
            bold: !!top.bold
          }
        : { kind: "hold", label: "Press & Hold", holdMs: 32000 }
    });
  }

  // Reinject refreshes these; the once-per-page watcher/listener must call through window.
  window.__freshSessionMaybeAutoHold = maybeAutoHold;

  function startHoldWatcher() {
    if (window.__freshSessionHoldWatcher) return;
    window.__freshSessionHoldWatcher = true;
    const kick = () => {
      const fn = window.__freshSessionMaybeAutoHold;
      if (typeof fn === "function") fn().catch(() => {});
    };
    kick();
    const obs = new MutationObserver(() => {
      clearTimeout(window.__freshSessionHoldWatchTimer);
      window.__freshSessionHoldWatchTimer = setTimeout(kick, 300);
    });
    obs.observe(document.documentElement || document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
    setInterval(kick, 2500);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startHoldWatcher, { once: true });
  } else {
    startHoldWatcher();
  }

  if (!window.__freshSessionBotClearListener) {
    window.__freshSessionBotClearListener = true;
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg?.type === "clearBot") {
        const fn = window.__freshSessionClearBot;
        if (typeof fn !== "function") {
          sendResponse({ ok: false, error: "clearBot missing" });
          return true;
        }
        fn({ memory: msg.memory, holdMs: msg.holdMs })
          .then((r) => sendResponse(r))
          .catch((err) => sendResponse({ ok: false, error: String(err) }));
        return true;
      }
      if (msg?.type === "locateHold") {
        const fn = window.__freshSessionLocateHold;
        sendResponse(typeof fn === "function" ? fn(msg.holdMs) : { found: false });
        return true;
      }
      if (msg?.type === "scanHold") {
        const fn = window.__freshSessionScanHold;
        sendResponse(
          typeof fn === "function"
            ? fn()
            : { ok: false, error: "scanHold missing", count: 0, targets: [] }
        );
        return true;
      }
      return false;
    });
  }
})();
