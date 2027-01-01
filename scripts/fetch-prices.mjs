// Fetch one year of real wholesale electricity prices per country and store them as an hourly
// series in data/prices/<CC>.json. Run once per year:
//   node scripts/fetch-prices.mjs 2026            (all countries)
//   node scripts/fetch-prices.mjs 2026 NL AU      (selected)
//   USE_EMBER_EU=1 node scripts/fetch-prices.mjs 2026  (use Ember CC BY 4.0 for all EU zones)
// Sources (all public, no account or API key, reuse allowed with attribution):
//   - Europe: Energy-Charts (Fraunhofer ISE), day-ahead, CC BY 4.0;
//             Ember Energy European Wholesale Electricity Price Data (ENTSO-E), CC BY 4.0.
//   - Nordic (DK, SE, NO): Energinet Energi Data Service (Elspotprices + DayAheadPrices), CC BY 4.0.
//   - GB: not published (Elexon market index = third-party EPEX/Nord Pool data, outside the open licence).
//   - AU: AEMO aggregated price and demand data, NSW1 regional reference price (5-minute),
//         AEMO copyright permissions (any purpose, with attribution).
//   - US: California ISO OASIS, day-ahead LMP at the SP15 trading hub, CAISO terms of use
//         (use permitted when crediting the California ISO).
// Ireland is not included: SEMOpx publishes the day-ahead results without a reuse licence and
// ENTSO-E requires an API token. Every source is rate-limited: pauses between requests and a
// back-off on errors. Sub-hourly values (5-, 15-, 30-minute products) are averaged per hour.
import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ZONES = {
  NL: "NL", DE: "DE-LU", BE: "BE", FR: "FR", AT: "AT", IT: "IT-North", CH: "CH", PL: "PL", // only zones that Energy-Charts publishes under CC BY 4.0 (not ES)
};
const PAUSE_MS = 15_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, "0");

/** GET with retries and a growing back-off; `ok(res, body)` decides whether the answer is usable. */
async function getWithRetry(url, { label, ok, binary = false, baseWait = 30_000, tries = 8 }) {
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "energysimulator.eu price fetcher (once a year)" },
        signal: AbortSignal.timeout(120_000),
      });
      const body = binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
      if (res.ok && ok(body)) return body;
      console.error(`  ${label}: ${res.status} ${binary ? "" : String(body).slice(0, 60)} — retry`);
    } catch (e) {
      console.error(`  ${label}: ${e.message} — retry`);
    }
    await sleep(baseWait * attempt);
  }
  throw new Error(`${label}: gave up`);
}

// ---- Energy-Charts (Europe) ------------------------------------------------------------

async function fetchEnergyChartsMonth(zone, year, month) {
  const start = `${year}-${pad(month)}-01`;
  const end = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`;
  const url = `https://api.energy-charts.info/price?bzn=${zone}&start=${start}&end=${end}`;
  const text = await getWithRetry(url, { label: `${zone} ${start}`, ok: (t) => t.startsWith("{") });
  return JSON.parse(text);
}

async function energyCharts(zone, year) {
  const months = [await fetchEnergyChartsMonth(zone, year - 1, 12)]; // last hour of the previous year (CET offset)
  await sleep(PAUSE_MS);
  for (let m = 1; m <= 12; m++) {
    months.push(await fetchEnergyChartsMonth(zone, year, m));
    await sleep(PAUSE_MS);
  }
  return months;
}

// ---- Ember Energy (Europe, ENTSO-E cleaned day-ahead — CC BY 4.0) ---------------------

const EMBER_ZIP_URL = "https://files.ember-energy.org/public-downloads/price/outputs/european_wholesale_electricity_price_data_hourly.zip";
let emberZipCache = null;

/** Parse an Ember per-country hourly CSV (`Country,ISO3 Code,Datetime (UTC),Datetime (Local),Price (EUR/MWhe)`). */
export function parseEmber(csv, fx = 1) {
  const lines = String(csv || "").trim().split(/\r?\n/);
  const head = (lines[0] || "").split(",");
  const iUtc = head.findIndex((h) => /datetime\s*\(utc\)/i.test(h));
  const iPrice = head.findIndex((h) => /price/i.test(h));
  const unix_seconds = [], price = [];
  if (iUtc < 0 || iPrice < 0) return { unix_seconds, price };
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    const ts = (c[iUtc] || "").trim();
    const v = Number(c[iPrice]);
    if (!ts || !Number.isFinite(v)) continue;
    const ms = Date.parse(ts.replace(" ", "T") + "Z");
    if (!Number.isFinite(ms)) continue;
    unix_seconds.push(ms / 1000);
    price.push(v * fx);
  }
  return { unix_seconds, price };
}

