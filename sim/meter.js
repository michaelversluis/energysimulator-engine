// Smart-meter file parser: turns a CSV or Green Button XML export (15-min,
// 30-min or hourly readings; energy or power; interval or cumulative meter
// readings; HomeWizard/P1 NL, Fluvius BE, e-distribuzione IT / wide daily matrix,
// Fingrid FI, Enedis Linky FR, ČEZ/EG.D CZ, E-REDES PT, Moj Elektro SI,
// DACH Wiener Netze/Tibber/Discovergy/Fronius/SMA, NEM12 AU, Green Button XML
// US/CA, Octopus UK/EU) into a full-year load array of 35,040 quarter-hour kWh values.
// Pure functions, runs in the browser; the file never leaves the device.
import { STEPS_PER_DAY, DAYS } from "./engine.js";

const STEPS = STEPS_PER_DAY * DAYS; // 35,040
const MONTH_START_DAY = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

function validUtc(y, mo, d, h = 0, mi = 0, s = 0) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 24 || mi > 59 || s > 59) return NaN;
  if (h === 24 && (mi !== 0 || s !== 0)) return NaN;
  const t = Date.UTC(y, mo - 1, d, h, mi, s);
  const dt = new Date(t);
  if (h < 24 && (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d)) return NaN;
  return t;
}

// Calendar arithmetic without Date objects: parsing 35k rows otherwise allocates
// 35k Date instances and 35k regex match arrays just to turn a stamp into ms.
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function daysInMonth(y, mo) {
  return mo === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 29 : DAYS_IN_MONTH[mo - 1];
}
// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant's algorithm).
function epochDay(y, mo, d) {
  const yy = mo <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
function twoDigits(s, i) {
  const a = s.charCodeAt(i) - 48, b = s.charCodeAt(i + 1) - 48;
  return a < 0 || a > 9 || b < 0 || b > 9 ? -1 : a * 10 + b;
}
function fourDigits(s, i) {
  const hi = twoDigits(s, i), lo = twoDigits(s, i + 2);
  return hi < 0 || lo < 0 ? -1 : hi * 100 + lo;
}

/** Parse a date-time string in the common export formats. Returns ms or NaN. */
export function parseStamp(s, { mdFirst = false } = {}) {
  s = String(s).trim().replace(/^"|"$/g, "");
  if (!s) return NaN;
  // Fast path: YYYY-MM-DD or YYYY-MM-DD[T ]HH:MM[:SS] with nothing else attached.
  // Same result as the ISO regex below (it also ignores any zone suffix), but no
  // regex, no Date.UTC and no Date round-trip for the validation.
  {
    const n = s.length;
    if (n === 10 || n === 16 || n === 19) {
      const c4 = s.charCodeAt(4);
      if ((c4 === 45 || c4 === 47 || c4 === 46) && s.charCodeAt(7) === c4) {
        const y = fourDigits(s, 0), mo = twoDigits(s, 5), d = twoDigits(s, 8);
        let h = 0, mi = 0, se = 0, ok = y >= 0 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, Math.max(1, mo));
        if (ok && n > 10) {
          const sep = s.charCodeAt(10);
          ok = (sep === 84 || sep === 32) && s.charCodeAt(13) === 58;
          if (ok) {
            h = twoDigits(s, 11); mi = twoDigits(s, 14);
            if (n === 19) { ok = s.charCodeAt(16) === 58; se = twoDigits(s, 17); }
            if (ok && (h < 0 || mi < 0 || se < 0 || h > 24 || mi > 59 || se > 59 || (h === 24 && (mi !== 0 || se !== 0)))) ok = false;
          }
        }
        if (ok) return epochDay(y, mo, d) * 86400000 + ((h * 60 + mi) * 60 + se) * 1000;
      }
    }
  }
  // ISO 8601 and YYYY/MM/DD or YYYY.MM.DD (with T or space, optional seconds and zone)
  let m = s.match(/^(\d{4})[-/.](\d{2})[-/.](\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?.*)?$/);
  if (m) return validUtc(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  // European (dd-mm-yyyy) or US (mm/dd/yyyy when mdFirst is true)
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?.*)?$/);
  if (m) {
    const day = mdFirst ? +m[2] : +m[1];
    const month = mdFirst ? +m[1] : +m[2];
    return validUtc(+m[3], month, day, +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }
  m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/); // yyyymmddhhmm
  if (m) return validUtc(+m[1], +m[2], +m[3], +m[4], +m[5]);
  if (!/[-/:T.]/.test(s) || /^-?[\d.,]+$/.test(s)) return NaN; // bare numbers are not dates
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : NaN;
}

