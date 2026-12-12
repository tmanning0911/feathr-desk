#!/usr/bin/env node
/**
 * Pull latest Change.org OTP / confirm mail for a holyrosaryfightsbacktn.com address.
 *
 * Usage:
 *   node scripts/fetch-resend-otp.mjs <email-or-local-part>
 *
 * Reads RESEND_API_KEY from ../../holy-rosary-fights-back/.env (or env).
 * Prints subject + extracted 6-digit code when present. No key is logged.
 */
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const needle = String(process.argv[2] || "")
  .trim()
  .toLowerCase();
if (!needle) {
  console.error("Usage: node scripts/fetch-resend-otp.mjs <email-or-local-part>");
  process.exit(2);
}

function loadKey() {
  if (process.env.RESEND_API_KEY) return process.env.RESEND_API_KEY;
  const envPath = resolve(__dirname, "../../../holy-rosary-fights-back/.env");
  const text = readFileSync(envPath, "utf8");
  for (const line of text.split("\n")) {
    if (line.startsWith("RESEND_API_KEY=")) return line.slice("RESEND_API_KEY=".length).trim();
  }
  throw new Error("RESEND_API_KEY not found");
}

const key = loadKey();
const res = await fetch("https://api.resend.com/emails/receiving?limit=50", {
  headers: { Authorization: `Bearer ${key}` }
});
if (!res.ok) {
  console.error(`Resend HTTP ${res.status}`);
  process.exit(1);
}
const body = await res.json();
const rows = (body.data || []).filter((r) =>
  (r.to || []).some((t) => String(t).toLowerCase().includes(needle))
);

if (!rows.length) {
  console.log(JSON.stringify({ ok: false, needle, matches: 0 }, null, 2));
  process.exit(0);
}

const out = [];
for (const row of rows.slice(0, 8)) {
  let code = null;
  const m = String(row.subject || "").match(/\b(\d{6})\b/);
  if (m) code = m[1];
  // Fetch body when subject lacks code but looks like verify mail
  if (!code && /verif|code|confirm/i.test(row.subject || "")) {
    try {
      const detail = await fetch(`https://api.resend.com/emails/receiving/${row.id}`, {
        headers: { Authorization: `Bearer ${key}` }
      });
      if (detail.ok) {
        const d = await detail.json();
        const text = `${d.text || ""}\n${d.html || ""}`;
        const cm = text.match(/\b(\d{6})\b/);
        if (cm) code = cm[1];
      }
    } catch {
      /* ignore */
    }
  }
  out.push({
    id: row.id,
    to: row.to,
    subject: row.subject,
    created_at: row.created_at,
    code
  });
}

console.log(JSON.stringify({ ok: true, needle, matches: out }, null, 2));