async function ember(fileName, year, fx = 1) {
  if (!emberZipCache) {
    if (process.env.EMBER_ZIP_PATH) {
      emberZipCache = readFileSync(process.env.EMBER_ZIP_PATH);
    } else {
      emberZipCache = await getWithRetry(EMBER_ZIP_URL, {
        label: "Ember hourly ZIP", binary: true,
        ok: (b) => b[0] === 0x50 && b[1] === 0x4b, baseWait: 15_000,
      });
    }
  }
  const dir = mkdtempSync(join(tmpdir(), "ember-"));
  try {
    writeFileSync(join(dir, "ember.zip"), emberZipCache);
    const csv = execFileSync("unzip", ["-p", "ember.zip", fileName], { cwd: dir, maxBuffer: 64 * 1024 * 1024 }).toString("utf8");
    const prefix = `${year}-`, prev = `${year - 1}-12-31`;
    const kept = [csv.split(/\r?\n/, 1)[0]];
    for (const line of csv.split(/\r?\n/).slice(1)) {
      if (line.includes(`,${prefix}`) || line.includes(`,${prev}`)) kept.push(line);
    }
    return [parseEmber(kept.join("\n"), fx)];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- Energinet Energi Data Service (Nordic: DK1, SE3, NO2 — CC BY 4.0) -----------------

/** Parse Energinet Elspotprices (<= Sep 2025) or DayAheadPrices (>= Oct 2025) JSON records. */
export function parseEnerginet(records, field = "SpotPriceEUR", altField = "DayAheadPriceEUR", fx = 1) {
  const unix_seconds = [], price = [];
  for (const r of records || []) {
    const ts = r.HourUTC || r.TimeUTC;
    const raw = r[field] ?? r[altField];
    if (!ts || raw === null || raw === undefined) continue;
    const ms = Date.parse(ts.endsWith("Z") ? ts : ts + "Z");
    const v = Number(raw);
    if (!Number.isFinite(ms) || !Number.isFinite(v)) continue;
    unix_seconds.push(ms / 1000);
    price.push(v * fx);
  }
  return { unix_seconds, price };
}

async function energinet(area, year, { field = "SpotPriceEUR", altField = "DayAheadPriceEUR", fx = 1 } = {}) {
  const filter = encodeURIComponent(JSON.stringify({ PriceArea: [area] }));
  const out = [];
  // Energinet retired Elspotprices on 2025-10-01 and moved to 15-min DayAheadPrices.
  if (year <= 2025) {
    const end1 = year < 2025 ? `${year + 1}-01-01T01:00` : "2025-10-01T00:00";
    const url1 = `https://api.energidataservice.dk/dataset/Elspotprices?start=${year - 1}-12-31T22:00&end=${end1}&filter=${filter}&limit=20000`;
    const j1 = JSON.parse(await getWithRetry(url1, { label: `EDS ${area} Elspot`, ok: (t) => t.startsWith("{"), baseWait: 30_000 }));
    out.push(parseEnerginet(j1.records, field, altField, fx));
    await sleep(5_000);
  }
  if (year >= 2025) {
    const start2 = year === 2025 ? "2025-10-01T00:00" : `${year - 1}-12-31T22:00`;
    const url2 = `https://api.energidataservice.dk/dataset/DayAheadPrices?start=${start2}&end=${year + 1}-01-01T01:00&filter=${filter}&limit=50000`;
    const j2 = JSON.parse(await getWithRetry(url2, { label: `EDS ${area} DayAhead`, ok: (t) => t.startsWith("{"), baseWait: 30_000 }));
    out.push(parseEnerginet(j2.records, altField, field, fx));
    await sleep(5_000);
  }
  return out;
}

// ---- Elexon BMRS (Great Britain) -------------------------------------------------------

/** Parse Elexon Market Index Data rows into {unix_seconds, price}. Rows without traded volume
 *  carry no index (price 0) and are skipped. Prices are GBP/MWh per half hour (start time, UTC). */
export function parseElexon(rows) {
  const unix_seconds = [], price = [];
  for (const r of rows) {
    if (r.dataProvider !== "APXMIDP" || !(r.volume > 0)) continue;
    unix_seconds.push(Date.parse(r.startTime) / 1000);
    price.push(r.price);
  }
  return { unix_seconds, price };
}

// ---- AEMO (Australia, NEM) -------------------------------------------------------------

/** Parse an AEMO PRICE_AND_DEMAND csv into {unix_seconds, price}. SETTLEMENTDATE is the END of
 *  a 5-minute interval in NEM time (AEST, UTC+10, no daylight saving); RRP is AUD/MWh. */
export function parseAemo(csv) {
  const lines = csv.trim().split(/\r?\n/);
  const head = lines[0].split(",");
  const iDate = head.indexOf("SETTLEMENTDATE"), iRrp = head.indexOf("RRP");
  const unix_seconds = [], price = [];
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    const m = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(c[iDate]);
    if (!m) continue;
    const endUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 10, +m[5], +m[6]);
    unix_seconds.push(endUtc / 1000 - 300); // interval start
    price.push(+c[iRrp]);
  }
  return { unix_seconds, price };
}

