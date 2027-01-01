import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULTS, simulate, buildYear, dispatch, sweepBattery, dayView, monthlyPeaks, buildOutageMask, isV2hPluggedIn, resolveLocalTemp, dailyOutdoorTemp, heatPumpCop, dailySolarCloud, isDstDay, solarShape, tiltSeasonFactor, compareOptions, compareTariffs, batteryClimate, projectLifetime, BATTERY, CURRENCIES, TOU_PRESETS, DAYS, STEPS_PER_DAY } from "./engine.js";

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test("year totals match the inputs", () => {
  const { load, sun } = buildYear({ consumption_kwh: 3500, profile: "home", pv_kwp: 4, yield_kwh_per_kwp: 1000 });
  assert.equal(load.length, DAYS * STEPS_PER_DAY);
  const sumL = load.reduce((a, b) => a + b, 0);
  const sumS = sun.reduce((a, b) => a + b, 0);
  near(sumL, 3500, 0.01, "consumption");
  near(sumS, 4000, 0.01, "solar");
});

test("no sun at night, more sun in summer than winter", () => {
  const { sun } = buildYear({ consumption_kwh: 3500, profile: "home", pv_kwp: 4, yield_kwh_per_kwp: 1000 });
  assert.equal(sun[0], 0); // 00:00 day 0
  const dayTotal = (d) => sun.subarray(d * 96, d * 96 + 96).reduce((a, b) => a + b, 0);
  assert.ok(dayTotal(172) > 3 * dayTotal(0), "summer day ≫ winter day");
});

test("energy balance holds with a battery", () => {
  const { load, sun } = buildYear({ consumption_kwh: 3500, profile: "home", pv_kwp: 4, yield_kwh_per_kwp: 1000 });
  const r = dispatch(load, sun, 5);
  // load = direct + discharged + imported
  near(r.consumed, r.direct + r.discharged + r.imported, 0.01, "load balance");
  // sun = direct + charged + exported
  near(r.produced, r.direct + r.charged + r.exported, 0.01, "solar balance");
  // round-trip losses: discharged < charged
  assert.ok(r.discharged < r.charged && r.discharged > 0.8 * r.charged, "losses ~10%");
});

test("battery lowers import and export, never raises them", () => {
  const base = { consumption_kwh: 3500, profile: "home", pv_kwp: 4, yield_kwh_per_kwp: 1000 };
  const r0 = simulate({ ...base, battery_kwh: 0 });
  const r5 = simulate({ ...base, battery_kwh: 5 });
  assert.ok(r5.battery.imported < r0.pv.imported);
  assert.ok(r5.battery.exported < r0.pv.exported);
  assert.ok(r5.battery.selfSufficiencyPct > r0.pv.selfSufficiencyPct);
  assert.ok(r5.battery.saving > 0);
});

test("zero battery gives zero battery saving and no payback", () => {
  const r = simulate({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 0 });
  near(r.battery.saving, 0, 1e-9, "saving");
  assert.equal(r.battery.paybackYears, null);
  assert.equal(r.battery.cycles, 0);
});

test("annual net metering makes the battery worth (almost) nothing", () => {
  const base = { consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 5, import_price: 0.3, export_price: 0.08 };
  const none = simulate({ ...base, net_metering: "none" });
  const annual = simulate({ ...base, net_metering: "annual" });
  assert.ok(annual.battery.saving < 0.2 * none.battery.saving, "netting removes most of the battery value");
  // With netting the PV saving is larger (every kWh counts at the import price).
  assert.ok(annual.pv.saving > none.pv.saving);
});

test("export price equal to import price: battery saving is zero, only losses", () => {
  const r = simulate({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 5, import_price: 0.3, export_price: 0.3 });
  assert.ok(r.battery.saving <= 0.0001, "no spread, no gain");
});

test("payback = capex / saving", () => {
  const r = simulate({ consumption_kwh: 4000, pv_kwp: 5, battery_kwh: 5, pv_cost_per_kwp: 1000, battery_cost_per_kwh: 500 });
  near(r.pv.paybackYears, 5000 / r.pv.saving, 1e-9, "pv payback");
  near(r.battery.paybackYears, 2500 / r.battery.saving, 1e-9, "battery payback");
});

test("business profile uses most power in daytime", () => {
  const { load } = buildYear({ consumption_kwh: 20000, profile: "business", pv_kwp: 0, yield_kwh_per_kwp: 1000 });
  const day = load.subarray(0, 96);
  const daytime = day.subarray(32, 72).reduce((a, b) => a + b, 0); // 08–18
  const night = day.subarray(0, 24).reduce((a, b) => a + b, 0); // 00–06
  assert.ok(daytime > 5 * night);
});

test("sweep returns one row per size, savings non-decreasing in kWh", () => {
  const rows = sweepBattery({ consumption_kwh: 3500, pv_kwp: 4 }, [0, 5, 10]);
  assert.equal(rows.length, 3);
  assert.ok(rows[1].saving >= rows[0].saving && rows[2].saving >= rows[1].saving);
});

test("dayView returns 96 steps", () => {
  const r = simulate({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 5 });
  const v = dayView(r, 172);
  assert.equal(v.load.length, 96);
  assert.equal(v.soc.length, 96);
  assert.ok(Math.max(...v.sun) > 0);
});

test("monthly totals add up to the year", async () => {
  const { monthly } = await import("./engine.js");
  const r = simulate({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 5 });
  const rows = monthly(r);
  assert.equal(rows.length, 12);
  const sum = (k) => rows.reduce((a, x) => a + x[k], 0);
  near(sum("consumed"), 3500, 0.5, "consumed");
  near(sum("direct") + sum("battery") + sum("imported"), 3500, 0.5, "load covered");
  assert.ok(rows[5].produced > rows[11].produced * 3, "June ≫ December");
});

// ---- tariffs --------------------------------------------

import { stepPrices } from "./engine.js";

/** Synthetic year of hourly spot prices: cheap at night and midday, expensive at 7–9 and 17–21. */
function spotYear(lowP = 0.04, highP = 0.2) {
  const out = new Array(365 * 24);
  for (let h = 0; h < out.length; h++) {
    const hour = h % 24;
    out[h] = (hour >= 7 && hour < 9) || (hour >= 17 && hour < 21) ? highP : hour >= 1 && hour < 5 ? lowP : 0.09;
  }
  return out;
}
const base = { consumption_kwh: 3500, profile: "home", pv_kwp: 0, yield_kwh_per_kwp: 1000, import_price: 0.3, export_price: 0.08 };

test("flat tariff is unchanged (no price series, net metering still honoured)", () => {
  const r = simulate({ ...base, pv_kwp: 4, battery_kwh: 5, net_metering: "annual" });
  assert.equal(r.series.prices, null);
  assert.equal(r.input.net_metering, "annual");
  assert.equal(r.battery.gridCharged, 0);
});

test("dynamic prices keep the visitor's average and the real hourly pattern", () => {
  const spot = spotYear();
  const pr = stepPrices({ ...base, tariff: "dynamic", spot_prices: spot });
  const avg = pr.imp.reduce((a, b) => a + b, 0) / pr.imp.length;
  near(avg, 0.3, 0.0005, "average import");
  near(pr.imp[19 * 4] - pr.imp[3 * 4], 0.16, 1e-9, "evening minus night spread");
  near(pr.exp[3 * 4], 0.08 - (spot.reduce((a, b) => a + b, 0) / spot.length - 0.04), 1e-9, "export follows the same pattern");
});

test("dynamic: a battery earns money without solar by charging cheap and covering expensive hours", () => {
  const spot = spotYear();
  const r0 = simulate({ ...base, tariff: "dynamic", spot_prices: spot, battery_kwh: 0 });
  const r5 = simulate({ ...base, tariff: "dynamic", spot_prices: spot, battery_kwh: 5 });
  assert.ok(r5.battery.gridCharged > 500, "charged from the grid");
  assert.ok(r5.battery.saving > 50, `saving ${r5.battery.saving}`);
  assert.ok(r5.battery.cost < r0.battery.cost);
  // energy balance with grid charging: load = direct + discharged + imported − gridCharged
  const b = r5.series.pvBat;
  near(b.consumed, b.direct + b.discharged + b.imported - b.gridCharged, 0.01, "load balance");
});

test("dynamic: no grid charging when the spread does not pay for the losses", () => {
  const flatish = spotYear(0.1, 0.11); // spread 1 ct: 0.11 × 0.9 − 0.1 < margin
  const r = simulate({ ...base, tariff: "dynamic", spot_prices: flatish, battery_kwh: 5 });
  assert.equal(r.battery.gridCharged, 0);
});

test("day/night: charges at night when day × efficiency beats night + margin", () => {
  const r = simulate({ ...base, tariff: "daynight", import_price: 0.32, night_price: 0.2, battery_kwh: 5 });
  assert.ok(r.battery.gridCharged > 300 && r.battery.saving > 0);
  const r2 = simulate({ ...base, tariff: "daynight", import_price: 0.3, night_price: 0.29, battery_kwh: 5 });
  assert.equal(r2.battery.gridCharged, 0);
});

test("dynamic without price data falls back to the flat model", () => {
  const r = simulate({ ...base, tariff: "dynamic", spot_prices: null, battery_kwh: 5 });
  assert.equal(r.series.prices, null);
});

test("dynamic with solar: grid charging leaves room for the day's solar, bigger battery never earns less", () => {
  const spot = spotYear();
  const s = (kwh) => simulate({ ...base, pv_kwp: 4, tariff: "dynamic", spot_prices: spot, battery_kwh: kwh });
  const r5 = s(5), r10 = s(10), r0 = s(0);
  assert.ok(r10.battery.saving >= r5.battery.saving - 1, `10 kWh ${r10.battery.saving} vs 5 kWh ${r5.battery.saving}`);
  assert.ok(r5.battery.exported < r0.pv.exported, "battery still absorbs solar");
});

// ---- is a battery worth it at all? --------------------------------------
import { batteryVerdict, lifetimeValue } from "./engine.js";
const HOME = { consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 950 };

test("lifetime value: wear and interest make it less than saving x years - price", () => {
  assert.equal(lifetimeValue(0, 1000), -1000);
  const v = lifetimeValue(100, 1000);
  assert.ok(v > 0 && v < 500, String(v));
  assert.ok(lifetimeValue(100, 1000, 12) < v);
});

test("verdict: low prices give a no, also when the best payback is under 15 years", () => {
  const v = batteryVerdict({ ...HOME, import_price: 0.21, export_price: 0.05 });
  assert.equal(v.answer, "no");
  assert.ok(v.paybackYears < 15 && v.expected < 0);
});

test("verdict: a thin margin is a maybe, a cheap battery a yes", () => {
  const p = { ...HOME, import_price: 0.3, export_price: 0.08 };
  const maybe = batteryVerdict(p);
  assert.equal(maybe.answer, "maybe");
  assert.ok(maybe.low < 0 && maybe.expected >= 0 && maybe.high > maybe.expected);
  assert.equal(batteryVerdict({ ...p, battery_cost_per_kwh: 300 }).answer, "yes");
});

test("verdict: no solar on a flat tariff, or net metering, is a no", () => {
  assert.equal(batteryVerdict({ ...HOME, pv_kwp: 0 }).answer, "no");
  assert.equal(batteryVerdict({ ...HOME, net_metering: "annual" }).answer, "no");
  assert.equal(batteryVerdict({ ...HOME, pv_kwp: 0, battery_cost_per_kwh: 0 }).answer, "no");
});

test("verdict: the suggested size leaves the most of all sizes", () => {
  const p = { ...HOME, import_price: 0.3, export_price: 0.08 };
  const v = batteryVerdict(p);
  for (const r of sweepBattery(p)) if (r.kwh) assert.ok(lifetimeValue(r.saving, r.kwh * 600) <= v.expected + 1e-9);
});

test("dynamic grid charging never inflates self-consumption or self-sufficiency", () => {
  const spot = spotYear();
  const noSolar = simulate({ ...base, pv_kwp: 0, tariff: "dynamic", spot_prices: spot, battery_kwh: 10 });
  assert.ok(noSolar.battery.gridCharged > 500, "charges from grid");
  assert.equal(noSolar.battery.selfConsumed, 0, "no solar means zero self-consumption");
  assert.equal(noSolar.battery.selfConsumptionPct, 0);
  assert.equal(noSolar.battery.selfSufficiencyPct, 0, "grid arbitrage is not self-sufficiency");

  const smallSolar = simulate({ ...base, pv_kwp: 1, yield_kwh_per_kwp: 950, tariff: "dynamic", spot_prices: spot, battery_kwh: 10 });
  assert.ok(smallSolar.battery.selfConsumptionPct <= 100, `selfConsumptionPct <= 100, got ${smallSolar.battery.selfConsumptionPct}`);
  assert.ok(smallSolar.battery.selfSufficiencyPct <= 100, `selfSufficiencyPct <= 100, got ${smallSolar.battery.selfSufficiencyPct}`);
  assert.ok(smallSolar.battery.selfConsumed <= smallSolar.pv.produced + 0.01, "selfConsumed cannot exceed solar produced");
});

test("dynamic: a single price spike hour does not pull the cheap threshold up", () => {
  const spot = new Array(365 * 24).fill(0.1);
  // Every day: 00–05 cheap (0.05), 18–19 normal peak (0.30), 19–20 extreme spike (13.00), 21–22 still pricey (1.20)
  for (let d = 0; d < 365; d++) {
    for (let h = 0; h < 6; h++) spot[d * 24 + h] = 0.05;
    spot[d * 24 + 18] = 0.30;
    spot[d * 24 + 19] = 13.00;
    spot[d * 24 + 21] = 1.20;
  }
  const r = simulate({ ...base, pv_kwp: 0, tariff: "dynamic", spot_prices: spot, battery_kwh: 10 });
  // Hour 21 (price ~1.20 + markup) must NOT be treated as cheap for grid charging
  const h21Import = r.series.pvBat.importSeries.subarray(21 * 4, 22 * 4).reduce((a, b) => a + b, 0);
  const h21Load = r.series.load.subarray(21 * 4, 22 * 4).reduce((a, b) => a + b, 0);
  assert.ok(h21Import <= h21Load + 1e-6, `should not grid-charge at pricey hour 21: import ${h21Import} vs load ${h21Load}`);
});

test("verdict: non-finite inputs fail closed as no", () => {
  const v = batteryVerdict({ ...HOME, consumption_kwh: NaN });
  assert.equal(v.answer, "no");
});

test("southern hemisphere shifts solar and consumption seasons by half a year", () => {
  const { load, sun } = buildYear({ consumption_kwh: 3500, profile: "home", pv_kwp: 4, yield_kwh_per_kwp: 1000, hemisphere: "south" });
  near(load.reduce((a, b) => a + b, 0), 3500, 0.01, "south consumption total");
  near(sun.reduce((a, b) => a + b, 0), 4000, 0.01, "south solar total");
  const daySum = (arr, d) => arr.subarray(d * 96, d * 96 + 96).reduce((a, b) => a + b, 0);
  // December (day 355) is mid-summer in the southern hemisphere; June (day 172) is mid-winter
  assert.ok(daySum(sun, 355) > 3 * daySum(sun, 172), "southern summer (Dec) ≫ winter (Jun)");
  assert.ok(daySum(load, 172) > daySum(load, 355), "southern winter (Jun) uses more electricity than summer (Dec)");
});

