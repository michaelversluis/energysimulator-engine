// Energy Simulator engine — pure calculation, no DOM, no network.
// Runs a full year in 15-minute steps: consumption profile, solar
// production, battery dispatch (self-consumption first), and a simple
// tariff model with user-entered prices. Country-agnostic by design:
// the visitor's own import/export prices are the source of truth, no
// tax rules are baked in.
//
// Same module runs in the browser (examples/index.html) and in node tests.

export const STEPS_PER_DAY = 96;
export const DAYS = 365;
const STEP_H = 0.25;

export const PROFILES = {
  home: { label: "Home, out during the day", eveningPeak: 1.0 },
  home_wfh: { label: "Home, someone home all day", eveningPeak: 0.55 },
  business: { label: "Small business, daytime use", eveningPeak: 0 },
};

export const DEFAULTS = {
  consumption_kwh: 3500,
  profile: "home",
  pv_kwp: 4,
  yield_kwh_per_kwp: 1000,
  battery_kwh: 0,
  import_price: 0.3,
  export_price: 0.08,
  net_metering: "none", // 'none' | 'annual' (flat tariff only)
  tariff: "flat", // 'flat' | 'daynight' | 'dynamic'
  night_price: 0.22, // daynight: import price during night hours (import_price = day price)
  night_from: 23, // daynight: first night hour
  night_to: 7, // daynight: first day hour
  spot_prices: null, // dynamic: 8760 hourly day-ahead prices (per kWh) for the chosen country
  pv_cost_per_kwp: 1100,
  battery_cost_per_kwh: 600,
  currency: "€",
  hemisphere: "north", // 'north' | 'south' (shifts seasons by half a year for AU/NZ/ZA)
  heat_pump_kwh: 0, // annual heat-pump electricity (winter-heavy heating + small summer hot-water base)
  ev_kwh: 0, // annual EV home charging electricity
  ev_charging: "evening", // 'evening' | 'night' | 'daytime'
  boiler_kwh: 0, // annual electric / heat-pump water boiler electricity
  boiler_mode: "standard", // 'standard' | 'solar' | 'night'
  ac_kwh: 0, // annual air-conditioning / cooling electricity (summer afternoon peak)
  other_kwh: 0, // any other extra load (pool pump, spa, induction, home server, ...)
  other_pattern: "constant", // 'constant' | 'daytime' | 'evening' | 'summer' | 'winter'
};

export const APPLIANCE_PRESETS = {
  heat_pump_kwh: 3500,
  ev_kwh: 2500,
  boiler_kwh: 1500,
  ac_kwh: 500,
  other_kwh: 500,
};

export const BATTERY = {
  minSocPct: 10,
  powerFactorC: 0.5, // kW = 0.5 × kWh
  roundTrip: 0.9,
};

// Grid charging only when the day's price spread pays for the round-trip loss with this
// margin left (per kWh); otherwise the battery would cycle for a few cents.
export const GRID_CHARGE_MARGIN = 0.03;

// ---- tariffs ------------------------------------------------------------

/**
 * Per 15-minute step import and export prices for the chosen tariff, or null for the flat
 * tariff (one price all year, the original model).
 * - daynight: import_price by day, night_price between night_from and night_to; export flat.
 * - dynamic: real hourly day-ahead prices (spot_prices, 8760 values) shifted so that the year
 *   average equals the visitor's own import / export price. The hourly pattern is real; the
 *   level (taxes, supplier margin) stays the visitor's.
 */
