#!/usr/bin/env node
/**
 * Mac standby: emit one or more Fresh Session–compatible identities for cloud posting.
 * Does not touch Chrome. Domain: holyrosaryfightsbacktn.com
 * Comments come from Ryan's preapproved list (Project store JSON), not free invention.
 *
 * Usage:
 *   node scripts/generate-cadence-identity.mjs [count=1]
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { readFileSync, existsSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const count = Math.max(1, Math.min(20, Number(process.argv[2] || 1)));

const PREAPPROVED_PATHS = [
  resolve(
    process.env.HOME || "",
    "Library/Application Support/Cursor/AgentStores/cursor_agent_stores/bc-091ec730-e3e1-47f6-a7a5-90bf9e26aa62/files/docs/petition-preapproved-comments.json"
  ),
  "/cursor/stores/bc-091ec730-e3e1-47f6-a7a5-90bf9e26aa62/docs/petition-preapproved-comments.json"
];

function loadPreapproved() {
  for (const p of PREAPPROVED_PATHS) {
    if (existsSync(p)) {
      const data = JSON.parse(readFileSync(p, "utf8"));
      const banned = new Set((data.banned || []).map(String));
      const comments = (data.comments || []).filter((c) => c && !banned.has(c));
      return { path: p, comments, emoji: data.emojiOnlyOptional || [] };
    }
  }
  return null;
}

const preapproved = loadPreapproved();
let commentIdx = 0;
function nextPreapprovedComment() {
  if (!preapproved?.comments?.length) return null;
  // Prefer unused-looking sequential walk; wrap if exhausted
  const c = preapproved.comments[commentIdx % preapproved.comments.length];
  commentIdx += 1;
  return c;
}

// Load addresses + identity into a sandbox with chrome.storage stub
const usedEmails = new Set();
const usedComments = new Set();
const chrome = {
  storage: {
    local: {
      async get(defaults) {
        const key = Object.keys(defaults)[0];
        if (key === "usedIdentityEmails") return { usedIdentityEmails: [...usedEmails] };
        if (key === "usedSupportComments") return { usedSupportComments: [...usedComments] };
        return defaults;
      },
      async set(obj) {
        if (obj.usedIdentityEmails) {
          usedEmails.clear();
          for (const e of obj.usedIdentityEmails) usedEmails.add(String(e).toLowerCase());
        }
        if (obj.usedSupportComments) {
          usedComments.clear();
          for (const c of obj.usedSupportComments) usedComments.add(String(c));
        }
      }
    }
  }
};

const sandbox = { chrome, console, Math, Date, String, Number, Array, Object, Set, Map, JSON };
vm.createContext(sandbox);
for (const file of ["addresses-ct.js", "identity.js"]) {
  const code = readFileSync(resolve(root, file), "utf8");
  vm.runInContext(code, sandbox, { filename: file });
}

const out = [];
for (let i = 0; i < count; i++) {
  // Force a comment slot, then overwrite with Ryan preapproved text
  const every = sandbox.COMMENT_EVERY || 3;
  const id = await sandbox.generateIdentity(every - 1);
  const approved = nextPreapprovedComment();
  if (approved) {
    id.comment = approved;
  } else if (!id.comment) {
    id.comment = await sandbox.pickSupportComment();
  }
  out.push({
    firstName: id.firstName,
    lastName: id.lastName,
    email: id.email,
    street: id.street || id.address1 || null,
    city: id.city,
    state: id.state,
    zip: id.zip,
    location: id.location,
    latitude: id.latitude,
    longitude: id.longitude,
    comment: id.comment,
    commentSource: approved ? "preapproved" : "extension-pool"
  });
}

console.log(
  JSON.stringify(
    {
      ok: true,
      count: out.length,
      preapprovedPath: preapproved?.path || null,
      preapprovedCount: preapproved?.comments?.length || 0,
      identities: out
    },
    null,
    2
  )
);