test("extra appliances add exact annual totals with realistic seasonal and daily shapes", () => {
  const { load } = buildYear({
    consumption_kwh: 3500, profile: "home", pv_kwp: 4, yield_kwh_per_kwp: 1000,
    heat_pump_kwh: 3500, ev_kwh: 2500, ev_charging: "evening", boiler_kwh: 1500, boiler_mode: "solar", ac_kwh: 500, other_kwh: 500, other_pattern: "constant",
  });
  near(load.reduce((a, b) => a + b, 0), 12000, 0.01, "base + all appliances sum");

  // Heat pump is heavily winter-weighted (~5x+ more in mid-January than mid-July)
  const hp = buildYear({ consumption_kwh: 0, pv_kwp: 0, yield_kwh_per_kwp: 1000, heat_pump_kwh: 3500 }).load;
  const daySum = (arr, d) => arr.subarray(d * 96, d * 96 + 96).reduce((a, b) => a + b, 0);
  assert.ok(daySum(hp, 15) > 5 * daySum(hp, 195), "heat pump peaks strongly in winter");

  // AC is summer-weighted (zero in mid-winter, high in late July) — and flipped in southern hemisphere
  const acNorth = buildYear({ consumption_kwh: 0, pv_kwp: 0, yield_kwh_per_kwp: 1000, ac_kwh: 500 }).load;
  assert.equal(daySum(acNorth, 15), 0, "no AC in northern winter");
  assert.ok(daySum(acNorth, 205) > 3, "AC runs in northern summer");
  const acSouth = buildYear({ consumption_kwh: 0, pv_kwp: 0, yield_kwh_per_kwp: 1000, ac_kwh: 500, hemisphere: "south" }).load;
  assert.equal(daySum(acSouth, 205), 0, "no AC in southern winter");
  assert.ok(daySum(acSouth, 22) > 3, "AC runs in southern summer");
});

test("solar boiler and daytime EV raise direct solar self-consumption compared to evening/standard", () => {
  const common = { consumption_kwh: 3500, pv_kwp: 5, yield_kwh_per_kwp: 950, battery_kwh: 0, import_price: 0.30, export_price: 0.08 };
  const boilerStd = simulate({ ...common, boiler_kwh: 1500, boiler_mode: "standard" });
  const boilerSun = simulate({ ...common, boiler_kwh: 1500, boiler_mode: "solar" });
  assert.ok(boilerSun.pv.selfConsumed > boilerStd.pv.selfConsumed + 300, "midday solar boiler absorbs much more direct solar");
  assert.ok(boilerSun.pv.cost < boilerStd.pv.cost, "midday solar boiler lowers electricity bill");

  const evEve = simulate({ ...common, ev_kwh: 2500, ev_charging: "evening" });
  const evDay = simulate({ ...common, ev_kwh: 2500, ev_charging: "daytime" });
  assert.ok(evDay.pv.selfConsumed > evEve.pv.selfConsumed + 500, "daytime EV charging absorbs much more direct solar");
});

test("extra appliances can be layered on top of measured smart-meter load", () => {
  const measured = new Float64Array(DAYS * STEPS_PER_DAY).fill(0.1); // 3,504 kWh/yr
  const r = simulate({ consumption_kwh: 1, measured, heat_pump_kwh: 3000, pv_kwp: 4, battery_kwh: 5 });
  near(r.series.pvBat.consumed, 3504 + 3000, 0.1, "measured + added heat pump");
});

test("heat pump models cold-snap COP spikes, hybrid gas cutoff and smart midday/dynamic boost", () => {
  const daySum = (arr, d) => arr.subarray(d * 96, d * 96 + 96).reduce((a, b) => a + b, 0);
  // Find coldest and mildest winter days (Jan–Feb)
  let coldDay = 0, mildDay = 0, minT = 99, maxT = -99;
  for (let d = 0; d < 60; d++) {
    const t = dailyOutdoorTemp(d);
    if (t < minT) { minT = t; coldDay = d; }
    if (t > maxT) { maxT = t; mildDay = d; }
  }
  assert.ok(minT < -1, `cold snap reaches sub-zero (got ${minT})`);
  assert.ok(heatPumpCop(minT) < heatPumpCop(maxT) - 0.8, "COP drops markedly during cold snap");

  const ae = buildYear({ consumption_kwh: 0, pv_kwp: 0, heat_pump_kwh: 3500, heat_pump_type: "all_electric" }).load;
  const hyb = buildYear({ consumption_kwh: 0, pv_kwp: 0, heat_pump_kwh: 2000, heat_pump_type: "hybrid" }).load;
  near(ae.reduce((a, b) => a + b, 0), 3500, 0.01, "all-electric exact total");
  near(hyb.reduce((a, b) => a + b, 0), 2000, 0.01, "hybrid exact total");
  assert.ok(daySum(ae, coldDay) > 2 * daySum(ae, mildDay), "cold snap spikes all-electric heat pump >2x vs mild winter day");
  assert.equal(daySum(hyb, coldDay), 0, "hybrid heat pump hands sub-1°C cold snap off to gas boiler");
  assert.ok(daySum(hyb, 80) > 2, "hybrid heat pump runs actively in mild spring");

  // Smart heat pump shifts load to midday solar and lowers bill
  const common = { consumption_kwh: 3500, pv_kwp: 5, yield_kwh_per_kwp: 950, battery_kwh: 0, import_price: 0.30, export_price: 0.08, heat_pump_kwh: 3500 };
  const rStd = simulate({ ...common, heat_pump_type: "all_electric" });
  const rSmart = simulate({ ...common, heat_pump_type: "smart" });
  assert.ok(rSmart.pv.selfConsumed > rStd.pv.selfConsumed + 150, "smart heat pump absorbs more direct solar");
  assert.ok(rSmart.pv.cost < rStd.pv.cost, "smart heat pump lowers electricity cost");
});

test("EV models discrete high-power charging sessions and smart dynamic/solar charging", () => {
  const daySum = (arr, d) => arr.subarray(d * 96, d * 96 + 96).reduce((a, b) => a + b, 0);
  const ev = buildYear({ consumption_kwh: 0, pv_kwp: 0, ev_kwh: 2500, ev_charging: "evening", ev_power_kw: 7.4 }).load;
  near(ev.reduce((a, b) => a + b, 0), 2500, 0.01, "EV exact annual total");
  let activeDays = 0, peakKw = 0;
  for (let d = 0; d < DAYS; d++) if (daySum(ev, d) > 0.1) activeDays++;
  for (let i = 0; i < ev.length; i++) peakKw = Math.max(peakKw, ev[i] * 4);
  assert.ok(activeDays >= 70 && activeDays <= 110, `2,500 kWh EV charges ~2x/week (got ${activeDays} days)`);
  near(peakKw, 7.4, 0.05, "EV draws full 7.4 kW charger power during session");

  // Smart dynamic charging picks cheapest hours and costs much less than evening charging
  const spot = new Float64Array(DAYS * 24);
  for (let d = 0; d < DAYS; d++) {
    for (let h = 0; h < 24; h++) spot[d * 24 + h] = h >= 18 && h < 22 ? 0.35 : h >= 1 && h < 5 ? 0.04 : 0.15;
  }
  const dynCommon = { consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 0, tariff: "dynamic", spot_prices: spot, import_price: 0.25, export_price: 0.08, ev_kwh: 2500 };
  const evEve = simulate({ ...dynCommon, ev_charging: "evening" });
  const evSmart = simulate({ ...dynCommon, ev_charging: "smart" });
  assert.ok(evSmart.base.cost < evEve.base.cost - 400, "smart dynamic EV charging beats evening peak prices dramatically");
});

test("solar boiler diverter uses real PV surplus and falls back cleanly without sun", () => {
  // Without any solar panels, solar diverter falls back to evening (not fake midday sun)
  const noPv = buildYear({ consumption_kwh: 0, pv_kwp: 0, boiler_kwh: 1500, boiler_mode: "solar" }).load;
  near(noPv.reduce((a, b) => a + b, 0), 1500, 0.01, "solar boiler conserves energy even with 0 PV");
  const middayNoPv = noPv.subarray(172 * 96 + 44, 172 * 96 + 60).reduce((a, b) => a + b, 0);
  const eveningNoPv = noPv.subarray(172 * 96 + 72, 172 * 96 + 88).reduce((a, b) => a + b, 0);
  assert.equal(middayNoPv, 0, "no solar panels → solar boiler does not draw midday power");
  assert.ok(eveningNoPv > 3, "no solar panels → solar boiler tops up in evening");

  // Extreme annual loads still conserve exact kWh without truncation
  const extreme = buildYear({ consumption_kwh: 3500, pv_kwp: 4, boiler_kwh: 15000, boiler_mode: "solar", ev_kwh: 25000, ev_charging: "daytime" }).load;
  near(extreme.reduce((a, b) => a + b, 0), 43500, 0.1, "extreme appliance loads conserve exact kWh");
});

test("roof orientations reshape solar curves and cloudiness adds realistic day-to-day variation", () => {
  const daySum = (arr, d) => arr.subarray(d * 96, d * 96 + 96).reduce((a, b) => a + b, 0);
  const south = buildYear({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, pv_orientation: "south" }).sun;
  const ew = buildYear({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, pv_orientation: "east_west" }).sun;
  const west = buildYear({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, pv_orientation: "west" }).sun;
  const clear = buildYear({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, solar_weather: false }).sun;
  near(ew.reduce((a, b) => a + b, 0), 4000, 0.01, "east-west preserves annual total");
  near(west.reduce((a, b) => a + b, 0), 4000, 0.01, "west preserves annual total");

  // East-West lowers midday peak and raises morning/evening direct solar self-consumption
  const peakOf = (arr) => Math.max(...arr.subarray(172 * 96, 173 * 96));
  assert.ok(peakOf(ew) < peakOf(south) * 0.88, "east-west significantly flattens midday peak vs south");
  const rSouth = simulate({ consumption_kwh: 3500, pv_kwp: 4, pv_orientation: "south", battery_kwh: 0 });
  const rEw = simulate({ consumption_kwh: 3500, pv_kwp: 4, pv_orientation: "east_west", battery_kwh: 0 });
  const rWest = simulate({ consumption_kwh: 3500, pv_kwp: 4, pv_orientation: "west", battery_kwh: 0 });
  assert.ok(rEw.pv.selfConsumed > rSouth.pv.selfConsumed + 50, "east-west boosts direct solar self-consumption");
  assert.ok(rWest.pv.selfConsumed > rSouth.pv.selfConsumed + 40, "west-facing panels boost evening self-consumption vs south");

  // Realistic cloudiness creates cloudy vs sunny summer days with mid-latitude day-to-day CV ~0.35–0.45
  let minJun = Infinity, maxJun = 0;
  for (let d = 152; d < 182; d++) { const s = daySum(south, d); minJun = Math.min(minJun, s); maxJun = Math.max(maxJun, s); }
  assert.ok(maxJun > 2.2 * minJun, "June has realistic sunny vs cloudy day variation");
  const cloudVals = Array.from({ length: DAYS }, (_, d) => dailySolarCloud(d));
  const cMean = cloudVals.reduce((a, b) => a + b, 0) / DAYS;
  const cCv = Math.sqrt(cloudVals.reduce((a, b) => a + (b - cMean) ** 2, 0) / DAYS) / cMean;
  assert.ok(cCv >= 0.33 && cCv <= 0.48, `daily solar cloudiness CV matches mid-latitude weather (got ${cCv.toFixed(3)})`);
  assert.ok(dailySolarCloud(172) > 1.0 && dailySolarCloud(355) < 0.8, "solstice weather factors match seasons");
  assert.ok(Math.abs(daySum(clear, 160) - daySum(clear, 162)) < 0.5, "solar_weather:false keeps smooth clear-sky curve");
});

test("feed-in fee (terugleverkosten) raises battery value even under annual net metering", () => {
  const base = { consumption_kwh: 3500, pv_kwp: 5, yield_kwh_per_kwp: 950, battery_kwh: 5, import_price: 0.30, export_price: 0.08, net_metering: "annual" };
  const noFee = simulate({ ...base, feed_in_fee: 0 });
  const withFee = simulate({ ...base, feed_in_fee: 0.115 });
  assert.ok(noFee.battery.saving <= 0, "without feed-in fee, net metering makes battery worthless");
  assert.ok(withFee.battery.saving > 80, `feed-in fee under net metering makes battery save money (got ${withFee.battery.saving})`);
  assert.ok(withFee.pv.cost > noFee.pv.cost + 200, "feed-in fee increases solar-only grid bill");
});

test("dynamic battery grid export: double energy tax kills trading, tax refund unlocks it monotonically", () => {
  const spot = new Float64Array(DAYS * 24);
  for (let d = 0; d < DAYS; d++) {
    for (let h = 0; h < 24; h++) spot[d * 24 + h] = h >= 18 && h < 21 ? 0.24 : h >= 1 && h < 5 ? 0.04 : 0.10;
  }
  const common = {
    consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 15, tariff: "dynamic", spot_prices: spot,
    import_price: 0.28, export_price: 0.08, battery_grid_export: true, energy_tax: 0.134,
  };
  const noRefund = simulate({ ...common, tax_refund_on_export: false });
  const withRefund = simulate({ ...common, tax_refund_on_export: true });
  assert.equal(noRefund.battery.gridToGridExport, 0, "with 0.134/kWh double energy tax, 0.20 spot spread is not profitable to re-export");
  assert.ok(withRefund.battery.gridToGridExport > 1000, "refunding energy tax unlocks profitable peak grid-export arbitrage");
  assert.ok(withRefund.battery.taxRefunded > 150, "reports exact energy tax refunded on grid-to-grid cycles");
  assert.ok(withRefund.battery.saving > noRefund.battery.saving + 100, "tax refund increases annual battery saving");

  // Bigger battery never earns less under grid-export arbitrage
  const s5 = simulate({ ...common, battery_kwh: 5, tax_refund_on_export: true }).battery.saving;
  const s15 = withRefund.battery.saving;
  const s20 = simulate({ ...common, battery_kwh: 20, tax_refund_on_export: true }).battery.saving;
  assert.ok(s15 >= s5 && s20 >= s15, `monotonic trading savings: 5=${s5}, 15=${s15}, 20=${s20}`);
});

test("compareOptions ranks concrete upgrades honestly by payback on the user's own home", () => {
  const spot = new Float64Array(DAYS * 24);
  for (let d = 0; d < DAYS; d++) {
    for (let h = 0; h < 24; h++) spot[d * 24 + h] = h >= 18 && h < 22 ? 0.30 : h >= 1 && h < 5 ? 0.05 : 0.12;
  }
  const opts = compareOptions({
    consumption_kwh: 3500, pv_kwp: 5, yield_kwh_per_kwp: 950, import_price: 0.30, export_price: 0.05,
    tariff: "dynamic", spot_prices: spot, ev_kwh: 2500, ev_charging: "evening", boiler_kwh: 1500, boiler_mode: "standard",
    heat_pump_kwh: 3500, heat_pump_type: "all_electric",
  });
  const ids = opts.map((o) => o.id);
  assert.ok(ids.includes("smart_ev") && ids.includes("solar_boiler") && ids.includes("smart_heat_pump") && ids.includes("solar") && ids.includes("battery"));
  assert.equal(opts[0].id, "smart_ev", "zero-capex smart EV charging ranks #1 fastest payback");
  assert.ok(opts.find((o) => o.id === "solar_boiler").paybackYears < opts.find((o) => o.id === "battery").paybackYears, "solar boiler diverter beats battery payback");
});

test("Daylight Saving Time shifts summer sunlight +1 h into the evening and raises direct self-use", () => {
  assert.equal(isDstDay(172, "north"), true);
  assert.equal(isDstDay(15, "north"), false);
  assert.equal(isDstDay(15, "south"), true);
  assert.equal(isDstDay(172, "south"), false);
  assert.ok(solarShape(172, 20.2, "north", "south", true) > 0, "summer evening sun still shines after 20:00 civil time with DST");
  assert.equal(solarShape(172, 20.2, "north", "south", false), 0, "without DST sun sets at 20:00");
  const withDst = simulate({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 0, dst: true });
  const noDst = simulate({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 0, dst: false });
  assert.ok(withDst.pv.selfConsumed > noDst.pv.selfConsumed + 20, "DST raises summer evening direct solar self-consumption");
});

