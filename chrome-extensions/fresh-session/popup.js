const $ = (id) => document.getElementById(id);

/** Popup loads from disk; service worker can stay stale. Remount once per version. */
(async () => {
  const diskV = chrome.runtime.getManifest().version;
  const verEl = $("extVersion");
  if (verEl) verEl.textContent = `v${diskV}`;
  try {
    const { forceReloadedFor } = await chrome.storage.local.get("forceReloadedFor");
    if (forceReloadedFor !== diskV) {
      await chrome.storage.local.set({ forceReloadedFor: diskV });
      chrome.runtime.reload();
      return;
    }
  } catch {
    /* ignore */
  }
})();

function setMsg(text, isErr) {
  const el = $("msg");
  el.textContent = text || "";
  el.classList.toggle("err", !!isErr);
}

function showIdentity(identity) {
  const card = $("identityCard");
  const dl = $("identity");
  if (!identity) {
    card.hidden = true;
    dl.innerHTML = "";
    return;
  }
  card.hidden = false;
  const rows = [
    ["First", identity.firstName],
    ["Last", identity.lastName],
    ["Email", identity.email],
    ["Street", identity.street || identity.address1 || "—"],
    ["City", identity.city || "—"],
    ["State", identity.state],
    ["ZIP", identity.zip],
    ["Loc", identity.location || `${identity.city || ""}, ${identity.state || ""} ${identity.zip || ""}`],
    ["Geo", identity.latitude != null ? `${identity.latitude.toFixed?.(4) ?? identity.latitude}, ${identity.longitude.toFixed?.(4) ?? identity.longitude}` : "—"],
    ["Phase", identity.phase || "—"],
    ["Addr OK", identity.addressValidated === true ? "validated" : identity.addressValidated === false ? "no" : "—"],
    [
      "Comment",
      identity.comment
        ? String(identity.comment).slice(0, 90) + (identity.comment.length > 90 ? "…" : "")
        : "off (no leave-comment / no sign-in)"
    ]
  ];
  dl.innerHTML = rows
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`)
    .join("");
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function summarizeFill(res) {
  const total = res?.fill?.total ?? 0;
  const id = res?.identity;
  if (!id) return "Done.";
  const bits = [];
  bits.push(`Filled ${total}`);
  if (res.submitted) bits.push("submitted");
  else if (res.submit && !res.submit.ok) bits.push("submit missed");
  if (res.resetHow) bits.push(`reset:${res.resetHow}`);
  bits.push(`${id.firstName} ${id.lastName}`);
  if (id.street || id.address1) bits.push(id.street || id.address1);
  bits.push(`${id.city}, ${id.state} ${id.zip}`);
  if (id.phase) bits.push(id.phase);
  return bits.join(" · ");
}

function formatRunStatus(status) {
  const count = Number(status.runCount) || 0;
  const form = status.formUrl
    ? ` Form: ${status.formUrl.replace(/^https?:\/\//, "").slice(0, 36)}…`
    : "";
  const hold = status.botHold;
  const wipe = status.lastWipe;
  const probe = status.cookieProbe;
  const wipeBit = wipe
    ? wipe.verified
      ? ` Wipe: OK (0 left, removed ${wipe.cookiesRemoved || 0}).`
      : ` Wipe: ${wipe.before ?? "?"}→${wipe.after ?? "?"} left.`
    : "";
  const probeBit =
    probe && probe.total >= 0 ? ` Cookies now: ${probe.total} (site ${probe.site}/px ${probe.px}).` : "";
  if (hold?.active) {
    const secs = Math.ceil((hold.remaining || 0) / 1000);
    return `HOLD ${secs}s · ${hold.reason || "cooling down"} · ${count} fills.${form}`;
  }
  if (!status.autoRun) {
    return `Auto-run off · ${count} fills · Norwalk→metro→CT.${wipeBit}${probeBit}${form}`;
  }
  const when = status.lastRunAt
    ? new Date(status.lastRunAt).toLocaleTimeString()
    : "—";
  if (status.lastRunOk === false) {
    return `Auto-run on (2×/min) · ${count} fills. Last try ${when}: ${status.lastRunError || "failed"}${wipeBit}${probeBit}`;
  }
  return `Auto-run on (2×/min) · ${count} fills. Last ${when}.${wipeBit}${probeBit}${form}`;
}

function showCount(n) {
  $("runCount").textContent = String(Number(n) || 0);
}

async function refresh() {
  const status = await chrome.runtime.sendMessage({ type: "getStatus" });
  $("autoWipe").checked = !!status.autoWipe;
  $("autoRun").checked = !!status.autoRun;
  $("keepAwake").checked = status.keepAwake !== false;
  $("botHold").checked = !!status.botHold?.active;
  $("exclude").value = (status.exclude || []).join("\n");
  $("runStatus").textContent = formatRunStatus(status);
  showCount(status.runCount);
  showIdentity(status.lastIdentity);

  if (status.botHold?.active) {
    const secs = Math.ceil((status.botHold.remaining || 0) / 1000);
    $("holdHint").textContent = `Holding ${secs}s — ${status.botHold.reason || "cooling down"}. Toggle off to resume.`;
  } else {
    $("holdHint").textContent = "Pause auto-run cool-down only. Press & Hold is cleared live during auto-run.";
  }

  if (!status.host) {
    $("host").textContent = "Not a normal website";
    $("note").textContent = "Open an http(s) page, then use Wipe / Fill.";
    ["wipeReload", "wipeOnly", "fillOnly", "wipeAndFill", "clearBot"].forEach((id) => {
      $(id).disabled = true;
    });
    return;
  }

  $("host").textContent = status.host;
  const excluded = !!status.excluded;
  $("wipeReload").disabled = excluded;
  $("wipeOnly").disabled = excluded;
  $("wipeAndFill").disabled = false;
  $("fillOnly").disabled = false;
  $("clearBot").disabled = false;
  $("note").textContent = excluded
    ? "Never-wipe host: fill works; wipe is skipped (e.g. Google Forms)."
    : `Hard wipe: site cookies/storage + HUMAN/PX tracker cookies. City/ZIP: Norwalk → metro → CT.${
        status.botLearned ? ` Learned ${status.botLearned} bot clear(s) for this site.` : ""
      }`;
}

async function applyAutoRun() {
  const res = await chrome.runtime.sendMessage({
    type: "setAutoRun",
    autoRun: $("autoRun").checked,
    keepAwake: $("keepAwake").checked
  });
  if (!res?.ok) {
    setMsg(res?.error || "Could not update auto-run", true);
    return;
  }
  if (res.autoRun) {
    setMsg(
      `Auto-run 2× per minute on ${res.host || "this tab"} (waits for address verify). Keep-awake ${
        res.keepAwake ? "on" : "off"
      }.`
    );
  } else {
    setMsg("Auto-run off. Laptop may sleep normally again.");
  }
  await refresh();
}

$("wipeAndFill").addEventListener("click", async () => {
  setMsg("Fill → submit → reset…");
  const res = await chrome.runtime.sendMessage({ type: "fillSubmitReset" });
  if (!res?.ok) {
    setMsg(res?.error || "Cycle failed", true);
    return;
  }
  showIdentity(res.identity);
  if (res.runCount != null) showCount(res.runCount);
  setMsg(summarizeFill(res));
});

$("clearBot").addEventListener("click", async () => {
  setMsg("Press & holding until clear (up to ~90s)… red aim ring should appear on the button.");
  const res = await chrome.runtime.sendMessage({ type: "clearBotNow", holdMs: 90000 });
  if (!res?.ok && !res?.strategy && !res?.locate?.found && !res?.locateDetail?.found) {
    setMsg(
      res?.error ||
        `No Hold button found${res?.locateDetail?.reason ? ` (${res.locateDetail.reason})` : ""}.`,
      true
    );
    await refresh();
    return;
  }
  const bits = [];
  if (res.cleared) bits.push("cleared");
  else bits.push("attempted");
  if (res.via) bits.push(res.via);
  if (res.trusted?.ok) bits.push("trusted-mouse");
  if (res.trusted?.touch) bits.push("touch");
  if (res.aim) bits.push(`aim:(${res.aim.x},${res.aim.y})`);
  if (res.locateDetail?.label || res.locate?.label) {
    bits.push(`"${res.locateDetail?.label || res.locate.label}"`);
  }
  if (res.locateDetail?.via) bits.push(res.locateDetail.via);
  if (res.trusted?.error) bits.push(`err:${res.trusted.error}`);
  if (res.waitMs) bits.push(`waited ${Math.round(res.waitMs / 1000)}s`);
  if (res.learned != null) bits.push(`memory:${res.learned}`);
  setMsg(bits.join(" · ") || "Done.", !res.cleared);
  await refresh();
});

$("fillOnly").addEventListener("click", async () => {
  setMsg("Filling…");
  const res = await chrome.runtime.sendMessage({ type: "fillCurrentTab" });
  if (!res?.ok) {
    setMsg(res?.error || "Fill failed", true);
    return;
  }
  showIdentity(res.identity);
  if (res.runCount != null) showCount(res.runCount);
  setMsg(summarizeFill(res));
});

$("wipeReload").addEventListener("click", async () => {
  setMsg("Hard wiping cookies…");
  const res = await chrome.runtime.sendMessage({ type: "wipeCurrentTab", reload: true });
  if (!res?.ok && !res?.verified && !(res?.cookiesRemoved > 0)) {
    setMsg(res?.error || "Wipe failed", true);
    return;
  }
  setMsg(
    res.verified
      ? `Hard wipe verified (${res.via || "chrome"}) — removed ${res.cookiesRemoved || 0}, 0 left. Reloading…`
      : `Hard wipe (${res.via || "chrome"}) — removed ${res.cookiesRemoved || 0}; ${res.after?.total ?? "?"} left. Reloading…`,
    !res.verified
  );
  await refresh();
});

$("wipeOnly").addEventListener("click", async () => {
  setMsg("Hard wiping cookies…");
  const res = await chrome.runtime.sendMessage({ type: "wipeCurrentTab", reload: false });
  if (!res?.ok && !res?.verified && !(res?.cookiesRemoved > 0)) {
    setMsg(res?.error || "Wipe failed", true);
    await refresh();
    return;
  }
  setMsg(
    res.verified
      ? `Hard wipe verified (${res.via || "chrome"}) — removed ${res.cookiesRemoved || 0}, 0 site/PX cookies left.`
      : `Hard wipe (${res.via || "chrome"}) — removed ${res.cookiesRemoved || 0}; ${res.after?.total ?? "?"} still present.`,
    !res.verified
  );
  await refresh();
});

$("resetCount").addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "resetRunCount" });
  showCount(res?.runCount ?? 0);
  setMsg("Counter reset to 0.");
  await refresh();
});