export function stepPrices(input) {
  const n = DAYS * STEPS_PER_DAY;
  if (input.tariff === "daynight") {
    const imp = new Float64Array(n), exp = new Float64Array(n);
    const from = input.night_from, to = input.night_to;
    for (let i = 0; i < n; i++) {
      const hour = Math.floor((i % STEPS_PER_DAY) / 4);
      const night = from > to ? hour >= from || hour < to : hour >= from && hour < to;
      imp[i] = night ? input.night_price : input.import_price;
      exp[i] = input.export_price;
    }
    return { imp, exp };
  }
  if (input.tariff === "dynamic" && input.spot_prices && input.spot_prices.length >= DAYS * 24) {
    const spot = input.spot_prices;
    let sum = 0;
    for (let h = 0; h < DAYS * 24; h++) sum += spot[h];
    const avg = sum / (DAYS * 24);
    const addImp = input.import_price - avg, addExp = input.export_price - avg;
    const imp = new Float64Array(n), exp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = spot[Math.floor(i / 4)];
      imp[i] = p + addImp;
      exp[i] = p + addExp;
    }
    return { imp, exp };
  }
  return null;
}


// ---- shapes -------------------------------------------------------------

// Hour-of-day weights (24 values) for a home that is empty during the day.
const HOME_SHAPE = [
  0.55, 0.45, 0.4, 0.38, 0.38, 0.45, 0.75, 1.1, 1.0, 0.7, 0.6, 0.6,
  0.65, 0.6, 0.6, 0.7, 0.95, 1.5, 1.9, 1.8, 1.5, 1.2, 0.9, 0.7,
];
// Flat daytime load for someone working from home (added on top).
const DAYTIME_SHAPE = [
  0, 0, 0, 0, 0, 0, 0, 0.2, 0.6, 0.8, 0.8, 0.8,
  0.8, 0.8, 0.8, 0.8, 0.6, 0.3, 0, 0, 0, 0, 0, 0,
];
// Small business: 8–18 h, low at night, little in the weekend.
const BUSINESS_SHAPE = [
  0.15, 0.15, 0.15, 0.15, 0.15, 0.2, 0.4, 0.9, 1.4, 1.6, 1.6, 1.5,
  1.4, 1.6, 1.6, 1.5, 1.3, 0.9, 0.5, 0.3, 0.2, 0.15, 0.15, 0.15,
];

function hourWeight(profile, hour) {
  if (profile === "business") return BUSINESS_SHAPE[hour];
  const p = PROFILES[profile] || PROFILES.home;
  // eveningPeak 1.0 = pure HOME_SHAPE; lower = flatter day with daytime load.
  return HOME_SHAPE[hour] * (0.6 + 0.4 * p.eveningPeak) + DAYTIME_SHAPE[hour] * (1 - p.eveningPeak);
}

// Extra appliance hourly shapes (24 values each).
const HEAT_PUMP_SHAPE = [
  0.95, 0.95, 0.95, 1.0, 1.05, 1.15, 1.25, 1.2, 1.05, 0.9, 0.8, 0.75,
  0.75, 0.75, 0.8, 0.85, 0.95, 1.1, 1.15, 1.15, 1.1, 1.05, 1.0, 0.95,
];
const EV_SHAPES = {
  evening: [0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2, 1.2, 2.6, 3.0, 2.8, 2.0, 1.2, 0.4],
  night: [2.4, 3.0, 3.0, 3.0, 2.6, 1.5, 0.2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2, 1.2],
  daytime: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0.3, 1.6, 2.8, 3.2, 3.2, 2.6, 1.6, 0.5, 0.1, 0, 0, 0, 0, 0, 0],
};
const BOILER_SHAPES = {
  standard: [0.2, 0.2, 0.2, 0.2, 0.2, 0.3, 1.0, 2.2, 2.0, 1.0, 0.5, 0.4, 0.4, 0.4, 0.4, 0.5, 0.7, 1.2, 1.8, 2.2, 1.8, 1.2, 0.6, 0.3],
  solar: [0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1, 0.6, 2.5, 3.0, 3.0, 2.2, 0.8, 0.15, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05],
  night: [0.2, 2.6, 3.0, 3.0, 2.4, 0.4, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.1],
};
const AC_SHAPE = [
  0.1, 0.05, 0.05, 0, 0, 0, 0, 0, 0.05, 0.15, 0.4, 0.8,
  1.4, 2.0, 2.4, 2.6, 2.5, 2.2, 1.8, 1.4, 1.0, 0.6, 0.3, 0.15,
];
const CONSTANT_SHAPE = new Array(24).fill(1);