test("multi-currency support scales grid-charge margin and compareOptions capex cleanly", () => {
  assert.ok(CURRENCIES.length >= 25, "ships 25+ world currencies");
  // In JPY (~35 JPY/kWh), a tiny 0.5 JPY spread (~0.3 cents) must NOT trigger grid charging
  const tinyJpySpread = simulate({
    consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 10, tariff: "daynight",
    import_price: 35, night_price: 34.5, export_price: 10, currency: "¥", battery_cost_per_kwh: 90000,
  });
  assert.equal(tinyJpySpread.battery.gridCharged, 0, "high-unit currency margin prevents pointless cycling on tiny spread");

  const jpyOpts = compareOptions({
    consumption_kwh: 3500, pv_kwp: 5, import_price: 35, export_price: 10, currency: "¥",
    pv_cost_per_kwp: 165000, battery_cost_per_kwh: 90000, boiler_kwh: 1500, boiler_mode: "standard",
  });
  const boilerOpt = jpyOpts.find((o) => o.id === "solar_boiler");
  assert.ok(boilerOpt && boilerOpt.capex >= 50000, `boiler diverter capex scales to JPY (got ${boilerOpt?.capex})`);
});

test("projectLifetime and subsidies model inflation, interest and panel/battery degradation", () => {
  const base = { consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 950, battery_kwh: 5, import_price: 0.30, export_price: 0.08 };
  const flat = projectLifetime({ ...base, price_inflation_pct: 0, interest_pct: 0, pv_degradation_pct: 0, battery_degradation_pct: 0 });
  const worn = projectLifetime({ ...base, price_inflation_pct: 0, interest_pct: 3, pv_degradation_pct: 0.5, battery_degradation_pct: 2.0 });
  const infl = projectLifetime({ ...base, price_inflation_pct: 3, interest_pct: 0, pv_degradation_pct: 0.5, battery_degradation_pct: 2.0 });
  assert.equal(flat.pv.cumulative.length, 16, "returns year 0..15");
  assert.ok(worn.battery.netValue < flat.battery.netValue - 400, "wear and interest reduce 15-yr net battery value");
  assert.ok(infl.total.netValue > worn.total.netValue + 1000, "electricity price inflation improves 15-yr net value");

  // 21% VAT refund / subsidy reduces net capex and payback
  const noSub = simulate(base);
  const withSub = simulate({ ...base, subsidy_pct: 21 });
  near(withSub.battery.capex, noSub.battery.capex * 0.79, 0.01, "21% subsidy cuts battery capex by 21%");
  assert.ok(withSub.battery.paybackYears < noSub.battery.paybackYears - 2, "21% subsidy shortens battery payback");
});

test("capacity tariff and peak shaving cut monthly 15-min peaks and protect dynamic grid charging", () => {
  // Home with 7.4 kW evening EV charging in Flanders (~€50/kW/yr, 2.5 kW floor)
  const baseIn = {
    consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 950, ev_kwh: 3000, ev_charging: "evening", ev_power_kw: 7.4,
    import_price: 0.30, export_price: 0.05, capacity_tariff_per_kw_year: 50, capacity_min_kw: 2.5,
  };
  const noCap = simulate({ ...baseIn, capacity_tariff_per_kw_year: 0, battery_kwh: 10 });
  const withCap = simulate({ ...baseIn, battery_kwh: 10 });

  assert.ok(withCap.base.avgMonthlyPeakKw > 7, `EV spikes base monthly peak (${withCap.base.avgMonthlyPeakKw.toFixed(2)} kW)`);
  assert.ok(withCap.battery.avgMonthlyPeakKw < withCap.pv.avgMonthlyPeakKw - 1.4, "10 kWh battery shaves >1.4 kW off monthly peaks");
  assert.ok(withCap.battery.peakShavingSaving > 70, `peak shaving saves >€70/yr (${withCap.battery.peakShavingSaving.toFixed(0)})`);
  assert.ok(withCap.battery.saving > noCap.battery.saving + 35, "capacity tariff meaningfully increases net battery saving even after reserve trade-offs");

  // Dynamic night charging must respect peak_shaving_kw and never create a higher monthly peak
  const spot = new Float64Array(8760);
  for (let h = 0; h < 8760; h++) spot[h] = (h % 24 >= 1 && h % 24 <= 5) ? 0.04 : (h % 24 >= 17 && h % 24 <= 21) ? 0.32 : 0.14;
  const dynNoCap = simulate({
    consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 10, tariff: "dynamic", spot_prices: spot,
    import_price: 0.30, export_price: 0.08, capacity_tariff_per_kw_year: 0,
  });
  const dynCapped = simulate({
    consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 10, tariff: "dynamic", spot_prices: spot,
    import_price: 0.30, export_price: 0.08, capacity_tariff_per_kw_year: 50, capacity_min_kw: 2.5, peak_shaving_kw: 2.5,
  });
  assert.ok(dynNoCap.battery.avgMonthlyPeakKw > 5, "uncapped 10 kWh dynamic night charging creates >5 kW grid peak");
  assert.ok(dynCapped.battery.avgMonthlyPeakKw <= 2.51, `capped dynamic charging stays ≤2.5 kW (got ${dynCapped.battery.avgMonthlyPeakKw.toFixed(2)})`);
  const pkInfo = monthlyPeaks(dynCapped.series.pvBat.importSeries, 2.5);
  assert.equal(pkInfo.peaks.length, 12);
  near(pkInfo.avgBilledKw, 2.5, 0.02, "billed peak stays at statutory 2.5 kW floor");
});

test("V2H models plugged-in schedule, avoids double-counting stationary battery, and enters compareOptions", () => {
  // Day 0 = Thursday (weekday 3): away 08-17 on workdays; Day 2 = Saturday (weekday 5): home all day
  assert.equal(isV2hPluggedIn(0, 12, "workdays"), false);
  assert.equal(isV2hPluggedIn(0, 19, "workdays"), true);
  assert.equal(isV2hPluggedIn(2, 12, "workdays"), true);
  assert.equal(isV2hPluggedIn(0, 12, "home"), true);

  const home = {
    consumption_kwh: 4000, pv_kwp: 6, yield_kwh_per_kwp: 950, ev_kwh: 2500, ev_charging: "evening",
    import_price: 0.30, export_price: 0.05, battery_kwh: 0, v2h_enabled: true, v2h_kwh: 20, v2h_power_kw: 7.4,
  };
  const v2hWork = simulate({ ...home, v2h_schedule: "workdays" });
  const v2hPart = simulate({ ...home, v2h_schedule: "parttime" });
  const v2hHome = simulate({ ...home, v2h_schedule: "home" });

  assert.equal(v2hWork.battery.saving, 0, "zero stationary battery always gives zero stationary battery saving even with V2H");
  assert.ok(v2hWork.v2h.saving > 50, `workdays V2H saves on weekends & late sun (${v2hWork.v2h.saving.toFixed(0)})`);
  assert.ok(v2hPart.v2h.saving > v2hWork.v2h.saving, "part-time WFH catches more weekday solar than full office week");
  assert.ok(v2hHome.v2h.saving > v2hPart.v2h.saving, "always-home V2H saves the most");
  assert.ok(v2hHome.battery.selfSufficiencyPct > v2hHome.pv.selfSufficiencyPct + 25, "V2H strongly lifts self-sufficiency");

  // Stationary battery on top of always-home V2H adds minimal extra saving (honest no-double-count)
  const noV2hBat = simulate({ ...home, v2h_enabled: false, battery_kwh: 10 });
  const withV2hBat = simulate({ ...home, v2h_schedule: "home", battery_kwh: 10 });
  assert.ok(withV2hBat.battery.saving < noV2hBat.battery.saving * 0.25, "stationary battery adds little on top of always-home 20 kWh V2H");

  // compareOptions suggests V2H for EV owners who haven't enabled it yet
  const opts = compareOptions({ ...home, v2h_enabled: false });
  assert.ok(opts.some((o) => o.id === "v2h"), "compareOptions includes V2H for EV owners");
});

test("second roof plane (pv2_kwp) and local_solar / local_temp weather arrays work cleanly", () => {
  // Two-plane roof: 3 kWp East + 3 kWp West yields 6,000 kWh total and shifts morning/evening sun vs pure South
  const south6 = simulate({ consumption_kwh: 3500, pv_kwp: 6, pv_orientation: "south", yield_kwh_per_kwp: 1000, battery_kwh: 0 });
  const split6 = simulate({ consumption_kwh: 3500, pv_kwp: 3, pv_orientation: "east", pv2_kwp: 3, pv2_orientation: "west", yield_kwh_per_kwp: 1000, battery_kwh: 0 });
  near(split6.pv.produced, 6000, 1, "two roof planes sum to exact total kWh");
  near(split6.pv.capex, south6.pv.capex, 0.01, "two roof planes include both planes in solar capex");
  assert.ok(split6.pv.selfConsumed > south6.pv.selfConsumed, "East + West split lifts direct self-consumption over pure South");

  // Local irradiance & outdoor temperature arrays (8760 hourly values)
  const localSolar = new Float64Array(8760);
  const coldLocalT = new Float64Array(8760);
  for (let d = 0; d < 365; d++) {
    for (let h = 0; h < 24; h++) {
      localSolar[d * 24 + h] = h >= 8 && h <= 16 ? 500 * Math.sin(Math.PI * (h - 7) / 10) : 0;
      // Cold Jan/Feb snap (-6 °C) vs mild rest of year (14 °C)
      coldLocalT[d * 24 + h] = d < 31 ? -6 : 14;
    }
  }
  const dailyT = resolveLocalTemp(coldLocalT);
  near(dailyT[0], -6, 0.01, "resolveLocalTemp averages hourly temperatures per day");
  const rLoc = simulate({
    consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, battery_kwh: 5,
    heat_pump_kwh: 3500, local_solar: localSolar, local_temp: coldLocalT,
  });
  near(rLoc.pv.produced, 4000, 1, "local_solar normalises to exact annual PV yield");
  // January must absorb a huge share of the heat-pump load due to the -6 °C local cold snap
  const janLoad = rLoc.series.load.subarray(0, 31 * 96).reduce((a, b) => a + b, 0);
  const julLoad = rLoc.series.load.subarray(181 * 96, 212 * 96).reduce((a, b) => a + b, 0);
  assert.ok(janLoad > julLoad * 3, `local cold snap concentrates heat pump load in Jan (${janLoad.toFixed(0)} vs ${julLoad.toFixed(0)} kWh)`);
});

test("roof tilt angle shifts winter vs summer share and shading reduces annual output and low-angle sun", () => {
  near(tiltSeasonFactor(172, 35), 1.0, 1e-9, "default 35° tilt is neutral");
  assert.ok(tiltSeasonFactor(355, 55, "south") > 1.05, "steep 55° south roof boosts winter sun incidence");
  assert.ok(tiltSeasonFactor(172, 55, "south") < 0.92, "steep 55° south roof lowers high summer noon incidence");
  assert.ok(tiltSeasonFactor(355, 5, "south") < 0.85, "flat 5° roof reduces winter sun share");

  const flatSun = buildYear({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, pv_tilt: 5 }).sun;
  const steepSun = buildYear({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, pv_tilt: 60 }).sun;
  near(flatSun.reduce((a, b) => a + b, 0), 4000, 0.1, "flat tilt conserves annual yield");
  near(steepSun.reduce((a, b) => a + b, 0), 4000, 0.1, "steep tilt conserves annual yield");
  const decFlat = flatSun.subarray(334 * 96, 365 * 96).reduce((a, b) => a + b, 0);
  const decSteep = steepSun.subarray(334 * 96, 365 * 96).reduce((a, b) => a + b, 0);
  assert.ok(decSteep > decFlat * 1.4, `steep roof yields much more in December (${decSteep.toFixed(0)} vs ${decFlat.toFixed(0)} kWh)`);

  const unshaded = simulate({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, pv_shading_pct: 0, battery_kwh: 5 });
  const shaded = simulate({ consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 1000, pv_shading_pct: 20, battery_kwh: 5 });
  near(shaded.pv.produced, 3200, 1, "20% shading cuts produced PV by 20%");
  assert.ok(shaded.pv.saving < unshaded.pv.saving, "shading reduces solar savings");
});

test("pv_existing excludes already-owned solar panels from capex, payback, lifetime cashflow and compareOptions", () => {
  const baseCfg = {
    consumption_kwh: 11800, profile: "home", pv_kwp: 7.2, yield_kwh_per_kwp: 950,
    battery_kwh: 10, import_price: 0.30, export_price: 0.08,
    pv_cost_per_kwp: 1100, battery_cost_per_kwh: 600,
    heat_pump_kwh: 3500, heat_pump_type: "all_electric", ev_kwh: 2500, ev_charging: "evening",
  };
  const buyingNew = simulate(baseCfg);
  const owned = simulate({ ...baseCfg, pv_existing: true });

  assert.equal(buyingNew.pvExisting, false);
  assert.equal(owned.pvExisting, true);
  // Physics and bills stay identical
  near(owned.pv.produced, buyingNew.pv.produced, 1e-9, "same solar production");
  near(owned.pv.cost, buyingNew.pv.cost, 1e-9, "same bill with solar");
  near(owned.battery.cost, buyingNew.battery.cost, 1e-9, "same bill with battery");
  near(owned.battery.saving, buyingNew.battery.saving, 1e-9, "same battery saving");

  // Solar purchase price is excluded when panels are already owned
  assert.equal(owned.pv.capex, 0);
  assert.equal(owned.pv.paybackYears, null);
  near(owned.battery.capex, 6000, 1e-9, "battery capex unchanged");
  near(owned.battery.paybackTotalYears, owned.battery.paybackYears, 1e-9, "total payback equals storage-only payback");
  assert.ok(buyingNew.pv.capex > 7000, "default pv_existing=false still counts solar capex");

  // compareOptions omits solar panels when already owned
  const optsNew = compareOptions(baseCfg);
  const optsOwned = compareOptions({ ...baseCfg, pv_existing: true });
  assert.ok(optsNew.some((o) => o.id === "solar"), "buying-new includes solar upgrade");
  assert.ok(!optsOwned.some((o) => o.id === "solar"), "pv_existing omits solar upgrade");
  assert.ok(optsOwned.some((o) => o.id === "battery"), "pv_existing still includes battery");

  // projectLifetime total stream starts at -batCapex and matches battery stream (no sunk solar capex or sunk solar return)
  const lpOwned = projectLifetime({ ...baseCfg, pv_existing: true }, owned);
  near(lpOwned.pv.capex, 0, 1e-9, "lifetime pv capex is 0");
  near(lpOwned.pv.netValue, 0, 1e-9, "lifetime pv netValue is 0");
  near(lpOwned.total.capex, owned.battery.capex, 1e-9, "lifetime total capex equals battery capex");
  near(lpOwned.total.cumulative[0], -owned.battery.capex, 1e-9, "lifetime total starts at -batCapex");
  near(lpOwned.total.netValue, lpOwned.battery.netValue, 1e-9, "lifetime total net matches battery-only net");
});

