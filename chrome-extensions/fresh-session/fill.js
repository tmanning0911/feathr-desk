/**
 * Injected on demand. Fills Norwalk CT identity, submits, and resets forms
 * (including Google Forms).
 */
(function () {
  // Re-injected often; always refresh function implementations.

  const FIELD_RULES = [
    {
      key: "firstName",
      patterns: [
        /\bgiven[-_ ]?name\b/i,
        /\bfirst[-_ ]?name\b/i,
        /\bfirst\s*name\b/i,
        /\bfname\b/i,
        /\bfirstname\b/i,
        /\byour\s+first\b/i
      ]
    },
    {
      key: "lastName",
      patterns: [
        /\bfamily[-_ ]?name\b/i,
        /\blast[-_ ]?name\b/i,
        /\blast\s*name\b/i,
        /\bsurname\b/i,
        /\blname\b/i,
        /\blastname\b/i,
        /\byour\s+last\b/i
      ]
    },
    {
      key: "email",
      patterns: [/\be[-_ ]?mail\b/i, /\bemail\s*address\b/i, /\bemail\b/i]
    },
    {
      key: "street",
      patterns: [
        /\bstreet[-_ ]?address\b/i,
        /\baddress[-_ ]?line[-_ ]?1\b/i,
        /\baddress[-_ ]?line1\b/i,
        /\baddress1\b/i,
        /\baddr1\b/i,
        /\bstreet\b/i,
        /\bmailing\s+street\b/i,
        /\bhome\s+street\b/i,
        /\bresidential\s+address\b/i,
        /\bstreet\s+name\b/i
      ]
    },
    {
      key: "cityStateZip",
      patterns: [
        /\bcity\s*[\/&,]\s*state\b/i,
        /\bcity\s+state\s*(?:and|&)?\s*zip\b/i,
        /\bcity\s*[\/,]\s*st(?:ate)?\s*[\/,]\s*zip\b/i
      ]
    },
    {
      key: "city",
      patterns: [
        /\baddress[-_ ]?level2\b/i,
        /\bcity\b/i,
        /\btown\b/i,
        /\bmunicipality\b/i,
        /\blocation\b/i,
        /\bwhere\s+(?:are\s+you|do\s+you\s+live|from)\b/i,
        /\byour\s+city\b/i,
        /\bhome\s+city\b/i
      ]
    },
    {
      key: "location",
      patterns: [
        /\bcity\s*[\/&,]\s*state(?:\s*[\/&,]\s*zip)?\b/i,
        /\bfull\s+address\b/i,
        /\bmailing\s+address\b/i,
        /\bhome\s+address\b/i,
        // Bare "address" only when not street-line / address-level*
        /\baddress\b(?![-_ ]?(?:level|line))/i
      ]
    },
    {
      key: "state",
      patterns: [
        /\baddress[-_ ]?level1\b/i,
        /\bstate[-_ ]?code\b/i,
        /\bstatecode\b/i,
        /\bstate\b/i,
        /\bprovince\b/i,
        /\bregion\b/i
      ]
    },
    {
      key: "zip",
      patterns: [
        /\bpostal[-_ ]?code\b/i,
        /\bpostalcode\b/i,
        /\bzip[-_ ]?code\b/i,
        /\bzip\s*code\b/i,
        /\bzipcode\b/i,
        /\bpost[-_ ]?code\b/i,
        /\bzip\b/i
      ]
    },
    {
      key: "comment",
      patterns: [
        /\bwhy\s+are\s+you\s+signing\b/i,
        /\breason\s+for\s+signing\b/i,
        /\badd\s+(a\s+)?comment\b/i,
        /\byour\s+comment\b/i,
        /\bsupport\s+message\b/i,
        /\bsignform[-_]?comment\b/i
      ]
    }
  ];

  function blobFor(el) {
    const bits = [
      el.name,
      el.id,
      el.placeholder,
      el.getAttribute("autocomplete"),
      el.getAttribute("aria-label"),
      el.getAttribute("aria-labelledby"),
      el.getAttribute("data-field"),
      el.getAttribute("data-params"),
      el.className
    ];
    const label = labelText(el);
    if (label) bits.push(label);
    const gq = googleQuestionText(el);
    if (gq) bits.push(gq);
    return bits.filter(Boolean).join(" ");
  }

  function labelText(el) {
    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lab) return lab.textContent || "";
      } catch {
        /* ignore */
      }
    }
    const wrap = el.closest("label");
    return wrap ? wrap.textContent || "" : "";
  }

  function googleQuestionText(el) {
    const item =
      el.closest('[role="listitem"]') ||
      el.closest(".Qr7Oae") ||
      el.closest(".geS5n") ||
      el.closest("[data-params]");
    if (!item) return "";
    const heading =
      item.querySelector('[role="heading"]') ||
      item.querySelector(".M7eMe") ||
      item.querySelector(".HoXoMd") ||
      item.querySelector(".freebirdFormviewerComponentsQuestionBaseTitle");
    return heading ? heading.textContent || "" : item.getAttribute("aria-label") || "";
  }

  function matchKey(el) {
    const auto = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (auto === "given-name" || auto === "fname") return "firstName";
    if (auto === "family-name" || auto === "lname") return "lastName";
    if (auto === "email") return "email";
    if (auto === "street-address" || auto === "address-line1") return "street";
    if (auto === "address-level2") return "city";
    if (auto === "address-level1") return "state";
    if (auto === "postal-code") return "zip";
    if ((el.type || "").toLowerCase() === "email") return "email";

    // Change.org / explicit ids
    const idName = `${el.id || ""} ${el.name || ""}`.toLowerCase();
    if (
      /signform-street|street[-_ ]?address|address[-_ ]?line[-_ ]?1|address1|(?:^|[\s_])street(?:$|[\s_])/.test(
        idName
      )
    ) {
      return "street";
    }
    if (/signform-city-input|(?:^|[\s_])city(?:$|[\s_])/.test(idName) && !/country/.test(idName)) {
      return "city";
    }
    if (/signform-state|statecode|state_code|state-code|(?:^|[\s_])state(?:$|[\s_])/.test(idName)) {
      return "state";
    }
    if (/signform-postal|postalcode|postal_code|postal-code|zipcode|zip_code/.test(idName)) {
      return "zip";
    }
    if (/signform-comment|comment|reason|message|why.?sign/.test(idName)) {
      return "comment";
    }

    // Bare textareas on Change.org / iPetitions are usually the support comment
    if (
      el.tagName === "TEXTAREA" &&
      /(change\.org|ipetitions\.com)/i.test(location.hostname)
    ) {
      return "comment";
    }

    const blob = blobFor(el);
    // Prefer street rules before generic "address" → location
    for (const rule of FIELD_RULES) {
      if (rule.patterns.some((re) => re.test(blob))) return rule.key;
    }
    return null;
  }

  /** Change.org: location is collapsed until you click the detected-location button. */
  function openChangeOrgLocationEditor() {
    const btn = [...document.querySelectorAll("button")].find((b) => {
      const aria = b.getAttribute("aria-label") || "";
      const text = b.textContent || "";
      return (
        /location was detected/i.test(aria) ||
        /click to change (it|your location)/i.test(aria) ||
        (/united states/i.test(text) && /\d{5}/.test(text))
      );
    });
    if (!btn) return { ok: false, reason: "no-location-button" };
    btn.click();
    return { ok: true, aria: btn.getAttribute("aria-label") || "" };
  }

  function fillChangeOrgLocation(identity) {
    const city = identity.city || "Norwalk";
    const state = identity.state || "CT";
    const zip = identity.zip || "06854";
    const street = identity.street || identity.address1 || null;
    let hits = 0;

    openChangeOrgLocationEditor();

    const streetEl =
      document.getElementById("signform-street-input") ||
      document.querySelector('input[name="street"]') ||
      document.querySelector('input[name="address"]') ||
      document.querySelector('input[name="address1"]') ||
      document.querySelector('input[aria-label="Street address"]') ||
      document.querySelector('input[autocomplete="street-address"]') ||
      document.querySelector('input[autocomplete="address-line1"]');
    if (street && streetEl && setValue(streetEl, street, { force: true })) hits += 1;

    const cityEl =
      document.getElementById("signform-city-input") ||
      document.querySelector('input[name="city"]') ||
      document.querySelector('input[aria-label="City"]');
    if (cityEl && setValue(cityEl, city, { force: true })) hits += 1;

    const stateSelect =
      document.querySelector('select[name="stateCode"]') ||
      document.querySelector('select[name="state"]');
    if (stateSelect && setValue(stateSelect, state, { force: true })) hits += 1;

    // Custom state button (visual) — click then pick CT if list opens
    const stateBtn =
      document.getElementById("signform-state-input") ||
      document.querySelector('button[aria-label="State"]');
    if (stateBtn) {
      stateBtn.click();
      const opt = [...document.querySelectorAll('[role="option"], li, button')].find((o) => {
        const t = (o.textContent || "").trim();
        return t === "CT" || t === "Connecticut";
      });
      if (opt) {
        opt.click();
        hits += 1;
      } else if (stateSelect) {
        // close stray menu
        document.body.click();
      }
    }

    const zipEl =
      document.getElementById("signform-postal-code-input") ||
      document.querySelector('input[name="postalCode"]') ||
      document.querySelector('input[aria-label="Zip code"]');
    if (zipEl && setValue(zipEl, zip, { force: true })) hits += 1;

    const countrySelect = document.querySelector('select[name="countryCode"]');
    if (countrySelect && countrySelect.value !== "US") {
      setValue(countrySelect, "US", { force: true });
    }

    return { ok: hits > 0, hits, city, state, zip };
  }

  /**
   * Fill an already-visible reason/comment box only.
   * Never click "Leave a comment" / auth walls — that triggers Change.org sign-in.
   */
  function fillChangeOrgComment(identity) {
    const text = identity?.comment ? String(identity.comment).trim() : "";
    if (!text) return { ok: true, hits: 0, skipped: true, reason: "no-comment-this-run" };

    const candidates = [
      document.getElementById("signform-comment"),
      document.querySelector('textarea[name="comment"]'),
      document.querySelector('textarea[name="reason"]'),
      document.querySelector('textarea[aria-label*="comment" i]'),
      document.querySelector('textarea[aria-label*="Why are you signing" i]'),
      document.querySelector('textarea[placeholder*="comment" i]'),
      document.querySelector('textarea[placeholder*="Why are you signing" i]'),
      ...document.querySelectorAll("textarea")
    ].filter(Boolean);

    let hits = 0;
    const seen = new Set();
    for (const el of candidates) {
      if (seen.has(el)) continue;
      seen.add(el);
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 20 || r.height < 12) continue;
      // Skip tiny / hidden auth-adjacent boxes
      const wrap = `${el.id || ""} ${el.name || ""} ${el.getAttribute("aria-label") || ""} ${el.placeholder || ""}`;
      if (/password|login|sign[-_ ]?in/i.test(wrap)) continue;
      if (setValue(el, text, { force: true })) hits += 1;
      if (hits) break;
    }
    return { ok: hits > 0, hits, preview: text.slice(0, 60) };
  }

  function setNativeValue(el, value) {
    const proto =
      el.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) {
      desc.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function setValue(el, value, { force = true } = {}) {
    if (el.disabled) return false;
    // Override preselected / autofilled values even if readOnly (common on geo fields)
    if (el.readOnly && !force) return false;
    const wasReadOnly = el.readOnly;
    if (wasReadOnly) {
      try {
        el.readOnly = false;
      } catch {
        /* ignore */
      }
    }
    const str = String(value);

    if (el.tagName === "SELECT") {
      const want = str.toLowerCase().trim();
      const aliases = new Set([want]);
      if (want === "tn" || want === "tennessee" || want === "tenn" || want === "tenn.") {
        aliases.add("tn");
        aliases.add("tennessee");
        aliases.add("tenn");
        aliases.add("tenn.");
        aliases.add("us-tn");
        aliases.add("usa-tn");
      }
      if (want === "memphis") {
        aliases.add("memphis, tn");
        aliases.add("memphis tn");
      }
      // Also match city from identity when selecting from dropdowns
      if (want.includes(",")) {
        aliases.add(want.split(",")[0].trim());
      }

      const opts = [...el.options];
      let opt =
        opts.find((o) => aliases.has(o.value.toLowerCase().trim())) ||
        opts.find((o) => aliases.has(o.text.trim().toLowerCase())) ||
        opts.find((o) => [...aliases].some((a) => o.value.toLowerCase() === a)) ||
        opts.find((o) => [...aliases].some((a) => o.text.trim().toLowerCase() === a)) ||
        opts.find((o) => [...aliases].some((a) => o.text.toLowerCase().includes(a))) ||
        opts.find((o) => [...aliases].some((a) => o.value.toLowerCase().includes(a)));

      if (!opt) {
        if (wasReadOnly) {
          try {
            el.readOnly = true;
          } catch {
            /* ignore */
          }
        }
        return false;
      }

      el.focus();
      // Clear any preselected option first
      el.selectedIndex = -1;
      opt.selected = true;
      el.value = opt.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      if (wasReadOnly) {
        try {
          el.readOnly = true;
        } catch {
          /* ignore */
        }
      }
      return true;
    }

    try {
      el.scrollIntoView({ block: "center", inline: "nearest" });
    } catch {
      /* ignore */
    }
    el.click();
    el.focus();
    // Wipe preselected / IP-detected value, then write Norwalk CT
    setNativeValue(el, "");
    el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, inputType: "deleteContentBackward" }));
    setNativeValue(el, str);
    el.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        cancelable: true,
        data: str,
        inputType: "insertText"
      })
    );
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "a" }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    if (wasReadOnly) {
      try {
        el.readOnly = true;
      } catch {
        /* ignore */
      }
    }
    return true;
  }

  function valueFor(key, identity) {
    const city = identity.city || "Norwalk";
    const state = identity.state || "CT";
    const stateName = identity.stateName || "Connecticut";
    const zip = identity.zip;
    const street = identity.street || identity.address1 || null;
    if (key === "firstName") return identity.firstName;
    if (key === "lastName") return identity.lastName;
    if (key === "email") return identity.email;
    if (key === "street") return street; // null → skip field
    if (key === "city") return city;
    if (key === "state") return state;
    if (key === "zip") return zip;
    if (key === "comment") {
      return identity.comment ? String(identity.comment) : null;
    }
    if (key === "cityStateZip") {
      return `${city}, ${state} ${zip}`;
    }
    if (key === "location") {
      return (
        identity.location ||
        (street ? `${street}, ${city}, ${state} ${zip}` : `${city}, ${state} ${zip}`)
      );
    }
    if (key === "stateName") return stateName;
    return null;
  }

  function fillGoogleDropdowns(identity, filled) {
    const items = document.querySelectorAll('[role="listitem"], .Qr7Oae, .geS5n');
    for (const item of items) {
      const heading =
        item.querySelector('[role="heading"]') ||
        item.querySelector(".M7eMe") ||
        item.querySelector(".HoXoMd");
      const title = (heading?.textContent || item.getAttribute("aria-label") || "").trim();
      if (!title) continue;

      let key = null;
      let val = null;
      for (const rule of FIELD_RULES) {
        if (rule.patterns.some((re) => re.test(title))) {
          key = rule.key;
          val = valueFor(key, identity);
          if (key === "state") val = identity.stateName || "Connecticut";
          if (key === "city") val = identity.city || "Norwalk";
          if (key === "street") {
            val = identity.street || identity.address1 || null;
          }
          if (key === "cityStateZip") {
            val = `${identity.city || "Norwalk"}, CT ${identity.zip || "06854"}`;
          }
          if (key === "location") {
            const st = identity.street || identity.address1;
            val =
              identity.location ||
              (st
                ? `${st}, ${identity.city || "Norwalk"}, CT ${identity.zip || "06854"}`
                : `${identity.city || "Norwalk"}, CT ${identity.zip || "06854"}`);
          }
          break;
        }
      }
      if (!key || val == null) continue;
      if (item.querySelector("input, textarea")) continue;

      const trigger =
        item.querySelector('[role="listbox"]') ||
        item.querySelector(".MocG8c") ||
        item.querySelector("[aria-haspopup='listbox']");
      if (!trigger) continue;

      // Always re-open even if something is already preselected (e.g. New York)
      trigger.click();
      const want = String(val).toLowerCase();
      const aliases =
        key === "state"
          ? ["tennessee", "tn", "tenn"]
          : key === "city"
            ? [String(identity.city || "memphis").toLowerCase()]
            : [want];

      const options = [...document.querySelectorAll('[role="option"]')];
      const hit =
        options.find((o) => {
          const t = (o.textContent || "").trim().toLowerCase();
          return aliases.some((a) => t === a);
        }) ||
        options.find((o) => {
          const t = (o.textContent || "").toLowerCase();
          return aliases.some((a) => t.includes(a));
        });
      if (hit) {
        hit.click();
        filled[key] = (filled[key] || 0) + 1;
      } else {
        document.body.click();
      }
    }
  }

  function collectFields() {
    const onIpetitions = /ipetitions\.com/i.test(location.hostname);
    const signRoot = onIpetitions
      ? document.querySelector("#sign-form-desktop") ||
        document.querySelector("form.lp-sign-form") ||
        document.querySelector("#sign-form-popup")
      : null;
    const scope = signRoot || document;
    return [...scope.querySelectorAll("input, select, textarea")].filter((el) => {
      const t = (el.type || "").toLowerCase();
      if (["hidden", "password", "submit", "button", "checkbox", "radio", "file", "image"].includes(t)) {
        return false;
      }
      const name = String(el.name || "").toLowerCase();
      // iPetitions honeypot + header search must stay empty
      if (name === "website_url" || name === "q") return false;
      if (el.closest(".ds-header__search-form")) return false;
      return true;
    });
  }

  /** Override any field that already shows a wrong city/state (IP autofill). */
  function overwriteWrongLocationFields(identity) {
    let n = 0;
    for (const el of collectFields()) {
      const key = matchKey(el);
      if (!key || !["street", "city", "state", "zip", "location", "cityStateZip"].includes(key)) continue;
      const cur = (el.value || "").trim();
      if (!cur) continue;
      const looksWrong =
        /memphis|tennessee|nashville|new\s*york|nyc|brooklyn|manhattan|los\s*angeles|chicago|boston/i.test(
          cur
        ) ||
        (key === "city" &&
          identity.city &&
          !new RegExp(identity.city.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(cur)) ||
        (key === "state" && !/^(ct|connecticut|conn\.?)$/i.test(cur));
      if (!looksWrong && key === "zip" && /^06\d{3}$/.test(cur)) continue;
      if (looksWrong || key === "city" || key === "state" || key === "zip") {
        const val = valueFor(key, identity);
        if (val != null && setValue(el, key === "state" && el.tagName === "SELECT" ? identity.stateName || val : val)) {
          n += 1;
        }
      }
    }
    return n;
  }

  function fillForms(identity) {
    // Lock to Connecticut — keep the identity's street/city/ZIP (statewide pool)
    const zip = identity.zip && /^06\d{3}$/.test(String(identity.zip))
      ? identity.zip
      : "06854";
    const city = identity.city || "Norwalk";
    const street = identity.street || identity.address1 || null;
    identity = {
      ...identity,
      street,
      address1: street,
      city,
      state: "CT",
      stateName: "Connecticut",
      zip,
      location:
        identity.location ||
        (street ? `${street}, ${city}, CT ${zip}` : `${city}, CT ${zip}`)
    };

    const filled = {
      firstName: 0,
      lastName: 0,
      email: 0,
      street: 0,
      city: 0,
      state: 0,
      zip: 0,
      cityStateZip: 0,
      location: 0,
      comment: 0
    };
    const matched = [];
    let changeOrg = null;

    // Change.org: must click "detected location" before city/state/zip exist
    if (/change\.org/i.test(location.hostname)) {
      try {
        changeOrg = fillChangeOrgLocation(identity);
        if (changeOrg.hits) {
          filled.city += 1;
          filled.state += 1;
          filled.zip += 1;
        }
      } catch (err) {
        changeOrg = { ok: false, error: String(err) };
      }
      try {
        const c = fillChangeOrgComment(identity);
        if (c.hits) filled.comment += c.hits;
      } catch {
        /* ignore */
      }
    }

    // Fill order: street → state → city → zip (cascading), then name/email, then comment
    const order = [
      "street",
      "state",
      "city",
      "zip",
      "location",
      "cityStateZip",
      "firstName",
      "lastName",
      "email",
      "comment"
    ];
    const fields = collectFields();
    const byKey = {};
    for (const el of fields) {
      const key = matchKey(el);
      if (!key) continue;
      (byKey[key] ||= []).push(el);
    }

    for (const key of order) {
      for (const el of byKey[key] || []) {
        let val = valueFor(key, identity);
        if (key === "state" && el.tagName === "SELECT") {
          const sample = [...el.options]
            .slice(0, 40)
            .map((o) => o.value + " " + o.text)
            .join(" ");
          if (/\bCT\b/.test(sample)) val = "CT";
          else if (/Connecticut/i.test(sample)) val = "Connecticut";
        }
        if (val != null && setValue(el, val, { force: true })) {
          filled[key] = (filled[key] || 0) + 1;
          matched.push(key);
        }
      }
    }

    try {
      fillGoogleDropdowns(identity, filled);
    } catch {
      /* ignore */
    }

    try {
      overwriteWrongLocationFields(identity);
    } catch {
      /* ignore */
    }

    // Second pass for late-rendered Change.org fields
    if (/change\.org/i.test(location.hostname)) {
      try {
        fillChangeOrgLocation(identity);
      } catch {
        /* ignore */
      }
      try {
        const c = fillChangeOrgComment(identity);
        if (c.hits) filled.comment += c.hits;
      } catch {
        /* ignore */
      }
    }

    // iPetitions: force US on country override when present
    if (/ipetitions\.com/i.test(location.hostname)) {
      try {
        const form =
          document.querySelector("#sign-form-desktop") ||
          document.querySelector("form.lp-sign-form");
        const country = form?.querySelector('input[name="country_override"]');
        if (country && setValue(country, "US", { force: true })) {
          matched.push("country");
        }
      } catch {
        /* ignore */
      }
    }

    const total = Object.values(filled).reduce((a, b) => a + b, 0);
    return {
      ok: true,
      filled,
      total,
      matched,
      href: location.href,
      identity,
      overwritten: true,
      changeOrg
    };
  }

  function visibleClickable() {
    return [...document.querySelectorAll("button, input[type='submit'], input[type='button'], div[role='button'], span[role='button'], a")]
      .filter((el) => {
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
  }

  function clickByText(patterns) {
    const nodes = visibleClickable();
    for (const el of nodes) {
      const text = `${el.textContent || ""} ${el.value || ""} ${el.getAttribute("aria-label") || ""}`.trim();
      // Never open leave-comment / auth walls
      if (
        /leave\s+(a\s+)?comment|add\s+(a\s+)?comment|why\s+are\s+you\s+signing|sign\s*in|log\s*in|create\s+an?\s+account|continue\s+with\s+google/i.test(
          text
        )
      ) {
        continue;
      }
      if (patterns.some((re) => re.test(text))) {
        el.click();
        return { ok: true, text: text.slice(0, 80) };
      }
    }
    return { ok: false, error: "No matching control found" };
  }

  /**
   * Change.org guest flow step 1 CTA: yellow "Continue" under name/email
   * (before address verify / final Sign).
   */
  function locateSignFormContinue() {
    // Prefer buttons inside the sign widget
    const widgets = [
      ...document.querySelectorAll(
        '[data-testid*="sign"], [class*="sign"], [class*="Sign"], form, aside, [role="form"]'
      )
    ];
    const scopes = widgets.length ? widgets : [document.body];
    const avoid = [
      /leave\s+(a\s+)?comment/i,
      /sign\s*in/i,
      /log\s*in/i,
      /create\s+an?\s+account/i,
      /continue\s+with\s+google/i,
      /continue\s+with\s+facebook/i,
      /cancel|back|skip|share/i
    ];
    let best = null;
    for (const scope of scopes) {
      const btns = [...scope.querySelectorAll("button, [role='button'], input[type='submit'], a")];
      for (const el of btns) {
        const text = `${el.textContent || ""} ${el.value || ""} ${el.getAttribute("aria-label") || ""}`
          .replace(/\s+/g, " ")
          .trim();
        if (!text || text.length > 40) continue;
        if (avoid.some((re) => re.test(text))) continue;
        if (!/^\s*continue\s*$/i.test(text) && !/^continue$/i.test(text)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 40 || r.height < 20) continue;
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        // Prefer yellow / high-contrast CTAs (Change.org primary)
        const bg = style.backgroundColor || "";
        let score = 50;
        if (/^\s*continue\s*$/i.test(text)) score += 30;
        if (/rgb\(\s*2\d{2}\s*,\s*1\d{2}\s*,\s*\d/.test(bg) || /yellow|#f|#ff|#fc/i.test(bg)) score += 25;
        if (el.disabled) score -= 40;
        const cand = {
          ok: true,
          text: text.slice(0, 40),
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          score,
          needsTrustedClick: true,
          kind: "sign-form-continue"
        };
        if (!best || cand.score > best.score) best = cand;
      }
    }
    if (best) return best;
    // Page-wide fallback: bare Continue
    const hit = locateClickableByPatterns([/^\s*continue\s*$/i], {
      avoid: [/continue\s+with/i, /sign\s*in/i, /google|facebook|apple/i, /cancel|back/i]
    });
    if (!hit) return { ok: false, error: "No sign-form Continue found" };
    return {
      ok: true,
      text: hit.text,
      x: hit.x,
      y: hit.y,
      needsTrustedClick: true,
      kind: "sign-form-continue"
    };
  }

  function locateSubmitButton() {
    const g =
      document.querySelector(".freebirdFormviewerViewNavigationSubmitButton") ||
      document.querySelector('[jsname="M2UYVd"]');
    if (g) {
      const r = g.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return {
          ok: true,
          text: "Google Forms Submit",
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          needsTrustedClick: true
        };
      }
    }

    // iPetitions: prefer the desktop sign form submit
    if (/ipetitions\.com/i.test(location.hostname)) {
      const form =
        document.querySelector("#sign-form-desktop") ||
        document.querySelector("form.lp-sign-form");
      const btn =
        form?.querySelector('button[type="submit"]') ||
        form?.querySelector('input[type="submit"]');
      if (btn) {
        const r = btn.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const text = `${btn.textContent || ""} ${btn.value || ""}`.replace(/\s+/g, " ").trim();
          return {
            ok: true,
            text: text.slice(0, 80) || "Sign petition",
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2),
            needsTrustedClick: true,
            kind: "ipetitions-sign"
          };
        }
      }
    }

    // Change.org guest: yellow Continue is the next step (not Sign yet)
    const cont = locateSignFormContinue();
    if (cont.ok) return cont;

    const hit = locateClickableByPatterns(
      [
        /\bsign\s+this\s+petition\b/i,
        /\bsign\s+petition\b/i,
        /^\s*sign\s*$/i,
        /^\s*submit\s*$/i,
        /\bsubmit\b/i,
        /^\s*send\s*$/i,
        /\bsend response\b/i
      ],
      {
        avoid: [
          /leave\s+(a\s+)?comment/i,
          /sign\s*in/i,
          /log\s*in/i,
          /create\s+an?\s+account/i,
          /continue\s+with\s+google/i,
          /verify your address/i,
          /cancel|back|skip/i
        ]
      }
    );
    if (!hit) return { ok: false, error: "No Sign / Submit / Continue control found" };
    return {
      ok: true,
      text: hit.text,
      x: hit.x,
      y: hit.y,
      needsTrustedClick: true
    };
  }

  function clickSubmit() {
    const loc = locateSubmitButton();
    if (!loc.ok) return loc;
    // Synthetic fallback; background prefers CDP using x/y
    const el = document.elementFromPoint(loc.x, loc.y);
    if (el) forceClick(el);
    return loc;
  }

  function clickSubmitAnother() {
    return clickByText([
      /submit another response/i,
      /submit another/i,
      /another response/i,
      /fill out again/i,
      /start over/i
    ]);
  }

  function resetHtmlForms() {
    let n = 0;
    for (const form of document.querySelectorAll("form")) {
      try {
        form.reset();
        n += 1;
      } catch {
        /* ignore */
      }
    }
    for (const el of collectFields()) {
      if (el.tagName === "SELECT") {
        el.selectedIndex = 0;
      } else {
        setNativeValue(el, "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    return { ok: true, forms: n };
  }

  function clickUseLocation() {
    return clickByText([
      /use\s+(my\s+)?location/i,
      /detect\s+(my\s+)?location/i,
      /current\s+location/i,
      /share\s+location/i,
      /find\s+my\s+location/i,
      /get\s+location/i
    ]);
  }

  function sleepMs(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  /** "Verify your address" gate — needs Places-style suggestion pick, not raw paste. */
  function findVerifyAddressRoot() {
    const nodes = [...document.querySelectorAll("h1, h2, h3, h4, [role='heading'], div, section, form")];
    const heading = nodes.find((el) => /^verify your address$/i.test((el.textContent || "").trim()));
    if (heading) {
      return (
        heading.closest('[role="dialog"]') ||
        heading.closest("form") ||
        heading.closest("section") ||
        heading.parentElement ||
        heading
      );
    }
    // Fallback: page text contains the phrase + an address-ish input nearby
    const body = document.body?.innerText || "";
    if (!/verify your address/i.test(body)) return null;
    return document.body;
  }

  function findVerifyAddressInput(root) {
    const scope = root || document;
    // Change.org uses combobox + nested input for Places
    const inputs = [
      ...scope.querySelectorAll(
        "input:not([type=hidden]):not([type=submit]):not([type=button]), textarea, [role='combobox'] input, [role='combobox']"
      )
    ];
    const scored = inputs
      .map((el) => {
        const blob = `${el.placeholder || ""} ${el.getAttribute("aria-label") || ""} ${el.name || ""} ${el.id || ""} ${el.getAttribute("role") || ""}`.toLowerCase();
        let score = 0;
        if (/address\s*\(123|123 main|physical address|street address|full address|^address$/i.test(blob)) score += 5;
        if (/\baddress\b/.test(blob)) score += 3;
        if (/street|addr|combobox/.test(blob)) score += 2;
        if (el.tagName === "INPUT") score += 1;
        if (el.offsetParent === null && getComputedStyle(el).visibility === "hidden") score -= 10;
        // Prefer the actual input inside a combobox wrapper
        if (el.getAttribute("role") === "combobox" && el.tagName !== "INPUT") {
          const inner = el.querySelector("input") || document.getElementById(el.getAttribute("aria-controls") || "");
          if (inner) return { el: inner, score: score + 2 };
        }
        return { el, score };
      })
      .filter((x) => x.score > 0 && x.el)
      .sort((a, b) => b.score - a.score);
    if (scored[0]) return scored[0].el;
    // Last resort: first visible text/search input in root
    return (
      inputs.find((el) => {
        if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return false;
        const r = el.getBoundingClientRect();
        const typ = (el.type || "text").toLowerCase();
        return r.width > 80 && r.height > 20 && (typ === "text" || typ === "search");
      }) || null
    );
  }

  function addressQueryForVerify(identity) {
    const street = identity?.street || identity?.address1 || "";
    const city = identity?.city || "Norwalk";
    const state = identity?.state || "CT";
    const zip = identity?.zip || "06854";
    if (street) return `${street}, ${city}, ${state} ${zip}`;
    return `${city}, ${state} ${zip}`;
  }

  /** True when the field already holds a Places-resolved address (skip retype). */
  function looksLikePlacesResolved(value) {
    const v = String(value || "").trim();
    if (v.length < 10) return false;
    if (/address\s*\(123|123 main st/i.test(v)) return false;
    // e.g. "2 Hill Court, Norwalk, CT, USA" or "1 Acorn Ln, Norwalk, CT 06854"
    return (
      /,/.test(v) &&
      /\b(CT|Connecticut|USA)\b/i.test(v) &&
      /^\d/.test(v) &&
      !/no options/i.test(v)
    );
  }

  /** Expand Rd/St/Ave so Google Places matches GIS-short corpus streets. */
  function expandStreetAbbrev(street) {
    const s = String(street || "").trim();
    if (!s) return s;
    return s
      .replace(/\bRd\.?\b/gi, "Road")
      .replace(/\bSt\.?\b/gi, "Street")
      .replace(/\bAve\.?\b/gi, "Avenue")
      .replace(/\bDr\.?\b/gi, "Drive")
      .replace(/\bLn\.?\b/gi, "Lane")
      .replace(/\bCt\.?\b/gi, "Court")
      .replace(/\bBlvd\.?\b/gi, "Boulevard")
      .replace(/\bPkwy\.?\b/gi, "Parkway")
      .replace(/\bTer\.?\b/gi, "Terrace")
      .replace(/\bPl\.?\b/gi, "Place");
  }

  /** Fallback queries known to return Places hits in Norwalk / CT. */
  function verifyAddressFallbacks(identity) {
    const city = identity?.city || "Norwalk";
    const zip = identity?.zip || "06854";
    const street = String(identity?.street || identity?.address1 || "").trim();
    const expanded = expandStreetAbbrev(street);
    // Prefer shorter queries first — Places fires more reliably before ZIP/USA noise
    return [
      street || null,
      expanded && expanded !== street ? expanded : null,
      street ? `${street}, ${city}` : null,
      expanded ? `${expanded}, ${city}` : null,
      street ? `${street}, ${city}, CT` : null,
      expanded ? `${expanded}, ${city}, CT` : null,
      street ? `${street}, Norwalk, CT` : null,
      expanded ? `${expanded}, Norwalk, CT` : null,
      addressQueryForVerify(identity),
      // Well-known Norwalk streets Google always resolves
      `125 East Avenue, Norwalk, CT`,
      `1 Belden Avenue, Norwalk, CT`,
      `20 North Main Street, Norwalk, CT`,
      `1 Wall Street, Norwalk, CT`,
      `10 Mott Avenue, Norwalk, CT`,
      `2 Hill Court, Norwalk, CT`,
      `Main Street, Norwalk, CT`,
      `East Avenue, Norwalk, CT`
    ].filter(Boolean);
  }

  function placesHasNoOptions() {
    const t = document.body?.innerText || "";
    return /no options/i.test(t);
  }

  async function typeIntoAddressField(el, text) {
    el.scrollIntoView({ block: "center", inline: "nearest" });
    el.click();
    el.focus();
    // Clear existing
    setNativeValue(el, "");
    el.dispatchEvent(new InputEvent("input", { bubbles: true, cancelable: true, inputType: "deleteContentBackward" }));
    await sleepMs(80);

    // Type in chunks so autocomplete fires (many widgets ignore single paste)
    const str = String(text);
    let built = "";
    for (let i = 0; i < str.length; i++) {
      built += str[i];
      setNativeValue(el, built);
      el.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          data: str[i],
          inputType: "insertText"
        })
      );
      el.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key: str[i], code: "Key" + str[i].toUpperCase() })
      );
      el.dispatchEvent(
        new KeyboardEvent("keyup", { bubbles: true, key: str[i], code: "Key" + str[i].toUpperCase() })
      );
      // Slow enough for Places autocomplete to fire (was too fast → no suggestions)
      if (i % 2 === 1) await sleepMs(45);
      else await sleepMs(28);
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function collectAddressSuggestions() {
    const sels = [
      ".pac-item",
      ".pac-container .pac-item",
      '[class*="autocomplete"] [role="option"]',
      '[class*="suggestion"]',
      '[class*="Places"] li',
      '[role="listbox"] [role="option"]',
      '[role="option"]',
      "ul[data-testid] li",
      "div[data-testid*='suggestion']",
      "div[data-testid*='address'] button",
      "li[data-place-id]"
    ];
    const out = [];
    const seen = new Set();
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        if (seen.has(el)) continue;
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        if (!t || t.length < 5) continue;
        // Skip UI chrome
        if (/verify your address|never used for mail|enter a valid/i.test(t)) continue;
        seen.add(el);
        out.push({ el, text: t });
      }
    }
    return out;
  }

  function pickAddressSuggestion(identity) {
    const city = (identity?.city || "Norwalk").toLowerCase();
    const state = (identity?.state || "CT").toLowerCase();
    const streetBit = String(identity?.street || "")
      .replace(/^\d+\s+/, "")
      .toLowerCase()
      .slice(0, 12);
    const opts = collectAddressSuggestions();
    if (!opts.length) return null;

    const ranked =
      opts.find((o) => {
        const t = o.text.toLowerCase();
        return (
          (streetBit ? t.includes(streetBit) : true) &&
          (t.includes(city) || t.includes("norwalk")) &&
          (t.includes(state) || t.includes("ct") || t.includes("connecticut"))
        );
      }) ||
      opts.find((o) => {
        const t = o.text.toLowerCase();
        return t.includes(city) || t.includes("norwalk") || /\bct\b|connecticut/.test(t);
      }) ||
      opts[0];

    try {
      ranked.el.scrollIntoView({ block: "center", inline: "nearest" });
    } catch {
      /* ignore */
    }
    const r = ranked.el.getBoundingClientRect();
    // Prefer CDP trusted click from background — synthetic often ignored
    forceClick(ranked.el);
    return {
      text: ranked.text,
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      needsTrustedClick: true
    };
  }

  /**
   * Find any visible control by label text — returns viewport coords for CDP.
   * Walks buttons AND generic clickable nodes (div/span with onClick).
   */
  function locateClickableByPatterns(patterns, { avoid = [] } = {}) {
    const candidates = [
      ...document.querySelectorAll(
        "button, [role='button'], input[type='submit'], input[type='button'], a, div, span, p, li"
      )
    ];
    const scored = [];
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.pointerEvents === "none") {
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 10) continue;
      const text = `${el.textContent || ""} ${el.value || ""} ${el.getAttribute("aria-label") || ""}`
        .replace(/\s+/g, " ")
        .trim();
      if (!text || text.length > 80) continue;
      if (avoid.some((re) => re.test(text))) continue;
      const matched = patterns.find((re) => re.test(text));
      if (!matched) continue;
      // Prefer leaf-ish nodes (shorter text)
      let score = 40 - Math.min(30, text.length / 2);
      if (/^button$/i.test(el.tagName) || el.getAttribute("role") === "button") score += 15;
      if (el.disabled || el.getAttribute("aria-disabled") === "true") score -= 25;
      if (matched.source?.includes("continue to")) score += 20;
      if (/sign\s+(this\s+)?petition/i.test(text)) score += 25;
      scored.push({
        el,
        text: text.slice(0, 80),
        score,
        x: Math.round(r.left + r.width / 2),
        y: Math.round(r.top + Math.min(r.height / 2, 22))
      });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored[0] || null;
  }

  function continueButtonLabel(el) {
    return `${el.textContent || ""} ${el.value || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("data-testid") || ""}`
      .replace(/\s+/g, " ")
      .trim();
  }

  function isContinueCandidate(el) {
    const t = continueButtonLabel(el);
    if (!t) return false;
    if (/cancel|back|skip|close|edit|change location|never used|chip.?in|donate|amplify/i.test(t)) {
      return false;
    }
    // Change.org verify step often uses yellow "Sign petition" (not Continue)
    return (
      /sign(\s+this)?\s+petition/i.test(t) ||
      /continue to (the )?next|next page|continue|confirm address|verify address|save address|confirm|next|done|submit/i.test(
        t
      ) ||
      /^(continue|confirm|verify|save|submit|next|done|sign)$/i.test(t)
    );
  }

  function scoreContinueButton(el) {
    const t = continueButtonLabel(el).toLowerCase();
    let score = 0;
    // On verify-address, Sign petition is the real advance CTA
    if (/sign(\s+this)?\s+petition/.test(t)) score += 28;
    if (/continue to (the )?next/.test(t)) score += 20;
    if (/next page/.test(t)) score += 18;
    if (/^continue$/.test(t) || /\bcontinue\b/.test(t)) score += 12;
    if (/\bconfirm\b/.test(t)) score += 8;
    if (/\bnext\b/.test(t)) score += 6;
    if (el.disabled || el.getAttribute("aria-disabled") === "true") score -= 30;
    if (el.offsetParent === null && getComputedStyle(el).visibility === "hidden") score -= 20;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) score -= 15;
    // Prefer yellow / primary-looking buttons near the address field
    try {
      const bg = getComputedStyle(el).backgroundColor || "";
      if (/255,\s*2?0?\d|rgb\(\s*2[2-5]\d/.test(bg) || /#f?e?[b-f][0-9a-f]{0,2}0{0,2}/i.test(bg)) {
        score += 6;
      }
    } catch {
      /* ignore */
    }
    return score;
  }

  function findVerifyContinueButtons(root) {
    const scopes = [root, root?.closest?.('[role="dialog"]'), root?.closest?.("form"), document.body].filter(
      Boolean
    );
    const seen = new Set();
    const hits = [];
    for (const scope of scopes) {
      const btns = [
        ...scope.querySelectorAll(
          "button, [role='button'], input[type='submit'], input[type='button'], a[href], div[role='button']"
        )
      ];
      for (const el of btns) {
        if (seen.has(el) || !isContinueCandidate(el)) continue;
        seen.add(el);
        hits.push({ el, score: scoreContinueButton(el), text: continueButtonLabel(el).slice(0, 60) });
      }
    }
    hits.sort((a, b) => b.score - a.score);
    return hits;
  }

  function forceClick(el) {
    try {
      el.scrollIntoView({ block: "center", inline: "nearest" });
    } catch {
      /* ignore */
    }
    try {
      el.focus();
    } catch {
      /* ignore */
    }
    const rect = el.getBoundingClientRect();
    const x = rect.left + Math.min(rect.width / 2, 40);
    const y = rect.top + Math.min(rect.height / 2, 20);
    const opts = { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, buttons: 1 };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
    try {
      el.click();
    } catch {
      /* ignore */
    }
  }

  /** Viewport CSS coords for CDP trusted click (main frame). */
  function continueTargetCoords(el) {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return null;
    return {
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
      width: Math.round(r.width),
      height: Math.round(r.height),
      text: continueButtonLabel(el).slice(0, 60)
    };
  }

  async function locateVerifyContinue(root, input) {
    let hit = null;
    for (let i = 0; i < 20; i++) {
      const ranked = findVerifyContinueButtons(root || document.body).filter((x) => x.score > 0);
      // Prefer enabled, but keep a disabled candidate as last resort
      hit =
        ranked.find((x) => !x.el.disabled && x.el.getAttribute("aria-disabled") !== "true") ||
        ranked[0] ||
        null;
      if (hit && !hit.el.disabled && hit.el.getAttribute("aria-disabled") !== "true") break;
      if (input) {
        try {
          input.dispatchEvent(new Event("change", { bubbles: true }));
          input.blur();
        } catch {
          /* ignore */
        }
      }
      await sleepMs(280);
    }
    if (!hit) return { ok: false, reason: "no-continue" };
    if (hit.el.disabled) {
      try {
        hit.el.disabled = false;
      } catch {
        /* ignore */
      }
      await sleepMs(120);
    }
    try {
      hit.el.scrollIntoView({ block: "center", inline: "nearest" });
    } catch {
      /* ignore */
    }
    await sleepMs(120);
    const coords = continueTargetCoords(hit.el);
    return {
      ok: !!coords,
      text: hit.text,
      disabled: !!hit.el.disabled,
      score: hit.score,
      ...(coords || {})
    };
  }

  async function clickVerifyAddressContinue(root, input) {
    const located = await locateVerifyContinue(root, input);
    if (!located.ok) {
      if (input) {
        input.focus();
        input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", code: "Enter" }));
        input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Enter", code: "Enter" }));
      }
      return located;
    }

    const ranked = findVerifyContinueButtons(root || document.body).filter((x) => x.score > 0);
    const el = ranked[0]?.el;
    if (el) forceClick(el);
    await sleepMs(350);

    return {
      ok: true,
      text: located.text,
      x: located.x,
      y: located.y,
      width: located.width,
      height: located.height,
      needsTrustedClick: true
    };
  }

  /**
   * Fill the "Verify your address" modal by typing + picking an autocomplete suggestion.
   * Raw setValue alone fails with "Enter a valid physical address."
   */
  async function fillVerifyAddress(identity) {
    const root = findVerifyAddressRoot();
    if (!root) return { ok: true, skipped: true, reason: "no-verify-modal" };

    const input = findVerifyAddressInput(root);
    if (!input) return { ok: false, error: "verify-address-input-missing" };

    const queries = verifyAddressFallbacks(identity);
    let picked = null;
    let usedQuery = null;

    // Already resolved by a prior attempt — don't wipe/retype (that clears Places state)
    const existing = (input.value || "").trim();
    if (looksLikePlacesResolved(existing)) {
      picked = { text: existing, x: null, y: null, alreadyFilled: true };
      usedQuery = "(already-filled)";
    }

    for (const q of picked ? [] : queries) {
      usedQuery = q;
      await typeIntoAddressField(input, q);
      // Wait for Places suggestions to mount
      await sleepMs(550);
      let suggestion = null;
      for (let w = 0; w < 24; w++) {
        await sleepMs(320);
        if (placesHasNoOptions() && w > 5) break; // try next query
        suggestion = pickAddressSuggestion(identity);
        if (suggestion && !/no options/i.test(suggestion.text || "")) {
          picked = suggestion;
          break;
        }
        // Value may already have been filled by keyboard/autocomplete without a visible list
        const live = (input.value || "").trim();
        if (looksLikePlacesResolved(live) && w > 3) {
          picked = { text: live, x: null, y: null };
          break;
        }
      }
      if (picked) break;

      // Arrow-down + Enter as Places fallback
      input.focus();
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown", code: "ArrowDown" }));
      await sleepMs(160);
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", code: "Enter" }));
      await sleepMs(400);
      const val = (input.value || "").trim();
      if (looksLikePlacesResolved(val) || (val && !/address\s*\(123/i.test(val) && val.length > 10 && /,/.test(val))) {
        picked = { text: val, x: null, y: null };
        break;
      }
    }

    // Give the UI a beat to enable Sign petition / Continue after suggestion pick
    await sleepMs(800);
    const cont = await clickVerifyAddressContinue(root, input);
    // Broad locator — Sign petition is the usual Change.org verify CTA
    const contAlt = locateClickableByPatterns(
      [
        /sign(\s+this)?\s+petition/i,
        /continue to (the )?next/i,
        /next (page|step)/i,
        /^\s*continue\s*$/i,
        /\bcontinue\b/i,
        /^\s*next\s*$/i,
        /^\s*confirm\s*$/i,
        /^\s*sign\s*$/i
      ],
      { avoid: [/continue with google/i, /cancel|back|skip|sign\s*in|chip.?in|donate/i] }
    );

    const stillVerify = /verify your address/i.test(document.body?.innerText || "");
    const pickedText = typeof picked === "string" ? picked : picked?.text || null;
    const err =
      (/enter a valid physical address/i.test(document.body?.innerText || "") && !pickedText) || null;

    return {
      // Background finishes with CDP clicks using suggestion/continue coords
      ok: !!pickedText && !err,
      picked: pickedText,
      suggestion: typeof picked === "object" && picked ? picked : null,
      query: usedQuery,
      continue: cont,
      continueAlt: contAlt
        ? { ok: true, text: contAlt.text, x: contAlt.x, y: contAlt.y, needsTrustedClick: true }
        : null,
      value: (input.value || "").trim(),
      stillVerify,
      error: err ? "Enter a valid physical address" : stillVerify ? "needs-trusted-continue" : null
    };
  }

  window.__freshSessionDoFill = fillForms;
  window.__freshSessionDoSubmit = clickSubmit;
  window.__freshSessionDoSubmitAnother = clickSubmitAnother;
  window.__freshSessionDoResetForms = resetHtmlForms;
  window.__freshSessionDoUseLocation = clickUseLocation;
  window.__freshSessionDoVerifyAddress = fillVerifyAddress;
  window.__freshSessionLocateVerifyContinue = async () => {
    const root = findVerifyAddressRoot() || document.body;
    const input = findVerifyAddressInput(root);
    const located = await locateVerifyContinue(root, input);
    if (located?.ok) return located;
    const alt = locateClickableByPatterns(
      [
        /continue to (the )?next/i,
        /next (page|step)/i,
        /^\s*continue\s*$/i,
        /\bcontinue\b/i,
        /^\s*next\s*$/i
      ],
      { avoid: [/continue with google/i, /cancel|back|skip|sign\s*in/i] }
    );
    if (!alt) return located;
    return { ok: true, text: alt.text, x: alt.x, y: alt.y, method: "text-walk" };
  };
  window.__freshSessionLocateSubmit = locateSubmitButton;
  window.__freshSessionLocateSignFormContinue = locateSignFormContinue;

  // Reinject refreshes window.__freshSessionDo*; once-per-page listener calls through them.
  if (!window.__freshSessionFillListener && typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    window.__freshSessionFillListener = true;
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      try {
        if (msg?.type === "fillIdentity" && msg.identity) {
          const fn = window.__freshSessionDoFill;
          sendResponse(typeof fn === "function" ? fn(msg.identity) : { ok: false, error: "fill missing" });
          return true;
        }
        if (msg?.type === "verifyAddress" && msg.identity) {
          const fn = window.__freshSessionDoVerifyAddress;
          if (typeof fn !== "function") {
            sendResponse({ ok: false, error: "verify missing" });
            return true;
          }
          Promise.resolve(fn(msg.identity)).then(sendResponse).catch((err) =>
            sendResponse({ ok: false, error: String(err) })
          );
          return true;
        }
        if (msg?.type === "clickSubmit") {
          const fn = window.__freshSessionDoSubmit;
          sendResponse(typeof fn === "function" ? fn() : { ok: false, error: "submit missing" });
          return true;
        }
        if (msg?.type === "clickSubmitAnother") {
          const fn = window.__freshSessionDoSubmitAnother;
          sendResponse(typeof fn === "function" ? fn() : { ok: false, error: "submitAnother missing" });
          return true;
        }
        if (msg?.type === "resetForms") {
          const fn = window.__freshSessionDoResetForms;
          sendResponse(typeof fn === "function" ? fn() : { ok: false, error: "reset missing" });
          return true;
        }
      } catch (err) {
        sendResponse({ ok: false, error: String(err) });
        return true;
      }
      return false;
    });
  }
})();