const seasonDay = (day, hemisphere) => (hemisphere === "south" ? (day + DAYS / 2) % DAYS : day);

// Season factor for consumption: more in winter (lighting, heating aux), less in summer.
function consumptionSeason(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return 1 + 0.15 * Math.cos((2 * Math.PI * (d - 10)) / DAYS);
}
// Heat pump: ~82% in heating season (Oct–Mar), small domestic hot-water baseline in summer.
function heatPumpSeason(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return Math.pow(Math.max(0, Math.cos((2 * Math.PI * (d - 15)) / DAYS) + 0.15), 1.6) + 0.15;
}
// Mild winter lift (~10%) for EV cold-weather consumption and colder incoming tap water for boilers.
function mildWinterSeason(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return 1 + 0.1 * Math.cos((2 * Math.PI * (d - 15)) / DAYS);
}
// Air conditioning / summer cooling: peaks late July (late Jan in south), near zero in winter.
function summerSeason(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return Math.pow(Math.max(0, Math.cos((2 * Math.PI * (d - 205)) / DAYS) - 0.15), 1.6);
}
const flatSeason = () => 1;

function addApplianceLoad(target, annualKwh, hourlyShape, seasonFn, hemisphere) {
  if (!(annualKwh > 0)) return;
  const dayWeights = new Float64Array(DAYS);
  let daySum = 0;
  for (let d = 0; d < DAYS; d++) {
    const w = seasonFn(d, hemisphere);
    dayWeights[d] = w;
    daySum += w;
  }
  let hourSum = 0;
  for (let h = 0; h < 24; h++) hourSum += hourlyShape[h] * 4;
  const totalWeight = daySum * hourSum;
  if (!(totalWeight > 0)) return;
  const scale = annualKwh / totalWeight;
  for (let d = 0; d < DAYS; d++) {
    const ds = dayWeights[d] * scale;
    const baseIdx = d * STEPS_PER_DAY;
    for (let s = 0; s < STEPS_PER_DAY; s++) target[baseIdx + s] += hourlyShape[s >> 2] * ds;
  }
}

// Solar: day length and peak scale with the season (mid-latitude shape).
function solarSeason(day, hemisphere = "north") {
  // 0.35 in mid-winter, 1.0 in mid-summer (day 172 in north, day 355 in south).
  const d = seasonDay(day, hemisphere);
  return 0.675 + 0.325 * Math.cos((2 * Math.PI * (d - 172)) / DAYS);
}
function dayLengthHours(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return 11.5 + 4.5 * Math.cos((2 * Math.PI * (d - 172)) / DAYS); // 7 h … 16 h
}

/** Relative solar output (0..1) at a given day/hour, before scaling. */
export function solarShape(day, hour, hemisphere = "north") {
  const len = dayLengthHours(day, hemisphere);
  const rise = 12 - len / 2;
  const set = 12 + len / 2;
  if (hour <= rise || hour >= set) return 0;
  const x = (hour - rise) / len; // 0..1
  return Math.pow(Math.sin(Math.PI * x), 1.6) * solarSeason(day, hemisphere);
}