test("projectLifetime subtracts annual maintenance and discounted inverter replacement at target year", () => {
  const cfg = {
    consumption_kwh: 4500, pv_kwp: 5, battery_kwh: 5, yield_kwh_per_kwp: 1000,
    import_price: 0.35, export_price: 0.08, pv_cost_per_kwp: 1100, battery_cost_per_kwh: 600,
    projection_years: 15, interest_pct: 0,
  };
  const base = projectLifetime(cfg);
  const withOps = projectLifetime({
    ...cfg,
    annual_maintenance: 60,
    inverter_replacement_cost: 1200,
    inverter_replacement_year: 12,
  });
  // Exact 15-year difference at 0% discount: 15 * 60 + 1200 = 2100
  near(base.total.netValue - withOps.total.netValue, 2100, 1e-6, "exact maintenance + year-12 replacement deduction");
  // Year 11 has only 11 * 60 = 660 deducted; year 12 jumps by an extra 1200
  near(base.total.cumulative[11] - withOps.total.cumulative[11], 660, 1e-6, "no replacement before year 12");
  near(base.total.cumulative[12] - withOps.total.cumulative[12], 720 + 1200, 1e-6, "replacement incurred in year 12");
  assert.ok(withOps.total.paybackYears > base.total.paybackYears, "lifecycle costs lengthen payback");
  // Discounting applies to replacement cost when interest_pct > 0
  const disc = projectLifetime({ ...cfg, interest_pct: 4, inverter_replacement_cost: 1200, inverter_replacement_year: 12 });
  const discBase = projectLifetime({ ...cfg, interest_pct: 4 });
  near(discBase.total.netValue - disc.total.netValue, 1200 / Math.pow(1.04, 12), 1e-6, "discounted inverter replacement");
});

test("multi-window Time-of-Use (TOU) supports 3-tier asymmetric export, weekend rules and smart EV shifting", () => {
  // 1. UK Octopus Flux preset: cheap 02-05, peak 16-19 with high £0.28 export
  const fluxP = stepPrices({ tariff: "tou", tou_schedule: "uk_octopus_flux" });
  assert.ok(fluxP, "TOU preset produces stepPrices");
  near(fluxP.imp[3 * 4], 0.15, 1e-9, "Flux 03:00 cheap import");
  near(fluxP.exp[3 * 4], 0.08, 1e-9, "Flux 03:00 cheap export");
  near(fluxP.imp[12 * 4], 0.26, 1e-9, "Flux 12:00 day import");
  near(fluxP.imp[17 * 4], 0.37, 1e-9, "Flux 17:00 peak import");
  near(fluxP.exp[17 * 4], 0.28, 1e-9, "Flux 17:00 peak export");

  // Battery earns significantly more with Flux peak export enabled vs off
  const fluxHold = simulate({ consumption_kwh: 4000, pv_kwp: 4, yield_kwh_per_kwp: 900, battery_kwh: 10, tariff: "tou", tou_schedule: "uk_octopus_flux", battery_grid_export: false, currency: "£" });
  const fluxExport = simulate({ consumption_kwh: 4000, pv_kwp: 4, yield_kwh_per_kwp: 900, battery_kwh: 10, tariff: "tou", tou_schedule: "uk_octopus_flux", battery_grid_export: true, currency: "£" });
  assert.ok(fluxHold.battery.gridCharged > 500, "battery grid-charges during cheap 02-05 Flux window");
  assert.ok(fluxExport.battery.gridExported > 200, "battery exports spare charge during 16-19 peak export window");
  assert.ok(fluxExport.battery.saving > fluxHold.battery.saving, "Flux peak export raises annual battery saving");

  // 2. Spain 2.0TD preset: weekday 3-tier (Valle/Llano/Punta), weekend all Valle (€0.11)
  const esP = stepPrices({ tariff: "tou", tou_schedule: "es_20td" });
  // Day 0 = Thursday (weekday), Day 2 = Saturday (weekend)
  near(esP.imp[0 * 96 + 3 * 4], 0.11, 1e-9, "Spain Thu 03:00 Valle");
  near(esP.imp[0 * 96 + 11 * 4], 0.27, 1e-9, "Spain Thu 11:00 Punta");
  near(esP.imp[0 * 96 + 15 * 4], 0.18, 1e-9, "Spain Thu 15:00 Llano");
  near(esP.imp[2 * 96 + 11 * 4], 0.11, 1e-9, "Spain Sat 11:00 all-day Valle");
  near(esP.imp[2 * 96 + 19 * 4], 0.11, 1e-9, "Spain Sat 19:00 all-day Valle");

  // 3. Smart EV charging on UK Octopus Go shifts into 00-05 cheap window and cuts bill sharply vs evening
  const evEve = simulate({ consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 0, ev_kwh: 2500, ev_charging: "evening", tariff: "tou", tou_schedule: "uk_octopus_go", currency: "£" });
  const evSmart = simulate({ consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 0, ev_kwh: 2500, ev_charging: "smart", tariff: "tou", tou_schedule: "uk_octopus_go", currency: "£" });
  assert.ok(evEve.base.cost - evSmart.base.cost > 350, "smart EV on Octopus Go saves >£350/yr vs evening");

  // 4. Custom window array with midnight wrap and feed_in_fee
  const custP = stepPrices({
    tariff: "tou", import_price: 0.30, export_price: 0.10, feed_in_fee: 0.02,
    tou_schedule: [{ from: 22, to: 6, import: 0.12, export: 0.05 }, { from: 17, to: 20, import: 0.45, export: 0.25 }],
  });
  near(custP.imp[23 * 4], 0.12, 1e-9, "midnight wrap 23:00");
  near(custP.imp[5 * 4], 0.12, 1e-9, "midnight wrap 05:00");
  near(custP.imp[12 * 4], 0.30, 1e-9, "fallback base import 12:00");
  near(custP.exp[12 * 4], 0.08, 1e-9, "fallback base export minus feed_in_fee");
  near(custP.exp[18 * 4], 0.23, 1e-9, "peak export minus feed_in_fee");
  assert.ok(Object.keys(TOU_PRESETS).length >= 7, "at least 7 TOU presets exported");
  // Italy F1/F2/F3 (ARERA: Sat 07–23 is F2, Sun & national public holidays all day are F3) and France HC/HP presets
  const itP = stepPrices({ tariff: "tou", tou_schedule: "it_f123" });
  near(itP.imp[0 * 96 + 10 * 4], 0.23, 1e-9, "Italy Jan 1 Capodanno (day 0) all-day F3 holiday");
  near(itP.imp[5 * 96 + 10 * 4], 0.23, 1e-9, "Italy Jan 6 Epifania (day 5) all-day F3 holiday");
  near(itP.imp[226 * 96 + 10 * 4], 0.23, 1e-9, "Italy Aug 15 Ferragosto (day 226) all-day F3 holiday");
  near(itP.imp[1 * 96 + 10 * 4], 0.31, 1e-9, "Italy Fri Jan 2 10:00 F1 peak");
  near(itP.imp[1 * 96 + 20 * 4], 0.27, 1e-9, "Italy Fri Jan 2 20:00 F2 mid");
  near(itP.imp[2 * 96 + 12 * 4], 0.27, 1e-9, "Italy Sat 12:00 F2 Saturday");
  near(itP.imp[3 * 96 + 12 * 4], 0.23, 1e-9, "Italy Sun 12:00 F3 Sunday");
  const frP = stepPrices({ tariff: "tou", tou_schedule: "fr_hchp" });
  near(frP.imp[23 * 4], 0.20, 1e-9, "France 23:00 HC");
  near(frP.imp[14 * 4], 0.27, 1e-9, "France 14:00 HP");
});

test("battery_max_kw caps charge/discharge power (e.g. 0.8 kW plug-in battery)", () => {
  const cfg = { consumption_kwh: 5500, pv_kwp: 6, ev_kwh: 2000, ev_charging: "evening", battery_kwh: 5, import_price: 0.32, export_price: 0.05 };
  const auto25 = simulate(cfg); // default 0.5C = 2.5 kW
  const plugin08 = simulate({ ...cfg, battery_max_kw: 0.8 });
  assert.ok(plugin08.battery.shifted < auto25.battery.shifted, "0.8 kW plug-in battery shifts less energy than 2.5 kW inverter");
  assert.ok(plugin08.battery.saving < auto25.battery.saving, "0.8 kW plug-in battery earns less than unrestricted 2.5 kW");
  assert.ok(plugin08.battery.saving > 0, "0.8 kW plug-in battery still delivers positive savings");
  // Verify no 15-min step discharges more than 0.8 kW * 0.25 h = 0.20 kWh
  const soc = plugin08.series.pvBat.socSeries;
  const maxDrop = (0.8 * 0.25) / Math.sqrt(0.9) / 5 + 1e-5;
  for (let i = 1; i < soc.length; i++) {
    assert.ok(soc[i - 1] - soc[i] <= maxDrop, `step ${i} drop ${soc[i - 1] - soc[i]} exceeded 0.8 kW cap`);
  }
});

test("curtail_negative and max_export_kw clip unwanted export while letting battery absorb surplus first", () => {
  // Synthetic 8760 hourly prices with deep negative midday prices in summer
  const spot = new Float64Array(8760);
  for (let h = 0; h < 8760; h++) {
    const hr = h % 24;
    spot[h] = (hr >= 11 && hr <= 15) ? -0.18 : (hr >= 18 && hr <= 21) ? 0.22 : 0.08;
  }
  const baseCfg = { consumption_kwh: 3500, pv_kwp: 6, battery_kwh: 5, tariff: "dynamic", spot_prices: spot, import_price: 0.28, export_price: 0.06 };
  const noCurt = simulate(baseCfg);
  const withCurt = simulate({ ...baseCfg, curtail_negative: true });
  assert.equal(noCurt.pv.curtailed, 0, "default does not curtail");
  assert.ok(withCurt.pv.curtailed > 500, "curtail_negative clips negative-price solar export on PV-only");
  assert.ok(withCurt.pv.cost < noCurt.pv.cost, "curtailing negative-price export lowers the bill");
  assert.ok(withCurt.battery.curtailed < withCurt.pv.curtailed, "battery absorbs surplus solar before curtailment");

  // Hard export cap (e.g. 2 kW export limit on 8 kWp roof)
  const capCfg = { consumption_kwh: 3500, pv_kwp: 8, battery_kwh: 10, import_price: 0.30, export_price: 0.08, max_export_kw: 2 };
  const capped = simulate(capCfg);
  assert.ok(capped.pv.curtailed > 500, "2 kW export limit curtails midday peak solar on PV-only");
  assert.ok(capped.battery.curtailed < capped.pv.curtailed, "battery captures clipped surplus before export cap");
  const maxStepExp = Math.max(...capped.series.pvBat.exportSeries);
  assert.ok(maxStepExp <= 2 * 0.25 + 1e-9, `export step ${maxStepExp} respected 2 kW cap`);

  // Zero-export mode (max_export_kw: 0)
  const zeroExp = simulate({ consumption_kwh: 3500, pv_kwp: 5, battery_kwh: 5, max_export_kw: 0 });
  near(zeroExp.pv.exported, 0, 1e-9, "zero-export PV exports 0 kWh");
  near(zeroExp.battery.exported, 0, 1e-9, "zero-export battery exports 0 kWh");
  assert.ok(zeroExp.pv.curtailed > 1000, "zero-export records curtailed surplus");
});

test("battery_max_kw supports up to 100 kW and clamps above 100 kW", () => {
  const n = DAYS * STEPS_PER_DAY;
  const bigLoad = new Float64Array(n);
  const bigSun = new Float64Array(n);
  bigSun[48] = 30; // 120 kW for 15 min
  bigLoad[80] = 30; // 120 kW for 15 min
  const r50 = dispatch(bigLoad, bigSun, 200, null, { batteryMaxKw: 50 });
  const r80 = dispatch(bigLoad, bigSun, 200, null, { batteryMaxKw: 80 });
  const r150 = dispatch(bigLoad, bigSun, 200, null, { batteryMaxKw: 150 });
  near(r50.charged, 12.5, 1e-9, "50 kW charges 12.5 kWh in 15 min");
  near(r80.charged, 20, 1e-9, "80 kW charges 20 kWh in 15 min (not capped at 50)");
  near(r150.charged, 25, 1e-9, "150 kW clamps at 100 kW = 25 kWh in 15 min");
  near(r80.discharged, 20 * BATTERY.roundTrip, 1e-9, "80 kW discharges stored solar at 80 kW");
});

test("backup_reserve_pct keeps reserve untouched on grid-connected days and lowers daily saving monotonically", () => {
  const cfg = { consumption_kwh: 4000, pv_kwp: 5, yield_kwh_per_kwp: 1000, battery_kwh: 10, import_price: 0.30, export_price: 0.08 };
  const pcts = [0, 20, 40, 60, 80];
  const results = pcts.map((pct) => simulate({ ...cfg, backup_reserve_pct: pct }));

  for (let idx = 0; idx < pcts.length; idx++) {
    const pct = pcts[idx];
    const r = results[idx];
    const minSoc = Math.min(...r.series.pvBat.socSeries);
    assert.ok(minSoc >= pct / 100 - 1e-5, `reserve ${pct}% never breached on grid-connected days (minSoc=${minSoc})`);
    near(r.battery.gridCharged, 0, 1e-9, `flat tariff reserve ${pct}% does not grid-charge without outages`);
    assert.equal(r.backup.reservePct, pct);
    near(r.backup.reserveKwh, 10 * (pct / 100), 1e-9, `reserveKwh for ${pct}%`);
    assert.equal(r.backup.outageCoveredPct, null, "no outages -> outageCoveredPct is null");
    assert.equal(r.backup.generatorSaving, 0);
  }
  for (let idx = 1; idx < results.length; idx++) {
    assert.ok(
      results[idx].battery.saving < results[idx - 1].battery.saving,
      `higher reserve (${pcts[idx]}%) lowers daily cycling saving vs ${pcts[idx - 1]}% (${results[idx].battery.saving.toFixed(2)} vs ${results[idx - 1].battery.saving.toFixed(2)})`,
    );
  }
  assert.ok(results[results.length - 1].battery.saving > 0, "80% reserve still allows 20% daily cycling");
  // 100% pure backup reserve keeps full pack untouched on normal grid days; >100% clamps to 100%
  const pureBackup = simulate({ ...cfg, backup_reserve_pct: 100 });
  assert.equal(pureBackup.backup.reservePct, 100);
  near(pureBackup.battery.saving, 0, 1e-6, "100% pure backup has 0 daily cycling saving");
  const clampedHigh = simulate({ ...cfg, backup_reserve_pct: 120 });
  assert.equal(clampedHigh.backup.reservePct, 100);
  near(clampedHigh.battery.saving, pureBackup.battery.saving, 1e-9, "120% clamps to 100%");
});

test("backup survival hours and buildOutageMask match exact deterministic math", () => {
  const m0 = buildOutageMask(0);
  const m4 = buildOutageMask(4);
  const m4b = buildOutageMask(4);
  const m18 = buildOutageMask(24); // clamps to 18 h/day
  assert.equal(m0.length, DAYS * STEPS_PER_DAY);
  assert.equal(m0.reduce((a, b) => a + b, 0), 0);
  assert.equal(m4.reduce((a, b) => a + b, 0), 16 * DAYS, "4 h/day = exact 16 steps × 365 days");
  assert.deepEqual(m4, m4b, "buildOutageMask is deterministic");
  assert.equal(m18.reduce((a, b) => a + b, 0), 72 * DAYS, "24 h/day clamps to 18 h/day = 72 steps/day");

  const r = simulate({
    consumption_kwh: 4380, // exact 0.5 kW average load (4380 / 8760)
    pv_kwp: 5,
    battery_kwh: 10,
    backup_reserve_pct: 30,
    essential_load_kw: 0.4,
  });
  const eff = Math.sqrt(BATTERY.roundTrip);
  near(r.backup.reserveKwh, 3.0, 1e-9, "30% of 10 kWh = 3 kWh");
  near(r.backup.reserveHoursEssential, (3.0 * eff) / 0.4, 1e-9, "reserveHoursEssential exact math");
  near(r.backup.fullBatteryHoursEssential, (10 * eff) / 0.4, 1e-9, "fullBatteryHoursEssential exact math");
  near(r.backup.fullBatteryHoursAvgLoad, (10 * eff) / 0.5, 1e-6, "fullBatteryHoursAvgLoad exact math");
  near(r.backup.reserveHoursAvgLoad, (3.0 * eff) / 0.5, 1e-6, "reserveHoursAvgLoad exact math");

  // Zero essential load or zero battery returns 0 survival hours (never Infinity/NaN)
  const rZero = simulate({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 10, essential_load_kw: 0 });
  assert.equal(rZero.backup.reserveHoursEssential, 0);
  assert.equal(rZero.backup.fullBatteryHoursEssential, 0);
});

