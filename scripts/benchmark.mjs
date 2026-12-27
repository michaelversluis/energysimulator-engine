// Validation & benchmark runner for real (anonymized) smart-meter datasets.
// Run on one or more CSV / Green Button XML files:
//   node scripts/benchmark.mjs path/to/home1.csv path/to/home2.csv
//
// IMPORTANT: Never commit customer PII (names, addresses, EAN codes, meter IDs)
// to public repositories. Only commit strictly anonymized load/export series.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { importMeterCsv } from "../sim/meter.js";
import { simulate, sweepBattery, batteryVerdict } from "../sim/engine.js";

const files = process.argv.slice(2);
if (!files.length) {
  console.log("Usage: node scripts/benchmark.mjs <meter1.csv> [meter2.csv ...]");
  console.log("Runs each anonymized smart-meter file through importMeterCsv() + simulate() + batteryVerdict().");
  process.exit(0);
}

const rows = [];
for (const file of files) {
  const t0 = performance.now();
  const text = readFileSync(file, "utf8");
  const m = importMeterCsv(text);
  const input = {
    consumption_kwh: Math.round(m.kwhYear),
    measured: m.load,
    ...(m.export ? { measured_export: m.export, pv_kwp: 0 } : { pv_kwp: 4 }),
    import_price: 0.30,
    export_price: 0.08,
    battery_cost_per_kwh: 600,
    net_metering: "none",
  };
  const r5 = simulate({ ...input, battery_kwh: 5 });
  const sw = sweepBattery(input);
  const v = batteryVerdict(input, sw);
  const ms = Math.round(performance.now() - t0);
  rows.push({
    file: basename(file),
    format: m.format || "csv",
    days: m.days,
    intervalMin: m.interval,
    importKwh: Math.round(m.kwhYear),
    exportKwh: m.exportKwhYear ? Math.round(m.exportKwhYear) : 0,
    basePeakKw: +r5.base.avgMonthlyPeakKw.toFixed(2),
    save5kWh: Math.round(r5.battery.saving),
    selfSuff5kWhPct: r5.battery.selfSufficiencyPct,
    verdict: v ? `${v.answer} (${v.kwh} kWh)` : "no",
    ms,
  });
}

console.table(rows);