/** Build the year as arrays of kWh per 15-minute step. */
export function buildYear(input) {
  const n = DAYS * STEPS_PER_DAY;
  const load = new Float64Array(n);
  const sun = new Float64Array(n);

  // Consumption: weights × season × weekday factor, then normalised to the annual total.
  let loadSum = 0;
  for (let d = 0; d < DAYS; d++) {
    const weekday = (d + 3) % 7; // day 0 = a Thursday; 5,6 = weekend
    const weekendFactor = input.profile === "business" ? (weekday >= 5 ? 0.25 : 1) : weekday >= 5 ? 1.08 : 0.97;
    const season = consumptionSeason(d, input.hemisphere);
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const hour = Math.floor(s / 4);
      const w = hourWeight(input.profile, hour) * season * weekendFactor;
      load[d * STEPS_PER_DAY + s] = w;
      loadSum += w;
    }
  }
  const loadScale = loadSum > 0 ? input.consumption_kwh / loadSum : 0;
  for (let i = 0; i < n; i++) load[i] *= loadScale;
  // measured load (from a smart-meter file) replaces the standard base profile
  if (input.measured && input.measured.length === n) { for (let i = 0; i < n; i++) load[i] = input.measured[i]; }

  // Extra appliances (heat pump, EV, electric boiler, AC, other) are added on top with their own
  // seasonal and time-of-day curves. Defaults are 0 so existing scenarios stay unchanged.
  const hemi = input.hemisphere || "north";
  addApplianceLoad(load, input.heat_pump_kwh, HEAT_PUMP_SHAPE, heatPumpSeason, hemi);
  addApplianceLoad(load, input.ev_kwh, EV_SHAPES[input.ev_charging] || EV_SHAPES.evening, mildWinterSeason, hemi);
  addApplianceLoad(load, input.boiler_kwh, BOILER_SHAPES[input.boiler_mode] || BOILER_SHAPES.standard, mildWinterSeason, hemi);
  addApplianceLoad(load, input.ac_kwh, AC_SHAPE, summerSeason, hemi);
  if (input.other_kwh > 0) {
    const pat = input.other_pattern || "constant";
    const shape = pat === "daytime" ? EV_SHAPES.daytime : pat === "evening" ? EV_SHAPES.evening : pat === "summer" ? AC_SHAPE : CONSTANT_SHAPE;
    const seas = pat === "summer" ? summerSeason : pat === "winter" ? heatPumpSeason : flatSeason;
    addApplianceLoad(load, input.other_kwh, shape, seas, hemi);
  }

  // Solar: shape normalised to kWp × yield per year.
  let sunSum = 0;
  for (let d = 0; d < DAYS; d++) {
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const hour = s / 4 + 0.125;
      const w = solarShape(d, hour, input.hemisphere);
      sun[d * STEPS_PER_DAY + s] = w;
      sunSum += w;
    }
  }
  const annualPv = input.pv_kwp * input.yield_kwh_per_kwp;
  const sunScale = sunSum > 0 ? annualPv / sunSum : 0;
  for (let i = 0; i < n; i++) sun[i] *= sunScale;

  // A home that already has solar and uploads both sides of its meter: the measured export is the
  // surplus that is really there (after its own use). It goes into "sun" as is; pv_kwp then means
  // extra panels on top. Never simulate the existing panels again: their own use is already gone
  // from the measured import, so adding them would count it twice.
  let measuredSun = null;
  if (input.measured_export && input.measured_export.length === n && input.measured && input.measured.length === n) {
    measuredSun = Float64Array.from(input.measured_export);
    for (let i = 0; i < n; i++) sun[i] += measuredSun[i];
  }

  return { load, sun, measuredSun };
}

/**
 * Dispatch one year: solar covers load first, surplus charges the battery,
 * battery covers deficits, the rest is exported / imported.
 */