test("grid outages with generator_price_per_kwh === 0 never artificially lower electricity bills", () => {
  const cfg = {
    consumption_kwh: 5000, pv_kwp: 5, yield_kwh_per_kwp: 1400, battery_kwh: 10,
    import_price: 0.30, export_price: 0.08, backup_reserve_pct: 30,
  };
  const noOutage = simulate({ ...cfg, grid_outage_hours_per_day: 0, generator_price_per_kwh: 0 });
  const outageNoGen = simulate({ ...cfg, grid_outage_hours_per_day: 6, generator_price_per_kwh: 0 });

  // Financial safety invariant: bills and savings are identical when generator_price_per_kwh === 0
  near(outageNoGen.base.cost, noOutage.base.cost, 1e-9, "base cost unchanged without generator");
  near(outageNoGen.pv.cost, noOutage.pv.cost, 1e-9, "pv cost unchanged without generator");
  near(outageNoGen.battery.cost, noOutage.battery.cost, 1e-9, "battery cost unchanged without generator");
  near(outageNoGen.battery.saving, noOutage.battery.saving, 1e-9, "battery saving unchanged without generator");

  // Resilience metrics are still honestly computed
  near(outageNoGen.backup.outageHoursPerYear, 6 * 365, 1e-9, "exact annual outage hours");
  assert.ok(outageNoGen.backup.outageLoadKwh > 1000, "tracks load during outage hours");
  assert.ok(outageNoGen.backup.outageCoveredPct > 70 && outageNoGen.backup.outageCoveredPct <= 100, `outageCoveredPct=${outageNoGen.backup.outageCoveredPct}`);
  near(outageNoGen.backup.outageCoveredKwh + outageNoGen.backup.outageUnmetKwh, outageNoGen.backup.outageLoadKwh, 1e-6, "covered + unmet = total outage load");
  assert.equal(outageNoGen.backup.generatorSaving, 0);

  // With 0 kWh battery, grid-tied PV shuts down during blackouts -> 0% outage coverage
  const pvOnlyOut = simulate({ ...cfg, battery_kwh: 0, grid_outage_hours_per_day: 4, generator_price_per_kwh: 0 });
  assert.equal(pvOnlyOut.backup.outageCoveredKwh, 0);
  assert.equal(pvOnlyOut.backup.outageCoveredPct, 0);
  near(pvOnlyOut.backup.outageUnmetKwh, pvOnlyOut.backup.outageLoadKwh, 1e-6, "no battery -> all outage load unmet");
});

test("grid outages with generator_price_per_kwh > 0 unlock reserve, block grid export, preserve balance, and cut payback (ZA/NG/KE)", async () => {
  // Verify KES and NGN currencies are present
  const codes = new Set(CURRENCIES.map((c) => c.code));
  assert.ok(codes.has("KES") && codes.has("NGN"), "CURRENCIES includes KES and NGN");
  assert.equal(CURRENCIES.find((c) => c.code === "KES").symbol, "KSh");
  assert.equal(CURRENCIES.find((c) => c.code === "NGN").symbol, "₦");

  // 1. South Africa Stage 3-4 load-shedding (4 h/day, ZAR, diesel R10/kWh)
  const zaCfg = {
    consumption_kwh: 6000, pv_kwp: 5, yield_kwh_per_kwp: 1650, battery_kwh: 10,
    hemisphere: "south", currency: "R", import_price: 3.5, export_price: 0,
    pv_cost_per_kwp: 15000, battery_cost_per_kwh: 6000, backup_reserve_pct: 30,
  };
  const zaNoOut = simulate({ ...zaCfg, grid_outage_hours_per_day: 0, generator_price_per_kwh: 0 });
  const zaGen = simulate({ ...zaCfg, grid_outage_hours_per_day: 4, generator_price_per_kwh: 10 });
  assert.ok(zaGen.backup.outageCoveredPct > 85, `ZA 10 kWh covers >85% of 4h outages (${zaGen.backup.outageCoveredPct.toFixed(1)}%)`);
  assert.ok(zaGen.backup.generatorSaving > 10000, `ZA avoids >R10,000/yr diesel (got R${zaGen.backup.generatorSaving.toFixed(0)})`);
  assert.ok(zaGen.battery.saving > zaNoOut.battery.saving * 2, "diesel savings more than double annual battery saving");
  assert.ok(zaGen.battery.paybackYears < zaNoOut.battery.paybackYears * 0.5, "diesel savings cut payback by >50%");

  // Higher backup reserve increases outage coverage when solar alone is insufficient
  const lowRes = simulate({ consumption_kwh: 6000, pv_kwp: 3, battery_kwh: 10, backup_reserve_pct: 0, grid_outage_hours_per_day: 4, generator_price_per_kwh: 0.60 });
  const highRes = simulate({ consumption_kwh: 6000, pv_kwp: 3, battery_kwh: 10, backup_reserve_pct: 50, grid_outage_hours_per_day: 4, generator_price_per_kwh: 0.60 });
  assert.ok(highRes.backup.outageCoveredPct > lowRes.backup.outageCoveredPct + 25, "50% backup reserve boosts outage coverage dramatically vs 0%");
  // Verify backup reserve was genuinely unlocked below 50% during blackouts and restored when grid returned
  const minSocHigh = Math.min(...highRes.series.pvBat.socSeries);
  assert.ok(minSocHigh < 0.25, `reserve unlocked below 50% during blackouts (minSoc=${minSocHigh.toFixed(3)})`);
  assert.ok(highRes.battery.gridCharged > 100, "recharges backup reserve from grid after heavy blackouts");

  // 2. Nigeria (10 h/day blackout, NGN, petrol ₦800/kWh) — checks energy conservation, monthly(), and blocked export
  const ng = simulate({
    consumption_kwh: 5000, pv_kwp: 6, yield_kwh_per_kwp: 1600, battery_kwh: 15,
    currency: "₦", import_price: 225, export_price: 50,
    pv_cost_per_kwp: 900000, battery_cost_per_kwh: 450000,
    backup_reserve_pct: 40, grid_outage_hours_per_day: 10, generator_price_per_kwh: 800,
  });
  const mask10 = buildOutageMask(10);
  const b = ng.series.pvBat;
  for (let i = 0; i < mask10.length; i++) {
    if (mask10[i]) {
      assert.equal(b.importSeries[i], 0, `no grid import on outage step ${i}`);
      assert.equal(b.exportSeries[i], 0, `no grid export on outage step ${i}`);
    }
  }
  assert.ok(ng.battery.curtailed > 500, "excess solar during daytime blackouts is curtailed, never exported");
  near(b.consumed, b.direct + b.discharged + b.imported - b.gridCharged + b.outageUnmet, 0.05, "Nigeria load energy balance");
  near(b.produced, b.direct + (b.charged - b.gridCharged) + b.exported + b.curtailed, 0.05, "Nigeria solar energy balance");
  assert.ok(ng.battery.paybackYears < 4, `Nigeria 15 kWh battery pays back <4 yr (got ${ng.battery.paybackYears.toFixed(2)})`);

  // monthly() stays consistent with outageUnmet (does not credit generator load to battery)
  const { monthly } = await import("./engine.js");
  const mRows = monthly(ng);
  const mSum = mRows.reduce((s, row) => s + row.direct + row.battery + row.imported, 0) + b.outageUnmet - b.gridCharged;
  near(mSum, b.consumed, 0.5, "monthly() load balance holds under blackouts");

  // 3. Kenya (3 h/day outage, KES, diesel KSh 65/kWh) + dynamic/grid-export blocked during blackouts
  const ke = simulate({
    consumption_kwh: 4000, pv_kwp: 4, yield_kwh_per_kwp: 1600, battery_kwh: 10,
    currency: "KSh", import_price: 32, export_price: 0,
    pv_cost_per_kwp: 110000, battery_cost_per_kwh: 55000,
    backup_reserve_pct: 30, grid_outage_hours_per_day: 3, generator_price_per_kwh: 65,
  });
  assert.ok(ke.backup.outageCoveredPct > 95, `Kenya 10 kWh covers >95% of 3h outages (${ke.backup.outageCoveredPct.toFixed(1)}%)`);
  assert.ok(ke.backup.generatorSaving > 40000, "Kenya avoids >KSh 40,000/yr diesel");
  // High-unit currency margin auto-scaling works for KES/NGN (tiny 1 KSh spread does not trigger grid-charge)
  const tinyKesSpread = simulate({
    consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 10, tariff: "daynight",
    import_price: 32, night_price: 31, export_price: 0, currency: "KSh", battery_cost_per_kwh: 55000,
  });
  assert.equal(tinyKesSpread.battery.gridCharged, 0, "KES high-unit margin suppresses pointless grid-charging on tiny spread");

  // Dynamic + battery_grid_export also strictly blocks grid import/export during outages
  const spot = new Float64Array(DAYS * 24);
  for (let h = 0; h < DAYS * 24; h++) spot[h] = (h % 24 >= 17 && h % 24 <= 21) ? 0.40 : (h % 24 >= 1 && h % 24 <= 5) ? 0.03 : 0.12;
  const mask6 = buildOutageMask(6);
  const dynOut = simulate({
    consumption_kwh: 4000, pv_kwp: 6, battery_kwh: 10, tariff: "dynamic", spot_prices: spot,
    import_price: 0.28, export_price: 0.10, battery_grid_export: true, tax_refund_on_export: true,
    backup_reserve_pct: 30, grid_outage_hours_per_day: 6, generator_price_per_kwh: 0.60,
  });
  for (let i = 0; i < mask6.length; i++) {
    if (mask6[i]) {
      assert.equal(dynOut.series.pvBat.importSeries[i], 0, `dynamic outage step ${i} has 0 import`);
      assert.equal(dynOut.series.pvBat.exportSeries[i], 0, `dynamic outage step ${i} has 0 export`);
    }
  }
});

test("TOU windows honour half-hour edges and winter/summer seasons", () => {
  const at = (p, day, hour) => p.imp[day * STEPS_PER_DAY + hour * 4];
  const half = stepPrices({ tariff: "tou", import_price: 0.2, export_price: 0.05, tou_schedule: [{ from: 17.5, to: 21.5, import: 0.3, export: 0.1 }, { from: 22.5, to: 8.5, import: 0.1 }] });
  near(at(half, 0, 17.25), 0.2, 1e-9, "17:15 before the peak");
  near(at(half, 0, 17.5), 0.3, 1e-9, "17:30 peak starts");
  near(at(half, 0, 21.25), 0.3, 1e-9, "21:15 still peak");
  near(at(half, 0, 21.5), 0.2, 1e-9, "21:30 peak over");
  near(half.exp[17.5 * 4], 0.1, 1e-9, "export price follows the same edge");
  near(at(half, 0, 8.25), 0.1, 1e-9, "midnight wrap runs to 08:30");
  near(at(half, 0, 8.5), 0.2, 1e-9, "midnight wrap over at 08:30");

  const seasonal = [{ from: 10, to: 12, import: 0.3, season: "summer" }];
  const north = stepPrices({ tariff: "tou", import_price: 0.2, export_price: 0.05, tou_schedule: seasonal });
  const south = stepPrices({ tariff: "tou", import_price: 0.2, export_price: 0.05, tou_schedule: seasonal, hemisphere: "south" });
  near(at(north, 172, 11), 0.3, 1e-9, "north: June is summer");
  near(at(north, 15, 11), 0.2, 1e-9, "north: January is winter");
  near(at(south, 172, 11), 0.2, 1e-9, "south: June is winter");
  near(at(south, 15, 11), 0.3, 1e-9, "south: January is summer");
});

test("Portugal tri-horária presets follow the ERSE daily cycle, before and after the 2027 switch", () => {
  const peakHours = (p, day) => {
    const hours = [];
    for (let s = 0; s < STEPS_PER_DAY; s++) if (p.imp[day * STEPS_PER_DAY + s] === 0.31) hours.push(s / 4);
    return hours;
  };
  const range = (from, to) => Array.from({ length: (to - from) * 4 }, (_, i) => from + i / 4);
  const now = stepPrices({ tariff: "tou", tou_schedule: "pt_trihoraria" });
  const next = stepPrices({ tariff: "tou", tou_schedule: "pt_trihoraria_2027" });
  // Day 0 = Thursday, day 2 = Saturday; days 172 and 177 = a summer Tuesday and Sunday.
  for (const day of [0, 2]) assert.deepEqual(peakHours(now, day), [...range(9, 10.5), ...range(18, 20.5)], `winter peak, day ${day}`);
  for (const day of [172, 177]) assert.deepEqual(peakHours(now, day), [...range(10.5, 13), ...range(19.5, 21)], `summer peak, day ${day}`);
  for (const day of [0, 2, 172, 177]) {
    assert.deepEqual(peakHours(next, day), range(17.5, 21.5), `2027 peak, day ${day}`);
    // ERSE moved the hours but kept the daily length of each period: 4 h peak, 10 h off-peak.
    for (const p of [now, next]) {
      const steps = Array.from(p.imp.subarray(day * STEPS_PER_DAY, (day + 1) * STEPS_PER_DAY));
      assert.equal(steps.filter((x) => x === 0.31).length, 4 * 4, "4 h of peak");
      assert.equal(steps.filter((x) => x === 0.13).length, 10 * 4, "10 h of off-peak");
    }
  }
});

test("TOU windows distinguish saturday vs sunday and Italy ARERA F1/F2/F3 follows real bands", () => {
  const at = (p, day, hour) => p.imp[day * STEPS_PER_DAY + hour * 4];
  const itP = stepPrices({ tariff: "tou", tou_schedule: "it_f123" });
  // Day 0 = Jan 1 (Capodanno — Italian national holiday -> all-day F3!), Days 1, 4 = regular weekdays, Day 2 = Sat, Day 3 = Sun
  for (const wd of [1, 4]) {
    for (let h = 0; h < 24; h++) {
      const exp = (h >= 8 && h < 19) ? 0.31 : ((h >= 7 && h < 8) || (h >= 19 && h < 23)) ? 0.27 : 0.23;
      near(at(itP, wd, h), exp, 1e-9, `IT weekday d=${wd} h=${h}`);
    }
  }
  for (const hol of [0, 5, 114, 120, 152, 226, 358, 359]) {
    near(at(itP, hol, 12), 0.23, 1e-9, `IT national holiday d=${hol} 12:00 is all-day F3`);
  }
  for (let h = 0; h < 24; h++) {
    const expSat = (h >= 7 && h < 23) ? 0.27 : 0.23;
    near(at(itP, 2, h), expSat, 1e-9, `IT Saturday h=${h}`);
    near(at(itP, 3, h), 0.23, 1e-9, `IT Sunday h=${h} all F3`);
  }
  near(itP.exp[2 * STEPS_PER_DAY + 12 * 4], 0.10, 1e-9, "IT export price on Saturday");

  // Custom schedule combining weekend, saturday, sunday and seasons
  const custom = stepPrices({
    tariff: "tou",
    import_price: 0.20,
    export_price: 0.05,
    tou_schedule: [
      { from: 0, to: 24, import: 0.12, days: "weekend" },
      { from: 8, to: 20, import: 0.25, days: "saturday" },
      { from: 10, to: 14, import: 0.08, days: "sunday", season: "summer" },
    ],
  });
  // Winter weekend (d=2 Sat, d=3 Sun)
  near(at(custom, 0, 12), 0.20, 1e-9, "weekday keeps base price");
  near(at(custom, 2, 3), 0.12, 1e-9, "Saturday 03:00 matches weekend rule");
  near(at(custom, 2, 12), 0.25, 1e-9, "Saturday 12:00 matches saturday override");
  near(at(custom, 3, 12), 0.12, 1e-9, "Winter Sunday 12:00 stays at weekend price");
  // Summer Sunday (d=177 -> (177+3)%7 = 5 Sat, d=178 -> 6 Sun; verify day-of-week)
  const summerSun = 178; // (178 + 3) % 7 === 6 (Sunday) and isDstDay(178) === true
  assert.equal((summerSun + 3) % 7, 6);
  assert.equal(isDstDay(summerSun, "north"), true);
  near(at(custom, summerSun, 12), 0.08, 1e-9, "Summer Sunday 12:00 matches sunday+summer rule");
  near(at(custom, summerSun - 1, 12), 0.25, 1e-9, "Summer Saturday 12:00 keeps saturday rule");

  // Spain 2.0TD weekend rule still matches both Saturday and Sunday
  const esP = stepPrices({ tariff: "tou", tou_schedule: "es_20td" });
  near(at(esP, 2, 12), 0.11, 1e-9, "ES Saturday Valle");
  near(at(esP, 3, 12), 0.11, 1e-9, "ES Sunday Valle");
});