$("autoWipe").addEventListener("change", async () => {
  await chrome.storage.sync.set({ autoWipe: $("autoWipe").checked });
  setMsg($("autoWipe").checked ? "Auto-wipe on." : "Auto-wipe off.");
});

$("autoRun").addEventListener("change", () => {
  applyAutoRun();
});

$("botHold").addEventListener("change", async () => {
  if ($("botHold").checked) {
    const res = await chrome.runtime.sendMessage({
      type: "setBotHold",
      ms: 300000,
      reason: "Manual hold"
    });
    setMsg(res?.ok ? "Bot hold on — 5 min cool-down." : res?.error || "Hold failed", !res?.ok);
  } else {
    const res = await chrome.runtime.sendMessage({ type: "setBotHold", clear: true });
    setMsg(res?.ok ? "Hold cleared — auto-run can continue." : res?.error || "Could not clear hold", !res?.ok);
  }
  await refresh();
});

$("keepAwake").addEventListener("change", async () => {
  if ($("autoRun").checked) {
    await applyAutoRun();
  } else {
    await chrome.storage.sync.set({ keepAwake: $("keepAwake").checked });
    setMsg(
      $("keepAwake").checked
        ? "Keep-awake will apply when you turn Auto-run on."
        : "Keep-awake will stay off when Auto-run is on."
    );
  }
});

$("saveExclude").addEventListener("click", async () => {
  const exclude = $("exclude").value
    .split(/\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);
  await chrome.storage.sync.set({ exclude });
  setMsg("Never-wipe list saved.");
  await refresh();
});

refresh().catch((err) => setMsg(String(err), true));

// Refresh countdown only while a bot-hold is active (avoids hammering getStatus)
setInterval(() => {
  if ($("botHold")?.checked) {
    refresh().catch(() => {});
  }
}, 2000);