export function dispatch(load, sun, batteryKwh, prices = null) {
  const n = load.length;
  const cap = batteryKwh;
  const minSoc = (BATTERY.minSocPct / 100) * cap;
  const maxEnergyPerStep = cap * BATTERY.powerFactorC * STEP_H;
  const eff = Math.sqrt(BATTERY.roundTrip);

  let soc = minSoc, solarSoc = 0;
  let produced = 0, consumed = 0, direct = 0, charged = 0, discharged = 0, solarDischarged = 0, exported = 0, imported = 0;
  let gridCharged = 0;
  // Time-varying prices: per day a cheap and an expensive threshold. In cheap steps the
  // battery keeps its charge (the grid is cheap) and may top up from the grid when the
  // day's spread pays for the round-trip loss; in other steps it covers the load.
  let low = -Infinity, arbitrage = false;
  const dayBuf = prices && cap > 0 ? new Float64Array(STEPS_PER_DAY) : null;
  // Solar surplus still to come today, per step (the day-ahead prices and the solar forecast are
  // both known a day ahead). Grid charging leaves room for it, so free solar is never pushed out.
  const surplusRest = new Float64Array(prices && cap > 0 ? n : 0);
  if (prices && cap > 0) {
    for (let d = 0; d < n; d += STEPS_PER_DAY) {
      let acc = 0;
      for (let k = d + STEPS_PER_DAY - 1; k >= d; k--) { acc += Math.max(0, sun[k] - load[k]); surplusRest[k] = acc; }
    }
  }
  const importSeries = new Float64Array(n);
  const socSeries = new Float32Array(n);
  const exportSeries = new Float64Array(n);
  let cycles = 0;

  for (let i = 0; i < n; i++) {
    if (prices && cap > 0 && i % STEPS_PER_DAY === 0) {
      // Cheap = within the lowest quarter of both the day's price range and its sorted steps
      // (so a single spike hour cannot pull the threshold up), and still profitable against the
      // day's peak after round-trip losses and margin.
      for (let k = 0; k < STEPS_PER_DAY; k++) dayBuf[k] = prices.imp[i + k];
      dayBuf.sort();
      const min = dayBuf[0], max = dayBuf[STEPS_PER_DAY - 1];
      const q25 = dayBuf[Math.floor(STEPS_PER_DAY * 0.25) - 1];
      arbitrage = max * BATTERY.roundTrip - min > GRID_CHARGE_MARGIN;
      low = arbitrage
        ? Math.min(min + 0.25 * (max - min), q25, max * BATTERY.roundTrip - GRID_CHARGE_MARGIN)
        : -Infinity; // flat day: behave like the flat model
    }
    const cheap = prices ? prices.imp[i] <= low : false;
    const l = load[i], p = sun[i];
    produced += p;
    consumed += l;
    const used = Math.min(l, p);
    direct += used;
    let surplus = p - used;
    let deficit = l - used;
    let stepCharged = 0;

    if (cap > 0 && surplus > 0) {
      const room = (cap - soc) / eff;
      const take = Math.min(surplus, room, maxEnergyPerStep);
      if (take > 0) {
        soc += take * eff;
        solarSoc += take * eff;
        charged += take;
        surplus -= take;
        stepCharged = take;
      }
    }
    if (cap > 0 && cheap && arbitrage) {
      const target = Math.max(minSoc, cap - surplusRest[i] * eff);
      const room = Math.max(0, target - soc) / eff;
      const take = Math.min(room, maxEnergyPerStep - stepCharged);
      if (take > 0) {
        soc += take * eff;
        charged += take;
        gridCharged += take;
        deficit += take; // bought from the grid
        stepCharged += take;
      }
    }
    if (cap > 0 && deficit > 0 && !cheap) {
      const avail = (soc - minSoc) * eff;
      const give = Math.min(deficit, avail, maxEnergyPerStep);
      if (give > 0) {
        const draw = give / eff;
        const usable = soc - minSoc;
        const solarFrac = usable > 0 ? Math.min(1, solarSoc / usable) : 0;
        soc -= draw;
        solarSoc = Math.max(0, solarSoc - draw * solarFrac);
        discharged += give;
        solarDischarged += give * solarFrac;
        deficit -= give;
      }
    }
    exported += surplus;
    imported += deficit;
    importSeries[i] = deficit;
    exportSeries[i] = surplus;
    socSeries[i] = cap > 0 ? soc / cap : 0;
  }
  if (cap > 0) cycles = discharged / (cap * (1 - BATTERY.minSocPct / 100));

  return { produced, consumed, direct, charged, discharged, solarDischarged, exported, imported, gridCharged, cycles, importSeries, exportSeries, socSeries };
}