test("subsidy_spread_years models multi-year tax deductions (Italian detrazione fiscale)", () => {
  assert.equal(DEFAULTS.subsidy_spread_years, 0);
  const baseCfg = {
    consumption_kwh: 4500, pv_kwp: 6, yield_kwh_per_kwp: 1300, battery_kwh: 10,
    import_price: 0.30, export_price: 0.10, pv_cost_per_kwp: 1200, battery_cost_per_kwh: 600,
  };
  const noSub = simulate(baseCfg);
  const upfront50 = simulate({ ...baseCfg, subsidy_pct: 50, subsidy_spread_years: 0 });
  const spread50 = simulate({ ...baseCfg, subsidy_pct: 50, subsidy_spread_years: 10 });

  // Gross upfront outlay at Year 0 equals unreduced capex when spread over 10 years
  near(spread50.pv.capex, noSub.pv.capex, 1e-9, "spread subsidy pays full PV capex upfront");
  near(spread50.battery.capex, noSub.battery.capex, 1e-9, "spread subsidy pays full battery capex upfront");
  near(upfront50.battery.capex, noSub.battery.capex * 0.5, 1e-9, "upfront subsidy still halves battery capex at Year 0");
  // Same physics & annual energy savings
  near(spread50.battery.saving, upfront50.battery.saving, 1e-9, "energy saving unchanged by subsidy timing");

  // Piecewise simple payback: check exact formula for fast (<10 yr) and slow (>10 yr) cases
  const rawBat = 6000, batSub = 3000, annualBatCredit = 300;
  const expectedBatPb = (spread50.battery.saving + annualBatCredit) * 10 >= rawBat
    ? rawBat / (spread50.battery.saving + annualBatCredit)
    : 10 + (rawBat - 10 * (spread50.battery.saving + annualBatCredit)) / spread50.battery.saving;
  near(spread50.battery.paybackYears, expectedBatPb, 1e-9, "battery piecewise simple payback exact");

  // PV pays back well under 10 yr -> spreading 50% deduction lengthens simple payback vs upfront discount
  assert.ok(spread50.pv.paybackYears < 10, "PV payback < 10 yr");
  assert.ok(spread50.pv.paybackYears > upfront50.pv.paybackYears, "spread PV tax credit has longer simple payback than upfront discount");
  const rawPv = 7200, annualPvCredit = 360;
  near(spread50.pv.paybackYears, rawPv / (spread50.pv.saving + annualPvCredit), 1e-9, "PV fast-branch piecewise payback exact");

  // Slow-branch (>10 yr) simple payback matches upfront simple payback when 0% discount
  const slowCfg = { ...baseCfg, battery_kwh: 15, battery_cost_per_kwh: 900, import_price: 0.22, export_price: 0.12 };
  const slowUp = simulate({ ...slowCfg, subsidy_pct: 50, subsidy_spread_years: 0 });
  const slowSp = simulate({ ...slowCfg, subsidy_pct: 50, subsidy_spread_years: 10 });
  assert.ok(slowUp.battery.paybackYears > 10, "slow case payback > 10 yr");
  near(slowSp.battery.paybackYears, slowUp.battery.paybackYears, 1e-9, "slow-branch simple payback matches upfront after year 10");

  // projectLifetime with 0% inflation/interest/degradation matches simple payback and Year-10 nominal parity
  const zeroOpts = { price_inflation_pct: 0, interest_pct: 0, pv_degradation_pct: 0, battery_degradation_pct: 0, projection_years: 15 };
  const lpUp0 = projectLifetime({ ...baseCfg, ...zeroOpts, subsidy_pct: 50, subsidy_spread_years: 0 });
  const lpSp0 = projectLifetime({ ...baseCfg, ...zeroOpts, subsidy_pct: 50, subsidy_spread_years: 10 });
  assert.equal(lpSp0.spreadYears, 10);
  assert.equal(lpSp0.battery.spreadYears, 10);
  near(lpSp0.battery.taxCreditTotal, 3000, 1e-9, "battery taxCreditTotal = €3,000");
  near(lpSp0.battery.annualTaxCredit, 300, 1e-9, "battery annualTaxCredit = €300/yr");
  near(lpSp0.total.taxCreditTotal, 6600, 1e-9, "total taxCreditTotal = €6,600");
  near(lpSp0.total.annualTaxCredit, 660, 1e-9, "total annualTaxCredit = €660/yr");
  near(lpSp0.battery.cumulative[0], -6000, 1e-9, "Year 0 starts at -rawBat");
  near(lpSp0.total.cumulative[0], -13200, 1e-9, "Total Year 0 starts at -rawTotal");
  assert.ok(lpSp0.total.cumulative[5] < lpUp0.total.cumulative[5] - 3000, "Year 5 trails upfront discount by uncollected tax credits");
  near(lpSp0.total.cumulative[10], lpUp0.total.cumulative[10], 1e-6, "Year 10 reaches nominal parity at 0% discount");
  near(lpSp0.total.netValue, lpUp0.total.netValue, 1e-6, "Year 15 netValue matches at 0% discount");
  near(lpSp0.battery.paybackYears, spread50.battery.paybackYears, 1e-6, "projectLifetime 0%-rate payback matches simple payback");
  near(lpSp0.total.paybackYears, spread50.battery.paybackTotalYears, 1e-6, "total 0%-rate payback matches simple total payback");

  // With positive discount rate (4%), spread subsidy has strictly lower NPV by exact discounting difference
  const lpUp4 = projectLifetime({ ...baseCfg, interest_pct: 4, subsidy_pct: 50, subsidy_spread_years: 0 });
  const lpSp4 = projectLifetime({ ...baseCfg, interest_pct: 4, subsidy_pct: 50, subsidy_spread_years: 10 });
  let pvCredits = 0;
  for (let y = 1; y <= 10; y++) pvCredits += 300 / Math.pow(1.04, y);
  near(lpUp4.battery.netValue - lpSp4.battery.netValue, 3000 - pvCredits, 1e-6, "discounted tax-credit NPV penalty exact");

  // batteryVerdict incorporates discounted tax-credit installments when spread > 0
  const vNone = batteryVerdict(baseCfg);
  const vUp = batteryVerdict({ ...baseCfg, subsidy_pct: 50, subsidy_spread_years: 0 });
  const vSp = batteryVerdict({ ...baseCfg, subsidy_pct: 50, subsidy_spread_years: 10 });
  assert.ok(vSp.expected > vNone.expected + 1000, "10-yr 50% tax deduction strongly lifts lifetime verdict vs no subsidy");
  assert.ok(vSp.expected < vUp.expected - 100, "10-yr 50% tax deduction has lower NPV than upfront 50% discount due to 2% discount");
  near(lifetimeValue(500, 6000, 15, 300, 10), lifetimeValue(500, 6000, 15) + Array.from({ length: 10 }, (_, k) => 300 / 1.02 ** (k + 1)).reduce((a, b) => a + b, 0), 1e-9, "lifetimeValue adds discounted tax credits");

  // Clamping (0..20) and pv_existing + flat subsidy_amount
  const clamped = projectLifetime({ ...baseCfg, subsidy_pct: 50, subsidy_spread_years: 30 });
  assert.equal(clamped.spreadYears, 20, "subsidy_spread_years clamps at 20");
  const negClamped = projectLifetime({ ...baseCfg, subsidy_pct: 50, subsidy_spread_years: -5 });
  assert.equal(negClamped.spreadYears, 0, "negative subsidy_spread_years clamps to 0");
  assert.equal(negClamped.battery.taxCreditTotal, 0);
  const pvEx = projectLifetime({ ...baseCfg, pv_existing: true, subsidy_amount: 1000, subsidy_spread_years: 10 });
  near(pvEx.pv.taxCreditTotal, 0, 1e-9, "pv_existing gives 0 PV tax credit");
  near(pvEx.battery.taxCreditTotal, 1000, 1e-9, "flat subsidy_amount applies to battery tax credit");
  near(pvEx.total.annualTaxCredit, 100, 1e-9, "total annualTaxCredit = €100/yr");
});

test("grid_power_limit_kw enforces contracted meter limit and reports exceedance metrics", () => {
  assert.equal(DEFAULTS.grid_power_limit_kw, 0);
  const homeEv = {
    consumption_kwh: 3500, pv_kwp: 6, yield_kwh_per_kwp: 1200, battery_kwh: 10,
    ev_kwh: 2000, ev_charging: "evening", ev_power_kw: 3.7,
    import_price: 0.30, export_price: 0.10,
  };

  // Disabled (0 kW): zero exceedances, still reports exact max peaks, zero dispatch change
  const unlimited = simulate({ ...homeEv, grid_power_limit_kw: 0 });
  assert.equal(unlimited.gridLimit.limitKw, 0);
  assert.equal(unlimited.gridLimit.pvExceedSteps, 0);
  assert.equal(unlimited.gridLimit.pvExceedHours, 0);
  assert.equal(unlimited.gridLimit.batExceedSteps, 0);
  assert.equal(unlimited.gridLimit.batExceedHours, 0);
  assert.ok(unlimited.gridLimit.pvMaxPeakKw > 4, `EV spikes PV-only max peak >4 kW (got ${unlimited.gridLimit.pvMaxPeakKw.toFixed(2)})`);
  assert.ok(unlimited.gridLimit.batMaxPeakKw > 0);

  // Italian 3 kW contracted meter limit: battery automatically shaves peaks above 3 kW
  const lim3 = simulate({ ...homeEv, grid_power_limit_kw: 3 });
  assert.equal(lim3.gridLimit.limitKw, 3);
  assert.ok(lim3.gridLimit.pvExceedSteps > 100, `PV-only exceeds 3 kW limit often (got ${lim3.gridLimit.pvExceedSteps} steps)`);
  near(lim3.gridLimit.pvExceedHours, lim3.gridLimit.pvExceedSteps * 0.25, 1e-9, "pvExceedHours = steps * 0.25");
  near(lim3.gridLimit.batExceedHours, lim3.gridLimit.batExceedSteps * 0.25, 1e-9, "batExceedHours = steps * 0.25");
  assert.ok(lim3.gridLimit.batExceedSteps < lim3.gridLimit.pvExceedSteps * 0.2, `10 kWh battery cuts >80% of 3 kW exceedances (${lim3.gridLimit.batExceedSteps} vs ${lim3.gridLimit.pvExceedSteps})`);
  assert.ok(lim3.gridLimit.batMaxPeakKw < lim3.gridLimit.pvMaxPeakKw, "battery lowers max 15-min peak");

  // Dynamic night grid-charging respects 3 kW contracted meter limit (no 5 kW night spikes)
  const spot = new Float64Array(8760);
  for (let h = 0; h < 8760; h++) spot[h] = (h % 24 >= 1 && h % 24 <= 5) ? 0.04 : (h % 24 >= 17 && h % 24 <= 21) ? 0.34 : 0.14;
  const dynNoLim = simulate({ consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 10, tariff: "dynamic", spot_prices: spot, import_price: 0.30, export_price: 0.08 });
  const dynLim3 = simulate({ consumption_kwh: 3500, pv_kwp: 0, battery_kwh: 10, tariff: "dynamic", spot_prices: spot, import_price: 0.30, export_price: 0.08, grid_power_limit_kw: 3 });
  assert.ok(dynNoLim.gridLimit.batMaxPeakKw > 5, "uncapped 10 kWh dynamic night charging exceeds 5 kW");
  assert.equal(dynLim3.gridLimit.batExceedSteps, 0, "3 kW grid limit keeps dynamic night charging completely within 3 kW");
  assert.ok(dynLim3.gridLimit.batMaxPeakKw <= 3.001, `capped dynamic peak <= 3 kW (got ${dynLim3.gridLimit.batMaxPeakKw.toFixed(3)})`);

  // Respects tighter of autoPeakCap (capacity tariff) and grid_power_limit_kw
  const capCfg = { ...homeEv, capacity_tariff_per_kw_year: 50, capacity_min_kw: 4.0 };
  const capOnly = simulate({ ...capCfg, grid_power_limit_kw: 0 });
  const bothLoose = simulate({ ...capCfg, grid_power_limit_kw: 10 });
  const bothTight = simulate({ ...capCfg, grid_power_limit_kw: 3 });
  near(bothLoose.battery.avgMonthlyPeakKw, capOnly.battery.avgMonthlyPeakKw, 1e-9, "looser grid_power_limit_kw preserves tighter autoPeakCap");
  assert.ok(bothTight.battery.avgMonthlyPeakKw < capOnly.battery.avgMonthlyPeakKw - 0.3, "tighter grid_power_limit_kw overrides looser autoPeakCap");
  const capOnlyOver3 = capOnly.series.pvBat.importSeries.filter((x) => x * 4 > 3 + 1e-6).length;
  assert.ok(bothTight.gridLimit.batExceedSteps < capOnlyOver3 * 0.2, "tighter 3 kW limit cuts >80% of >3 kW steps vs capacity-tariff-only");

  // Clamping (0..100) and V2H peak shaving under grid_power_limit_kw
  const clamped = simulate({ ...homeEv, grid_power_limit_kw: 150 });
  assert.equal(clamped.gridLimit.limitKw, 100, "grid_power_limit_kw clamps at 100 kW");
  const v2hLim = simulate({ ...homeEv, battery_kwh: 0, v2h_enabled: true, v2h_kwh: 20, v2h_schedule: "home", grid_power_limit_kw: 3 });
  assert.ok(v2hLim.gridLimit.batExceedSteps < v2hLim.gridLimit.pvExceedSteps, "V2H shaves peaks under grid_power_limit_kw");
});

