// Reproducible public validation suite for energysimulator-engine.
// Run: npm run validate
//
// Compares the built-in synthetic model against strictly public, zero-PII reference datasets:
//   1. MFFBAS / NEDU E1A 2025 Dutch standard residential 15-min profile (data/validation/nedu-e1a-2025.json)
//   2. KNMI Station 260 (De Bilt, 52.1°N) 2025 hourly solar & temperature (data/validation/knmi-debilt-2025.json, CC BY 4.0)
//   3. Energy-Charts / Fraunhofer ISE 2025 NL hourly wholesale prices (data/prices/NL.json, CC BY 4.0)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { simulate, buildYear, batteryVerdict, DAYS, STEPS_PER_DAY } from "../sim/engine.js";
import { importMeterCsv } from "../sim/meter.js";

const knmi = JSON.parse(readFileSync(new URL("../data/validation/knmi-debilt-2025.json", import.meta.url), "utf8"));
const neduRaw = JSON.parse(readFileSync(new URL("../data/validation/nedu-e1a-2025.json", import.meta.url), "utf8"));
const nlPrices = JSON.parse(readFileSync(new URL("../data/prices/NL.json", import.meta.url), "utf8")).hourly;

const N = DAYS * STEPS_PER_DAY;
const nedu2025 = Float64Array.from(neduRaw.fractions_e7, (x) => x / neduRaw.scale);

const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
const mean = (a) => (a.length ? sum(a) / a.length : 0);
const pctErr = (p, t) => (t > 1e-6 ? ((p - t) / t) * 100 : 0);

function scaleSeries(arr, targetKwh) {
  const s = sum(arr);
  const out = new Float64Array(arr.length);
  if (s <= 0) return out;
  const f = targetKwh / s;
  for (let i = 0; i < arr.length; i++) out[i] = arr[i] * f;
  return out;
}

// Convert horizontal GHI (W/m², local civil time) at De Bilt (52.1°N) to 35°-tilted South POA
// using Erbs diffuse fraction + isotropic sky transposition (standard PV physics).
function ghiToTiltedPoa(ghi8760, latDeg = 52.1, tiltDeg = 35) {
  const DEG = Math.PI / 180;
  const phi = latDeg * DEG;
  const beta = tiltDeg * DEG;
  const poa = new Float64Array(8760);
  for (let d = 0; d < 365; d++) {
    const decl = 23.45 * DEG * Math.sin((2 * Math.PI * (284 + d + 1)) / 365);
    const solarNoonCivil = (d >= 85 && d < 298) ? 13.66 : 12.66;
    const gon = 1367 * (1 + 0.033 * Math.cos((2 * Math.PI * (d + 1)) / 365));
    for (let h = 0; h < 24; h++) {
      const g = Math.max(0, ghi8760[d * 24 + h] || 0);
      if (g <= 0.1) continue;
      const omega = (h + 0.5 - solarNoonCivil) * 15 * DEG;
      const cosZen = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(omega);
      if (cosZen <= 0.03) { poa[d * 24 + h] = g * 0.5; continue; }
      const kt = Math.min(1.0, g / Math.max(10, gon * cosZen));
      const kd = kt <= 0.22
        ? 1 - 0.09 * kt
        : kt <= 0.80
          ? 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4
          : 0.165;
      const gd = g * kd;
      const gb = g - gd;
      const cosTheta = Math.sin(phi - beta) * Math.sin(decl) + Math.cos(phi - beta) * Math.cos(decl) * Math.cos(omega);
      const rb = Math.max(0, cosTheta) / Math.max(0.08, cosZen);
      poa[d * 24 + h] = Math.max(0, gb * Math.min(4.0, rb) + gd * (1 + Math.cos(beta)) / 2 + g * 0.2 * (1 - Math.cos(beta)) / 2);
    }
  }
  return poa;
}

const poa2025 = ghiToTiltedPoa(knmi.ghi_wm2, knmi.latitude, 35);