async function aemo(region, year) {
  const out = [];
  const months = [[year - 1, 12], ...Array.from({ length: 12 }, (_, i) => [year, i + 1])];
  for (const [y, m] of months) {
    const url = `https://www.aemo.com.au/aemo/data/nem/priceanddemand/PRICE_AND_DEMAND_${y}${pad(m)}_${region}.csv`;
    const text = await getWithRetry(url, { label: `AU ${y}-${pad(m)}`, ok: (b) => b.startsWith("REGION"), baseWait: 10_000 });
    out.push(parseAemo(text));
    await sleep(3_000);
  }
  return out;
}

// ---- CAISO OASIS (United States, California) -------------------------------------------

/** Parse a CAISO OASIS PRC_LMP csv into {unix_seconds, price} (LMP rows only, USD/MWh). */
export function parseCaiso(csv) {
  const lines = csv.trim().split(/\r?\n/);
  const head = lines[0].split(",");
  const iStart = head.indexOf("INTERVALSTARTTIME_GMT"), iType = head.indexOf("LMP_TYPE"), iMw = head.indexOf("MW");
  const unix_seconds = [], price = [];
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    if (c[iType] !== "LMP") continue;
    unix_seconds.push(Date.parse(c[iStart]) / 1000);
    price.push(+c[iMw]);
  }
  return { unix_seconds, price };
}

