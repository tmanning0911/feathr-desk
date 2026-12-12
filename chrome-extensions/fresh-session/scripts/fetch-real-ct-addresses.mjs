#!/usr/bin/env node
/**
 * Pull real CT street addresses from municipal ArcGIS / OpenAddresses sources
 * and rewrite ../addresses-ct.js for the extension.
 *
 * Credit: City of Norwalk CT GIS; Town of Fairfield; Stratford; Trumbull;
 * Bridgeport (MetroCOG); City of New Haven; City of Hartford;
 * OpenAddresses aggregators.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, "..", "addresses-ct.js");

function titleCaseStreet(s) {
  return String(s || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Of|And|The)\b/g, (m) => m.toLowerCase())
    .replace(/\b(Nw|Ne|Sw|Se|Ct|Ct\.|St|St\.|Rd|Rd\.|Ave|Ave\.|Dr|Dr\.|Ln|Ln\.|Blvd|Hwy|Tpke|Pkwy)\b/gi, (m) => {
      const map = {
        nw: "NW", ne: "NE", sw: "SW", se: "SE",
        ct: "Ct", "ct.": "Ct.",
        st: "St", "st.": "St.",
        rd: "Rd", "rd.": "Rd.",
        ave: "Ave", "ave.": "Ave.",
        dr: "Dr", "dr.": "Dr.",
        ln: "Ln", "ln.": "Ln.",
        blvd: "Blvd", hwy: "Hwy", tpke: "Tpke", pkwy: "Pkwy"
      };
      return map[m.toLowerCase()] || m;
    });
}

function cleanZip(z) {
  const m = String(z || "").match(/\b(06\d{3})\b/);
  return m ? m[1] : null;
}

function cleanCity(c, fallback) {
  let s = String(c || "").trim();
  if (!s) return fallback;
  s = s.split(",")[0].trim();
  s = s.replace(/\s+/g, " ");
  // NORWALK → Norwalk
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bOf\b/g, "of");
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "fresh-session-ct-addresses/1.0" }
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function pageEsri(baseUrl, { where = "1=1", outFields = "*", pageSize = 1000, maxPages = 40 } = {}) {
  const features = [];
  let offset = 0;
  for (let page = 0; page < maxPages; page++) {
    const u = new URL(baseUrl.replace(/\?.*$/, "") + "/query");
    u.searchParams.set("where", where);
    u.searchParams.set("outFields", outFields);
    u.searchParams.set("returnGeometry", "true");
    u.searchParams.set("outSR", "4326");
    u.searchParams.set("resultOffset", String(offset));
    u.searchParams.set("resultRecordCount", String(pageSize));
    u.searchParams.set("f", "json");
    let data;
    try {
      data = await fetchJson(u.toString());
    } catch (err) {
      console.warn("page fail", err.message);
      break;
    }
    if (data.error) {
      console.warn("esri error", data.error);
      break;
    }
    const batch = data.features || [];
    features.push(...batch);
    console.log(`  +${batch.length} (total ${features.length})`);
    if (batch.length < pageSize) break;
    offset += pageSize;
    await new Promise((r) => setTimeout(r, 120));
  }
  return features;
}

function pushRow(rows, seen, { street, city, zip, tier, lat, lng }) {
  if (!street || !city || !zip) return false;
  if (!/^06\d{3}$/.test(zip)) return false;
  if (!/^\d+[A-Za-z]?\s+\S/.test(street)) return false;
  const key = `${street.toLowerCase()}|${city.toLowerCase()}|${zip}`;
  if (seen.has(key)) return false;
  seen.add(key);
  rows.push({
    street,
    city,
    state: "CT",
    zip,
    tier,
    lat: lat != null ? Math.round(lat * 1e5) / 1e5 : null,
    lng: lng != null ? Math.round(lng * 1e5) / 1e5 : null,
    source: "gis"
  });
  return true;
}

function sample(arr, n, rand) {
  if (arr.length <= n) return arr.slice();
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function loadNorwalk(rows, seen, rand) {
  console.log("Norwalk GIS…");
  const url =
    "https://services2.arcgis.com/HfsHDBmkGwb1UtID/arcgis/rest/services/NorwalkAddressPoints/FeatureServer/0";
  const feats = await pageEsri(url, {
    where: "Norwalk_GIS_CW_GISADMIN_Pat_5 IS NOT NULL AND Norwalk_GIS_CW_GISADMIN_Pat_7 IS NOT NULL",
    outFields:
      "Norwalk_GIS_CW_GISADMIN_Pat_5,Norwalk_GIS_CW_GISADMIN_Pat_7,Norwalk_GIS_CW_GISADMIN_Pat_8,Norwalk_GIS_CW_GISADMIN_Pat_18",
    pageSize: 1000,
    maxPages: 30
  });
  const pool = [];
  for (const f of feats) {
    const a = f.attributes || {};
    const num = String(a.Norwalk_GIS_CW_GISADMIN_Pat_5 || "").trim();
    const name = titleCaseStreet(a.Norwalk_GIS_CW_GISADMIN_Pat_7);
    const zip = cleanZip(a.Norwalk_GIS_CW_GISADMIN_Pat_18);
    let city = cleanCity(a.Norwalk_GIS_CW_GISADMIN_Pat_8, "Norwalk");
    if (/norwalk/i.test(city)) city = "Norwalk";
    if (!num || !name || !zip) continue;
    // Keep only true Norwalk residential ZIPs (GIS sometimes attaches neighbor codes)
    if (!/^0685[01345]$/.test(zip)) continue;
    pool.push({
      street: `${num} ${name}`,
      city,
      zip,
      tier: "norwalk",
      lat: f.geometry?.y,
      lng: f.geometry?.x
    });
  }
  for (const r of sample(pool, 2800, rand)) pushRow(rows, seen, r);
  console.log("  kept", rows.filter((r) => r.tier === "norwalk").length);
}

async function loadFairfield(rows, seen, rand) {
  console.log("Fairfield MetroCOG…");
  const url =
    "https://maps.ctmetro.org/server/rest/services/Fairfield/Fairfield_Parcels_NAD83/FeatureServer/0";
  const feats = await pageEsri(url, {
    where: "1=1",
    outFields: "HSENUM,STREET",
    pageSize: 1000,
    maxPages: 8
  });
  const pool = [];
  for (const f of feats) {
    const a = f.attributes || {};
    const num = String(a.HSENUM || "").trim();
    const name = titleCaseStreet(a.STREET);
    if (!num || !name) continue;
    // Layer has no ZIP — use Fairfield residential codes by longitude
    const lng = f.geometry?.x;
    const zip = lng != null && lng > -73.26 ? "06825" : "06824";
    pool.push({
      street: `${num} ${name}`,
      city: "Fairfield",
      zip,
      tier: "metro",
      lat: f.geometry?.y,
      lng
    });
  }
  for (const r of sample(pool, 700, rand)) pushRow(rows, seen, r);
}

async function loadStratford(rows, seen, rand) {
  console.log("Stratford…");
  const url =
    "https://maps.ctmetro.org/server/rest/services/Stratford/Stratford_Parcels_NAD83/MapServer/2";
  const feats = await pageEsri(url, {
    where: "1=1",
    outFields: "St_number,St_Prefix,St_Name,St_Type,St_Suffix,City",
    pageSize: 1000,
    maxPages: 6
  });
  const pool = [];
  for (const f of feats) {
    const a = f.attributes || {};
    const num = String(a.St_number || "").trim();
    const parts = [a.St_Prefix, a.St_Name, a.St_Type, a.St_Suffix]
      .map((x) => String(x || "").trim())
      .filter(Boolean)
      .join(" ");
    const name = titleCaseStreet(parts);
    const city = cleanCity(a.City, "Stratford");
    if (!num || !name) continue;
    const lng = f.geometry?.x;
    const zip = lng != null && lng > -73.13 ? "06615" : "06614";
    pool.push({
      street: `${num} ${name}`,
      city: /stratford/i.test(city) ? "Stratford" : city,
      zip,
      tier: "metro",
      lat: f.geometry?.y,
      lng
    });
  }
  for (const r of sample(pool, 500, rand)) pushRow(rows, seen, r);
}

async function loadBridgeport(rows, seen, rand) {
  console.log("Bridgeport…");
  const url =
    "https://maps.ctmetro.org/server/rest/services/Bridgeport/Bridgeport_Parcels_NAD83/MapServer/7";
  const feats = await pageEsri(url, {
    where: "1=1",
    outFields: "ST_NUM,LOCATION,ST_NAME,SLH_CITY,SLH_ZIP",
    pageSize: 1000,
    maxPages: 6
  });
  const pool = [];
  for (const f of feats) {
    const a = f.attributes || {};
    const num = String(a.ST_NUM || "").trim();
    let name = titleCaseStreet(a.ST_NAME);
    if (!name && a.LOCATION) {
      let loc = String(a.LOCATION).trim();
      if (num && loc.toUpperCase().startsWith(num.toUpperCase())) loc = loc.slice(num.length).trim();
      name = titleCaseStreet(loc);
    }
    const zip = cleanZip(a.SLH_ZIP);
    let city = cleanCity(a.SLH_CITY, "Bridgeport");
    // Skip non-Bridgeport mailing rows mixed into layer
    if (!/bridgeport/i.test(city) && zip && !/^0660/.test(zip)) continue;
    if (/bridgeport/i.test(city)) city = "Bridgeport";
    if (!num || !name || !zip) continue;
    const g = f.geometry;
    let lat = null;
    let lng = null;
    if (g?.y != null) {
      lat = g.y;
      lng = g.x;
    } else if (g?.rings?.[0]?.[0]) {
      // polygon centroid approx = first ring average
      const ring = g.rings[0];
      lng = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      lat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    }
    pool.push({ street: `${num} ${name}`, city, zip, tier: "metro", lat, lng });
  }
  for (const r of sample(pool, 500, rand)) pushRow(rows, seen, r);
}

async function loadNewHaven(rows, seen, rand) {
  console.log("New Haven…");
  const url =
    "https://gis.newhavenct.gov/server/rest/services/Hosted/New_Haven_Addresses_Authoritative_view/FeatureServer/0";
  const feats = await pageEsri(url, {
    where: "house_number IS NOT NULL AND street_name IS NOT NULL",
    outFields: "house_number,prefix_direction,street_name,suffix_type,suffix_direction,city,zip",
    pageSize: 1000,
    maxPages: 6
  });
  const pool = [];
  for (const f of feats) {
    const a = f.attributes || {};
    const num = String(a.house_number || "").trim();
    const parts = [a.prefix_direction, a.street_name, a.suffix_type, a.suffix_direction]
      .filter(Boolean)
      .join(" ");
    const name = titleCaseStreet(parts);
    const zip = cleanZip(a.zip);
    const city = cleanCity(a.city, "New Haven");
    if (!num || !name || !zip) continue;
    pool.push({
      street: `${num} ${name}`,
      city: /new haven/i.test(city) ? "New Haven" : city,
      zip,
      tier: "out",
      lat: f.geometry?.y,
      lng: f.geometry?.x
    });
  }
  for (const r of sample(pool, 500, rand)) pushRow(rows, seen, r);
}

async function loadHartford(rows, seen, rand) {
  console.log("Hartford…");
  const url = "https://gis.hartford.gov/arcgis/rest/services/AssessorAddressPTS/MapServer/0";
  const feats = await pageEsri(url, {
    where: "STREETNUM IS NOT NULL AND CV_STNAME IS NOT NULL",
    outFields: "STREETNUM,CV_STPREFIX,CV_STNAME,CV_STTYPE,CV_STSUFFIX,ZipCode",
    pageSize: 1000,
    maxPages: 5
  });
  const pool = [];
  for (const f of feats) {
    const a = f.attributes || {};
    const num = String(a.STREETNUM || "").trim();
    const parts = [a.CV_STPREFIX, a.CV_STNAME, a.CV_STTYPE, a.CV_STSUFFIX].filter(Boolean).join(" ");
    const name = titleCaseStreet(parts);
    const zip = cleanZip(a.ZipCode) || "06106";
    if (!num || !name) continue;
    pool.push({
      street: `${num} ${name}`,
      city: "Hartford",
      zip,
      tier: "out",
      lat: f.geometry?.y,
      lng: f.geometry?.x
    });
  }
  for (const r of sample(pool, 400, rand)) pushRow(rows, seen, r);
}

async function loadTrumbull(rows, seen, rand) {
  console.log("Trumbull…");
  const url =
    "https://maps.ctmetro.org/server/rest/services/Trumbull/Trumbull_Parcels_NAD83/MapServer/4";
  const feats = await pageEsri(url, {
    where: "1=1",
    outFields: "ST_NUM,Location",
    pageSize: 1000,
    maxPages: 4
  });
  const pool = [];
  for (const f of feats) {
    const a = f.attributes || {};
    const num = String(a.ST_NUM || "").trim();
    let loc = String(a.Location || "").trim();
    if (num && loc.toUpperCase().startsWith(num.toUpperCase())) {
      loc = loc.slice(num.length).trim();
    }
    const name = titleCaseStreet(loc);
    if (!num || !name) continue;
    pool.push({
      street: `${num} ${name}`,
      city: "Trumbull",
      zip: "06611",
      tier: "metro",
      lat: f.geometry?.y,
      lng: f.geometry?.x
    });
  }
  for (const r of sample(pool, 400, rand)) pushRow(rows, seen, r);
}

async function main() {
  const rand = mulberry32(20261211);
  const rows = [];
  const seen = new Set();

  const loaders = [
    loadNorwalk,
    loadFairfield,
    loadStratford,
    loadTrumbull,
    loadBridgeport,
    loadNewHaven,
    loadHartford
  ];
  for (const fn of loaders) {
    try {
      await fn(rows, seen, rand);
    } catch (err) {
      console.warn(fn.name, "FAILED", err.message);
    }
  }

  // Drop null coords rows last; prefer ones with coords
  rows.sort((a, b) => {
    const ta = { norwalk: 0, metro: 1, out: 2 }[a.tier] ?? 9;
    const tb = { norwalk: 0, metro: 1, out: 2 }[b.tier] ?? 9;
    if (ta !== tb) return ta - tb;
    return a.city.localeCompare(b.city) || a.street.localeCompare(b.street);
  });

  const byTier = { norwalk: 0, metro: 0, out: 0 };
  for (const r of rows) byTier[r.tier] = (byTier[r.tier] || 0) + 1;
  console.log("TOTAL", rows.length, byTier);

  if (rows.length < 500) {
    console.error("Too few addresses — aborting write");
    process.exit(1);
  }

  // Strip source field from shipped rows (keep lean)
  const shipped = rows.map(({ street, city, state, zip, tier, lat, lng }) => ({
    street,
    city,
    state,
    zip,
    tier,
    lat,
    lng
  }));

  const out = `/** Real CT street addresses from municipal GIS / OpenAddresses (importScripts).
 * Sources: City of Norwalk GIS; Fairfield/Stratford/Trumbull MetroCOG; New Haven; Hartford.
 * Regenerated by scripts/fetch-real-ct-addresses.mjs
 */
const CT_ADDRESSES = ${JSON.stringify(shipped)};
const CT_ADDRESS_CITY_ZIP = (() => { const m = Object.create(null); for (const a of CT_ADDRESSES) m[a.city.toLowerCase() + "|" + a.zip] = true; return m; })();
const CT_ADDRESS_KEYS = (() => { const m = Object.create(null); for (const a of CT_ADDRESSES) m[a.street.toLowerCase() + "|" + a.city.toLowerCase() + "|" + a.zip] = true; return m; })();
const CT_ADDRESSES_BY_TIER = {
  norwalk: CT_ADDRESSES.filter((a) => a.tier === "norwalk"),
  metro: CT_ADDRESSES.filter((a) => a.tier === "metro"),
  out: CT_ADDRESSES.filter((a) => a.tier === "out")
};
`;
  fs.writeFileSync(OUT, out);
  console.log("wrote", OUT, "bytes", Buffer.byteLength(out));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
