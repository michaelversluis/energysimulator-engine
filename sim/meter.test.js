import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseStamp, parseCsv, toYear, importMeterCsv, importMeterCsvs, validateMeterFiles, METER_LIMITS } from "./meter.js";
import { simulate } from "./engine.js";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const pad = (n) => String(n).padStart(2, "0");
function iso(ms) { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
function eu(ms) { const d = new Date(ms); return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; }
// synthetic year: 15-min, evening peak, 3,500 kWh
function synthYear(stepMin = 15, from = Date.UTC(2025, 0, 1), daysN = 365) {
  const rows = []; const per = stepMin / 60;
  for (let d = 0; d < daysN; d++) for (let m = 0; m < 1440; m += stepMin) {
    const h = m / 60, w = 0.25 + (h > 17 && h < 22 ? 0.9 : h > 7 && h < 9 ? 0.5 : 0) + 0.15 * Math.cos((2 * Math.PI * (d - 10)) / 365);
    rows.push({ t: from + d * 86400000 + m * 60000, kwh: w * per });
  }
  const tot = rows.reduce((a, r) => a + r.kwh, 0); for (const r of rows) r.kwh *= 3500 / tot;
  return rows;
}

test("parseStamp handles ISO, European and compact forms", () => {
  assert.equal(parseStamp("2026-03-01T14:15:00"), Date.UTC(2026, 2, 1, 14, 15));
  assert.equal(parseStamp("01-03-2026 14:15"), Date.UTC(2026, 2, 1, 14, 15));
  assert.equal(parseStamp("01/03/2026 14:15"), Date.UTC(2026, 2, 1, 14, 15));
  assert.equal(parseStamp("202603011415"), Date.UTC(2026, 2, 1, 14, 15));
  assert.ok(Number.isNaN(parseStamp("hello")));
});

test("ISO 15-minute kWh file → full year", () => {
  const rows = synthYear(15);
  const csv = "timestamp,consumption_kwh\n" + rows.map((r) => `${iso(r.t)},${r.kwh.toFixed(4)}`).join("\n");
  const m = importMeterCsv(csv);
  assert.equal(m.mode, "full"); assert.equal(m.interval, 15);
  near(m.kwhYear, 3500, 2, "year total");
  assert.equal(m.load.length, 35040);
  const r = simulate({ consumption_kwh: 1, measured: m.load, pv_kwp: 4, battery_kwh: 5 });
  near(r.base.imported, 3500, 2, "engine uses measured load");
});

test("European semicolon file with comma decimals, hourly, date + time columns", () => {
  const rows = synthYear(60);
  const csv = "Datum;Tijd;Verbruik (kWh)\n" + rows.map((r) => { const d = new Date(r.t); return `${pad(d.getUTCDate())}-${pad(d.getUTCMonth() + 1)}-${d.getUTCFullYear()};${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())};${r.kwh.toFixed(3).replace(".", ",")}`; }).join("\n");
  const m = importMeterCsv(csv);
  assert.equal(m.interval, 60); assert.equal(m.mode, "full");
  near(m.kwhYear, 3500, 5, "year total");
});

test("watts as average power, 15 min", () => {
  const rows = synthYear(15);
  const csv = "time;power_W\n" + rows.map((r) => `${eu(r.t)};${Math.round((r.kwh / 0.25) * 1000)}`).join("\n");
  const m = importMeterCsv(csv);
  near(m.kwhYear, 3500, 20, "watts converted");
});

test("cumulative meter readings are differenced", () => {
  const rows = synthYear(15); let c = 12345.678;
  const csv = "timestamp,meter_reading_kwh\n" + rows.map((r) => { c += r.kwh; return `${iso(r.t)},${c.toFixed(3)}`; }).join("\n");
  const m = importMeterCsv(csv);
  assert.ok(m.warnings.some((w) => /cumulative/i.test(w)));
  near(m.kwhYear, 3500, 5, "differenced total");
});

test("export column is avoided when a consumption column exists", () => {
  const rows = synthYear(60);
  const csv = "Start,Consumption (kWh),Export (kWh)\n" + rows.map((r) => `${iso(r.t)},${r.kwh.toFixed(3)},${(r.kwh * 3).toFixed(3)}`).join("\n");
  const m = importMeterCsv(csv);
  near(m.kwhYear, 3500, 5, "consumption column chosen");
});

test("30 days of data → shape mode, annualised", () => {
  const rows = synthYear(15, Date.UTC(2025, 5, 1), 30);
  const csv = "timestamp,kWh\n" + rows.map((r) => `${iso(r.t)},${r.kwh.toFixed(4)}`).join("\n");
  const m = importMeterCsv(csv);
  assert.equal(m.mode, "shape"); assert.equal(m.days, 30);
  near(m.kwhYear, 3500 * 365 / 30, 3500 * 365 / 30 * 0.2, "annualised total (sample held 3,500 kWh in 30 days)");
  // evening peak preserved
  const day = m.load.subarray(96 * 100, 96 * 101);
  const evening = day.subarray(72, 88).reduce((a, b) => a + b, 0), night = day.subarray(0, 16).reduce((a, b) => a + b, 0);
  assert.ok(evening > night * 2, "evening peak kept");
});

test("garbage is rejected with a clear message", () => {
  assert.throws(() => importMeterCsv("a,b\n1,2\n3,4"), /fewer than 10 rows/i);
  assert.throws(() => importMeterCsv(Array.from({ length: 20 }, (_, i) => `foo,${i}`).join("\n")), /date\/time column/i);
});

// P1 reader export in the HomeWizard layout: cumulative counters for normal (T1) and off-peak (T2)
// import and export, plus phase peaks that must be ignored. Synthetic, not customer data.
function p1File(daysN = 365) {
  const rows = ["time,Import T1 kWh,Import T2 kWh,Export T1 kWh,Export T2 kWh,L1 max W,L2 max W,L3 max W"];
  let i1 = 12000, i2 = 9000, e1 = 4000, e2 = 3000, imp = 0, exp = 0;
  const from = Date.UTC(2025, 0, 1);
  for (let d = 0; d < daysN; d++) for (let m = 0; m < 1440; m += 15) {
    const h = m / 60, t = from + d * 86400000 + m * 60000;
    const sun = Math.max(0, Math.sin(Math.PI * (h - 6) / 14)) * (0.6 + 0.4 * Math.sin(Math.PI * d / 365)) * 0.9; // kWh per quarter at peak
    const use = 0.08 + (h > 17 && h < 22 ? 0.2 : 0);
    const net = use - sun;
    const offPeak = h < 7 || h >= 23 || (t / 86400000 + 4) % 7 >= 5;
    rows.push(`${iso(t)},${i1.toFixed(3)},${i2.toFixed(3)},${e1.toFixed(3)},${e2.toFixed(3)},1200,800,0`);
    if (net > 0) { offPeak ? (i2 += net) : (i1 += net); imp += net; } else { offPeak ? (e2 -= net) : (e1 -= net); exp -= net; }
  }
  return { csv: rows.join("\n"), imp, exp };
}

test("P1 export (HomeWizard layout): T1 + T2 summed, export kept apart, phase peaks ignored", () => {
  const f = p1File();
  const m = importMeterCsv(f.csv);
  assert.equal(m.columns.value, "Import T1 kWh + Import T2 kWh");
  assert.equal(m.columns.export, "Export T1 kWh + Export T2 kWh");
  near(m.kwhYear, f.imp, 2, "import = T1 + T2");
  near(m.exportKwhYear, f.exp, 2, "export = T1 + T2");
  assert.equal(m.export.length, 35040);
});

test("measured solar: the existing panels are not simulated a second time", () => {
  const f = p1File();
  const m = importMeterCsv(f.csv);
  const P = { import_price: 0.27, export_price: 0.06, net_metering: "none", measured: m.load, measured_export: m.export };
  const r = simulate({ ...P, pv_kwp: 0, battery_kwh: 5 });
  assert.equal(r.measuredSolar, true);
  near(r.base.imported, f.imp, f.imp * 0.03, "before = grid import as measured");
  near(r.base.exported, f.exp, f.exp * 0.03, "before = export as measured");
  near(r.pv.saving, 0, 0.01, "no extra panels, no panel saving");
  assert.ok(r.battery.saving > 0 && r.battery.imported < r.base.imported, "the battery stores measured surplus");
  // the slider adds extra panels on top of the measured surplus
  const extra = simulate({ ...P, pv_kwp: 2, battery_kwh: 0 });
  assert.ok(extra.pv.saving > 0 && extra.pv.exported > r.base.exported);
});

test("a solar production column (inverter data) is not taken as export", () => {
  const rows = synthYear(60, Date.UTC(2025, 0, 1), 20);
  const csv = "time,consumption kWh,solar production kWh\n" + rows.map((r) => `${iso(r.t)},${r.kwh.toFixed(4)},0.5`).join("\n");
  const m = importMeterCsv(csv);
  assert.equal(m.columns.value, "consumption kWh");
  assert.equal(m.columns.export, undefined);
  assert.equal(m.export, undefined);
});

test("export with less than a full year is left out, with a warning", () => {
  const f = p1File(40);
  const m = importMeterCsv(f.csv);
  assert.equal(m.mode, "shape");
  assert.equal(m.export, undefined);
  assert.ok(m.warnings.some((w) => /full year/.test(w)));
});

test("parseStamp rejects out-of-range dates and supports mdFirst for US dates", () => {
  assert.ok(Number.isNaN(parseStamp("01/15/2025 14:00")), "month 15 must not overflow in European mode");
  assert.equal(parseStamp("01/15/2025 14:00", { mdFirst: true }), Date.UTC(2025, 0, 15, 14, 0));
  assert.ok(Number.isNaN(parseStamp("2025-02-30 12:00")), "impossible calendar date rejected");
});

test("US mm/dd/yyyy CSV is auto-detected across a full year", () => {
  const rows = synthYear(60, Date.UTC(2025, 0, 1), 365);
  const us = (ms) => { const d = new Date(ms); return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  const csv = "timestamp,consumption_kwh\n" + rows.map((r) => `${us(r.t)},${r.kwh.toFixed(4)}`).join("\n");
  const m = importMeterCsv(csv);
  assert.equal(m.mode, "full");
  near(m.kwhYear, 3500, 5, "US full year total");
});

test("quoted CSV fields with decimal commas and UTF-8 BOM parse cleanly", () => {
  const rows = synthYear(60, Date.UTC(2025, 0, 1), 30);
  const csv = "\uFEFF\"timestamp\",\"consumption_kwh\"\n" + rows.map((r) => `"${iso(r.t)}","${r.kwh.toFixed(4).replace(".", ",")}"`).join("\n");
  const p = parseCsv(csv);
  assert.equal(p.readings.length, rows.length);
  near(p.readings[0].kwh, rows[0].kwh, 0.001, "first reading preserves decimal comma");
});

test("multi-year CSV averages overlapping slots instead of doubling annual consumption", () => {
  const lines = ["timestamp,consumption_kwh"];
  for (let d = 0; d < 730; d++) {
    const t0 = Date.UTC(2024, 0, 1) + d * 86400000;
    for (let h = 0; h < 24; h++) lines.push(`${iso(t0 + h * 3600000)},0.400`);
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.equal(m.mode, "full");
  near(m.kwhYear, 3504, 1, "2-year file yields 1-year total");
});

test("leap year (2024) folds 29 Feb into 28 Feb without doubling 1 Jan", () => {
  const lines = ["timestamp,consumption_kwh"];
  for (let d = 0; d < 366; d++) {
    const t0 = Date.UTC(2024, 0, 1) + d * 86400000;
    for (let h = 0; h < 24; h++) lines.push(`${iso(t0 + h * 3600000)},0.400`);
  }
  const m = importMeterCsv(lines.join("\n"));
  const jan1 = m.load.subarray(0, 96).reduce((a, b) => a + b, 0);
  const feb28 = m.load.subarray(58 * 96, 59 * 96).reduce((a, b) => a + b, 0);
  near(jan1, 9.6, 0.01, "1 Jan not doubled by 31 Dec");
  near(feb28, 9.6, 0.01, "28 Feb averaged with 29 Feb");
  near(m.kwhYear, 3504, 1, "365-day annual total");
});

test("cumulative meter starting at 0 kWh is still detected as cumulative", () => {
  const lines = ["timestamp,Import kWh"];
  let acc = 0;
  for (let d = 0; d < 30; d++) {
    const t0 = Date.UTC(2025, 0, 1) + d * 86400000;
    for (let h = 0; h < 24; h++) { acc += 0.4; lines.push(`${iso(t0 + h * 3600000)},${acc.toFixed(3)}`); }
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.ok(m.warnings.some((w) => /cumulative/i.test(w)));
  near(m.kwhYear, 3504, 600, "annualised total stays realistic");
});

test("Fluvius (Belgium) pivoted CSV sums Afname Dag/Nacht, separates Injectie, and skips gas", () => {
  const lines = ["Van (datum);Van (tijdstip);Tot (datum);Tot (tijdstip);EAN-code;Meter;Metertype;Register;Volume;Eenheid;Validatiestatus"];
  const from = Date.UTC(2025, 0, 1);
  let impTot = 0, expTot = 0;
  for (let d = 0; d < 365; d++) {
    for (let m = 0; m < 1440; m += 15) {
      const t = from + d * 86400000 + m * 60000;
      const t2 = t + 15 * 60000;
      const dt1 = new Date(t), dt2 = new Date(t2);
      const d1 = `${pad(dt1.getUTCDate())}-${pad(dt1.getUTCMonth() + 1)}-${dt1.getUTCFullYear()}`;
      const tm1 = `${pad(dt1.getUTCHours())}:${pad(dt1.getUTCMinutes())}:00`;
      const d2 = `${pad(dt2.getUTCDate())}-${pad(dt2.getUTCMonth() + 1)}-${dt2.getUTCFullYear()}`;
      const tm2 = `${pad(dt2.getUTCHours())}:${pad(dt2.getUTCMinutes())}:00`;
      const h = m / 60;
      const isNight = h < 7 || h >= 22;
      const imp = 0.1;
      const exp = h >= 11 && h < 15 ? 0.2 : 0;
      impTot += imp; expTot += exp;
      lines.push(`${d1};${tm1};${d2};${tm2};54144;1SAG;Elektriciteit;${isNight ? "Afname Nacht" : "Afname Dag"};${imp.toFixed(3).replace(".", ",")};kWh;Gevalideerd`);
      lines.push(`${d1};${tm1};${d2};${tm2};54144;1SAG;Elektriciteit;${isNight ? "Injectie Nacht" : "Injectie Dag"};${exp > 0 ? exp.toFixed(3).replace(".", ",") : ""};kWh;Gevalideerd`);
      if (m === 0) lines.push(`${d1};${tm1};${d2};${tm2};54144;1GAS;Aardgas;Afname;2,500;m³;Gevalideerd`);
    }
  }
  const res = importMeterCsv(lines.join("\n"));
  assert.equal(res.format, "fluvius");
  assert.equal(res.interval, 15);
  assert.equal(res.mode, "full");
  near(res.kwhYear, impTot, 1, "Fluvius import total");
  near(res.exportKwhYear, expTot, 1, "Fluvius export total");
});

test("AEMO NEM12 (Australia) parses E1 import and B1 export across 30-min intervals and skips Q1", () => {
  const lines = [
    "100,NEM12,202501010000,DIST,RETAIL",
    "200,NMI1234567,E1B1Q1,1,E1,E1,M1,kWh,30,",
  ];
  const from = Date.UTC(2025, 0, 1);
  for (let d = 0; d < 365; d++) {
    const dt = new Date(from + d * 86400000);
    const ymd = `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}`;
    const vals = Array.from({ length: 48 }, () => "0.200").join(",");
    lines.push(`300,${ymd},${vals},A,,,20250102000000,`);
  }
  lines.push("200,NMI1234567,E1B1Q1,2,B1,B1,M1,kWh,30,");
  for (let d = 0; d < 365; d++) {
    const dt = new Date(from + d * 86400000);
    const ymd = `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}`;
    const vals = Array.from({ length: 48 }, (_, s) => (s >= 20 && s < 30 ? "0.400" : "0.000")).join(",");
    lines.push(`300,${ymd},${vals},A,,,20250102000000,`);
  }
  lines.push("200,NMI1234567,E1B1Q1,3,Q1,Q1,M1,kVArh,30,");
  lines.push(`300,20250101,${Array.from({ length: 48 }, () => "9.9").join(",")},A,,,`);
  lines.push("900");

  const res = importMeterCsv(lines.join("\n"));
  assert.equal(res.format, "nem12");
  assert.equal(res.interval, 30);
  assert.equal(res.mode, "full");
  near(res.kwhYear, 365 * 48 * 0.2, 1, "NEM12 E1 import");
  near(res.exportKwhYear, 365 * 10 * 0.4, 1, "NEM12 B1 export");
});

test("Green Button XML (US/Canada ESPI) parses import, export and ignores gas blocks", () => {
  const fromSec = Math.floor(Date.UTC(2025, 0, 1) / 1000);
  const impReadings = [];
  const expReadings = [];
  for (let h = 0; h < 24 * 30; h++) {
    const st = fromSec + h * 3600;
    impReadings.push(`<IntervalReading><timePeriod><duration>3600</duration><start>${st}</start></timePeriod><value>400</value></IntervalReading>`);
    if (h % 24 >= 11 && h % 24 < 15) {
      expReadings.push(`<IntervalReading><timePeriod><duration>3600</duration><start>${st}</start></timePeriod><value>600</value></IntervalReading>`);
    }
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry><link rel="self" href="/rt/imp"/><content><ReadingType><commodity>1</commodity><flowDirection>1</flowDirection><powerOfTenMultiplier>0</powerOfTenMultiplier><uom>72</uom></ReadingType></content></entry>
  <entry><link rel="self" href="/rt/exp"/><content><ReadingType><commodity>1</commodity><flowDirection>19</flowDirection><powerOfTenMultiplier>0</powerOfTenMultiplier><uom>72</uom></ReadingType></content></entry>
  <entry><link rel="self" href="/rt/gas"/><content><ReadingType><commodity>7</commodity><flowDirection>1</flowDirection><powerOfTenMultiplier>0</powerOfTenMultiplier><uom>119</uom></ReadingType></content></entry>
  <entry><link rel="up" href="/rt/imp"/><content><IntervalBlock>${impReadings.join("")}</IntervalBlock></content></entry>
  <entry><link rel="up" href="/rt/exp"/><content><IntervalBlock>${expReadings.join("")}</IntervalBlock></content></entry>
  <entry><link rel="up" href="/rt/gas"/><content><IntervalBlock><IntervalReading><timePeriod><duration>3600</duration><start>${fromSec}</start></timePeriod><value>9999</value></IntervalReading></IntervalBlock></content></entry>
</feed>`;
  const p = parseCsv(xml);
  assert.equal(p.format, "greenbutton");
  assert.equal(p.interval, 60);
  assert.equal(p.hasExport, true);
  near(p.readings.reduce((a, r) => a + r.kwh, 0), 24 * 30 * 0.4, 0.01, "Green Button import Wh→kWh");
  near(p.readings.reduce((a, r) => a + (r.exp || 0), 0), 4 * 30 * 0.6, 0.01, "Green Button export Wh→kWh");
});

test("Octopus Energy CSV with Consumption first, Estimated flag and ISO timezone offsets parses cleanly", () => {
  const rows = synthYear(30, Date.UTC(2025, 0, 1), 365);
  const csv = "Consumption (kwh), Estimated, Start, End\n" + rows.map((r) => {
    const d1 = new Date(r.t), d2 = new Date(r.t + 30 * 60000);
    const off = d1.getUTCMonth() >= 3 && d1.getUTCMonth() <= 9 ? "+01:00" : "+00:00";
    const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00${off}`;
    return `${r.kwh.toFixed(4)}, 0, ${fmt(d1)}, ${fmt(d2)}`;
  }).join("\n");
  const m = importMeterCsv(csv);
  assert.equal(m.interval, 30);
  assert.equal(m.peaksFlattened, true);
  assert.equal(m.mode, "full");
  near(m.kwhYear, 3500, 5, "Octopus full-year kWh");
});

test("flags >15-min intervals when capacity tariff is active (peak flattening)", () => {
  // Flanders example: four 15-min readings of 1.5, 0.5, 0.5, 0.5 kWh = 6 kW peak,
  // whereas importing the same hour as 3.0 kWh splits evenly to 0.75 kWh = 3 kW.
  const q15Rows = synthYear(15, Date.UTC(2025, 0, 1), 365);
  q15Rows[40].kwh = 1.5; q15Rows[41].kwh = 0.5; q15Rows[42].kwh = 0.5; q15Rows[43].kwh = 0.5;
  const csv15 = "timestamp,consumption_kwh\n" + q15Rows.map((r) => `${iso(r.t)},${r.kwh.toFixed(4)}`).join("\n");
  const m15 = importMeterCsv(csv15, { capacityTariff: 50 });
  assert.equal(m15.interval, 15);
  assert.equal(m15.peaksFlattened, false);
  assert.ok(!m15.warnings.some((w) => /capacity tariff/i.test(w)), "no peak warning on 15-min data");
  near(m15.load[40] * 4, 6.0, 0.01, "15-min file preserves 6 kW peak");

  const h60Rows = synthYear(60, Date.UTC(2025, 0, 1), 365);
  h60Rows[10].kwh = 3.0;
  const csv60 = "timestamp,consumption_kwh\n" + h60Rows.map((r) => `${iso(r.t)},${r.kwh.toFixed(4)}`).join("\n");
  const m60Off = importMeterCsv(csv60);
  assert.equal(m60Off.interval, 60);
  assert.equal(m60Off.peaksFlattened, true);
  assert.ok(!m60Off.warnings.some((w) => /capacity tariff/i.test(w)), "silent when capacity tariff is off");

  const m60On = importMeterCsv(csv60, { capacityTariff: true });
  assert.equal(m60On.peaksFlattened, true);
  assert.ok(m60On.flattenedReadings > 0);
  assert.ok(m60On.warnings.some((w) => /60-minute/i.test(w) && /capacity tariff/i.test(w)), "warns on hourly data with capacity tariff");
  near(m60On.load[40] * 4, 3.0, 0.01, "hourly equal split gives 3 kW");
});

test("flags per-reading dt > 15 min when a 15-min cumulative meter skips timestamps", () => {
  // 15-min cumulative meter skips 10:15, 10:30, 10:45 on day 1; median interval stays 15,
  // but the 10:00 -> 11:00 reading has dt=60 and splits its 3 kWh delta 4 ways (3 kW instead of up to 12 kW).
  const start = Date.UTC(2025, 0, 1);
  const rows = ["timestamp,meter_reading_kwh"];
  let cum = 10000;
  for (let i = 0; i < 96 * 30; i++) {
    const t = start + i * 15 * 60000;
    const isGap = i === 41 || i === 42 || i === 43; // skip 10:15, 10:30, 10:45 on day 1
    if (!isGap) rows.push(`${iso(t)},${cum.toFixed(3)}`);
    cum += (i === 40 ? 1.5 : i === 41 || i === 42 || i === 43 ? 0.5 : 0.1);
  }
  const m = importMeterCsv(rows.join("\n"), { capacityTariff: 50 });
  assert.equal(m.interval, 15, "median interval stays 15 min");
  assert.equal(m.flattenedReadings, 1, "single 60-min cumulative gap detected");
  assert.equal(m.peaksFlattened, true, "peaksFlattened catches per-reading dt > 15");
  assert.ok(m.warnings.some((w) => /1 reading\(s\)/i.test(w) && /capacity tariff/i.test(w)), "emits gap warning");
});

test("does not false-flag EU/US DST spring-forward jump (01:45 -> 03:00) on 15-min cumulative meters", () => {
  // Sunday 30 March 2025 (EU DST spring-forward): local wall clock skips 02:00..02:45
  const start = Date.UTC(2025, 2, 20); // 20 Mar 2025
  const rows = ["timestamp,meter_reading_kwh"];
  let cum = 12000;
  for (let i = 0; i < 96 * 20; i++) {
    const t = start + i * 15 * 60000;
    const d = new Date(t);
    const isDstSkip = d.getUTCMonth() === 2 && d.getUTCDate() === 30 && d.getUTCHours() === 2;
    if (isDstSkip) continue; // non-existent local wall-clock hour
    rows.push(`${iso(t)},${cum.toFixed(3)}`);
    cum += 0.15;
  }
  const m = importMeterCsv(rows.join("\n"), { capacityTariff: 50 });
  assert.equal(m.interval, 15);
  assert.equal(m.flattenedReadings, 0, "DST spring-forward is not a missing-data gap");
  assert.equal(m.peaksFlattened, false, "peaksFlattened stays false across clean DST jump");
  assert.ok(!m.warnings.some((w) => /capacity tariff/i.test(w)), "no false capacity-tariff gap warning");
});

test("Italian e-distribuzione 96-column daily matrix CSV parses exact 35,040 quarter-hour readings", () => {
  const slots = [];
  for (let s = 0; s < 96; s++) {
    const m1 = s * 15, m2 = (s + 1) * 15;
    const h1 = pad(Math.floor(m1 / 60)), mm1 = pad(m1 % 60);
    const h2 = pad(Math.floor((m2 % 1440) / 60)), mm2 = pad(m2 % 60);
    slots.push(`${h1}:${mm1}-${h2}:${mm2}`);
  }
  const lines = [`Data;${slots.join(";")}`];
  const from = Date.UTC(2025, 0, 1);
  for (let d = 0; d < 365; d++) {
    const dt = new Date(from + d * 86400000);
    const dateStr = `${pad(dt.getUTCDate())}/${pad(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
    // 0.100 kWh per 15-min slot = 9.6 kWh/day = exact 3,504 kWh/yr
    lines.push(`${dateStr};${Array.from({ length: 96 }, () => "0,100").join(";")}`);
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.equal(m.format, "e-distribuzione");
  assert.equal(m.interval, 15);
  assert.equal(m.peaksFlattened, false);
  assert.equal(m.flattenedReadings, 0);
  assert.equal(m.mode, "full");
  assert.equal(m.readings, 35040);
  assert.equal(m.load.length, 35040);
  near(m.kwhYear, 3504, 0.01, "365 × 96 × 0.100 kWh = exact 3,504 kWh (not 36.5 kWh)");

  // Verify real 15-min peak power is preserved for grid_power_limit_kw / capacity tariff
  lines[11] = lines[11].replace(";0,100;", ";1,500;"); // 1.5 kWh in 15 min = 6.0 kW
  const mPeak = importMeterCsv(lines.join("\n"), { capacityTariff: 50 });
  assert.equal(mPeak.peaksFlattened, false);
  near(Math.max(...mPeak.load) * 4, 6.0, 0.01, "6 kW 15-min peak preserved");
  const sim = simulate({ consumption_kwh: 1, measured: mPeak.load, pv_kwp: 4, battery_kwh: 5, grid_power_limit_kw: 3 });
  near(sim.gridLimit.pvMaxPeakKw, 6.0, 0.05, "engine sees exact 6 kW peak from e-distribuzione matrix");
});

test("e-distribuzione 96-column CSV with Tipo column separates Prelievo, Immissione and skips Reattiva", () => {
  const slots = [];
  for (let s = 0; s < 96; s++) {
    const m1 = s * 15, m2 = (s + 1) * 15;
    slots.push(`${pad(Math.floor(m1 / 60))}:${pad(m1 % 60)}-${pad(Math.floor((m2 % 1440) / 60))}:${pad(m2 % 60)}`);
  }
  const lines = [`POD;Data;Tipo;${slots.join(";")}`];
  const from = Date.UTC(2025, 0, 1);
  for (let d = 0; d < 365; d++) {
    const dt = new Date(from + d * 86400000);
    const dateStr = `${pad(dt.getUTCDate())}/${pad(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
    const impVals = Array.from({ length: 96 }, () => "0,100").join(";");
    // Export 0.250 kWh/step between 10:00 and 15:00 (20 steps = 5 kWh/day = 1,825 kWh/yr)
    const expVals = Array.from({ length: 96 }, (_, s) => (s >= 40 && s < 60 ? "0,250" : "0,000")).join(";");
    const reactVals = Array.from({ length: 96 }, () => "0,500").join(";");
    lines.push(`IT001E12345678;${dateStr};Prelievo;${impVals}`);
    lines.push(`IT001E12345678;${dateStr};Immissione;${expVals}`);
    lines.push(`IT001E12345678;${dateStr};Reattiva;${reactVals}`);
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.equal(m.format, "e-distribuzione");
  assert.equal(m.interval, 15);
  assert.equal(m.peaksFlattened, false);
  assert.equal(m.mode, "full");
  assert.equal(m.readings, 35040);
  near(m.kwhYear, 3504, 0.01, "Prelievo import total exact");
  near(m.exportKwhYear, 1825, 0.01, "Immissione export total exact (Reattiva skipped)");
  assert.equal(m.export.length, 35040);

  // Also test EA/EI/ER codes with EA1..EA96 headers
  const eaHdr = `Data;Tipo Dato;${Array.from({ length: 96 }, (_, i) => `EA${i + 1}`).join(";")}`;
  const eaLines = [eaHdr];
  for (let d = 0; d < 10; d++) {
    const dt = new Date(from + d * 86400000);
    const dateStr = `${pad(dt.getUTCDate())}-${pad(dt.getUTCMonth() + 1)}-${dt.getUTCFullYear()}`;
    eaLines.push(`${dateStr};EA;${Array.from({ length: 96 }, () => "0,125").join(";")}`);
    eaLines.push(`${dateStr};EI;${Array.from({ length: 96 }, () => "0,050").join(";")}`);
    eaLines.push(`${dateStr};ER;${Array.from({ length: 96 }, () => "9,999").join(";")}`);
  }
  const pEa = parseCsv(eaLines.join("\n"));
  assert.equal(pEa.format, "e-distribuzione");
  assert.equal(pEa.interval, 15);
  assert.equal(pEa.hasExport, true);
  assert.equal(pEa.readings.length, 960);
  near(pEa.readings.reduce((a, r) => a + r.kwh, 0), 10 * 96 * 0.125, 0.01, "EA import exact");
  near(pEa.readings.reduce((a, r) => a + r.exp, 0), 10 * 96 * 0.05, 0.01, "EI export exact (ER skipped)");
});

test("wide daily matrix 24-column hourly CSV and short 7-day 96-column CSV parse cleanly", () => {
  const from = Date.UTC(2025, 0, 1);
  // 24-column hourly CSV with 00:00..23:00 headers
  const hdr24 = `Date,${Array.from({ length: 24 }, (_, h) => `${pad(h)}:00`).join(",")}`;
  const lines24 = [hdr24];
  for (let d = 0; d < 365; d++) {
    const dt = new Date(from + d * 86400000);
    const dateStr = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
    lines24.push(`${dateStr},${Array.from({ length: 24 }, () => "0.400").join(",")}`);
  }
  const m24 = importMeterCsv(lines24.join("\n"));
  assert.equal(m24.format, "wide-daily");
  assert.equal(m24.interval, 60);
  assert.equal(m24.peaksFlattened, true);
  assert.equal(m24.mode, "full");
  assert.equal(m24.readings, 8760);
  near(m24.kwhYear, 3504, 0.01, "365 × 24 × 0.400 = 3,504 kWh");

  // 24-column H1..H24 European semicolon CSV
  const hdrH = `Datum;${Array.from({ length: 24 }, (_, h) => `H${h + 1}`).join(";")}`;
  const linesH = [hdrH];
  for (let d = 0; d < 365; d++) {
    const dt = new Date(from + d * 86400000);
    const dateStr = `${pad(dt.getUTCDate())}-${pad(dt.getUTCMonth() + 1)}-${dt.getUTCFullYear()}`;
    linesH.push(`${dateStr};${Array.from({ length: 24 }, () => "0,400").join(";")}`);
  }
  const mH = importMeterCsv(linesH.join("\n"));
  assert.equal(mH.format, "wide-daily");
  assert.equal(mH.interval, 60);
  near(mH.kwhYear, 3504, 0.01, "H1..H24 hourly total exact");

  // Short 7-day wide 96-column CSV (<10 lines, 672 readings -> shape mode, does not fail row-count check)
  const hdrQ = `Date,${Array.from({ length: 96 }, (_, i) => `Q${i + 1}`).join(",")}`;
  const linesQ = [hdrQ];
  for (let d = 0; d < 7; d++) {
    const dt = new Date(from + d * 86400000);
    const dateStr = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
    linesQ.push(`${dateStr},${Array.from({ length: 96 }, () => "0.100").join(",")}`);
  }
  const mQ = importMeterCsv(linesQ.join("\n"));
  assert.equal(mQ.format, "wide-daily");
  assert.equal(mQ.interval, 15);
  assert.equal(mQ.peaksFlattened, false);
  assert.equal(mQ.mode, "shape");
  assert.equal(mQ.readings, 672);
});

test("real Italian e-distribuzione 2025 sample CSV parses exact 3,132.95 kWh and merges 12 monthly files cleanly", () => {
  const samplePath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../samples/e-distribuzione-2025-sample.csv");
  const fullCsv = fs.readFileSync(samplePath, "utf8");

  // 1. Full 365-day file (exact e-distribuzione format: unquoted header, quoted rows, trailing ';', DST zeros)
  const full = importMeterCsv(fullCsv);
  assert.equal(full.format, "e-distribuzione");
  assert.equal(full.interval, 15);
  assert.equal(full.peaksFlattened, false);
  assert.equal(full.mode, "full");
  assert.equal(full.days, 365);
  assert.equal(full.warnings.length, 0);
  near(full.kwhYear, 3132.95, 0.02, "exact e-distribuzione sample annual kWh");

  // 2. Split into 12 separate monthly CSVs (as e-distribuzione exports them) + duplicate overlap day between Jan & Feb
  const lines = fullCsv.trim().split(/\r?\n/);
  const hdr = lines[0];
  const byMonth = new Map();
  for (const ln of lines.slice(1)) {
    const m = /^"?\d{2}\/(\d{2})\/\d{4}"?/.exec(ln);
    assert.ok(m, `valid date line: ${ln.slice(0, 20)}`);
    const mm = m[1];
    if (!byMonth.has(mm)) byMonth.set(mm, [hdr]);
    byMonth.get(mm).push(ln);
  }
  assert.equal(byMonth.size, 12);
  // Deliberately copy last day of Jan into Feb to test safe deduplication without double-counting
  const janLastDay = byMonth.get("01")[byMonth.get("01").length - 1];
  byMonth.get("02").splice(1, 0, janLastDay);

  // Pass files out of order (Dec -> Jan) to verify chronological sorting
  const monthlyTexts = Array.from(byMonth.entries()).sort((a, b) => b[0].localeCompare(a[0])).map(([, rows]) => rows.join("\n"));
  const merged = importMeterCsvs(monthlyTexts);
  assert.equal(merged.fileCount, 12);
  assert.equal(merged.format, "e-distribuzione");
  assert.equal(merged.mode, "full");
  assert.equal(merged.days, 365);
  assert.equal(merged.duplicatesSkipped, 96, "96 quarter-hour slots of overlapping day deduplicated");
  assert.equal(merged.warnings.length, 0);
  near(merged.kwhYear, full.kwhYear, 1e-6, "12 merged monthly files match full-year file identically");
});

test("multi-file security guards enforce file count, size, extension and binary checks", () => {
  assert.throws(() => validateMeterFiles([]), /No meter files/);
  const tooMany = Array.from({ length: METER_LIMITS.maxFiles + 1 }, (_, i) => ({ name: `m${i}.csv`, size: 100 }));
  assert.throws(() => validateMeterFiles(tooMany), /Too many files/);
  assert.throws(() => validateMeterFiles([{ name: "invoice.pdf", size: 1000 }]), /Unsupported file type/);
  assert.throws(() => validateMeterFiles([{ name: "evil.exe", size: 1000 }]), /Unsupported file type/);
  assert.throws(() => validateMeterFiles([{ name: "huge.csv", size: METER_LIMITS.maxFileBytes + 1 }]), /per-file limit/);
  const tooBigTotal = Array.from({ length: 4 }, (_, i) => ({ name: `m${i}.csv`, size: 7 * 1024 * 1024 }));
  assert.throws(() => validateMeterFiles(tooBigTotal), /Combined file size/);
  assert.equal(validateMeterFiles([{ name: "gen.csv", size: 5000 }, { name: "feb.XML", size: 5000 }]).length, 2);

  // Binary/NUL byte rejection inside parseCsv & importMeterCsvs
  assert.throws(() => parseCsv("Giorno;00:00-00:15\n\u0000binarypayload"), /Binary file detected/);
  const sixteen = Array.from({ length: METER_LIMITS.maxFiles + 1 }, () => "timestamp,kwh\n2025-01-01 00:00,0.1");
  assert.throws(() => importMeterCsvs(sixteen), /Too many files/);
});

// ---- Issue #14: European DSO smart-meter CSV parsers -------------------------------------

test("Finland Fingrid Datahub CSV (preamble, Finnish columns, unit column & pivoted Kulutus/Ylijäämä)", () => {
  const from = Date.UTC(2026, 0, 1);
  // 1. Standard single-direction Fingrid Datahub 15-min CSV with preamble + Yksikkö column
  const lines = [
    "Käyttöpaikka;000000000000000000",
    "Aikaväli;2026-01-01 - 2026-12-31",
    "Alkuaika;Määrä;Yksikkö;Tila",
  ];
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt = new Date(from + d * 86400000 + m * 60000);
    const ts = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:00Z`;
    lines.push(`${ts};0,120;kWh;Mitattu`);
  }
  const m1 = importMeterCsv(lines.join("\n"));
  assert.equal(m1.format, "fingrid");
  assert.equal(m1.interval, 15);
  assert.equal(m1.mode, "full");
  near(m1.kwhYear, 365 * 96 * 0.12, 0.5, "Fingrid single-direction annual kWh");

  // 2. Pivoted Fingrid Datahub CSV with Suunta = Kulutus / Ylijäämä
  const piv = ["Alkuaika;Suunta;Määrä;Yksikkö;Tila"];
  for (let d = 0; d < 30; d++) for (let h = 0; h < 24; h++) {
    const dt = new Date(from + d * 86400000 + h * 3600000);
    const ts = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}:00:00Z`;
    piv.push(`${ts};Kulutus;0,500;kWh;OK`);
    if (h >= 11 && h < 15) piv.push(`${ts};Ylijäämä;0,800;kWh;OK`);
  }
  const p2 = parseCsv(piv.join("\n"));
  assert.equal(p2.format, "fingrid");
  assert.equal(p2.hasExport, true);
  assert.equal(p2.interval, 60);
  near(p2.readings.reduce((a, r) => a + r.kwh, 0), 30 * 24 * 0.5, 0.01, "Fingrid Kulutus");
  near(p2.readings.reduce((a, r) => a + (r.exp || 0), 0), 30 * 4 * 0.8, 0.01, "Fingrid Ylijäämä");
});

test("France Enedis Linky CSV (preamble Unité;W, Horodate;Valeur 30-min power even under 50 W)", () => {
  const from = Date.UTC(2026, 0, 1);
  // Low-wattage home (40 W night, 80 W day) verifies preamble "Unité;W" is honoured instead of misreading as kWh
  const lines = [
    "Identifiant PRM;00000000000000",
    "Type de données;Courbe de charge",
    "Date de début;01/01/2026",
    "Unité;W",
    "Horodate;Valeur",
  ];
  let expectedKwh = 0;
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 30) {
    const dt = new Date(from + d * 86400000 + m * 60000);
    const ts = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}:00+01:00`;
    const watts = m >= 1020 && m < 1320 ? 1200 : 40;
    expectedKwh += (watts / 1000) * 0.5;
    lines.push(`${ts};${watts}`);
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.equal(m.format, "enedis");
  assert.equal(m.interval, 30);
  assert.equal(m.mode, "full");
  near(m.kwhYear, expectedKwh, 1, "Enedis Linky 30-min W -> kWh exact");
});

test("Czechia ČEZ / EG.D / PRE 15-min CSV (Datum;Čas od;Čas do;Odběr [kWh];Dodávka [kWh])", () => {
  const from = Date.UTC(2026, 0, 1);
  const lines = ["Datum;Čas od;Čas do;Odběr [kWh];Dodávka [kWh];Stav"];
  let imp = 0, exp = 0;
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt1 = new Date(from + d * 86400000 + m * 60000);
    const dt2 = new Date(dt1.getTime() + 15 * 60000);
    const dStr = `${pad(dt1.getUTCDate())}.${pad(dt1.getUTCMonth() + 1)}.${dt1.getUTCFullYear()}`;
    const t1 = `${pad(dt1.getUTCHours())}:${pad(dt1.getUTCMinutes())}`;
    const t2 = `${pad(dt2.getUTCHours())}:${pad(dt2.getUTCMinutes())}`;
    const h = m / 60;
    const iVal = 0.11, eVal = h >= 11 && h < 15 ? 0.35 : 0;
    imp += iVal; exp += eVal;
    lines.push(`${dStr};${t1};${t2};${iVal.toFixed(3).replace(".", ",")};${eVal.toFixed(3).replace(".", ",")};OK`);
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.equal(m.format, "cez");
  assert.equal(m.interval, 15);
  assert.equal(m.mode, "full");
  near(m.kwhYear, imp, 1, "ČEZ Odběr import");
  near(m.exportKwhYear, exp, 1, "ČEZ Dodávka export");
});

test("Portugal E-REDES 15-min CSV (preamble, YYYY/MM/DD + Hora, average power kW -> kWh + Excedente)", () => {
  const from = Date.UTC(2026, 0, 1);
  const lines = [
    "CPE;PT000200000000000000XX",
    "Período;2026/01/01 - 2026/12/31",
    "Data;Hora;Consumo Registado (kW);Excedente (kW);Estado",
  ];
  let imp = 0, exp = 0;
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt = new Date(from + d * 86400000 + m * 60000);
    const dStr = `${dt.getUTCFullYear()}/${pad(dt.getUTCMonth() + 1)}/${pad(dt.getUTCDate())}`;
    const tStr = `${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
    const h = m / 60;
    const kwImp = 0.4, kwExp = h >= 11 && h < 15 ? 1.6 : 0;
    imp += kwImp * 0.25; exp += kwExp * 0.25;
    lines.push(`${dStr};${tStr};${kwImp.toFixed(3).replace(".", ",")};${kwExp.toFixed(3).replace(".", ",")};Real`);
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.equal(m.format, "eredes");
  assert.equal(m.interval, 15);
  assert.equal(m.mode, "full");
  near(m.kwhYear, imp, 1, "E-REDES kW -> kWh import");
  near(m.exportKwhYear, exp, 1, "E-REDES Excedente kW -> kWh export");
});

test("Slovenia Moj Elektro 15-min CSV (A+/A- kWh preferred over P+ kW, R+ kvarh skipped, zero peak flattening)", () => {
  const from = Date.UTC(2026, 0, 1);
  const lines = [
    "Časovna značka;Prejeta delovna energija A+ (kWh);Oddana delovna energija A- (kWh);Prejeta delovna moč P+ (kW);Prejeta jalova energija R+ (kvarh)",
  ];
  let imp = 0, exp = 0;
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt = new Date(from + d * 86400000 + m * 60000);
    const ts = `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
    const h = m / 60;
    const aPlus = 0.15, aMinus = h >= 11 && h < 15 ? 0.40 : 0;
    imp += aPlus; exp += aMinus;
    lines.push(`${ts};${aPlus.toFixed(3).replace(".", ",")};${aMinus.toFixed(3).replace(".", ",")};${(aPlus * 4).toFixed(3).replace(".", ",")};0,999`);
  }
  const m = importMeterCsv(lines.join("\n"), { capacityTariff: 40 });
  assert.equal(m.format, "mojelektro");
  assert.equal(m.interval, 15);
  assert.equal(m.peaksFlattened, false, "15-min Moj Elektro keeps true omrežnina peaks");
  assert.equal(m.warnings.length, 0);
  near(m.kwhYear, imp, 1, "Moj Elektro A+ import (not double-counted with P+ kW)");
  near(m.exportKwhYear, exp, 1, "Moj Elektro A- export");
});

// ---- Issue #15: DACH smart-meter & inverter CSV presets ----------------------------------

test("Austria Wiener Netze 15-min CSV (Zählpunkt preamble, Datum von;Datum bis, Verbrauch & Einspeisung)", () => {
  const from = Date.UTC(2026, 0, 1);
  const lines = [
    "Zählpunkt;AT0010000000000000001000000000000",
    "Datum von;Datum bis;Wirkenergie Bezug [kWh];Wirkenergie Einspeisung [kWh];Qualität",
  ];
  let imp = 0, exp = 0;
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt1 = new Date(from + d * 86400000 + m * 60000);
    const dt2 = new Date(dt1.getTime() + 15 * 60000);
    const fmt = (dt) => `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
    const h = m / 60;
    const iVal = 0.12, eVal = h >= 10 && h < 15 ? 0.30 : 0;
    imp += iVal; exp += eVal;
    lines.push(`${fmt(dt1)};${fmt(dt2)};${iVal.toFixed(3).replace(".", ",")};${eVal.toFixed(3).replace(".", ",")};VAL`);
  }
  const m = importMeterCsv(lines.join("\n"));
  assert.equal(m.format, "wiener-netze");
  assert.equal(m.interval, 15);
  assert.equal(m.mode, "full");
  near(m.kwhYear, imp, 1, "Wiener Netze Bezug");
  near(m.exportKwhYear, exp, 1, "Wiener Netze Einspeisung");
});

test("Germany Tibber hourly CSV & Discovergy/Inexogy OBIS 1.8.0/2.8.0 (dedupes sub-registers)", () => {
  const from = Date.UTC(2026, 0, 1);
  // 1. Tibber CSV: ignores cost, unitPrice, currency
  const tib = ["from,to,consumption,cost,unitPrice,currency"];
  let tibTot = 0;
  for (let d = 0; d < 365; d++) for (let h = 0; h < 24; h++) {
    const dt1 = new Date(from + d * 86400000 + h * 3600000);
    const dt2 = new Date(dt1.getTime() + 3600000);
    const fmt = (dt) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}:00:00+01:00`;
    const kwh = 0.45;
    tibTot += kwh;
    tib.push(`${fmt(dt1)},${fmt(dt2)},${kwh.toFixed(3)},0.145,0.322,EUR`);
  }
  const mt = importMeterCsv(tib.join("\n"));
  assert.equal(mt.format, "tibber");
  assert.equal(mt.interval, 60);
  near(mt.kwhYear, tibTot, 1, "Tibber consumption exact");

  // 2. Discovergy/Inexogy OBIS cumulative 1.8.0 + 1.8.1 + 1.8.2 + 2.8.0 (must use 1.8.0, not sum 1.8.0+1.8.1+1.8.2)
  const disc = ["Zeitstempel;1.8.0 [kWh];1.8.1 [kWh];1.8.2 [kWh];2.8.0 [kWh];Leistung [W]"];
  let cTot = 1000, cHt = 600, cNt = 400, cExp = 200;
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt = new Date(from + d * 86400000 + m * 60000);
    const ts = `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
    disc.push(`${ts};${cTot.toFixed(3).replace(".", ",")};${cHt.toFixed(3).replace(".", ",")};${cNt.toFixed(3).replace(".", ",")};${cExp.toFixed(3).replace(".", ",")};400`);
    const inc = 0.10;
    cTot += inc;
    if (m >= 420 && m < 1320) cHt += inc; else cNt += inc;
    if (m >= 660 && m < 900) cExp += 0.25;
  }
  const md = importMeterCsv(disc.join("\n"));
  assert.equal(md.format, "discovergy");
  assert.equal(md.columns.value, "1.8.0 [kWh]");
  assert.equal(md.columns.export, "2.8.0 [kWh]");
  near(md.kwhYear, 365 * 96 * 0.10, 1, "OBIS 1.8.0 not double-counted with 1.8.1/1.8.2 or Leistung");
  near(md.exportKwhYear, 365 * 16 * 0.25, 1, "OBIS 2.8.0 export exact");
});

test("DACH Fronius Solar.web (2-row [Wh] sub-header) & SMA Sunny Portal never double-count PV or Gesamtverbrauch", () => {
  const from = Date.UTC(2026, 0, 1);
  // 1. Fronius Solar.web 2-row header with units row "[Wh]"
  const fronius = [
    "Datum und Uhrzeit;Energie vom Netz;Energie ins Netz;PV Produktion;Direkt verbraucht;Gesamtverbrauch",
    "[dd.MM.yyyy HH:mm];[Wh];[Wh];[Wh];[Wh];[Wh]",
  ];
  let imp = 0, exp = 0;
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt = new Date(from + d * 86400000 + m * 60000);
    const ts = `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
    const h = m / 60;
    const fromGridWh = h >= 10 && h < 15 ? 0 : 120;
    const toGridWh = h >= 10 && h < 15 ? 450 : 0;
    const pvWh = h >= 10 && h < 15 ? 600 : 0;
    const directWh = h >= 10 && h < 15 ? 150 : 0;
    const totalUseWh = fromGridWh + directWh;
    imp += fromGridWh / 1000;
    exp += toGridWh / 1000;
    fronius.push(`${ts};${fromGridWh};${toGridWh};${pvWh};${directWh};${totalUseWh}`);
  }
  const mf = importMeterCsv(fronius.join("\n"));
  assert.equal(mf.format, "fronius");
  assert.equal(mf.columns.value, "Energie vom Netz [Wh]");
  assert.equal(mf.columns.export, "Energie ins Netz [Wh]");
  near(mf.kwhYear, imp, 1, "Fronius grid import only (Wh -> kWh, excludes Gesamtverbrauch & Direkt verbraucht)");
  near(mf.exportKwhYear, exp, 1, "Fronius grid export only (excludes PV Produktion)");

  // 2. SMA Sunny Portal with preamble + PV-Erzeugung + Eigenverbrauch + Gesamtverbrauch + Batterieladung
  const sma = [
    "SMA Sunny Portal Export",
    "Anlage;Musterhaus",
    "Zeitstempel;Netzbezug [kWh];Netzeinspeisung [kWh];PV-Erzeugung [kWh];Eigenverbrauch [kWh];Gesamtverbrauch [kWh];Batterieladung [kWh]",
  ];
  for (let d = 0; d < 365; d++) for (let m = 0; m < 1440; m += 15) {
    const dt = new Date(from + d * 86400000 + m * 60000);
    const ts = `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${dt.getUTCFullYear()} ${pad(dt.getUTCHours())}:${pad(dt.getUTCMinutes())}`;
    const h = m / 60;
    const fg = h >= 10 && h < 15 ? 0 : 0.12;
    const tg = h >= 10 && h < 15 ? 0.45 : 0;
    sma.push(`${ts};${fg.toFixed(3).replace(".", ",")};${tg.toFixed(3).replace(".", ",")};0,600;0,150;0,270;0,100`);
  }
  const ms = importMeterCsv(sma.join("\n"));
  assert.equal(ms.format, "sma");
  assert.equal(ms.columns.value, "Netzbezug [kWh]");
  assert.equal(ms.columns.export, "Netzeinspeisung [kWh]");
  near(ms.kwhYear, imp, 1, "SMA Netzbezug only");
  near(ms.exportKwhYear, exp, 1, "SMA Netzeinspeisung only");
});

test("parseStamp: date-only, 24:00 midnight, leap day and quoted stamps", () => {
  assert.equal(parseStamp("2026-03-01"), Date.UTC(2026, 2, 1));
  assert.equal(parseStamp("2026-03-01T24:00"), Date.UTC(2026, 2, 2));
  assert.equal(parseStamp("2024-02-29 06:30"), Date.UTC(2024, 1, 29, 6, 30), "leap day accepted");
  assert.ok(Number.isNaN(parseStamp("2025-02-29 06:30")), "29 Feb in a non-leap year rejected");
  assert.ok(Number.isNaN(parseStamp("2026-03-01 24:30")), "24:xx is only valid at exactly midnight");
  assert.equal(parseStamp('"2026-03-01 14:15"'), Date.UTC(2026, 2, 1, 14, 15), "quoted stamp");
  assert.equal(parseStamp("2026-03-01T14:15:00+02:00"), Date.UTC(2026, 2, 1, 14, 15), "explicit offsets stay wall-clock UTC");
});

test("decimal-comma export keeps dot thousands separators intact", () => {
  const pad = (n) => String(n).padStart(2, "0");
  const lines = ["Datum;Verbruik (kWh)"];
  for (let h = 0; h < 12; h++) lines.push(`2026-01-01 ${pad(h)}:00;0.123`);
  const m = parseCsv(lines.join("\n"));
  assert.equal(m.interval, 60);
  assert.equal(m.readings.length, 12);
  assert.equal(m.readings[0].kwh, 123, '"0.123" in a decimal-comma file means 123, not 0.123');
});