function toNumber(s, decimalComma = false) {
  // Fast path: a plain ASCII number (optional sign, one dot, optional quotes and
  // whitespace) is by far the most common cell; skip the four regex tests + replaces.
  if (typeof s === "string") {
    let i = 0, j = s.length;
    while (i < j && s.charCodeAt(i) <= 32) i++;
    while (j > i && s.charCodeAt(j - 1) <= 32) j--;
    if (i < j && s.charCodeAt(i) === 34) { i++; if (j > i && s.charCodeAt(j - 1) === 34) j--; }
    if (j > i) {
      let k = i, sep = 0, clean = true;
      if (s.charCodeAt(k) === 45) k++;
      for (; k < j; k++) {
        const c = s.charCodeAt(k);
        if (c >= 48 && c <= 57) continue;
        if ((c === 46 || c === 44) && !sep) {
          // Only this file's decimal mark is unambiguous: the other one may be a
          // thousands separator ("1.234" in a decimal-comma export), so leave that to the slow path.
          if ((c === 44) !== decimalComma) { clean = false; break; }
          sep = c; continue;
        }
        clean = false; break;
      }
      if (clean && k > i && (k > i + 1 || s.charCodeAt(i) >= 48)) {
        const body = s.slice(i, j);
        const nNum = sep === 44 ? +body.replace(",", ".") : +body;
        return Number.isFinite(nNum) ? nNum : NaN;
      }
    }
  }
  s = String(s).trim().replace(/^"|"$/g, "").replace(/\s/g, "");
  if (!s) return NaN;
  // 1.234,56 (European) vs 1,234.56 (US) vs 12,5 — "0,400" is ambiguous and follows the file-level hint
  if (decimalComma && /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (!decimalComma && /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^-?\d+,\d+$/.test(s)) s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

function splitCsvLine(line, d) {
  // Unquoted lines (the overwhelming majority) are exactly String#split.
  if (line.indexOf('"') === -1) return line.split(d);
  const out = [];
  let cur = "", inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"' && !cur.trim()) {
      cur = "";
      inQuotes = true;
    } else if (ch === d) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function detectDelimiter(lines) {
  const cands = [";", ",", "\t", "|"];
  // Inspect past short metadata preambles (e.g. Enedis/Wiener Netze/Fingrid/E-REDES) when file has >= 15 rows
  const slice = lines.length >= 15 ? lines.slice(Math.min(5, lines.length - 10), Math.min(lines.length, 45)) : lines.slice(0, 20);
  let best = ",", bestScore = -1;
  for (const d of cands) {
    const counts = slice.map((l) => splitCsvLine(l, d).length);
    const mode = counts.slice().sort((a, b) => a - b)[Math.floor(counts.length / 2)];
    const score = mode > 1 ? mode * 10 - counts.filter((c) => c !== mode).length : -1;
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

function unitFactor(header) {
  const h = (header || "").toLowerCase();
  if (/(?:^|[\s(\[/])mwh(?:$|[\s)\]/.,;:])/.test(h) || /\bmwh\b/.test(h)) return { energy: true, k: 1000 };
  if (/(?:^|[\s(\[/])kwh(?:$|[\s)\]/.,;:])/.test(h) || /\bkwh\b/.test(h)) return { energy: true, k: 1 };
  if (/(?:^|[\s(\[/])wh(?:$|[\s)\]/.,;:])/.test(h) || /\bwh\b/.test(h)) return { energy: true, k: 0.001 };
  if (/(?:^|[\s(\[/])kw(?:$|[\s)\]/.,;:])/.test(h) || /\bkw\b/.test(h)) return { energy: false, k: 1 };
  if (/(?:^|[\s(\[/])w(?:$|[\s)\]/.,;:])/.test(h) || /\bw\b/.test(h) || /watt/.test(h)) return { energy: false, k: 0.001 };
  return null; // unknown: decide from magnitudes
}

function medianInterval(readings, fallback = 15) {
  const gaps = [];
  for (let i = 1; i < Math.min(readings.length, 2000); i++) {
    const g = (readings[i].t - readings[i - 1].t) / 60000;
    if (g > 0 && g <= 1440) gaps.push(g);
  }
  if (!gaps.length) return fallback;
  gaps.sort((a, b) => a - b);
  return Math.round(gaps[Math.floor(gaps.length / 2)]);
}

// Local wall-clock DST spring-forward jumps 60 min (e.g. 01:45 -> 03:00 on a Sunday in Mar/Apr/Sep/Oct)
// while only one real interval elapsed; do not treat it as a missing-data gap.
function isDstSpringForward(tPrev, tNext, iv) {
  if (Math.round((tNext - tPrev) / 60000) !== iv + 60) return false;
  const d = new Date(tPrev);
  const mo = d.getUTCMonth();
  return d.getUTCDay() === 0 && (mo === 2 || mo === 3 || mo === 8 || mo === 9) && d.getUTCHours() <= 3;
}

/** Parse Australian AEMO NEM12 CSV (100/200/300 records, E* import & B* export registers). */
function parseNem12(lines) {
  const warnings = [];
  const byTime = new Map();
  let isImport = false, isExport = false, iv = 30, scale = 1, hasExport = false, foundInterval = 0;
  for (const line of lines) {
    const cols = splitCsvLine(line, ",");
    const rec = (cols[0] || "").trim();
    if (rec === "200") {
      const suffix = (cols[4] || "").trim().toUpperCase();
      const uom = (cols[7] || "kWh").trim().toLowerCase();
      iv = Math.round(Number(cols[8]) || 30);
      if (iv < 1 || iv > 1440) iv = 30;
      if (!foundInterval) foundInterval = iv;
      isImport = /^E\d/.test(suffix);
      isExport = /^B\d/.test(suffix);
      scale = uom === "wh" ? 0.001 : uom === "mwh" ? 1000 : uom === "kw" ? iv / 60 : uom === "w" ? iv / 60000 : 1;
    } else if (rec === "300" && (isImport || isExport)) {
      const m = (cols[1] || "").trim().match(/^(\d{4})(\d{2})(\d{2})$/);
      if (!m) continue;
      const dayStart = validUtc(+m[1], +m[2], +m[3], 0, 0);
      if (Number.isNaN(dayStart)) continue;
      const slots = Math.round(1440 / iv);
      for (let s = 0; s < slots; s++) {
        const raw = cols[2 + s];
        if (raw === undefined) break;
        const v = Number(raw.trim());
        if (!Number.isFinite(v) || v < 0) continue;
        const kwh = v * scale;
        if (kwh >= 500) continue;
        const t = dayStart + s * iv * 60000;
        let o = byTime.get(t);
        if (!o) { o = { t, kwh: 0, exp: 0, dt: iv }; byTime.set(t, o); }
        if (isImport) o.kwh += kwh;
        else { o.exp += kwh; if (kwh > 0) hasExport = true; }
      }
    }
  }
  const readings = [...byTime.values()].sort((a, b) => a.t - b.t);
  if (readings.length < 10) throw new Error("NEM12 file contains fewer than 10 usable intervals.");
  const interval = foundInterval || medianInterval(readings, 30);
  if (!hasExport) for (const r of readings) delete r.exp;
  return {
    readings, interval, hasExport, multi: true, format: "nem12",
    columns: { time: "NEM12", value: "NEM12 Import (E)", ...(hasExport ? { export: "NEM12 Export (B)" } : {}) },
    warnings,
  };
}

/** Parse North American Green Button ESPI XML (<IntervalReading> + <ReadingType>). */
function parseGreenButtonXml(text) {
  const warnings = [];
  const tagVal = (chunk, name) => {
    const m = chunk.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([^<]*)<\\/`, "i"));
    return m ? m[1].trim() : null;
  };
  const linkHref = (chunk, rel) => {
    const m = chunk.match(new RegExp(`<link\\b[^>]*\\brel=["']${rel}["'][^>]*\\bhref=["']([^"']+)["']`, "i"))
      || chunk.match(new RegExp(`<link\\b[^>]*\\bhref=["']([^"']+)["'][^>]*\\brel=["']${rel}["']`, "i"));
    return m ? m[1].trim() : null;
  };
  const parseRt = (chunk) => {
    const mult = Number(tagVal(chunk, "powerOfTenMultiplier") ?? 0);
    const uom = Number(tagVal(chunk, "uom") ?? 72); // 72 = Wh in ESPI
    const flow = Number(tagVal(chunk, "flowDirection") ?? 1); // 1 = import, 19 = reverse/export
    const commodity = Number(tagVal(chunk, "commodity") ?? 1); // 1 = electricity, 7 = gas
    return {
      mult: Number.isFinite(mult) ? mult : 0,
      uom: Number.isFinite(uom) ? uom : 72,
      isExport: flow === 19,
      isGas: commodity === 7 || uom === 119 || uom === 169,
    };
  };
  const entries = text.includes("<entry") ? text.split(/<entry\b[^>]*>/i).slice(1) : [text];
  const rtByHref = new Map();
  let defaultRt = { mult: 0, uom: 72, isExport: false, isGas: false };
  for (const e of entries) {
    if (/ReadingType\b/i.test(e)) {
      const rt = parseRt(e);
      const self = linkHref(e, "self");
      if (self) rtByHref.set(self, rt);
      if (!rt.isGas && !rt.isExport) defaultRt = rt;
    }
  }
  const byTime = new Map();
  let hasExport = false;
  for (const e of entries) {
    if (!/IntervalReading\b/i.test(e)) continue;
    let rt = defaultRt;
    if (/ReadingType\b/i.test(e)) {
      rt = parseRt(e);
    } else {
      const up = linkHref(e, "up");
      if (up) {
        const upBase = up.replace(/\/IntervalBlock.*$/i, "");
        for (const [href, cand] of rtByHref.entries()) {
          if (href === up || up.includes(href) || href.includes(upBase)) { rt = cand; break; }
        }
      }
      if (/reverse|export|generat/i.test(tagVal(e, "title") || "")) rt = { ...rt, isExport: true };
    }
    if (rt.isGas) continue;
    const k = Math.pow(10, rt.mult) * (rt.uom === 72 ? 0.001 : 1);
    let pos = 0;
    const openRe = /<(?:[\w-]+:)?IntervalReading\b[^>]*>/gi;
    const closeRe = /<\/(?:[\w-]+:)?IntervalReading>/gi;
    while (true) {
      openRe.lastIndex = pos;
      const om = openRe.exec(e);
      if (!om) break;
      closeRe.lastIndex = om.index + om[0].length;
      const cm = closeRe.exec(e);
      if (!cm) break;
      const block = e.slice(om.index, cm.index);
      pos = cm.index + cm[0].length;
      const startSec = Number(tagVal(block, "start"));
      const durSec = Number(tagVal(block, "duration") ?? 900);
      const val = Number(tagVal(block, "value"));
      if (!Number.isFinite(startSec) || !Number.isFinite(val) || val < 0) continue;
      const kwh = val * k;
      if (kwh >= 500) continue;
      const t = startSec * 1000;
      const dt = Math.max(1, Math.round((Number.isFinite(durSec) && durSec > 0 ? durSec : 900) / 60));
      let o = byTime.get(t);
      if (!o) { o = { t, kwh: 0, exp: 0, dt }; byTime.set(t, o); }
      if (rt.isExport) { o.exp += kwh; if (kwh > 0) hasExport = true; }
      else o.kwh += kwh;
    }
  }
  const readings = [...byTime.values()].sort((a, b) => a.t - b.t);
  if (readings.length < 10) throw new Error("Green Button XML contains fewer than 10 usable readings.");
  const interval = medianInterval(readings, 15);
  if (!hasExport) for (const r of readings) delete r.exp;
  return {
    readings, interval, hasExport, multi: hasExport, format: "greenbutton",
    columns: { time: "Green Button XML", value: "Green Button Import", ...(hasExport ? { export: "Green Button Export" } : {}) },
    warnings,
  };
}

/** Parse pivoted long-format CSVs: Belgian Fluvius (Register = Afname/Injectie),
 *  Finnish Fingrid Datahub (Suunta/Tyyppi = Kulutus/Ylijäämä/Tuotanto), and DACH pivoted OBIS (1.8.x/2.8.x). */
function parsePivotedMeter(header, body, num, preambleUnit = null) {
  const findCol = (re) => header.findIndex((h) => re.test(h));
  const regCol = findCol(/register|telwerk|obis|richtung|suunta|mittauslaji|tyyppi|direction|kanal|channel/i);
  const volCol = findCol(/volume|waarde|value|hoeveelheid|m[aä][aä]r[aä]|maara|wert|messwert|quantity|energie|energy|verbrauch|bezug/i);
  if (regCol < 0 || volCol < 0) return null;
  const sample = body.slice(0, 80);
  const isFluvius = sample.some((r) => /afname|injectie|pr[eé]l[eè]vement|injection/i.test(r[regCol] || ""));
  const isFingrid = !isFluvius && sample.some((r) => /kulutus|ylij[aä][aä]m[aä]|tuotanto|surplus/i.test(r[regCol] || ""));
  const isObisPivot = !isFluvius && !isFingrid && sample.some((r) => /\b1\.8\.[012]\b|\b2\.8\.[012]\b|\bbezug\b|\beinspeis/i.test(r[regCol] || ""));
  if (!isFluvius && !isFingrid && !isObisPivot) return null;

  const dateCol = findCol(/van.*dat|start.*dat|alkuaika|datum.*von|zeitpunkt|zeitstempel|^datum$|^date$|^time/i);
  const timeCol = findCol(/van.*tijd|start.*tijd|zeit.*von|^tijd|^heure|^zeit$|^uhrzeit$/i);
  const typeCol = findCol(/metertype|energieart|energietype|commodity/i);
  const unitCol = findCol(/eenheid|einheit|unit[eé]?|yksikk[oö]|enota/i);
  const dCol = dateCol >= 0 ? dateCol : 0;
  const hdrUnit = unitFactor(header[volCol]) || preambleUnit;

  const byTime = new Map();
  let hasExport = false;
  for (const r of body) {
    if (typeCol >= 0 && /gas|aardgas|wasser|water/i.test(r[typeCol] || "")) continue;
    const reg = (r[regCol] || "").toLowerCase();
    if (/3\.8\.|4\.8\.|reakti|reatti|jalova|varh|kvar|gas/.test(reg)) continue;
    const unitTxt = unitCol >= 0 ? (r[unitCol] || "").trim().toLowerCase() : "";
    if (/m3|m³|varh|kvar/.test(unitTxt)) continue;
    const u = unitTxt ? unitFactor(unitTxt) : hdrUnit;
    const stampStr = timeCol >= 0 && timeCol !== dCol ? `${r[dCol]} ${r[timeCol]}` : r[dCol];
    const t = parseStamp(stampStr, { mdFirst: false });
    const v = num(r[volCol]);
    if (Number.isNaN(t) || Number.isNaN(v) || v < 0) continue;
    const isExp = /inject|terug|export|ylij[aä][aä]m[aä]|tuotanto|surplus|einspeis|lieferung|\b2\.8\.[012]\b/.test(reg);
    const isImp = /afname|pr[eé]l[eè]v|import|verbruik|kulutus|consumption|bezug|verbrauch|\b1\.8\.[012]\b/.test(reg);
    if (!isExp && !isImp) continue;
    let o = byTime.get(t);
    if (!o) { o = { t, kwh: 0, exp: 0, dt: 15, _u: u }; byTime.set(t, o); }
    const valScaled = u ? (u.energy ? v * u.k : v * u.k) : v;
    if (isExp) { o.exp += valScaled; if (valScaled > 0) hasExport = true; }
    else o.kwh += valScaled;
  }
  const readings = [...byTime.values()].sort((a, b) => a.t - b.t);
  const label = isFluvius ? "Fluvius" : isFingrid ? "Fingrid" : "OBIS";
  if (readings.length < 10) throw new Error(`${label} CSV contains fewer than 10 usable electricity readings.`);
  const interval = medianInterval(readings, 15);
  const cleaned = [];
  for (const r of readings) {
    const u = r._u;
    delete r._u;
    if (u && !u.energy) { r.kwh = (r.kwh * interval) / 60; r.exp = (r.exp * interval) / 60; }
    r.dt = interval;
    if (r.kwh >= 0 && r.kwh < 500 && r.exp >= 0 && r.exp < 500) cleaned.push(r);
  }
  if (!hasExport) for (const r of cleaned) delete r.exp;
  const format = isFluvius ? "fluvius" : isFingrid ? "fingrid" : "obis-pivoted";
  const impName = isFluvius ? "Fluvius Afname" : isFingrid ? "Fingrid Kulutus" : "OBIS Import";
  const expName = isFluvius ? "Fluvius Injectie" : isFingrid ? "Fingrid Ylijäämä" : "OBIS Export";
  return {
    readings: cleaned, interval, hasExport, multi: true, format,
    columns: { time: header[dCol] || label, value: impName, ...(hasExport ? { export: expName } : {}) },
    warnings: [],
  };
}

function findWideSlots(hdr) {
  if (!hdr || hdr.length < 25) return null;
  const cleanUnit = (s) => s.trim().replace(/^"|"$/g, "").replace(/\s*[\(\[]?(?:k?wh|mwh|k?w)[\)\]]?$/i, "").trim();
  const timeRangeRe = /^\d{1,2}[:.]\d{2}(?::\d{2})?\s*[-–—/_]\s*\d{1,2}[:.]\d{2}(?::\d{2})?(?:\s*\(\d+\)|\*)?$/;
  const clockRe = /^(?:[01]?\d|2[0-4])[:.]\d{2}(?::\d{2})?(?:\s*\(\d+\)|\*)?$/;
  const timeRangeCols = [];
  const clockCols = [];
  for (let i = 0; i < hdr.length; i++) {
    const c = cleanUnit(hdr[i] || "");
    if (timeRangeRe.test(c)) timeRangeCols.push(i);
    else if (clockRe.test(c)) clockCols.push(i);
  }
  const classifyCount = (cols) => {
    if (cols.length >= 96 && cols.length <= 104) return { cols, interval: 15, slotsPerDay: 96 };
    if (cols.length >= 48 && cols.length <= 52) return { cols, interval: 30, slotsPerDay: 48 };
    if (cols.length >= 24 && cols.length <= 26) return { cols, interval: 60, slotsPerDay: 24 };
    return null;
  };
  let found = classifyCount(timeRangeCols);
  if (found) return { ...found, kind: "range" };
  found = classifyCount(clockCols);
  if (found) return { ...found, kind: "clock" };

  // Indexed interval labels: EA1..EA96, EI1..EI96, Q1..Q96, H1..H24, H0..H23, Hour 1..24, 1..96, 00..23
  const groups = new Map();
  for (let i = 0; i < hdr.length; i++) {
    const c = cleanUnit(hdr[i] || "");
    const m = c.match(/^([a-zA-Z]*)[\s_-]*(\d{1,3})$/);
    if (!m) continue;
    const prefix = m[1].toLowerCase();
    const idx = Number(m[2]);
    if (prefix && !/^(?:ea|ei|er|e|q|qh|h|hr|hour|ora|ore|int|interval|slot|step|p|v|m|t)$/.test(prefix)) continue;
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push({ col: i, idx });
  }
  for (const [prefix, items] of groups.entries()) {
    if (items.length < 24) continue;
    const first = items[0].idx;
    if (first !== 0 && first !== 1) continue;
    let sequential = true;
    for (let k = 1; k < items.length; k++) {
      if (items[k].idx !== items[k - 1].idx + 1) { sequential = false; break; }
    }
    if (!sequential) continue;
    const res = classifyCount(items.map((x) => x.col));
    if (res) return { ...res, kind: "indexed", prefix };
  }
  return null;
}

/**
 * Parse wide daily matrix CSVs (1 row per day with 96 quarter-hour, 48 half-hour or 24 hourly columns),
 * such as Italian e-distribuzione "Curve di carico" exports (with optional Tipo Dato / Prelievo / Immissione / Reattiva).
 */
function parseWideDaily(rows, delimiter) {
  let hdrIdx = -1, hdr = null, slotInfo = null;
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const cand = rows[i].map((c) => c.trim().replace(/^"|"$/g, ""));
    const info = findWideSlots(cand);
    if (info) { hdrIdx = i; hdr = cand; slotInfo = info; break; }
  }
  if (!slotInfo) return null;

  const body = rows.slice(hdrIdx + 1).filter((r) => r.length >= Math.min(25, slotInfo.slotsPerDay));
  if (!body.length) return null;

  const sampleBody = body.slice(0, 50);
  const flat = sampleBody.flat();
  const dec = delimiter === ";"
    || flat.some((c) => /^-?\d+,\d{1,2}$/.test(c.trim()) || /^-?\d+,\d{4,}$/.test(c.trim()))
    || (flat.some((c) => /^-?\d+,\d{3}$/.test(c.trim())) && !flat.some((c) => /^-?\d+\.\d+$/.test(c.trim())));
  const num = (c) => toNumber(c, dec);

  const parseWideDate = (cell, mdFirst = false) => {
    const s = String(cell || "").trim().replace(/^"|"$/g, "");
    if (!s) return NaN;
    const m8 = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m8) return validUtc(+m8[1], +m8[2], +m8[3], 0, 0);
    const t = parseStamp(s, { mdFirst });
    if (Number.isNaN(t)) return NaN;
    const dt = new Date(t);
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
  };

  const slotSet = new Set(slotInfo.cols);
  const metaCols = [];
  for (let ci = 0; ci < hdr.length; ci++) if (!slotSet.has(ci)) metaCols.push(ci);
  if (!metaCols.length) return null;

  const dateHits = (ci) => sampleBody.filter((r) => !Number.isNaN(parseWideDate(r[ci], false)) || !Number.isNaN(parseWideDate(r[ci], true))).length;
  const dateHdrRe = /^(?:data|giorno|date|datum|day|fecha|jour)\b|\b(?:data|date|datum|giorno)\b/i;
  let dateCol = -1, dateBest = 0;
  for (const ci of metaCols) {
    if (!dateHdrRe.test(hdr[ci] || "")) continue;
    const hits = dateHits(ci);
    if (hits >= sampleBody.length * 0.5 && hits > dateBest) { dateBest = hits; dateCol = ci; }
  }
  if (dateCol < 0) {
    for (const ci of metaCols) {
      const hits = dateHits(ci);
      if (hits >= sampleBody.length * 0.5 && hits > dateBest) { dateBest = hits; dateCol = ci; }
    }
  }
  if (dateCol < 0) return null;

  let aGt12 = 0, bGt12 = 0;
  const stride = Math.max(1, Math.floor(body.length / 1000));
  for (let i = 0; i < body.length; i += stride) {
    const m = String(body[i][dateCol] ?? "").trim().replace(/^"|"$/g, "").match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
    if (!m) continue;
    if (+m[1] > 12) aGt12++;
    if (+m[2] > 12) bGt12++;
  }
  const mdFirst = bGt12 > 0 && aGt12 === 0;

  const reactiveRe = /reattiv|reactive|\bvarh\b|kvar|\b(?:er|erc|eri|erip|erii)\b|\bgas\b|\baardgas\b/i;
  const exportRe = /immiss|immess|\bexport\b|inject|terug|einspeis|cedut|\bei\b|\beai\b|\ba-$/i;
  const importRe = /preliev|prelev|\bimport\b|afname|bezug|consum|\bea\b|\beap\b|\ba\+$/i;
  const activeRe = /attiva|\bactive\b/i;
  const unitValRe = /^(?:k?wh|mwh|k?w|k?varh|m3|m³)$/i;

  const typeSample = body.slice(0, 200);
  let unitCol = -1;
  for (const ci of metaCols) {
    if (ci === dateCol) continue;
    const h = hdr[ci] || "";
    if (/unit|udm|\bum\b|eenheid|misura/i.test(h) && !/tipo|type/i.test(h)) { unitCol = ci; break; }
    if (typeSample.some((r) => unitValRe.test(String(r[ci] || "").trim().replace(/^"|"$/g, "")))) { unitCol = ci; break; }
  }
  let typeCol = -1;
  for (const ci of metaCols) {
    if (ci === dateCol || ci === unitCol) continue;
    const h = hdr[ci] || "";
    const vals = typeSample.map((r) => String(r[ci] || "").trim().replace(/^"|"$/g, ""));
    if (/tipo|type|energia|energy|direz|direction|flusso|flow|grandezza|register|canal|channel/i.test(h)
      && vals.some((v) => reactiveRe.test(v) || exportRe.test(v) || importRe.test(v) || activeRe.test(v))) {
      typeCol = ci;
      break;
    }
  }
  if (typeCol < 0) {
    for (const ci of metaCols) {
      if (ci === dateCol || ci === unitCol) continue;
      const vals = typeSample.map((r) => String(r[ci] || "").trim().replace(/^"|"$/g, ""));
      if (vals.some((v) => !/^IT\d{3}E/i.test(v) && (reactiveRe.test(v) || exportRe.test(v) || importRe.test(v)))) {
        typeCol = ci;
        break;
      }
    }
  }

  // Compute start minute offset within the day for each slot column
  const slotMinutes = slotInfo.cols.map((col, k) => {
    if (slotInfo.cols.length === slotInfo.slotsPerDay) return k * slotInfo.interval;
    if (slotInfo.kind === "range" || slotInfo.kind === "clock") {
      const m = (hdr[col] || "").match(/^(\d{1,2})[:.](\d{2})/);
      if (m) {
        let mins = (+m[1]) * 60 + (+m[2]);
        if (slotInfo.kind === "clock") {
          const m0 = (hdr[slotInfo.cols[0]] || "").match(/^(\d{1,2})[:.](\d{2})/);
          if (m0 && (+m0[1]) * 60 + (+m0[2]) === slotInfo.interval) mins -= slotInfo.interval;
        }
        return Math.max(0, Math.min(1440 - slotInfo.interval, mins));
      }
    }
    if (k < slotInfo.slotsPerDay) return k * slotInfo.interval;
    // Trailing DST repeated-hour slots fold into the 02:00 hour
    return 120 + (k - slotInfo.slotsPerDay) * slotInfo.interval;
  });

  const hdrUnit = unitFactor(hdr[slotInfo.cols[0]]) || unitFactor(hdr[dateCol]);
  const byTime = new Map();
  let hasExport = false;

  for (const r of body) {
    const dayStart = parseWideDate(r[dateCol], mdFirst);
    if (Number.isNaN(dayStart)) continue;
    let isExport = false;
    if (typeCol >= 0) {
      const tv = String(r[typeCol] || "").trim().replace(/^"|"$/g, "");
      if (reactiveRe.test(tv)) continue;
      if (exportRe.test(tv)) isExport = true;
      else if (importRe.test(tv) || activeRe.test(tv)) isExport = false;
      else if (tv) continue;
    }
    let scale = hdrUnit ? (hdrUnit.energy ? hdrUnit.k : (hdrUnit.k * slotInfo.interval) / 60) : 1;
    if (unitCol >= 0) {
      const u = String(r[unitCol] || "").trim().replace(/^"|"$/g, "").toLowerCase();
      if (/varh|m3|m³/.test(u)) continue;
      if (u === "wh") scale = 0.001;
      else if (u === "mwh") scale = 1000;
      else if (u === "kw") scale = slotInfo.interval / 60;
      else if (u === "w") scale = slotInfo.interval / 60000;
      else if (u === "kwh") scale = 1;
    }
    for (let k = 0; k < slotInfo.cols.length; k++) {
      const raw = r[slotInfo.cols[k]];
      if (!raw) continue; // undefined or blank cell (toNumber() rejects whitespace-only anyway)
      const v = num(raw);
      if (Number.isNaN(v) || v < 0) continue;
      const kwh = v * scale;
      if (kwh >= 500) continue;
      const t = dayStart + slotMinutes[k] * 60000;
      let o = byTime.get(t);
      if (!o) { o = { t, kwh: 0, exp: 0, dt: slotInfo.interval }; byTime.set(t, o); }
      if (isExport) { o.exp += kwh; if (kwh > 0) hasExport = true; }
      else o.kwh += kwh;
    }
  }

  const readings = [...byTime.values()];
  // Day-by-day files are inserted in order; skip the sort when they already are.
  let chronological = true;
  for (let i = 1; i < readings.length; i++) if (readings[i].t < readings[i - 1].t) { chronological = false; break; }
  if (!chronological) readings.sort((a, b) => a.t - b.t);
  if (readings.length < 10) return null;
  if (!hasExport) for (const r of readings) delete r.exp;

  const isItalian = hdr.some((h) => /^(?:data|giorno|tipo(?:\s+dato|\s+energia)?|pod|energia|ea\d+|ei\d+)$/i.test(h))
    || (typeCol >= 0 && typeSample.some((r) => /preliev|prelev|immiss|immess|reattiv|\b(?:ea|ei|er)\b/i.test(r[typeCol] || "")));
  const format = slotInfo.interval === 15 && (isItalian || slotInfo.kind === "range") ? "e-distribuzione" : "wide-daily";
  return {
    readings,
    interval: slotInfo.interval,
    hasExport,
    multi: hasExport,
    format,
    columns: {
      time: hdr[dateCol] || `column ${dateCol + 1}`,
      value: `${slotInfo.slotsPerDay}×${slotInfo.interval}m ${format === "e-distribuzione" ? "Prelievo" : "Import"}`,
      ...(hasExport ? { export: `${slotInfo.slotsPerDay}×${slotInfo.interval}m ${format === "e-distribuzione" ? "Immissione" : "Export"}` } : {}),
    },
    warnings: [],
  };
}

/**
 * Parse smart-meter CSV or Green Button XML text.
 * Supports generic CSV, HomeWizard/P1, Fluvius (BE), e-distribuzione (IT) / wide daily matrix,
 * NEM12 (AU), Green Button XML (US/CA) & Octopus (UK/EU).
 * Returns { readings: [{t, kwh, exp?, dt}], interval (min), columns, warnings, format? }.
 */
/** Defensive resource limits for client-side multi-file smart-meter imports (anti-DoS / browser safety). */
export const METER_LIMITS = Object.freeze({
  maxFiles: 15,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 25 * 1024 * 1024,
});

const ALLOWED_EXT_RE = /\.(csv|txt|xml)$/i;

/**
 * Validate browser File metadata (name, size, count) before reading file contents into memory.
 * Throws a clear Error when limits or allowed plain-text extensions are violated.
 */
export function validateMeterFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) throw new Error("No meter files selected.");
  if (list.length > METER_LIMITS.maxFiles) {
    throw new Error(`Too many files selected (maximum ${METER_LIMITS.maxFiles} files at once).`);
  }
  let total = 0;
  for (const f of list) {
    const name = String(f && f.name != null ? f.name : "");
    const size = Number(f && f.size != null ? f.size : 0);
    if (name && !ALLOWED_EXT_RE.test(name)) {
      throw new Error(`Unsupported file type (${name}). Only .csv, .txt or .xml meter exports are allowed.`);
    }
    if (size > METER_LIMITS.maxFileBytes) {
      throw new Error(`File ${name || "(unnamed)"} exceeds the ${Math.round(METER_LIMITS.maxFileBytes / (1024 * 1024))} MB per-file limit.`);
    }
    total += Math.max(0, size);
    if (total > METER_LIMITS.maxTotalBytes) {
      throw new Error(`Combined file size exceeds the ${Math.round(METER_LIMITS.maxTotalBytes / (1024 * 1024))} MB limit.`);
    }
  }
  return list;
}

function isDataLikeRow(row) {
  if (!row || row.length < 2) return false;
  let hasStamp = false, hasNum = false;
  for (let i = 0; i < row.length; i++) {
    const c = String(row[i] ?? "").trim().replace(/^"|"$/g, "");
    if (!c) continue;
    if (!hasStamp && (!Number.isNaN(parseStamp(c)) || !Number.isNaN(parseStamp(c, { mdFirst: true })))) {
      hasStamp = true;
    } else if (!hasNum && (!Number.isNaN(toNumber(c, true)) || !Number.isNaN(toNumber(c, false)))) {
      hasNum = true;
    }
  }
  return hasStamp && hasNum;
}

function isUnitsSubHeader(row) {
  if (!row || row.length < 2) return false;
  let unitCells = 0, nonEmpty = 0;
  for (const raw of row) {
    const c = String(raw ?? "").trim().replace(/^"|"$/g, "");
    if (!c) continue;
    nonEmpty++;
    if (/^[\[\(]?(?:k?wh|mwh|k?w|k?varh|v|a|%|°c|dd\.mm\.yyyy.*|yyyy-mm-dd.*|hh:mm.*|date.*|time.*)[\]\)]?$/i.test(c)) unitCells++;
  }
  return nonEmpty >= 2 && unitCells >= Math.ceil(nonEmpty * 0.6) && row.some((c) => unitFactor(String(c || "")) !== null);
}

function findTableHeader(rows) {
  const maxScan = Math.min(30, rows.length - 1);
  let firstDataIdx = -1;
  for (let i = 0; i < maxScan; i++) {
    if (isDataLikeRow(rows[i]) && (i + 1 >= rows.length || isDataLikeRow(rows[i + 1]) || (i + 2 < rows.length && isDataLikeRow(rows[i + 2])))) {
      firstDataIdx = i;
      break;
    }
  }
  if (firstDataIdx < 0) {
    // Fallback to original first non-numeric/non-date row scan (handles garbage & edge files)
    let headerIdx = -1;
    for (let i = 0; i < Math.min(5, rows.length); i++) {
      if (rows[i].some((c) => Number.isNaN(toNumber(c, true)) && Number.isNaN(toNumber(c, false)) && Number.isNaN(parseStamp(c)) && Number.isNaN(parseStamp(c, { mdFirst: true })))) {
        headerIdx = i;
        break;
      }
    }
    return {
      header: headerIdx >= 0 ? rows[headerIdx].map((c) => c.trim().replace(/^"|"$/g, "")) : [],
      body: rows.slice(headerIdx + 1).filter((r) => r.length >= 2),
      preamble: [],
      preambleUnit: null,
    };
  }
  if (firstDataIdx === 0) {
    return { header: [], body: rows.filter((r) => r.length >= 2), preamble: [], preambleUnit: null };
  }
  let hdrIdx = firstDataIdx - 1;
  let header = rows[hdrIdx].map((c) => c.trim().replace(/^"|"$/g, ""));
  // Merge Fronius Solar.web / SMA Sunny Portal 2-row units sub-header (e.g. "[dd.MM.yyyy HH:mm];[Wh];[Wh]")
  if (hdrIdx >= 1 && isUnitsSubHeader(rows[hdrIdx])) {
    const names = rows[hdrIdx - 1].map((c) => c.trim().replace(/^"|"$/g, ""));
    const units = header;
    header = names.map((n, ci) => {
      const u = units[ci] || "";
      if (!u || /dd\.mm|yyyy|hh:mm/i.test(u)) return n;
      return n ? `${n} ${u}` : u;
    });
    hdrIdx -= 1;
  }
  const preamble = rows.slice(0, hdrIdx);
  let preambleUnit = null;
  for (const r of preamble) {
    const joined = r.map((c) => String(c ?? "").trim().replace(/^"|"$/g, "")).join(" ");
    if (/(?:unit[eé]?|einheit|eenheid|yksikk[oö]|enota|unidade|jednotka)/i.test(joined)) {
      const u = unitFactor(joined);
      if (u) preambleUnit = u;
    }
  }
  return {
    header,
    body: rows.slice(firstDataIdx).filter((r) => r.length >= 2),
    preamble,
    preambleUnit,
  };
}

function dedupeChannelCols(cols, header, { isImport = false, gridImpRe = null } = {}) {
  if (cols.length <= 1) return cols;
  let out = cols.slice();
  // 1. For grid import, prefer explicit grid-import columns (e.g. "Energie vom Netz", "Netzbezug")
  // over generic total-consumption columns ("Verbrauch", "Gesamtverbrauch") in inverter exports (Fronius/SMA).
  if (isImport && gridImpRe) {
    const explicit = out.filter((ci) => gridImpRe.test(header[ci] || ""));
    if (explicit.length && explicit.length < out.length) out = explicit;
  }
  if (out.length <= 1) return out;
  // 2. Never sum an energy column (kWh/Wh) with a power column (kW/W) (e.g. Moj Elektro A+ [kWh] + P+ [kW]).
  const energyCols = out.filter((ci) => { const u = unitFactor(header[ci]); return u && u.energy; });
  const powerCols = out.filter((ci) => { const u = unitFactor(header[ci]); return u && !u.energy; });
  if (energyCols.length && powerCols.length) out = energyCols;
  if (out.length <= 1) return out;
  // 3. Never sum an OBIS/total register (1.8.0 / 2.8.0 / Total / Gesamt) together with split tariff sub-registers (1.8.1 + 1.8.2 / T1 + T2 / HT + NT).
  const totalCols = out.filter((ci) => /\b[12]\.8\.0\b|\btotal\b|\bgesamt/i.test(header[ci] || ""));
  const subCols = out.filter((ci) => /\b[12]\.8\.[12]\b|\bt[12]\b|\b[hn]t\b|\bdag\b|\bnacht\b|\bhp\b|\bhc\b/i.test(header[ci] || ""));
  if (totalCols.length && subCols.length) out = totalCols;
  return out;
}

function detectMeterFormat(header, preamble) {
  const hAll = header.join(" | ");
  const pAll = preamble.map((r) => r.join(" ")).join(" | ");
  const all = `${pAll} | ${hAll}`;
  if (/energie\s+vom\s+netz|energie\s+ins\s+netz|direkt\s+verbraucht|solar\.web/i.test(all)) return "fronius";
  if (/sunny\s*portal|pv-erzeugung|netzbezug.*netzeinspeisung/i.test(all)) return "sma";
  if (/horodate|identifiant\s*prm|enedis|courbe\s+de\s+charge/i.test(all)) return "enedis";
  if (/alkuaika|fingrid|datahub|ylij[aä][aä]m[aä]|mittausarvo/i.test(all)) return "fingrid";
  if (/mojelektro|[cč]asovna\s+zna[cč]ka|prejeta\s+delovna|oddana\s+delovna/i.test(all)) return "mojelektro";
  if (/e-redes|consumo\s+registado|energia\s+injetada|\bcpe\b/i.test(all)) return "eredes";
  if (/odb[eě]r|dod[aá]vka|spot[rř]eba|[cč]ez|eg\.d/i.test(all)) return "cez";
  if (/wiener\s*netze|z[aä]hlpunkt|datum\s+von.*datum\s+bis/i.test(all)) return "wiener-netze";
  if (/\bfrom\b.*\bto\b.*\bconsumption\b.*\bunitprice\b/i.test(hAll)) return "tibber";
  if (/discovergy|inexogy|\b1\.8\.0\b/i.test(all)) return "discovergy";
  if (/consumption\s*\(kwh\).*estimated.*start/i.test(hAll)) return "octopus";
  return undefined;
}

export function parseCsv(text) {
  if (typeof text !== "string" || !text.trim()) throw new Error("The file is empty.");
  if (text.length > 40_000_000) throw new Error("The file exceeds the maximum supported text size.");
  if (text.slice(0, 8192).includes("\u0000")) {
    throw new Error("Binary file detected; expected a plain-text CSV or XML meter export.");
  }
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (/^<\?xml\b|^<feed\b/i.test(trimmed) || /<(?:[\w-]+:)?IntervalReading\b/i.test(trimmed)) {
    return parseGreenButtonXml(trimmed);
  }
  const warnings = [];
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (lines.length < 2) throw new Error("The file has fewer than 10 rows.");
  if (/^100,NEM12\b/i.test(lines[0]) || (lines.some((l) => /^200,/.test(l)) && lines.some((l) => /^300,\d{8},/.test(l)))) {
    return parseNem12(lines);
  }
  const d = detectDelimiter(lines);
  const rows = lines.map((l) => splitCsvLine(l, d));
  const wide = parseWideDaily(rows, d);
  if (wide) return wide;
  if (lines.length < 10) throw new Error("The file has fewer than 10 rows.");
  const { header, body, preamble, preambleUnit } = findTableHeader(rows);
  // decimal comma? semicolon files, or any value with a comma not followed by exactly three digits, or no dots at all among comma numbers
  const flat = body.slice(0, 300).flat();
  const dec = d === ";" || flat.some((c) => /^-?\d+,\d{1,2}$/.test(c.trim()) || /^-?\d+,\d{4,}$/.test(c.trim())) || (flat.some((c) => /^-?\d+,\d{3}$/.test(c.trim())) && !flat.some((c) => /^-?\d+\.\d+$/.test(c.trim())));
  const num = (c) => toNumber(c, dec);
  // Pivoted long-format exports: Fluvius (BE), Fingrid Datahub (FI), and DACH pivoted OBIS
  if (header.length >= 3) {
    const pivoted = parsePivotedMeter(header, body, num, preambleUnit);
    if (pivoted) return pivoted;
  }
  const ncol = Math.max(...body.slice(0, 50).map((r) => r.length));
  // time column: the one that parses as a date most often; a separate date+time pair is merged
  const sample = body.slice(0, 200), N = sample.length;
  const stampScore = (ci) => sample.filter((r) => !Number.isNaN(parseStamp(r[ci] ?? "")) || !Number.isNaN(parseStamp(r[ci] ?? "", { mdFirst: true }))).length;
  let tCol = -1, tBest = 0;
  for (let ci = 0; ci < ncol; ci++) { const sc = stampScore(ci); if (sc > tBest) { tBest = sc; tCol = ci; } }
  if (tCol < 0 || tBest < N * 0.5) throw new Error("No date/time column found. Expected something like 2026-03-01 14:15 or 01-03-2026 14:15.");
  // Detect US mm/dd/yyyy vs European dd/mm/yyyy across the full file (default European when ambiguous)
  let aGt12 = 0, bGt12 = 0;
  const stride = Math.max(1, Math.floor(body.length / 1000));
  for (let i = 0; i < body.length; i += stride) {
    const m = String(body[i][tCol] ?? "").trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
    if (!m) continue;
    if (+m[1] > 12) aGt12++;
    if (+m[2] > 12) bGt12++;
  }
  const mdFirst = bGt12 > 0 && aGt12 === 0;
  // date-only column followed by a time column (e.g. "Datum;Tijd;kWh", "Data;Hora;kW", "Datum;Čas od;Čas do;kWh", "Datum;Zeitraum (00:00 - 00:15)")
  let timeCol = -1;
  if (tCol + 1 < ncol) {
    const isDateOnly = sample.every((r) => /^\s*"?\d{1,2}[-/.]\d{1,2}[-/.]\d{4}"?\s*$|^\s*"?\d{4}[-/.]\d{2}[-/.]\d{2}"?\s*$/.test(r[tCol] ?? ""));
    const nextIsTime = sample.every((r) => /^\s*"?\d{1,2}:\d{2}(?::\d{2})?(?:\s*[-–—]\s*\d{1,2}:\d{2}(?::\d{2})?)?"?\s*$/.test(r[tCol + 1] ?? ""));
    if (isDateOnly && nextIsTime) timeCol = tCol + 1;
  }
  // Optional dedicated per-row unit column (e.g. Fingrid "Yksikkö", Fluvius "Eenheid", DACH "Einheit")
  const unitCol = header.findIndex((h) => /^(?:eenheid|einheit|unit[eé]?|yksikk[oö]|enota|udm|jednotka|unidade)\b/i.test(h));
  let tableUnit = preambleUnit;
  if (unitCol >= 0) {
    const uSample = sample.map((r) => String(r[unitCol] ?? "").trim()).find((u) => unitFactor(u) !== null);
    if (uSample) tableUnit = unitFactor(uSample);
  }
  // value columns. Named files: complementary import registers are summed (e.g. HomeWizard "Import T1 kWh" +
  // "Import T2 kWh"), while grid export is kept separate and inverter solar/self-consumption/battery columns are excluded.
  const numScore = (ci) => sample.filter((r) => !Number.isNaN(num(r[ci] ?? ""))).length;
  const gridImpRe = /(?:grid[\s_-]*import|from[\s_-]*grid|energie\s+vom\s+netz|vom\s+netz|netzbezug|nettobezug|\bbezug\b|afname|pr[eé]l[eè]v|levering|preliev|odb[eě]r|prejeta|odjem|soutirage|1[-.]0:1\.8\.[012]|\b1\.8\.[012]\b|(?<![a-z0-9])a\+(?![a-z0-9])|(?<![a-z0-9])\+a(?![a-z0-9])|import)/i;
  const pref = /kwh|consum|import|verbruik|afname|pr[eé]l[eè]v|levering|bezug|verbrauch|wirkenergie|vom\s+netz|consommation|soutirage|valeur|puissance|consumo|ativa|usage|energy|energie|value|kulutus|m[aä][aä]r[aä]|maara|mittausarvo|quantity|spot[rř]eba|odb[eě]r|prejeta|poraba|odjem|\b1\.8\.[012]\b|(?<![a-z0-9])(?:a\+|\+a|p\+)(?![a-z0-9])|wh\b|\bkw\b/i;
  const anti = /export|terug|einspeis|ins\s+netz|r[uü]ckspeis|lieferung|inject|injetad|inje[cç][aã]o|excedente|surplus|ylij[aä][aä]m[aä]|dod[aá]vka|oddana|oddaja|revente|generat|product|produkt|solar|\bpv\b|feed|teruglever|return|\b2\.8\.[012]\b|(?<![a-z0-9])(?:a-|-a|p-)(?![a-z0-9])/i;
  const skip = /max|\bl[123]\b|volt|amp|current|gas|aardgas|m3|m³|price|prijs|preis|prix|cost|kosten|estimat|valid|status|estado|stav|tila|qualit|kakovost|flag|currency|w[aä]hrung|jalova|reaktiv|reattiv|reactive|varh|kvar|\b[34]\.8\.|(?<![a-z0-9])[qr][+-](?![a-z0-9])/i;
  const numeric = [];
  for (let ci = 0; ci < ncol; ci++) if (ci !== tCol && ci !== timeCol && ci !== unitCol && numScore(ci) >= N * 0.5) numeric.push(ci);
  // grid export only; solar *production*, self-consumption and battery columns (inverter exports) are excluded
  const exportRe = /export|terug|einspeis|ins\s+netz|r[uü]ckspeis|lieferung|inject|injetad|inje[cç][aã]o|excedente|surplus|ylij[aä][aä]m[aä]|dod[aá]vka|oddana|oddaja|revente|feed|return|\b2\.8\.[012]\b|(?<![a-z0-9])(?:a-|-a|p-)(?![a-z0-9])/i;
  const productionRe = /generat|product|produkt|solar|\bpv\b|opwek|erzeug|tuotanto|eigenverbrauch|direkt\s*verbraucht|direct\s*consum|self[- ]?consum|autoconsom|autark|batter[iy]|akku|speicher|\bsoc\b|ladezustand/i;
  const named = (re) => numeric.filter((ci) => header[ci] && !skip.test(header[ci]) && !productionRe.test(header[ci]) && re.test(header[ci]));
  let expCols = dedupeChannelCols(named(exportRe), header);
  let impCols = dedupeChannelCols(named(pref).filter((ci) => !expCols.includes(ci) && !anti.test(header[ci])), header, { isImport: true, gridImpRe });
  if (!impCols.length) {
    let vCol = -1, vBest = -1;
    for (const ci of numeric) {
      if (header[ci] && (skip.test(header[ci]) || productionRe.test(header[ci]))) continue;
      let sc = numScore(ci);
      if (header[ci] && anti.test(header[ci])) sc -= 2000;
      if (sc > vBest) { vBest = sc; vCol = ci; }
    }
    if (vCol < 0 || vBest < 0) throw new Error("No numeric consumption column found.");
    impCols = [vCol];
  }
  const multi = impCols.length > 1 || expCols.length > 0;
  let interval = 0, negatives = 0;

  // one column → interval energies in kWh
  function series(ci) {
    let pts = [];
    for (const r of body) {
      if (unitCol >= 0 && /m3|m³|varh|kvar/i.test(r[unitCol] || "")) continue;
      const t = parseStamp(timeCol >= 0 ? `${r[tCol]} ${r[timeCol]}` : r[tCol], { mdFirst });
      const v = num(r[ci]);
      if (Number.isNaN(t) || Number.isNaN(v)) continue;
      pts.push({ t, v });
    }
    // Most exports are already chronological; sorting is only needed when the file is out of order.
    let ordered = true;
    for (let i = 1; i < pts.length; i++) if (pts[i].t < pts[i - 1].t) { ordered = false; break; }
    if (!ordered) pts.sort((a, b) => a.t - b.t);
    // drop duplicates in place (no second array)
    let w = 0;
    for (let i = 0; i < pts.length; i++) if (w === 0 || pts[i].t !== pts[w - 1].t) pts[w++] = pts[i];
    pts.length = w;
    if (pts.length < 10) throw new Error("Fewer than 10 usable readings.");
    // interval from the median gap
    const gaps = new Float64Array(Math.min(pts.length - 1, 1999));
    for (let i = 1; i <= gaps.length; i++) gaps[i - 1] = (pts[i].t - pts[i - 1].t) / 60000;
    gaps.sort();
    const iv = Math.round(gaps[Math.floor(gaps.length / 2)]);
    if (!(iv >= 1 && iv <= 1440)) throw new Error("Could not determine the reading interval.");
    if (!interval) interval = iv;
    // cumulative meter readings? (never decreasing, rising over the file, not a tiny interval ramp)
    let increasing = 0;
    for (let i = 1; i < pts.length; i++) if (pts[i].v >= pts[i - 1].v) increasing++;
    const span = pts[pts.length - 1].v - pts[0].v;
    const cumulative = pts[0].v >= 0 && increasing > (pts.length - 1) * 0.995 && span > 0
      && (pts[0].v > 50 || pts[pts.length - 1].v > 50 || (pts.length >= 96 && span > 1));
    const unit = unitFactor(header[ci]) || tableUnit;
    let out = [];
    if (cumulative) {
      const k = unit ? unit.k : pts[pts.length - 1].v - pts[0].v > 200000 ? 0.001 : 1; // Wh vs kWh counters
      for (let i = 1; i < pts.length; i++) {
        const rawDt = (pts[i].t - pts[i - 1].t) / 60000;
        const dt = isDstSpringForward(pts[i - 1].t, pts[i].t, iv) ? iv : rawDt;
        out.push({ t: pts[i - 1].t, kwh: (pts[i].v - pts[i - 1].v) * k, dt });
      }
      warnings.push("Cumulative meter readings detected; differences between readings were used.");
    } else {
      // energy per interval, or average power
      let energy = unit ? unit.energy : true, k = unit ? unit.k : 1;
      if (!unit) {
        // values above 50 at the 90th percentile look like watts, not kWh per interval
        const sorted = new Float64Array(pts.length);
        for (let i = 0; i < pts.length; i++) sorted[i] = pts[i].v;
        sorted.sort();
        const typical = sorted[Math.floor(pts.length * 0.9)];
        if (typical > 50) { energy = false; k = 0.001; warnings.push("Values look like watts; converted to kWh."); }
      }
      for (const p of pts) out.push({ t: p.t, kwh: energy ? p.v * k : (p.v * k * iv) / 60, dt: iv });
    }
    let neg = 0;
    for (const p of pts) if (p.v < 0) neg++;
    negatives += neg / pts.length;
    return out.filter((r) => r.kwh >= 0 && r.kwh < 500);
  }
  // sum columns per timestamp
  function summed(cols) {
    // Single column: series() is already chronological and unique, so the Map
    // (35k inserts + 35k object copies + a second sort) is pure overhead.
    if (cols.length === 1) return series(cols[0]);
    const by = new Map();
    for (const ci of cols) for (const r of series(ci)) {
      const o = by.get(r.t);
      if (o) { o.kwh += r.kwh; if (r.dt > o.dt) o.dt = r.dt; }
      else by.set(r.t, { t: r.t, kwh: r.kwh, dt: r.dt });
    }
    return [...by.values()].sort((a, b) => a.t - b.t);
  }
  const readings = summed(impCols);
  if (expCols.length) {
    const exp = new Map(summed(expCols).map((r) => [r.t, r.kwh]));
    for (const r of readings) r.exp = exp.get(r.t) || 0;
  }
  if (interval > 60) warnings.push(`Readings are every ${interval} minutes; the simulator works best with 15 or 60 minute data.`);
  if (!expCols.length && negatives > 0.05) warnings.push("Some readings are negative (export). Only consumption from the grid is used; if you already have solar, your real use is higher than shown.");
  const names = (cols) => cols.map((ci) => header[ci] || `column ${ci + 1}`).join(" + ");
  const format = detectMeterFormat(header, preamble);
  return {
    readings, interval, hasExport: expCols.length > 0, multi,
    ...(format ? { format } : {}),
    columns: { time: header[tCol] || `column ${tCol + 1}`, value: names(impCols), ...(expCols.length ? { export: names(expCols) } : {}) },
    warnings: [...new Set(warnings)],
  };
}

/**
 * Build the engine's 35,040-step load array from readings.
 * Full year of data (≥ 330 days): resampled day by day, aligned to 1 January of the data year.
 * Shorter: an average weekday/weekend shape from the data, spread over the
 * engine's seasonal curve and scaled to the annualised total.
 */
export function toYear(readings, { key = "kwh", fillFrom = null } = {}) {
  const val = (r) => r[key] || 0;
  if (!readings.length) throw new Error("No readings.");
  const t0 = readings[0].t, t1 = readings[readings.length - 1].t + readings[readings.length - 1].dt * 60000;
  const days = (t1 - t0) / 86400000;
  const total = readings.reduce((a, r) => a + val(r), 0);
  const out = new Float64Array(STEPS);
  if (days >= 330) {
    // place each reading into quarter-hour buckets of a standard 365-day year
    // (29 Feb folded into 28 Feb; overlapping years averaged per calendar slot)
    const lastDate = new Int32Array(STEPS).fill(-2147483648);
    const slotHits = new Uint16Array(STEPS);
    let cachedDay = -2147483648, cachedDayBase = 0; // day number → calendar-day base index
    for (const r of readings) {
      const steps = Math.max(1, Math.round(r.dt / 15));
      const per = val(r) / steps;
      for (let s = 0; s < steps; s++) {
        const ms = r.t + s * 15 * 60000;
        const absDay = Math.floor(ms / 86400000);
        // Calendar mapping only changes once per day: 365 Date objects a year instead of 35,040.
        if (absDay !== cachedDay) {
          const dt = new Date(absDay * 86400000);
          const mo = dt.getUTCMonth();
          const dom = mo === 1 && dt.getUTCDate() === 29 ? 28 : dt.getUTCDate();
          cachedDayBase = (MONTH_START_DAY[mo] + (dom - 1)) * STEPS_PER_DAY;
          cachedDay = absDay;
        }
        const q = Math.floor((ms - absDay * 86400000) / 900000);
        const idx = cachedDayBase + q;
        if (lastDate[idx] !== absDay) { lastDate[idx] = absDay; slotHits[idx]++; }
        out[idx] += per;
      }
    }
    for (let i = 0; i < STEPS; i++) if (slotHits[i] > 1) out[i] /= slotHits[i];
    // fill small gaps (empty days) with the mean day
    const dayTot = [];
    for (let d = 0; d < DAYS; d++) { let s = 0; for (let i = 0; i < 96; i++) s += out[d * 96 + i]; dayTot.push(s); }
    const nonEmpty = dayTot.filter((x) => x > 0.01);
    const mean = nonEmpty.reduce((a, b) => a + b, 0) / Math.max(1, nonEmpty.length);
    // export legitimately has empty (winter) days: a second series reuses the first one's gaps (fillFrom)
    const fills = fillFrom || [];
    if (!fillFrom) for (let d = 0; d < DAYS; d++) if (dayTot[d] <= 0.01) fills.push([d, (d + 7) % DAYS]);
    for (const [d, src] of fills) for (let i = 0; i < 96; i++) out[d * 96 + i] = out[src * 96 + i] || (fillFrom ? 0 : mean / 96);
    return { load: out, days: Math.round(days), kwhYear: out.reduce((a, b) => a + b, 0), mode: "full", filledDays: fills.length, fillFrom: fills };
  }
  // short span: average shapes
  const wk = new Float64Array(96), we = new Float64Array(96); let nwk = 0, nwe = 0;
  const dayOf = new Map();
  for (const r of readings) {
    const d = Math.floor((r.t - t0) / 86400000); const key = d;
    if (!dayOf.has(key)) dayOf.set(key, { arr: new Float64Array(96), weekend: [0, 6].includes(new Date(r.t).getUTCDay()) });
    const rec = dayOf.get(key);
    const steps = Math.max(1, Math.round(r.dt / 15)), per = val(r) / steps;
    for (let s = 0; s < steps; s++) { const ms = r.t + s * 15 * 60000; const q = Math.floor(((ms % 86400000) + 86400000) % 86400000 / (15 * 60000)); rec.arr[q] += per; }
  }
  for (const rec of dayOf.values()) { const tot = rec.arr.reduce((a, b) => a + b, 0); if (tot < 0.05) continue; if (rec.weekend) { for (let i = 0; i < 96; i++) we[i] += rec.arr[i]; nwe++; } else { for (let i = 0; i < 96; i++) wk[i] += rec.arr[i]; nwk++; } }
  if (!nwk && !nwe) throw new Error("No complete days in the data.");
  if (!nwk) { wk.set(we); nwk = nwe; } if (!nwe) { we.set(wk); nwe = nwk; }
  for (let i = 0; i < 96; i++) { wk[i] /= nwk; we[i] /= nwe; }
  const perDay = total / Math.max(1, dayOf.size);
  // seasonal curve as in the engine (more in winter), scaled so the year matches perDay × 365 after accounting for season of the sample
  const season = (d) => 1 + 0.15 * Math.cos((2 * Math.PI * (d - 10)) / DAYS);
  const sampleDay = Math.floor((new Date(t0).getTime() - Date.UTC(new Date(t0).getUTCFullYear(), 0, 1)) / 86400000);
  const sampleSeason = season((sampleDay + Math.floor(days / 2)) % DAYS);
  for (let d = 0; d < DAYS; d++) {
    const weekend = (d + 3) % 7 >= 5, shape = weekend ? we : wk;
    const f = season(d) / sampleSeason;
    for (let i = 0; i < 96; i++) out[d * 96 + i] = shape[i] * f;
  }
  return { load: out, days: Math.round(days), kwhYear: out.reduce((a, b) => a + b, 0), mode: "shape", perDay };
}

/** One call: CSV text → engine input pieces + a human summary. */
export function importMeterCsv(text, options = {}) {
  const parsed = parseCsv(text);
  const year = toYear(parsed.readings);
  const warnings = parsed.warnings.slice();
  const flattenedReadings = parsed.readings.reduce((n, r) => n + (Math.round(r.dt / 15) > 1 ? 1 : 0), 0);
  const peaksFlattened = parsed.interval > 15 || flattenedReadings > 0;
  if (peaksFlattened && Number(options && options.capacityTariff) > 0) {
    if (parsed.interval > 15) {
      warnings.push(`Data is at ${parsed.interval}-minute intervals (split evenly into 15-minute steps). True 15-minute kW peaks and your capacity tariff will be underestimated; export 15-minute readings for an accurate peak calculation.`);
    } else {
      warnings.push(`Found ${flattenedReadings} reading(s) spanning more than 15 minutes (split evenly across 15-minute steps). Any kW peak inside those gaps may be underestimated for the capacity tariff.`);
    }
  }
  let exportYear = null;
  if (parsed.hasExport) {
    // A home with solar: the export side is kept as measured. It needs a full year, because solar
    // surplus follows the seasons far more than consumption does.
    if (year.mode === "full") exportYear = toYear(parsed.readings, { key: "exp", fillFrom: year.fillFrom });
    else warnings.push("Export to the grid needs a full year of data; with a shorter file only your consumption from the grid is used.");
  }
  return {
    ...year, interval: parsed.interval, peaksFlattened, flattenedReadings, columns: parsed.columns, warnings, readings: parsed.readings.length,
    fileCount: 1, duplicatesSkipped: 0,
    ...(parsed.format ? { format: parsed.format } : {}),
    ...(exportYear ? { export: exportYear.load, exportKwhYear: exportYear.kwhYear } : {}),
  };
}

/**
 * Safely parse and merge multiple monthly/partial meter CSV or XML exports (e.g. 12 monthly
 * Italian e-distribuzione files) into one chronological year series, deduplicating overlapping
 * timestamps and enforcing defensive count/size/binary guards.
 */
export function importMeterCsvs(texts, options = {}) {
  const list = Array.isArray(texts) ? texts : [texts];
  if (!list.length) throw new Error("No meter files provided.");
  if (list.length > METER_LIMITS.maxFiles) {
    throw new Error(`Too many files selected (maximum ${METER_LIMITS.maxFiles} files at once).`);
  }
  let totalChars = 0;
  for (const item of list) {
    if (typeof item !== "string") throw new Error("Each meter file must be plain text.");
    totalChars += item.length;
    if (totalChars > METER_LIMITS.maxTotalBytes) {
      throw new Error(`Combined file size exceeds the ${Math.round(METER_LIMITS.maxTotalBytes / (1024 * 1024))} MB limit.`);
    }
  }
  if (list.length === 1) return importMeterCsv(list[0], options);

  const parsedFiles = list.map((txt) => parseCsv(txt));
  const byTime = new Map();
  let duplicatesSkipped = 0;
  let hasExport = false;
  const warningSet = new Set();
  const formats = new Set();
  const intervals = [];

  for (const p of parsedFiles) {
    if (p.hasExport) hasExport = true;
    if (p.format) formats.add(p.format);
    if (p.interval) intervals.push(p.interval);
    for (const w of p.warnings || []) warningSet.add(w);
    for (const r of p.readings) {
      const prev = byTime.get(r.t);
      if (!prev) {
        byTime.set(r.t, { t: r.t, kwh: r.kwh, dt: r.dt, ...(r.exp != null ? { exp: r.exp } : {}) });
      } else {
        duplicatesSkipped++;
        // Merge complementary channels (e.g. separate import + export files) without double-counting identical timestamps.
        if (prev.kwh === 0 && r.kwh > 0) prev.kwh = r.kwh;
        if ((prev.exp == null || prev.exp === 0) && r.exp != null && r.exp > 0) prev.exp = r.exp;
        if (r.dt < prev.dt) prev.dt = r.dt;
      }
    }
  }

  const readings = Array.from(byTime.values()).sort((a, b) => a.t - b.t);
  if (!readings.length) throw new Error("No valid meter readings found across the selected files.");

  intervals.sort((a, b) => a - b);
  const interval = intervals.length ? intervals[Math.floor(intervals.length / 2)] : 15;
  const year = toYear(readings);
  const warnings = Array.from(warningSet);
  const flattenedReadings = readings.reduce((n, r) => n + (Math.round(r.dt / 15) > 1 ? 1 : 0), 0);
  const peaksFlattened = interval > 15 || flattenedReadings > 0;
  if (peaksFlattened && Number(options && options.capacityTariff) > 0) {
    if (interval > 15) {
      warnings.push(`Data is at ${interval}-minute intervals (split evenly into 15-minute steps). True 15-minute kW peaks and your capacity tariff will be underestimated; export 15-minute readings for an accurate peak calculation.`);
    } else {
      warnings.push(`Found ${flattenedReadings} reading(s) spanning more than 15 minutes (split evenly across 15-minute steps). Any kW peak inside those gaps may be underestimated for the capacity tariff.`);
    }
  }
  let exportYear = null;
  if (hasExport) {
    if (year.mode === "full") exportYear = toYear(readings, { key: "exp", fillFrom: year.fillFrom });
    else warnings.push("Export to the grid needs a full year of data; with a shorter file only your consumption from the grid is used.");
  }
  const format = formats.size === 1 ? Array.from(formats)[0] : undefined;
  return {
    ...year,
    interval,
    peaksFlattened,
    flattenedReadings,
    columns: parsedFiles[0].columns,
    warnings,
    readings: readings.length,
    fileCount: list.length,
    duplicatesSkipped,
    ...(format ? { format } : {}),
    ...(exportYear ? { export: exportYear.load, exportKwhYear: exportYear.kwhYear } : {}),
  };
}