// ---- 1. NEDU E1A 2025 + KNMI De Bilt 2025 35° South POA (18 scenarios) ----
console.log("=== 1. NEDU E1A 2025 + KNMI De Bilt 2025 35° South POA (18 scenarios) ===");
const cases = [];
for (const kwh of [2500, 3500, 5000]) {
  for (const pv of [3, 4, 6]) {
    for (const tariff of ["flat", "dynamic"]) {
      const neduLoad = scaleSeries(nedu2025, kwh);
      const baseCfg = {
        consumption_kwh: kwh, pv_kwp: pv, yield_kwh_per_kwp: 950,
        import_price: 0.30, export_price: 0.08, battery_cost_per_kwh: 600,
        tariff, ...(tariff === "dynamic" ? { spot_prices: nlPrices } : {}),
      };
      const truth5 = simulate({ ...baseCfg, measured: neduLoad, local_solar: poa2025, pv_orientation: "flat", battery_kwh: 5 });
      const truthV = batteryVerdict({ ...baseCfg, measured: neduLoad, local_solar: poa2025, pv_orientation: "flat" });

      const synSun5 = simulate({ ...baseCfg, measured: neduLoad, battery_kwh: 5 });
      const clearSun5 = simulate({ ...baseCfg, measured: neduLoad, solar_weather: false, battery_kwh: 5 });
      const fullWfh5 = simulate({ ...baseCfg, profile: "home_wfh", battery_kwh: 5 });
      const fullWfhV = batteryVerdict({ ...baseCfg, profile: "home_wfh" });

      cases.push({
        kwh, pv, tariff,
        truth5: truth5.battery.saving,
        truthDirSS: truth5.pv.selfSufficiencyPct,
        truthBat5SS: truth5.battery.selfSufficiencyPct,
        synSun5: synSun5.battery.saving,
        clearSun5: clearSun5.battery.saving,
        fullWfh5: fullWfh5.battery.saving,
        fullWfhDirSS: fullWfh5.pv.selfSufficiencyPct,
        fullWfhBat5SS: fullWfh5.battery.selfSufficiencyPct,
        truthV: truthV.answer,
        wfhV: fullWfhV.answer,
      });
    }
  }
}

function summarize(label, pFn, tFn, unit = "eur") {
  const e = cases.map((c) => pFn(c) - tFn(c));
  const ae = e.map(Math.abs);
  const re = cases.map((c) => pctErr(pFn(c), tFn(c)));
  const are = re.map(Math.abs);
  const res = { bias: mean(e), mae: mean(ae), relBiasPct: mean(re), relMaePct: mean(are) };
  if (unit === "pp") {
    console.log(`${label.padEnd(44)} | bias ${res.bias >= 0 ? "+" : ""}${res.bias.toFixed(1)} pp | MAE ${res.mae.toFixed(1)} pp`);
  } else {
    console.log(`${label.padEnd(44)} | bias ${res.bias >= 0 ? "+" : ""}€${res.bias.toFixed(1)} (${res.relBiasPct >= 0 ? "+" : ""}${res.relBiasPct.toFixed(1)}%) | MAE €${res.mae.toFixed(1)} (${res.relMaePct.toFixed(1)}%)`);
  }
  return res;
}

const rWfh5 = summarize("Full synthetic home_wfh vs NEDU+POA (5 kWh)", (c) => c.fullWfh5, (c) => c.truth5);
const rCloud = summarize("Solar-only (weather=on vs KNMI POA 35°)", (c) => c.synSun5, (c) => c.truth5);
const rClear = summarize("Solar-only (clear-sky vs KNMI POA 35°)", (c) => c.clearSun5, (c) => c.truth5);
const rDirSS = summarize("Direct solar self-sufficiency (wfh vs ref)", (c) => c.fullWfhDirSS, (c) => c.truthDirSS, "pp");
const rBatSS = summarize("5 kWh battery self-sufficiency (wfh vs ref)", (c) => c.fullWfhBat5SS, (c) => c.truthBat5SS, "pp");
const agree = cases.filter((c) => c.wfhV === c.truthV).length;
console.log(`Verdict agreement (18 cases)                 | ${agree}/18 (${Math.round((agree / 18) * 100)}%)`);

assert.ok(rWfh5.mae <= 15 && rWfh5.relMaePct <= 6.5, `5 kWh MAE out of bounds: €${rWfh5.mae.toFixed(1)} (${rWfh5.relMaePct.toFixed(1)}%)`);
assert.ok(Math.abs(rCloud.relBiasPct) < Math.abs(rClear.relBiasPct), "calibrated cloudiness should beat clear-sky bias");
assert.ok(rDirSS.mae <= 1.5 && rBatSS.mae <= 2.0, `self-sufficiency MAE out of bounds: ${rDirSS.mae.toFixed(1)} / ${rBatSS.mae.toFixed(1)} pp`);
assert.ok(agree >= 16, `verdict agreement too low: ${agree}/18`);

// ---- 2. Heat-pump weather & COP vs real KNMI De Bilt 2025 hourly temperatures ----
console.log("\n=== 2. Heat-pump outdoor temperature & COP vs KNMI De Bilt 2025 ===");
const hpBase = {
  consumption_kwh: 3500, measured: scaleSeries(nedu2025, 3500),
  pv_kwp: 6, yield_kwh_per_kwp: 950, local_solar: poa2025, pv_orientation: "flat",
  heat_pump_kwh: 3500, heat_pump_type: "all_electric", battery_kwh: 10,
  import_price: 0.30, export_price: 0.08, battery_cost_per_kwh: 600,
};
const hpTruth = simulate({ ...hpBase, local_temp: knmi.temp_c });
const hpSyn = simulate(hpBase);
const hpBillDiff = Math.abs(pctErr(hpSyn.battery.cost, hpTruth.battery.cost));
const hpSaveDiff = Math.abs(pctErr(hpSyn.battery.saving, hpTruth.battery.saving));
const hpSsDiff = Math.abs(hpSyn.battery.selfSufficiencyPct - hpTruth.battery.selfSufficiencyPct);
console.log(`Annual bill diff: ${hpBillDiff.toFixed(2)}% (€${Math.round(hpSyn.battery.cost)} vs €${Math.round(hpTruth.battery.cost)}) | Battery saving diff: ${hpSaveDiff.toFixed(2)}% (€${Math.round(hpSyn.battery.saving)} vs €${Math.round(hpTruth.battery.saving)}) | Self-suff diff: ${hpSsDiff.toFixed(1)} pp`);
assert.ok(hpBillDiff <= 2.0 && hpSaveDiff <= 5.0 && hpSsDiff <= 1.5, "heat-pump temperature validation out of bounds");