function costOfSeries(r, prices) {
  let c = 0;
  for (let i = 0; i < r.importSeries.length; i++) c += r.importSeries[i] * prices.imp[i] - r.exportSeries[i] * prices.exp[i];
  return c;
}

function costOf(imported, exported, input) {
  if (input.net_metering === "annual") {
    // Export is netted against import over the year at the import price;
    // any surplus beyond that earns the export price.
    const net = imported - exported;
    if (net >= 0) return net * input.import_price;
    return net * input.export_price; // negative = payout
  }
  return imported * input.import_price - exported * input.export_price;
}

/** Run the three scenarios the page compares. */
export function simulate(raw) {
  const input = { ...DEFAULTS, ...raw };
  const { load, sun, measuredSun } = buildYear(input);
  // with measured solar the "before" picture is the home as measured, not a home without panels
  const zeroSun = measuredSun || new Float64Array(load.length);

  const prices = stepPrices(input);
  if (prices) input.net_metering = "none"; // netting is a flat-tariff concept
  const base = dispatch(load, zeroSun, 0, prices);
  const pvOnly = dispatch(load, sun, 0, prices);
  const pvBat = dispatch(load, sun, input.battery_kwh, prices);

  const cost = (r) => (prices ? costOfSeries(r, prices) : costOf(r.imported, r.exported, input));
  const costBase = cost(base);
  const costPv = cost(pvOnly);
  const costPvBat = cost(pvBat);

  const pvCapex = input.pv_kwp * input.pv_cost_per_kwp;
  const batCapex = input.battery_kwh * input.battery_cost_per_kwh;

  const savingPv = costBase - costPv;
  const savingBat = costPv - costPvBat;
  const savingTotal = costBase - costPvBat;

  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

  return {
    input,
    measuredSolar: !!measuredSun,
    base: { cost: costBase, imported: base.imported, exported: base.exported },
    pv: {
      cost: costPv,
      saving: savingPv,
      produced: pvOnly.produced,
      selfConsumed: pvOnly.direct,
      exported: pvOnly.exported,
      imported: pvOnly.imported,
      selfConsumptionPct: pct(pvOnly.direct, pvOnly.produced),
      selfSufficiencyPct: pct(pvOnly.direct, pvOnly.consumed),
      capex: pvCapex,
      paybackYears: savingPv > 0 ? pvCapex / savingPv : null,
    },
    battery: {
      cost: costPvBat,
      saving: savingBat,
      savingTotal,
      selfConsumed: pvBat.direct + pvBat.solarDischarged,
      shifted: pvBat.discharged,
      gridCharged: pvBat.gridCharged,
      exported: pvBat.exported,
      imported: pvBat.imported,
      cycles: Math.round(pvBat.cycles),
      selfConsumptionPct: pct(pvBat.direct + pvBat.charged - pvBat.gridCharged, pvBat.produced),
      selfSufficiencyPct: pct(pvBat.direct + pvBat.solarDischarged, pvBat.consumed),
      capex: batCapex,
      paybackYears: savingBat > 0 ? batCapex / savingBat : null,
      paybackTotalYears: savingTotal > 0 ? (pvCapex + batCapex) / savingTotal : null,
    },
    series: { load, sun, pvBat, prices },
  };
}

/** Extract one day (0-based) as 96-step arrays for charting. */
export function dayView(result, day) {
  const from = day * STEPS_PER_DAY;
  const slice = (arr) => Array.from(arr.subarray(from, from + STEPS_PER_DAY));
  return {
    load: slice(result.series.load),
    sun: slice(result.series.sun),
    imported: slice(result.series.pvBat.importSeries),
    exported: slice(result.series.pvBat.exportSeries),
    soc: slice(result.series.pvBat.socSeries),
  };
}