test("spot_mode 'direct' and standing_charge_year calculate exact retail dynamic prices without altering PV/battery savings", () => {
  assert.equal(DEFAULTS.spot_mode, "shifted");
  assert.equal(DEFAULTS.spot_vat_pct, 0);
  assert.equal(DEFAULTS.standing_charge_year, 0);

  const spot = new Float64Array(DAYS * 24);
  for (let h = 0; h < DAYS * 24; h++) {
    const hr = h % 24;
    spot[h] = hr >= 11 && hr <= 14 ? -0.02 : hr >= 17 && hr <= 21 ? 0.22 : 0.08;
  }

  // Exact per-step formula: imp = spot * (1 + vat) + energy_tax + import_markup, exp = spot * (1 + expVat) - export_markup - fee
  const p = stepPrices({
    tariff: "dynamic",
    spot_prices: spot,
    spot_mode: "direct",
    spot_vat_pct: 21,
    spot_export_vat_pct: 0,
    energy_tax: 0.11085,
    import_markup: 0.0182,
    export_markup: -0.0182, // supplier adds markup back on export
    feed_in_fee: 0,
  });
  near(p.imp[12 * 4], -0.02 * 1.21 + 0.11085 + 0.0182, 1e-9, "midday negative spot incl VAT + tax + markup");
  near(p.imp[19 * 4], 0.22 * 1.21 + 0.11085 + 0.0182, 1e-9, "evening peak spot incl VAT + tax + markup");
  near(p.exp[12 * 4], -0.02 + 0.0182, 1e-9, "midday export excl VAT + supplier bonus");
  near(p.exp[19 * 4], 0.22 + 0.0182, 1e-9, "evening export excl VAT + supplier bonus");

  // Standing charge adds equally to base/pv/v2h/battery cost so PV & battery savings stay identical
  const noSc = simulate({
    consumption_kwh: 4000, pv_kwp: 4, battery_kwh: 5,
    tariff: "dynamic", spot_prices: spot, spot_mode: "direct",
    spot_vat_pct: 21, energy_tax: 0.11085, import_markup: 0.02, standing_charge_year: 0,
  });
  const withSc = simulate({
    consumption_kwh: 4000, pv_kwp: 4, battery_kwh: 5,
    tariff: "dynamic", spot_prices: spot, spot_mode: "direct",
    spot_vat_pct: 21, energy_tax: 0.11085, import_markup: 0.02, standing_charge_year: 84,
  });
  near(withSc.base.cost - noSc.base.cost, 84, 1e-9, "standing charge added to base.cost");
  near(withSc.pv.cost - noSc.pv.cost, 84, 1e-9, "standing charge added to pv.cost");
  near(withSc.battery.cost - noSc.battery.cost, 84, 1e-9, "standing charge added to battery.cost");
  near(withSc.pv.saving, noSc.pv.saving, 1e-9, "standing charge does not distort PV saving");
  near(withSc.battery.saving, noSc.battery.saving, 1e-9, "standing charge does not distort battery saving");
});

test("compareTariffs ranks flat, TOU and dynamic contracts fairly across low/high use and battery double-tax", () => {
  assert.deepEqual(compareTariffs({}, []), []);

  const spot = new Float64Array(DAYS * 24);
  for (let h = 0; h < DAYS * 24; h++) {
    const hr = h % 24;
    spot[h] = hr >= 1 && hr <= 5 ? 0.03 : hr >= 11 && hr <= 15 ? 0.01 : hr >= 17 && hr <= 21 ? 0.28 : 0.09;
  }

  // 1. Standing charge vs per-kWh markup crossover between low-use and high-use homes
  const contracts = [
    {
      id: "fixed", label: "1-yr Fixed", baseline: true,
      tariff: "flat", import_price: 0.31, export_price: 0.12, feed_in_fee: 0.09, standing_charge_year: 95,
    },
    {
      id: "low_fixed", label: "Low Standing / Higher Markup",
      tariff: "dynamic", spot_prices: spot, spot_mode: "direct", spot_vat_pct: 21,
      energy_tax: 0.11085, import_markup: 0.028, export_markup: 0, standing_charge_year: 60,
    },
    {
      id: "low_markup", label: "High Standing / Lower Markup",
      tariff: "dynamic", spot_prices: spot, spot_mode: "direct", spot_vat_pct: 21,
      energy_tax: 0.11085, import_markup: 0.014, export_markup: 0, standing_charge_year: 108,
    },
  ];
  const lowUse = compareTariffs({ consumption_kwh: 1400, pv_kwp: 0, battery_kwh: 0 }, contracts);
  assert.equal(lowUse.length, 3);
  assert.equal(lowUse[0].rank, 1);
  assert.equal(lowUse[0].id, "low_fixed", "at 1,400 kWh low standing charge wins");
  assert.equal(lowUse[0].savingVsCheapest, 0);
  const fixedLow = lowUse.find((r) => r.id === "fixed");
  near(fixedLow.savingVsBaseline, 0, 1e-9, "baseline has 0 saving vs itself");
  near(lowUse[0].savingVsBaseline, fixedLow.annualCost - lowUse[0].annualCost, 1e-9, "savingVsBaseline exact");
  near(lowUse[0].annualCost, lowUse[0].energyCost + lowUse[0].standingCharge + lowUse[0].capacityCost, 1e-9, "cost breakdown sums exactly");
  assert.ok(lowUse[0].avgImportPrice > 0.20 && lowUse[0].avgImportPrice < 0.36, `weighted avgImportPrice realistic (got ${lowUse[0].avgImportPrice.toFixed(4)})`);

  const highUse = compareTariffs({ consumption_kwh: 6000, pv_kwp: 0, battery_kwh: 0, ev_kwh: 2500, ev_charging: "smart" }, contracts);
  assert.equal(highUse[0].id, "low_markup", "at 8,500 kWh lower per-kWh markup beats lower standing charge");
  assert.ok(highUse[0].avgImportPrice < lowUse[0].avgImportPrice - 0.03, "smart EV charging materially lowers weighted average import price");
  assert.ok(highUse[0].savingVsBaseline > 350, `smart EV + dynamic beats fixed by >€350/yr (got €${highUse[0].savingVsBaseline.toFixed(0)})`);

  // 2. Battery grid-to-grid arbitrage with vs without double energy tax refund
  const batContracts = [
    {
      id: "no_refund", label: "Dynamic (no double-tax refund)", baseline: true,
      tariff: "dynamic", spot_prices: spot, spot_mode: "direct", spot_vat_pct: 21,
      energy_tax: 0.11085, import_markup: 0.018, export_markup: 0, standing_charge_year: 84,
      battery_grid_export: true, tax_refund_on_export: false,
    },
    {
      id: "with_refund", label: "Dynamic (double-tax refund)",
      tariff: "dynamic", spot_prices: spot, spot_mode: "direct", spot_vat_pct: 21,
      energy_tax: 0.11085, import_markup: 0.018, export_markup: 0, standing_charge_year: 84,
      battery_grid_export: true, tax_refund_on_export: true, meta: { doubleTaxRefund: true },
    },
  ];
  const batComp = compareTariffs({ consumption_kwh: 3500, pv_kwp: 4, battery_kwh: 10 }, batContracts);
  assert.equal(batComp[0].id, "with_refund", "double-tax refund tariff ranks #1 for grid-exporting battery");
  assert.ok(batComp[0].taxRefunded > 50, `significant double-tax refund captured (€${batComp[0].taxRefunded.toFixed(0)})`);
  assert.ok(batComp[0].savingVsBaseline > 20, `refund reduces annual bill vs no-refund (€${batComp[0].savingVsBaseline.toFixed(0)})`);
  assert.deepEqual(batComp[0].meta, { doubleTaxRefund: true }, "caller metadata preserved cleanly");
});

test("batteryClimate models Arrhenius hot-garage aging AND northern freezing self-heating/stress", () => {
  assert.equal(DEFAULTS.battery_location, "indoor");

  // 1. Indoor default is 100% neutral (0 climate penalty, 0 heater kWh)
  const indoor = batteryClimate({ battery_location: "indoor", battery_kwh: 10 });
  assert.equal(indoor.climateWearPenaltyPct, 0);
  assert.equal(indoor.heaterKwhYear, 0);
  near(indoor.effectiveDegradationPct, 2.0, 1e-9, "indoor preserves exact 2% base degradation");

  // 2. Hot southern Spain / Seville local_temp (~12 °C winter, ~37 °C peak summer)
  const hotTemp = new Float64Array(DAYS);
  for (let d = 0; d < DAYS; d++) hotTemp[d] = 24 - 12 * Math.cos((2 * Math.PI * (d - 18)) / DAYS);
  const hotGarage = batteryClimate({ battery_location: "garage", battery_kwh: 10, local_temp: hotTemp });
  const hotOutdoor = batteryClimate({ battery_location: "outdoor", battery_kwh: 10, local_temp: hotTemp });
  assert.ok(hotGarage.effectiveDegradationPct > 2.3, `hot garage raises degradation >2.3% (got ${hotGarage.effectiveDegradationPct.toFixed(2)}%)`);
  assert.ok(hotOutdoor.effectiveDegradationPct > hotGarage.effectiveDegradationPct, "hot outdoor ages faster than buffered hot garage");
  assert.equal(hotOutdoor.heaterKwhYear, 0, "hot climate uses zero freeze heater");

  // 3. Cold Northern Europe / Sweden local_temp (~-10 °C winter, ~17 °C summer)
  const coldTemp = new Float64Array(DAYS);
  for (let d = 0; d < DAYS; d++) coldTemp[d] = 3.5 - 13.5 * Math.cos((2 * Math.PI * (d - 18)) / DAYS);
  const coldGarage = batteryClimate({ battery_location: "garage", battery_kwh: 10, local_temp: coldTemp });
  const coldOutdoor = batteryClimate({ battery_location: "outdoor", battery_kwh: 10, local_temp: coldTemp });
  assert.ok(coldOutdoor.freezingDays > 100, `northern outdoor has >100 freezing days (got ${coldOutdoor.freezingDays})`);
  assert.ok(coldOutdoor.heaterKwhYear > 150, `northern 10 kWh outdoor pack consumes >150 kWh/yr freeze heating (got ${coldOutdoor.heaterKwhYear.toFixed(0)} kWh)`);
  assert.ok(coldOutdoor.effectiveDegradationPct > 2.5, `freezing cycles add cold-stress degradation (got ${coldOutdoor.effectiveDegradationPct.toFixed(2)}%)`);
  assert.ok(coldGarage.heaterKwhYear < coldOutdoor.heaterKwhYear * 0.5, "buffered garage uses much less freeze heating than outdoor");

  // 4. Climate flows into simulate(), projectLifetime() and batteryVerdict()
  const baseCfg = { consumption_kwh: 4500, pv_kwp: 5, pv_existing: true, battery_kwh: 10, battery_cost_per_kwh: 450, import_price: 0.30, export_price: 0.08, local_temp: coldTemp };
  const simIn = simulate({ ...baseCfg, battery_location: "indoor" });
  const simOut = simulate({ ...baseCfg, battery_location: "outdoor" });
  assert.ok(simOut.climate.heaterCostYear > 40, "winter self-heating costs money on outdoor pack");
  assert.ok(simOut.battery.saving < simIn.battery.saving - 40, "outdoor winter heating reduces net annual battery saving");
  const lpIn = projectLifetime({ ...baseCfg, battery_location: "indoor" });
  const lpOut = projectLifetime({ ...baseCfg, battery_location: "outdoor" });
  assert.ok(lpOut.battery.netValue < lpIn.battery.netValue - 500, "outdoor cold stress + heating lowers 15-yr NPV materially");
});

test("72-hour continuous blackout survival, 100% pure backup reserve, and UK IOG preset", () => {
  // UK Intelligent Octopus Go: 23:30-05:30 @ 7p / 27p day / 15p export
  const iog = stepPrices({ tariff: "tou", tou_schedule: "uk_octopus_iog" });
  near(iog.imp[23 * 4 + 1], 0.27, 1e-9, "IOG 23:15 still day rate");
  near(iog.imp[23 * 4 + 2], 0.07, 1e-9, "IOG 23:30 drops to 7p");
  near(iog.imp[5 * 4 + 1], 0.07, 1e-9, "IOG 05:15 still 7p");
  near(iog.imp[5 * 4 + 2], 0.27, 1e-9, "IOG 05:30 back to 27p");
  near(iog.exp[12 * 4], 0.15, 1e-9, "IOG 15p Outgoing export");

  // 72h blackout stress test: 0 kWh battery -> 0 h survived (anti-islanding), 10 kWh + 5 kWp survives 72h summer, shorter in winter
  const noBat = simulate({ consumption_kwh: 4000, pv_kwp: 5, battery_kwh: 0, essential_load_kw: 0.4, blackout_hours: 72 });
  assert.equal(noBat.backup.summerSurvivedHours, 0, "no battery -> anti-islanding shuts PV off");
  assert.equal(noBat.backup.summerSurvives, false);
  assert.equal(noBat.backup.netMonthlyCostForSecurity, 0);

  const withBat = simulate({
    consumption_kwh: 4000, pv_kwp: 5, pv_existing: true, battery_kwh: 10, battery_cost_per_kwh: 500,
    backup_reserve_pct: 100, essential_load_kw: 0.4, blackout_hours: 72,
  });
  assert.equal(withBat.backup.reservePct, 100, "pure backup storage supports 100% reserve");
  assert.equal(withBat.backup.summerSurvives, true, "10 kWh + 5 kWp survives full 72h summer blackout on 400 W essential load");
  near(withBat.backup.summerSurvivedHours, 72, 1e-6);
  assert.ok(withBat.backup.winterSurvivedHours > 20, `10 kWh survives >20h in winter blackout (got ${withBat.backup.winterSurvivedHours.toFixed(1)}h)`);
  assert.ok(withBat.backup.winterSurvivedHours < 72, "winter blackout survival is realistically shorter than summer");
  near(withBat.backup.winterReserveSurvivedHours, withBat.backup.winterSurvivedHours, 1e-6, "at 100% reserve, reserve survival equals full-battery survival");
  assert.ok(withBat.backup.netMonthlyCostForSecurity > 0 && withBat.backup.netMonthlyCostForSecurity < 35, `honest net monthly security cost (€${withBat.backup.netMonthlyCostForSecurity.toFixed(2)}/mo)`);
});

test("battery_min_soc_pct (0..20%), battery_standby_w (0..250 W) and native 35,040 quarter-hourly spot prices", () => {
  // 1. Configurable min SoC (0% for net usable capacity vs 10% default vs 20% conservative)
  const baseCfg = { consumption_kwh: 6000, pv_kwp: 6, pv_existing: true, battery_kwh: 20, battery_max_kw: 10, import_price: 0.30, export_price: 0.08 };
  const r0 = simulate({ ...baseCfg, battery_min_soc_pct: 0 });
  const r10 = simulate({ ...baseCfg, battery_min_soc_pct: 10 });
  const r20 = simulate({ ...baseCfg, battery_min_soc_pct: 20 });
  assert.equal(r0.battery.minSocPct, 0);
  assert.equal(r10.battery.minSocPct, 10);
  assert.equal(r20.battery.minSocPct, 20);
  assert.ok(r0.battery.saving > r10.battery.saving, `0% min SoC saves more than 10% (${r0.battery.saving.toFixed(1)} vs ${r10.battery.saving.toFixed(1)})`);
  assert.ok(r10.battery.saving > r20.battery.saving, `10% min SoC saves more than 20% (${r10.battery.saving.toFixed(1)} vs ${r20.battery.saving.toFixed(1)})`);
  assert.ok(Math.min(...r20.series.pvBat.socSeries) >= 0.2 - 1e-5, "20% min SoC floor respected across all steps");

  // 2. Continuous inverter standby draw (50 W = 438 kWh/yr)
  const rStby0 = simulate(baseCfg);
  const rStby50 = simulate({ ...baseCfg, battery_standby_w: 50 });
  const rStby80 = simulate({ ...baseCfg, battery_standby_w: 80 });
  assert.equal(rStby0.battery.standbyKwh, 0);
  near(rStby50.battery.standbyKwh, 438, 1e-6, "50 W × 8760 h = 438 kWh/yr");
  const stbyLoss50 = rStby0.battery.saving - rStby50.battery.saving;
  assert.ok(stbyLoss50 > 55 && stbyLoss50 < 140, `50 W standby costs ~€65-€130/yr (got €${stbyLoss50.toFixed(1)})`);
  assert.ok(rStby80.battery.saving < rStby50.battery.saving, "80 W standby reduces saving more than 50 W");
  // Energy balance still holds cleanly with standby draw
  const pb = rStby50.series.pvBat;
  const storageLoss = pb.charged - pb.discharged - (pb.socSeries[pb.socSeries.length - 1] * 20 - 2);
  near(pb.produced + pb.imported - pb.consumed - pb.exported - pb.curtailed, storageLoss, 0.5, "energy balance with standby");

  // 3. Native 35,040 quarter-hourly spot_prices (distinct intra-hour 15-min steps)
  const qSpot = new Float64Array(DAYS * STEPS_PER_DAY);
  for (let i = 0; i < qSpot.length; i++) {
    const q = i % 4;
    qSpot[i] = 0.05 + q * 0.04; // 0.05, 0.09, 0.13, 0.17 within every hour
  }
  const spDirect = stepPrices({ tariff: "dynamic", spot_mode: "direct", spot_prices: qSpot, energy_tax: 0.10 });
  near(spDirect.imp[0], 0.15, 1e-9, "quarter 0 direct price");
  near(spDirect.imp[1], 0.19, 1e-9, "quarter 1 direct price");
  near(spDirect.imp[2], 0.23, 1e-9, "quarter 2 direct price");
  near(spDirect.imp[3], 0.27, 1e-9, "quarter 3 direct price");
  const spShift = stepPrices({ tariff: "dynamic", spot_mode: "shifted", spot_prices: qSpot, import_price: 0.30, export_price: 0.10 });
  near(spShift.imp[3] - spShift.imp[0], 0.12, 1e-9, "shifted mode preserves exact quarter-hour intra-hour spread");
});