// ---- 3. 2-channel smart meter (P1 import+export) vs 3-channel inverter metering ----
console.log("\n=== 3. 2-channel P1 meter vs 3-channel inverter metering (35,040 steps) ===");
const grossLoad = scaleSeries(nedu2025, 4500);
const grossSun = buildYear({ consumption_kwh: 4500, pv_kwp: 5, yield_kwh_per_kwp: 950, local_solar: poa2025, pv_orientation: "flat" }).sun;
const netImp = new Float64Array(N);
const netExp = new Float64Array(N);
for (let i = 0; i < N; i++) {
  const diff = grossLoad[i] - grossSun[i];
  if (diff > 0) netImp[i] = diff; else netExp[i] = -diff;
}
for (const tariff of ["flat", "dynamic"]) {
  const extra = tariff === "dynamic" ? { tariff, spot_prices: nlPrices } : { tariff };
  const r3ch = simulate({ consumption_kwh: 4500, measured: grossLoad, pv_kwp: 5, yield_kwh_per_kwp: 950, local_solar: poa2025, pv_orientation: "flat", battery_kwh: 5, import_price: 0.30, export_price: 0.08, ...extra });
  const r2ch = simulate({ consumption_kwh: 4500, measured: netImp, measured_export: netExp, pv_kwp: 0, battery_kwh: 5, import_price: 0.30, export_price: 0.08, ...extra });
  const diffPct = Math.abs(pctErr(r2ch.battery.saving, r3ch.battery.saving));
  console.log(`Tariff ${tariff.padEnd(7)} | 3-ch €${r3ch.battery.saving.toFixed(2)} vs 2-ch P1 €${r2ch.battery.saving.toFixed(2)} | diff: ${diffPct.toFixed(4)}%`);
  assert.ok(diffPct < 0.01, `2-ch vs 3-ch mismatch on ${tariff}: ${diffPct}%`);
}

// ---- 4. Partial-year CSV annualization (six 60-day slices across all seasons) ----
console.log("\n=== 4. Partial-year smart-meter CSV annualization (six 60-day slices) ===");
const pad = (n) => String(n).padStart(2, "0");
const fmtUtc = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const fullNedu = scaleSeries(nedu2025, 3500);
const refSlice = simulate({ consumption_kwh: 3500, measured: fullNedu, pv_kwp: 4, yield_kwh_per_kwp: 950, local_solar: poa2025, pv_orientation: "flat", battery_kwh: 5, import_price: 0.30, export_price: 0.08 });
const tYearStart = Date.UTC(2025, 0, 1);
const kwhErrs = [], saveErrs = [];
for (const startDay of [0, 60, 120, 180, 240, 300]) {
  const lines = ["timestamp,consumption_kwh"];
  for (let d = startDay; d < startDay + 60; d++) {
    const doy = d % 365;
    for (let s = 0; s < 96; s++) {
      lines.push(`${fmtUtc(tYearStart + (d * 96 + s) * 15 * 60000)},${fullNedu[doy * 96 + s].toFixed(5)}`);
    }
  }
  const imp = importMeterCsv(lines.join("\n"));
  assert.equal(imp.mode, "shape");
  const sim = simulate({ consumption_kwh: imp.kwhYear, measured: imp.load, pv_kwp: 4, yield_kwh_per_kwp: 950, local_solar: poa2025, pv_orientation: "flat", battery_kwh: 5, import_price: 0.30, export_price: 0.08 });
  kwhErrs.push(Math.abs(pctErr(imp.kwhYear, 3500)));
  saveErrs.push(Math.abs(pctErr(sim.battery.saving, refSlice.battery.saving)));
}
console.log(`60-day slices (6 seasons) | Annual kWh MAE: ${mean(kwhErrs).toFixed(2)}% | 5 kWh battery saving MAE: ${mean(saveErrs).toFixed(2)}%`);
assert.ok(mean(kwhErrs) <= 3.5 && mean(saveErrs) <= 3.5, "60-day annualization MAE out of bounds");

console.log("\nAll 4 public validation benchmarks passed.");