function unzipCsv(buf) {
  const dir = mkdtempSync(join(tmpdir(), "caiso-"));
  try {
    writeFileSync(join(dir, "a.zip"), buf);
    execFileSync("unzip", ["-q", "-o", "a.zip"], { cwd: dir });
    const csv = readdirSync(dir).find((f) => f.endsWith(".csv"));
    return csv ? readFileSync(join(dir, csv), "utf8") : "";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function caiso(node, year) {
  const out = [];
  const stamp = (t) => new Date(t).toISOString().replace(/-/g, "").slice(0, 11) + ":00-0000";
  // 28-day windows in UTC (safely under OASIS 31-day cap), through Jan 2 of next year for UTC-8 PST hours.
  const bounds = [];
  const endAll = Date.UTC(year + 1, 0, 2);
  for (let t = Date.UTC(year, 0, 1); t < endAll; t += 28 * 86_400_000) bounds.push(t);
  bounds.push(endAll);
  for (let i = 0; i + 1 < bounds.length; i++) {
    const label = `US ${new Date(bounds[i]).toISOString().slice(0, 10)}`;
    const url = `https://oasis.caiso.com/oasisapi/SingleZip?queryname=PRC_LMP&market_run_id=DAM&node=${node}` +
      `&startdatetime=${stamp(bounds[i])}&enddatetime=${stamp(bounds[i + 1])}&version=12&resultformat=6`;
    let csv = "";
    for (let attempt = 1; attempt <= 6 && !csv.startsWith("INTERVALSTARTTIME_GMT"); attempt++) {
      if (attempt > 1) { console.error(`  ${label}: no price csv in zip — retry`); await sleep(15_000 * attempt); }
      const buf = await getWithRetry(url, { label, binary: true, ok: (b) => b[0] === 0x50 && b[1] === 0x4b, baseWait: 15_000 });
      csv = unzipCsv(buf);
    }
    if (!csv.startsWith("INTERVALSTARTTIME_GMT")) throw new Error(`${label}: gave up`);
    const parsed = parseCaiso(csv);
    console.error(`  ${label}: ${parsed.unix_seconds.length}h`);
    out.push(parsed);
    await sleep(6_000);
  }
  return out;
}

// ---- sources per country ---------------------------------------------------------------

const EC = {
  source: "Energy-Charts (Fraunhofer ISE), data from Bundesnetzagentur | SMARD.de / ENTSO-E",
  license: "CC BY 4.0",
  credit: () => "Energy-Charts (Fraunhofer ISE), CC BY 4.0",
  utcOffset: 1, currency: "EUR", kind: "day-ahead",
};
const EDS = {
  source: "Energinet Energi Data Service (Elspotprices / DayAheadPrices)",
  license: "CC BY 4.0",
  credit: () => "Energinet (energidataservice.dk), CC BY 4.0",
  utcOffset: 1,
};
const EMBER = {
  source: "Ember Energy European Wholesale Electricity Price Data (sourced from ENTSO-E)",
  license: "CC BY 4.0",
  credit: () => "Ember Energy (ember-energy.org), CC BY 4.0",
  currency: "EUR", kind: "day-ahead",
};
const EMBER_EU_FILES = {
  NL: ["Netherlands.csv", "NL"],
  DE: ["Germany.csv", "DE-LU"],
  BE: ["Belgium.csv", "BE"],
  FR: ["France.csv", "FR"],
  AT: ["Austria.csv", "AT"],
  IT: ["Italy.csv", "IT (PUN)"],
  CH: ["Switzerland.csv", "CH"],
  PL: ["Poland.csv", "PL"],
};
const FX_BY_YEAR = {
  2025: { CZK: 24.8, HUF: 400, SEK: 11.05, NOK: 11.65 },
  2026: { CZK: 24.32, HUF: 368.3, SEK: 10.97, NOK: 10.97 },
};
const fxRate = (cur, year) => (FX_BY_YEAR[year] || FX_BY_YEAR[2026])[cur];
const useEmberEu = () => process.env.USE_EMBER_EU === "1";

// GB (Elexon Market Index Data) is deliberately not listed: the BMRS open licence
// excludes third-party rights, and the market index comes from EPEX SPOT / Nord Pool.
export const SOURCES = {
  ...Object.fromEntries(Object.entries(ZONES).map(([cc, zone]) => [cc, {
    ...(useEmberEu() ? EMBER : EC),
    utcOffset: 1,
    zone: useEmberEu() ? EMBER_EU_FILES[cc][1] : zone,
    fetch: (y) => useEmberEu() ? ember(EMBER_EU_FILES[cc][0], y, 1) : energyCharts(zone, y),
  }])),
  ES: { ...EMBER, zone: "ES (Spain)", utcOffset: 1, fetch: (y) => ember("Spain.csv", y, 1) },
  IE: { ...EMBER, zone: "IE (Ireland)", utcOffset: 0, fetch: (y) => ember("Ireland.csv", y, 1) },
  LU: { ...EMBER, zone: "LU (DE-LU)", utcOffset: 1, fetch: (y) => ember("Luxembourg.csv", y, 1) },
  FI: { ...EMBER, zone: "FI (Finland)", utcOffset: 2, fetch: (y) => ember("Finland.csv", y, 1) },
  CZ: { ...EMBER, zone: "CZ (Czechia)", utcOffset: 1, currency: "CZK", kind: (y) => `day-ahead (EUR→CZK at ${y} ECB avg ${fxRate("CZK", y)})`, fetch: (y) => ember("Czechia.csv", y, fxRate("CZK", y)) },
  HU: { ...EMBER, zone: "HU (Hungary)", utcOffset: 1, currency: "HUF", kind: (y) => `day-ahead (EUR→HUF at ${y} ECB avg ${fxRate("HUF", y)})`, fetch: (y) => ember("Hungary.csv", y, fxRate("HUF", y)) },
  PT: { ...EMBER, zone: "PT (Portugal)", utcOffset: 0, fetch: (y) => ember("Portugal.csv", y, 1) },
  GR: { ...EMBER, zone: "GR (Greece)", utcOffset: 2, fetch: (y) => ember("Greece.csv", y, 1) },
  SI: { ...EMBER, zone: "SI (Slovenia)", utcOffset: 1, fetch: (y) => ember("Slovenia.csv", y, 1) },
  DK: { ...EDS, zone: "DK1 (West Denmark)", currency: "DKK", kind: "day-ahead", fetch: (y) => energinet("DK1", y, { field: "SpotPriceDKK", altField: "DayAheadPriceDKK", fx: 1 }) },
  SE: { ...EDS, zone: "SE3 (Central Sweden)", currency: "SEK", kind: (y) => `day-ahead (EUR→SEK at ${y} ECB avg ${fxRate("SEK", y)})`, fetch: (y) => energinet("SE3", y, { fx: fxRate("SEK", y) }) },
  NO: { ...EDS, zone: "NO2 (South Norway)", currency: "NOK", kind: (y) => `day-ahead (EUR→NOK at ${y} ECB avg ${fxRate("NOK", y)})`, fetch: (y) => energinet("NO2", y, { fx: fxRate("NOK", y) }) },
  AU: {
    zone: "NSW1 (New South Wales)", utcOffset: 10, currency: "AUD", kind: "NEM regional reference price, 5-minute",
    source: "AEMO (Australian Energy Market Operator), aggregated price and demand data, region NSW1",
    license: "AEMO copyright permissions (use for any purpose with attribution): https://www.aemo.com.au/privacy-and-legal-notices/copyright-permissions",
    credit: () => "AEMO (Australian Energy Market Operator), NSW1",
    fetch: (y) => aemo("NSW1", y),
  },
  US: {
    zone: "CAISO SP15 trading hub (TH_SP15_GEN-APND), California", utcOffset: -8, currency: "USD", kind: "day-ahead LMP",
    source: "California ISO OASIS, day-ahead LMP (PRC_LMP, DAM), SP15 trading hub",
    license: "California ISO terms of use (use permitted with credit to the California ISO): https://www.caiso.com/privacy-terms-of-use",
    credit: () => "California ISO (OASIS), SP15 day-ahead",
    fetch: (y) => caiso("TH_SP15_GEN-APND", y),
  },
};

/** Average all values (per MWh) per UTC hour, keyed by unix hour. */
export function toHourly(datasets) {
  const sums = new Map();
  for (const d of datasets) {
    d.unix_seconds.forEach((t, i) => {
      const p = d.price[i];
      if (p === null || p === undefined || Number.isNaN(p)) return;
      const h = Math.floor(t / 3600);
      const s = sums.get(h) || [0, 0];
      s[0] += p; s[1] += 1;
      sums.set(h, s);
    });
  }
  return sums;
}

/** 8760 hourly per-kWh values for the year, starting 1 Jan 00:00 local standard time
 *  (UTC + utcOffset hours; daylight saving ignored, like the simulator's own year).
 *  Default offset +1 = Central European Time. Short gaps (1-2 h) carry forward the previous
 *  hour; longer missing-day gaps copy the same hour 24 h earlier to preserve the daily curve. */
export function yearSeries(sums, year, utcOffset = 1) {
  const first = Math.floor(Date.UTC(year, 0, 1) / 3_600_000) - utcOffset;
  const out = new Array(8760);
  let last = null;
  let missRun = 0;
  for (let i = 0; i < 8760; i++) {
    const s = sums.get(first + i);
    if (s) {
      out[i] = Math.round((s[0] / s[1] / 1000) * 10000) / 10000;
      last = out[i];
      missRun = 0;
    } else {
      missRun++;
      if (missRun >= 3 && i >= 24) out[i] = out[i - 24];
      else out[i] = last === null ? 0 : last;
    }
  }
  return out;
}

/** Mean, standard deviation and the number of hours that had source data. */
export function stats(hourly, sums, year, utcOffset) {
  const first = Math.floor(Date.UTC(year, 0, 1) / 3_600_000) - utcOffset;
  let covered = 0;
  for (let i = 0; i < 8760; i++) if (sums.has(first + i)) covered++;
  const avg = hourly.reduce((a, b) => a + b, 0) / hourly.length;
  const sd = Math.sqrt(hourly.reduce((a, b) => a + (b - avg) ** 2, 0) / hourly.length);
  return { avg, sd, covered };
}

async function main() {
  const year = Number(process.argv[2] || 2026);
  const wanted = process.argv.slice(3);
  const list = wanted.length ? wanted : Object.keys(SOURCES);
  await mkdir("data/prices", { recursive: true });
  for (const cc of list) {
    const src = SOURCES[cc];
    if (!src) { console.error(`no source for ${cc}`); continue; }
    console.error(`${cc} (${src.zone})`);
    const sums = toHourly(await src.fetch(year));
    const hourly = yearSeries(sums, year, src.utcOffset);
    const { avg, sd, covered } = stats(hourly, sums, year, src.utcOffset);
    const tz = `UTC${src.utcOffset >= 0 ? "+" : ""}${src.utcOffset}`;
    const kindStr = typeof src.kind === "function" ? src.kind(year) : src.kind;
    await writeFile(`data/prices/${cc}.json`, JSON.stringify({
      country: cc, zone: src.zone, year,
      unit: `${src.currency}/kWh, ${kindStr}, excl. taxes and supplier margin`,
      timezone: `${tz}, local standard time, hour 0 = 1 Jan 00:00 (daylight saving ignored)`,
      source: src.source, license: src.license, credit: src.credit(year),
      average: Math.round(avg * 10000) / 10000, hourly,
    }));
    console.error(`  ok: ${covered}/8760 hours with data, average ${avg.toFixed(4)} ${src.currency}/kWh, sd ${sd.toFixed(4)}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