/** Battery sizes to compare in the "which size" table. */
export function sweepBattery(raw, sizes = [0, 2.5, 5, 7.5, 10, 15, 20]) {
  return sizes.map((kwh) => {
    const r = simulate({ ...raw, battery_kwh: kwh });
    return {
      kwh,
      saving: r.battery.saving,
      savingTotal: r.battery.savingTotal,
      selfSufficiencyPct: r.battery.selfSufficiencyPct,
      paybackYears: r.battery.paybackYears,
      cycles: r.battery.cycles,
    };
  });
}

// Assumptions behind the yes / maybe / no answer. The range tests how fragile the answer is:
// a lower saving stands for smaller price gaps, higher losses and a battery that is used less.
export const VERDICT = {
  years: 15, // expected battery life
  cautiousYears: 12,
  fade: 0.02, // saving lost per year through wear
  discount: 0.02, // interest per year
  swing: 0.25, // cautious / favourable case: yearly saving 25% lower / higher
};

/** What a battery leaves over its life: the yearly saving, shrinking with wear and
 *  discounted for interest, minus the purchase price. */
export function lifetimeValue(saving, capex, years = VERDICT.years) {
  let v = -capex;
  for (let y = 1; y <= years; y++) v += (saving * (1 - VERDICT.fade) ** (y - 1)) / (1 + VERDICT.discount) ** y;
  return v;
}

/**
 * Is a battery worth it at all? Judges the size that leaves the most over its life.
 * - "yes":   earned back even in the cautious case
 * - "maybe": earned back as expected, but not in the cautious case
 * - "no":    not earned back at the visitor's own prices
 * `rows` = sweepBattery(raw), passed in when the caller already has it.
 */
export function batteryVerdict(raw, rows = sweepBattery(raw)) {
  const cost = { ...DEFAULTS, ...raw }.battery_cost_per_kwh;
  let best = null;
  for (const r of rows) {
    if (!(r.kwh > 0)) continue;
    const value = lifetimeValue(r.saving, r.kwh * cost);
    if (!best || (Number.isFinite(value) && (!Number.isFinite(best.expected) || value > best.expected))) {
      best = { ...r, capex: r.kwh * cost, expected: value };
    }
  }
  if (!best) return null;
  const low = lifetimeValue(best.saving * (1 - VERDICT.swing), best.capex, VERDICT.cautiousYears);
  const high = lifetimeValue(best.saving * (1 + VERDICT.swing), best.capex);
  // no saving at all (or non-finite input) is a plain no, also when the battery itself costs nothing
  const answer = !Number.isFinite(best.saving) || !Number.isFinite(best.expected) || best.saving <= 0 || best.expected < 0
    ? "no"
    : Number.isFinite(low) && low >= 0 ? "yes" : "maybe";
  return { answer, kwh: best.kwh, saving: best.saving, capex: best.capex, paybackYears: best.paybackYears, low, expected: best.expected, high };
}

/** Monthly totals (kWh) from the solar + battery dispatch: direct solar use,
 *  battery discharge, grid import, export. 12 rows, calendar months. */
export function monthly(result) {
  const { load, sun, pvBat } = result.series;
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const out = [];
  let d0 = 0;
  for (let m = 0; m < 12; m++) {
    let direct = 0, battery = 0, imported = 0, exported = 0, consumed = 0, produced = 0;
    const from = d0 * STEPS_PER_DAY, to = (d0 + days[m]) * STEPS_PER_DAY;
    for (let i = from; i < to; i++) {
      const used = Math.min(load[i], sun[i]);
      direct += used; consumed += load[i]; produced += sun[i];
      imported += pvBat.importSeries[i]; exported += pvBat.exportSeries[i];
      battery += Math.max(0, load[i] - used - pvBat.importSeries[i]);
    }
    out.push({ month: m, direct, battery, imported, exported, consumed, produced });
    d0 += days[m];
  }
  return out;
}
