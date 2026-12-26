import test from "node:test";
import assert from "node:assert/strict";
import { parseStamp, parseCsv, toYear, importMeterCsv } from "./meter.js";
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