test("dispatch_mode 'optimal' (rolling 14:00 day-ahead DP with 7-day load forecast) beats heuristic on large dynamic battery", () => {
  // Realistic two-peak dynamic prices (cheap night + negative/cheap midday solar dip + morning & evening peaks)
  const qSpot = new Float64Array(DAYS * STEPS_PER_DAY);
  for (let d = 0; d < DAYS; d++) {
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const hr = s / 4;
      const seasonal = 1 + 0.25 * Math.cos((2 * Math.PI * (d - 15)) / DAYS);
      let p = 0.08;
      if (hr >= 1 && hr < 5) p = 0.02;
      else if (hr >= 7 && hr < 10) p = 0.22; // morning peak (cycle 1)
      else if (hr >= 11.5 && hr < 15.5) p = -0.02; // midday solar dip (cycle 2 recharge!)
      else if (hr >= 17.5 && hr < 21.5) p = 0.30; // evening peak (cycle 2 discharge!)
      // Add intra-hour quarter volatility
      if (s % 4 === 0 && hr >= 17 && hr < 21) p += 0.06;
      qSpot[d * STEPS_PER_DAY + s] = p * seasonal;
    }
  }
  const cfg = {
    consumption_kwh: 6500, pv_kwp: 6, pv_existing: true, battery_kwh: 20, battery_max_kw: 10,
    battery_min_soc_pct: 0, tariff: "dynamic", spot_mode: "direct", spot_prices: qSpot,
    spot_vat_pct: 21, energy_tax: 0.134, battery_grid_export: true, tax_refund_on_export: true,
    curtail_negative: true,
  };
  const rHeur = simulate({ ...cfg, dispatch_mode: "heuristic" });
  const t0 = performance.now();
  const rOpt = simulate({ ...cfg, dispatch_mode: "optimal" });
  const dtMs = performance.now() - t0;

  assert.equal(rHeur.battery.dispatchMode, "heuristic");
  assert.equal(rOpt.battery.dispatchMode, "optimal");
  assert.ok(rOpt.battery.saving > rHeur.battery.saving * 1.15, `optimal DP beats heuristic by >15% on 20 kWh / 10 kW dynamic battery (€${rOpt.battery.saving.toFixed(0)} vs €${rHeur.battery.saving.toFixed(0)}, +${(((rOpt.battery.saving / rHeur.battery.saving) - 1) * 100).toFixed(1)}%)`);
  assert.ok(dtMs < 1500, `optimal DP completes full 35,040-step year fast (got ${dtMs.toFixed(1)} ms)`);
  // Strict energy balance on optimal dispatch too
  const pb = rOpt.series.pvBat;
  assert.ok(Math.min(...pb.socSeries) >= -1e-5 && Math.max(...pb.socSeries) <= 1 + 1e-5, "SoC stays strictly within [0, 1]");
});

test("dispatch_mode 'optimal' with tax_refund_on_export is strictly monotonic across PV sizes (2-pass solar/grid pool separation)", () => {
  const nlPrices = JSON.parse(readFileSync(new URL("../data/prices/NL.json", import.meta.url), "utf8")).hourly;
  for (const pv of [0, 4, 8, 12, 16]) {
    const base = {
      spot_prices: nlPrices,
      pv_kwp: pv,
      battery_kwh: 20,
      battery_max_kw: 10,
      battery_min_soc_pct: 0,
      tariff: "dynamic",
      spot_mode: "direct",
      spot_vat_pct: 21,
      spot_export_vat_pct: 0,
      energy_tax: 0.111,
      net_metering: "none",
      battery_grid_export: true,
      dispatch_mode: "optimal",
    };
    const rFalse = simulate({ ...base, tax_refund_on_export: false });
    const rTrue = simulate({ ...base, tax_refund_on_export: true });
    assert.ok(
      rTrue.battery.cost <= rFalse.battery.cost + 1e-6,
      `pv=${pv} kWp: tax_refund_on_export must never raise annual cost (€${rTrue.battery.cost.toFixed(1)} vs €${rFalse.battery.cost.toFixed(1)})`
    );
    assert.ok(
      rTrue.battery.saving >= rFalse.battery.saving - 1e-6,
      `pv=${pv} kWp: tax_refund_on_export must never lower battery saving (€${rTrue.battery.saving.toFixed(1)} vs €${rFalse.battery.saving.toFixed(1)})`
    );
    if (pv === 8) {
      // Must also beat naive taxRefund=0 planning (where refund is only credited post-hoc)
      const naiveCost = rFalse.battery.cost - rFalse.battery.gridToGridExport * 0.111;
      assert.ok(
        rTrue.battery.cost < naiveCost - 20,
        `pv=8 kWp: 2-pass DP (€${rTrue.battery.cost.toFixed(1)}) should beat naive planner-0 (€${naiveCost.toFixed(1)}) by >€20/yr`
      );
      assert.ok(rTrue.battery.taxRefunded > 100, `pv=8 kWp: captures meaningful tax refund (€${rTrue.battery.taxRefunded.toFixed(1)})`);
      assert.ok(rTrue.battery.cycles > rFalse.battery.cycles, `pv=8 kWp: does not strand solar or collapse cycles (${rTrue.battery.cycles.toFixed(0)} vs ${rFalse.battery.cycles.toFixed(0)})`);
    }
  }
});

test("dispatch_mode 'optimal' load and solar forecasts are strictly causal (zero future-day leakage)", () => {
  const nlPrices = JSON.parse(readFileSync(new URL("../data/prices/NL.json", import.meta.url), "utf8")).hourly;
  const priceInput = {
    tariff: "dynamic",
    spot_prices: nlPrices,
    spot_mode: "direct",
    spot_vat_pct: 21,
    spot_export_vat_pct: 0,
    energy_tax: 0.111,
  };
  const prices = stepPrices(priceInput);
  const { load, sun } = buildYear({ consumption_kwh: 4500, pv_kwp: 8, yield_kwh_per_kwp: 1000 });

  // Perturb Day 100 solar (0 vs 10x) AND Day 100 load (0.1x vs 5x); Days 0..99 must remain bit-for-bit identical
  const sunZero = Float64Array.from(sun);
  const sunHuge = Float64Array.from(sun);
  const loadLow = Float64Array.from(load);
  const loadHigh = Float64Array.from(load);
  const day100 = 100 * STEPS_PER_DAY;
  for (let s = 0; s < STEPS_PER_DAY; s++) {
    sunZero[day100 + s] = 0;
    sunHuge[day100 + s] = sun[day100 + s] * 10 + 1.5;
    loadLow[day100 + s] = load[day100 + s] * 0.1;
    loadHigh[day100 + s] = load[day100 + s] * 5 + 0.5;
  }

  for (const taxRefundOnExport of [false, true]) {
    const opts = {
      dispatchMode: "optimal",
      minSocPct: 0,
      batteryMaxKw: 10,
      gridExport: true,
      energyTax: 0.111,
      taxRefundOnExport,
    };
    const rA = dispatch(loadLow, sunZero, 20, prices, opts);
    const rB = dispatch(loadHigh, sunHuge, 20, prices, opts);
    for (let i = 0; i < day100; i++) {
      assert.equal(rA.socSeries[i], rB.socSeries[i], `taxRefund=${taxRefundOnExport} step ${i} SoC leaked future day 100`);
      assert.equal(rA.importSeries[i], rB.importSeries[i], `taxRefund=${taxRefundOnExport} step ${i} import leaked future day 100`);
      assert.equal(rA.exportSeries[i], rB.exportSeries[i], `taxRefund=${taxRefundOnExport} step ${i} export leaked future day 100`);
    }
  }
});

test("stepPrices aligns standard-time spot_prices to local DST wall-clock hours when dst=true and respects spot_prices_dst", () => {
  assert.equal(DEFAULTS.spot_prices_dst, false);
  // Build standard-time hourly array where each hour's price equals its standard hour-of-day (0..23)
  const spot = new Float64Array(DAYS * 24);
  for (let d = 0; d < DAYS; d++) {
    for (let h = 0; h < 24; h++) spot[d * 24 + h] = h * 0.01;
  }
  const winterDay = 15; // Jan 16 (not DST in north, DST in south)
  const summerDay = 172; // Jun 22 (DST in north, not DST in south)

  // 1. Default (dst=true, spot_prices_dst=false, north): winter unchanged, summer shifted +1h so 13:00 std lands at 14:00 local CEST
  const pNorth = stepPrices({ tariff: "dynamic", spot_mode: "direct", spot_prices: spot });
  near(pNorth.imp[winterDay * STEPS_PER_DAY + 14 * 4], 0.14, 1e-9, "winter 14:00 uses std 14:00");
  near(pNorth.imp[summerDay * STEPS_PER_DAY + 14 * 4], 0.13, 1e-9, "summer 14:00 CEST uses std 13:00 CET");
  near(pNorth.imp[summerDay * STEPS_PER_DAY + 0], 0.23, 1e-9, "summer 00:00 CEST uses previous day 23:00 CET");

  // 2. dst=false disables shift
  const pNoDst = stepPrices({ tariff: "dynamic", spot_mode: "direct", spot_prices: spot, dst: false });
  near(pNoDst.imp[summerDay * STEPS_PER_DAY + 14 * 4], 0.14, 1e-9, "dst=false keeps summer unshifted");

  // 3. spot_prices_dst=true keeps already-local prices untouched even when dst=true
  const pAlreadyDst = stepPrices({ tariff: "dynamic", spot_mode: "direct", spot_prices: spot, dst: true, spot_prices_dst: true });
  near(pAlreadyDst.imp[summerDay * STEPS_PER_DAY + 14 * 4], 0.14, 1e-9, "spot_prices_dst=true avoids double shift");

  // 4. Southern hemisphere flips DST season (Jan is summer DST, Jun is winter)
  const pSouth = stepPrices({ tariff: "dynamic", spot_mode: "direct", spot_prices: spot, hemisphere: "south" });
  near(pSouth.imp[winterDay * STEPS_PER_DAY + 14 * 4], 0.13, 1e-9, "south Jan 14:00 AEDT uses std 13:00 AEST");
  near(pSouth.imp[summerDay * STEPS_PER_DAY + 14 * 4], 0.14, 1e-9, "south Jun 14:00 AEST unchanged");

  // 5. Shifted mode preserves exact annual mean import_price & export_price
  const pShifted = stepPrices({ tariff: "dynamic", spot_mode: "shifted", spot_prices: spot, import_price: 0.30, export_price: 0.08 });
  const meanImp = pShifted.imp.reduce((a, b) => a + b, 0) / pShifted.imp.length;
  const meanExp = pShifted.exp.reduce((a, b) => a + b, 0) / pShifted.exp.length;
  near(meanImp, 0.30, 1e-9, "shifted mode preserves exact annual mean import_price");
  near(meanExp, 0.08, 1e-9, "shifted mode preserves exact annual mean export_price");
});

test("battery_round_trip_pct (60..98%) controls AC-AC efficiency monotonically across flat, heuristic and optimal dispatch", () => {
  assert.equal(DEFAULTS.battery_round_trip_pct, 90);
  const nlPrices = JSON.parse(readFileSync(new URL("../data/prices/NL.json", import.meta.url), "utf8")).hourly;

  // Flat tariff: higher round-trip efficiency strictly raises battery saving
  const flatBase = { consumption_kwh: 4500, pv_kwp: 6, pv_existing: true, battery_kwh: 10, import_price: 0.30, export_price: 0.05 };
  const f75 = simulate({ ...flatBase, battery_round_trip_pct: 75 });
  const f85 = simulate({ ...flatBase, battery_round_trip_pct: 85 });
  const f90 = simulate({ ...flatBase, battery_round_trip_pct: 90 });
  const f95 = simulate({ ...flatBase, battery_round_trip_pct: 95 });
  assert.equal(f85.battery.roundTripPct, 85);
  assert.equal(simulate({ ...flatBase, battery_round_trip_pct: 40 }).battery.roundTripPct, 60, "clamps lower bound to 60%");
  assert.equal(simulate({ ...flatBase, battery_round_trip_pct: 105 }).battery.roundTripPct, 98, "clamps upper bound to 98%");
  assert.ok(f75.battery.saving < f85.battery.saving && f85.battery.saving < f90.battery.saving && f90.battery.saving < f95.battery.saving,
    `flat saving rises strictly with RTE: 75% €${f75.battery.saving.toFixed(1)} < 85% €${f85.battery.saving.toFixed(1)} < 90% €${f90.battery.saving.toFixed(1)} < 95% €${f95.battery.saving.toFixed(1)}`);

  // Dynamic optimal DP: 81% (measured real-world AC-AC hardware) saves materially less than 90%, and tax-refund stays strictly monotonic
  const dynBase = {
    spot_prices: nlPrices, pv_kwp: 8, battery_kwh: 20, battery_max_kw: 10, battery_min_soc_pct: 0,
    tariff: "dynamic", spot_mode: "direct", spot_vat_pct: 21, spot_export_vat_pct: 0,
    energy_tax: 0.111, battery_grid_export: true, dispatch_mode: "optimal",
  };
  const d81F = simulate({ ...dynBase, battery_round_trip_pct: 81, tax_refund_on_export: false });
  const d81T = simulate({ ...dynBase, battery_round_trip_pct: 81, tax_refund_on_export: true });
  const d90T = simulate({ ...dynBase, battery_round_trip_pct: 90, tax_refund_on_export: true });
  assert.ok(d81T.battery.saving < d90T.battery.saving - 80, `81% RTE saves materially less than 90% under dynamic DP (€${d81T.battery.saving.toFixed(0)} vs €${d90T.battery.saving.toFixed(0)})`);
  assert.ok(d81T.battery.cost <= d81F.battery.cost + 1e-6, `tax_refund stays strictly monotonic at 81% RTE (€${d81T.battery.cost.toFixed(1)} vs €${d81F.battery.cost.toFixed(1)})`);
});
