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
  pv_orientation: "south", // 'south' | 'east_west' | 'flat' | 'east' | 'west'
  solar_weather: true, // realistic deterministic cloudiness on solar (false = smooth clear-sky)
  dst: true, // shift solar noon by +1 h in summer (Daylight Saving Time)
  battery_kwh: 0,
  import_price: 0.3,
  export_price: 0.08,
  feed_in_fee: 0, // per-kWh export fee (e.g. NL terugleverkosten), deducted on every exported kWh
  net_metering: "none", // 'none' | 'annual' (flat tariff only)
  tariff: "flat", // 'flat' | 'daynight' | 'dynamic'
  night_price: 0.22, // daynight: import price during night hours (import_price = day price)
  night_from: 23, // daynight: first night hour
  night_to: 7, // daynight: first day hour
  spot_prices: null, // dynamic: 8760 hourly day-ahead prices (per kWh) for the chosen country
  battery_grid_export: false, // dynamic: allow battery to discharge spare charge back to grid at peak prices
  energy_tax: 0, // per-kWh energy tax in import_price (e.g. 0.134 in NL) for double-tax trading calculations
  tax_refund_on_export: false, // dynamic + battery_grid_export: refund energy_tax on grid-to-grid battery export
  grid_charge_margin: null, // optional custom spread margin per kWh; auto-scales for high-unit currencies when null
  pv_cost_per_kwp: 1100,
  battery_cost_per_kwh: 600,
  subsidy_pct: 0, // optional percentage subsidy or VAT refund on investment (e.g. 21 for 21% VAT refund)
  subsidy_amount: 0, // optional flat subsidy subtracted from investment (battery first, then solar)
  price_inflation_pct: 0, // annual electricity price growth (%) for multi-year cashflow projection
  interest_pct: 0, // annual interest / financing discount rate (%) for multi-year cashflow projection
  pv_degradation_pct: 0.5, // annual solar panel yield degradation (%)
  battery_degradation_pct: 2.0, // annual battery capacity/saving degradation (%)
  projection_years: 15, // horizon for projectLifetime()
  currency: "€",
  hemisphere: "north", // 'north' | 'south' (shifts seasons by half a year for AU/NZ/ZA)
  heat_pump_kwh: 0, // annual heat-pump electricity (HDD/COP cold-snap weather model)
  heat_pump_type: "all_electric", // 'all_electric' | 'smart' | 'hybrid'
  ev_kwh: 0, // annual EV home charging electricity (discrete sessions at ev_power_kw)
  ev_charging: "evening", // 'evening' | 'night' | 'daytime' | 'smart'
  ev_power_kw: 7.4, // EV home charger power in kW (typically 3.7, 7.4 or 11 kW)
  boiler_kwh: 0, // annual electric / heat-pump water boiler electricity
  boiler_mode: "standard", // 'standard' | 'solar' (real PV-surplus diverter) | 'night'
  ac_kwh: 0, // annual air-conditioning / cooling electricity (summer heatwave CDD model)
  other_kwh: 0, // any other extra load (pool pump, spa, induction, home server, ...)
  other_pattern: "constant", // 'constant' | 'daytime' | 'evening' | 'summer' | 'winter'
};

export const CURRENCIES = [
  { code: "EUR", symbol: "€", name: "Euro" },
  { code: "USD", symbol: "$", name: "US Dollar" },
  { code: "GBP", symbol: "£", name: "British Pound" },
  { code: "CHF", symbol: "CHF", name: "Swiss Franc" },
  { code: "SEK", symbol: "kr", name: "Swedish Krona" },
  { code: "NOK", symbol: "kr", name: "Norwegian Krone" },
  { code: "DKK", symbol: "kr", name: "Danish Krone" },
  { code: "PLN", symbol: "zł", name: "Polish Złoty" },
  { code: "CZK", symbol: "Kč", name: "Czech Koruna" },
  { code: "HUF", symbol: "Ft", name: "Hungarian Forint" },
  { code: "RON", symbol: "lei", name: "Romanian Leu" },
  { code: "CAD", symbol: "C$", name: "Canadian Dollar" },
  { code: "AUD", symbol: "A$", name: "Australian Dollar" },
  { code: "NZD", symbol: "NZ$", name: "New Zealand Dollar" },
  { code: "ZAR", symbol: "R", name: "South African Rand" },
  { code: "INR", symbol: "₹", name: "Indian Rupee" },
  { code: "JPY", symbol: "¥", name: "Japanese Yen" },
  { code: "CNY", symbol: "¥", name: "Chinese Yuan" },
  { code: "KRW", symbol: "₩", name: "South Korean Won" },
  { code: "BRL", symbol: "R$", name: "Brazilian Real" },
  { code: "MXN", symbol: "MX$", name: "Mexican Peso" },
  { code: "TRY", symbol: "₺", name: "Turkish Lira" },
  { code: "AED", symbol: "AED", name: "UAE Dirham" },
  { code: "SGD", symbol: "S$", name: "Singapore Dollar" },
  { code: "ILS", symbol: "₪", name: "Israeli Shekel" },
  { code: "THB", symbol: "฿", name: "Thai Baht" },
];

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
  const fee = Math.max(0, Number(input.feed_in_fee) || 0);
  if (input.tariff === "daynight") {
    const imp = new Float64Array(n), exp = new Float64Array(n);
    const from = input.night_from, to = input.night_to;
    for (let i = 0; i < n; i++) {
      const hour = Math.floor((i % STEPS_PER_DAY) / 4);
      const night = from > to ? hour >= from || hour < to : hour >= from && hour < to;
      imp[i] = night ? input.night_price : input.import_price;
      exp[i] = input.export_price - fee;
    }
    return { imp, exp };
  }
  if (input.tariff === "dynamic" && input.spot_prices && input.spot_prices.length >= DAYS * 24) {
    const spot = input.spot_prices;
    let sum = 0;
    for (let h = 0; h < DAYS * 24; h++) sum += spot[h];
    const avg = sum / (DAYS * 24);
    const addImp = input.import_price - avg, addExp = input.export_price - fee - avg;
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
const HEAT_PUMP_DHW_SHAPE = [
  0, 0, 0, 0, 0, 0, 0.8, 1.0, 0.2, 0, 0, 0,
  0.4, 1.6, 1.6, 0.4, 0, 0, 0, 0, 0, 0, 0, 0,
];
const MIDDAY_SOLAR_SHAPE = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.3, 1.2,
  1.8, 2.0, 1.8, 1.2, 0.3, 0, 0, 0, 0, 0, 0, 0,
];
const EV_SHAPES = {
  evening: [0.1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.2, 1.2, 2.6, 3.0, 2.8, 2.0, 1.2, 0.4],
  daytime: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0.3, 1.6, 2.8, 3.2, 3.2, 2.6, 1.6, 0.5, 0.1, 0, 0, 0, 0, 0, 0],
};
const BOILER_STANDARD_SHAPE = [
  0.2, 0.2, 0.2, 0.2, 0.2, 0.3, 1.0, 2.2, 2.0, 1.0, 0.5, 0.4,
  0.4, 0.4, 0.4, 0.5, 0.7, 1.2, 1.8, 2.2, 1.8, 1.2, 0.6, 0.3,
];
const AC_SHAPE = [
  0.1, 0.05, 0.05, 0, 0, 0, 0, 0, 0.05, 0.15, 0.4, 0.8,
  1.4, 2.0, 2.4, 2.6, 2.5, 2.2, 1.8, 1.4, 1.0, 0.6, 0.3, 0.15,
];
const CONSTANT_SHAPE = new Array(24).fill(1);
const BOILER_MAX_STEP_KWH = 2.0 * STEP_H; // 2.0 kW typical electric water-heater element

const seasonDay = (day, hemisphere) => (hemisphere === "south" ? (day + DAYS / 2) % DAYS : day);

/**
 * Deterministic mid-latitude daily mean outdoor temperature (°C) with synoptic 10–28 day
 * weather fronts: realistic winter cold snaps (~-4 °C) and summer heatwaves (~25 °C mean).
 */
export function dailyOutdoorTemp(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  const base = 10.5 - 8.2 * Math.cos((2 * Math.PI * (d - 18)) / DAYS);
  const wave =
    3.4 * Math.sin((2 * Math.PI * 13 * d) / DAYS + 0.6) +
    2.4 * Math.cos((2 * Math.PI * 23 * d) / DAYS + 5.7) +
    1.6 * Math.sin((2 * Math.PI * 37 * d) / DAYS + 2.1);
  return base + wave;
}

/** Typical air-to-water heat pump COP as a function of daily outdoor temperature (°C). */
export function heatPumpCop(tempC) {
  return Math.max(1.9, Math.min(4.8, 2.1 + 0.13 * (tempC + 5)));
}

// Season factor for base consumption: more in winter (lighting, heating aux), less in summer.
function consumptionSeason(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return 1 + 0.15 * Math.cos((2 * Math.PI * (d - 10)) / DAYS);
}
// Mild winter lift (~10%) for EV cold-weather consumption and colder incoming tap water for boilers.
function mildWinterSeason(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return 1 + 0.1 * Math.cos((2 * Math.PI * (d - 15)) / DAYS);
}
// Heating Degree Days weighted by temperature-dependent COP (cold snaps drive sharp electrical spikes).
function heatingElectricWeight(day, hemisphere = "north") {
  const t = dailyOutdoorTemp(day, hemisphere);
  return Math.max(0, 15.5 - t) / heatPumpCop(t);
}
// Cooling Degree Days: active only on warm/hot summer days and heatwaves.
function coolingWeight(day, hemisphere = "north") {
  return Math.pow(Math.max(0, dailyOutdoorTemp(day, hemisphere) - 18.5), 1.4);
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

function stepRange(startStep, count = STEPS_PER_DAY) {
  const out = new Int16Array(count);
  for (let i = 0; i < count; i++) out[i] = (startStep + i) % STEPS_PER_DAY;
  return out;
}

const EVENING_STEPS = stepRange(72, 24); // 18:00–24:00
const NIGHT_TIMER_STEPS = stepRange(4, 16); // 01:00–05:00
const DAY_INDEX_TEMPLATE = Array.from({ length: STEPS_PER_DAY }, (_, s) => s);

function cheapestStepsOfDay(prices, baseIdx) {
  const idx = DAY_INDEX_TEMPLATE.slice();
  idx.sort((a, b) => prices.imp[baseIdx + a] - prices.imp[baseIdx + b] || a - b);
  return idx;
}

function nightSteps(nightFrom = 23, nightTo = 7) {
  const out = [];
  for (let h = 0; h < 24; h++) {
    const hr = (nightFrom + h) % 24;
    const isNight = nightFrom > nightTo ? hr >= nightFrom || hr < nightTo : hr >= nightFrom && hr < nightTo;
    if (isNight) for (let q = 0; q < 4; q++) out.push(hr * 4 + q);
  }
  return out.length ? out : stepRange(0, 28);
}

/**
 * Conserves exact daily energy `need` by filling `preferredSteps` up to `maxPerStep`,
 * overflowing smoothly to other hours only if extreme inputs exceed the preferred window.
 */
function placeDailyEnergy(load, baseIdx, need, preferredSteps, maxPerStep) {
  if (!(need > 0)) return;
  let rem = need;
  const cap = Math.max(1e-6, maxPerStep);
  const used = new Uint8Array(STEPS_PER_DAY);
  for (let i = 0; i < preferredSteps.length && rem > 1e-12; i++) {
    const s = preferredSteps[i];
    if (used[s]) continue;
    used[s] = 1;
    const take = Math.min(rem, cap);
    load[baseIdx + s] += take;
    rem -= take;
  }
  if (rem > 1e-12) {
    for (let s = 0; s < STEPS_PER_DAY && rem > 1e-12; s++) {
      if (used[s]) continue;
      const take = Math.min(rem, cap);
      load[baseIdx + s] += take;
      rem -= take;
    }
  }
  if (rem > 1e-12) {
    const extra = rem / preferredSteps.length;
    for (let i = 0; i < preferredSteps.length; i++) load[baseIdx + preferredSteps[i]] += extra;
  }
}

function addWeightedDay(load, baseIdx, kwh, shape24) {
  if (!(kwh > 0)) return;
  let sum = 0;
  for (let h = 0; h < 24; h++) sum += shape24[h] * 4;
  if (!(sum > 0)) return;
  const scale = kwh / sum;
  for (let s = 0; s < STEPS_PER_DAY; s++) load[baseIdx + s] += shape24[s >> 2] * scale;
}

function addHeatPumpLoad(load, annualKwh, type, prices, tariff, hemi) {
  if (!(annualKwh > 0)) return;
  const isHybrid = type === "hybrid";
  const isSmart = type === "smart";
  const heatW = new Float64Array(DAYS);
  const dhwW = new Float64Array(DAYS);
  let heatSum = 0, dhwSum = 0;
  for (let d = 0; d < DAYS; d++) {
    const t = dailyOutdoorTemp(d, hemi);
    const w = Math.max(0, 15.5 - t) / heatPumpCop(t);
    // Hybrid heat pump hands freezing peaks off to the gas boiler smoothly between 4 °C and 1 °C.
    const frac = isHybrid ? Math.max(0, Math.min(1, (t - 1) / 3)) : 1;
    heatW[d] = w * frac;
    heatSum += heatW[d];
    if (!isHybrid) {
      const dw = mildWinterSeason(d, hemi);
      dhwW[d] = dw;
      dhwSum += dw;
    }
  }
  const heatTotal = isHybrid ? annualKwh : annualKwh * 0.85;
  const dhwTotal = annualKwh - heatTotal;
  const useDynamic = isSmart && tariff === "dynamic" && !!prices;

  for (let d = 0; d < DAYS; d++) {
    const baseIdx = d * STEPS_PER_DAY;
    const hDay = heatSum > 0 ? (heatW[d] / heatSum) * heatTotal : 0;
    const dDay = dhwSum > 0 ? (dhwW[d] / dhwSum) * dhwTotal : 0;
    if (!isSmart) {
      addWeightedDay(load, baseIdx, hDay, HEAT_PUMP_SHAPE);
      addWeightedDay(load, baseIdx, dDay, HEAT_PUMP_DHW_SHAPE);
    } else if (useDynamic) {
      // Keep 65% steady for indoor comfort; shift 35% buffer + DHW into cheapest dynamic hours.
      addWeightedDay(load, baseIdx, hDay * 0.65, HEAT_PUMP_SHAPE);
      const cheap = cheapestStepsOfDay(prices, baseIdx);
      const flexKwh = hDay * 0.35 + dDay;
      // Distribute thermal boost over the 6 cheapest hours (24 steps) with realistic ~4 kW peak.
      placeDailyEnergy(load, baseIdx, flexKwh, cheap.slice(0, 24), Math.max(1.0, flexKwh / 16));
    } else {
      // Shift 35% space-heating buffer + DHW into warmer/sunnier midday hours (11:00–16:00).
      addWeightedDay(load, baseIdx, hDay * 0.65, HEAT_PUMP_SHAPE);
      addWeightedDay(load, baseIdx, hDay * 0.35 + dDay, MIDDAY_SOLAR_SHAPE);
    }
  }
}

function addBoilerLoad(load, sun, annualKwh, mode, prices, tariff, nightFrom, nightTo, hemi) {
  if (!(annualKwh > 0)) return;
  if (mode === "standard") {
    addApplianceLoad(load, annualKwh, BOILER_STANDARD_SHAPE, mildWinterSeason, hemi);
    return;
  }
  const dayW = new Float64Array(DAYS);
  let sum = 0;
  for (let d = 0; d < DAYS; d++) { const w = mildWinterSeason(d, hemi); dayW[d] = w; sum += w; }
  const nSteps = nightSteps(nightFrom, nightTo);

  for (let d = 0; d < DAYS; d++) {
    const baseIdx = d * STEPS_PER_DAY;
    let rem = (dayW[d] / sum) * annualKwh;
    if (mode === "solar") {
      // Real PV-surplus diverter: absorb genuine remaining solar surplus (07:00–19:00) up to 2 kW.
      for (let s = 28; s < 76 && rem > 1e-12; s++) {
        const surplus = sun[baseIdx + s] - load[baseIdx + s];
        if (surplus > 0) {
          const take = Math.min(rem, surplus, BOILER_MAX_STEP_KWH);
          load[baseIdx + s] += take;
          rem -= take;
        }
      }
      // Top up remaining daily hot-water need from the grid (winter, cloudy days, or no PV).
      if (rem > 1e-12) {
        const fallback = tariff === "dynamic" && prices
          ? cheapestStepsOfDay(prices, baseIdx)
          : tariff === "daynight" ? nSteps : EVENING_STEPS;
        placeDailyEnergy(load, baseIdx, rem, fallback, BOILER_MAX_STEP_KWH);
      }
    } else {
      // Night timer (or cheapest dynamic hours when on dynamic tariff).
      const pref = tariff === "dynamic" && prices
        ? cheapestStepsOfDay(prices, baseIdx)
        : tariff === "daynight" ? nSteps : NIGHT_TIMER_STEPS;
      placeDailyEnergy(load, baseIdx, rem, pref, BOILER_MAX_STEP_KWH);
    }
  }
}

function addEvLoad(load, sun, annualKwh, mode, powerKw, prices, tariff, nightFrom, nightTo, hemi) {
  if (!(annualKwh > 0)) return;
  const maxPerStep = Math.max(1.4, Math.min(22, Number(powerKw) || 7.4)) * STEP_H;
  // Discrete charging sessions (~28 kWh typical plug-in; even count anchored on solstice days).
  const sessions = annualKwh >= 10000 ? DAYS : Math.min(DAYS, Math.max(12, Math.round(annualKwh / 56) * 2));
  const anchor = hemi === "south" ? 355 : 172;
  const days = [];
  const seen = new Uint8Array(DAYS);
  for (let k = 0; k < sessions; k++) {
    let d = (anchor + Math.round((k * DAYS) / sessions)) % DAYS;
    while (seen[d]) d = (d + 1) % DAYS;
    seen[d] = 1;
    days.push(d);
  }
  let wSum = 0;
  const weights = days.map((d) => { const w = mildWinterSeason(d, hemi); wSum += w; return w; });
  const nSteps = nightSteps(nightFrom, nightTo);
  const nightStart = tariff === "daynight" ? stepRange((nightFrom || 23) * 4) : stepRange(0);
  const eveStart = stepRange(72); // 18:00 onwards

  for (let k = 0; k < days.length; k++) {
    const d = days[k];
    const baseIdx = d * STEPS_PER_DAY;
    let rem = (weights[k] / wSum) * annualKwh;
    if (mode === "daytime" || (mode === "smart" && tariff === "flat")) {
      // Real PV-surplus wallbox: absorb genuine solar surplus (08:00–19:00), top up remainder later.
      for (let s = 32; s < 76 && rem > 1e-12; s++) {
        const surplus = sun[baseIdx + s] - load[baseIdx + s];
        if (surplus > 0) {
          const take = Math.min(rem, surplus, maxPerStep);
          load[baseIdx + s] += take;
          rem -= take;
        }
      }
      if (rem > 1e-12) {
        const fallback = tariff === "dynamic" && prices
          ? cheapestStepsOfDay(prices, baseIdx)
          : tariff === "daynight" ? nSteps : eveStart;
        placeDailyEnergy(load, baseIdx, rem, fallback, maxPerStep);
      }
    } else if (mode === "smart" && tariff === "dynamic" && prices) {
      placeDailyEnergy(load, baseIdx, rem, cheapestStepsOfDay(prices, baseIdx), maxPerStep);
    } else if (mode === "night" || (mode === "smart" && tariff === "daynight")) {
      placeDailyEnergy(load, baseIdx, rem, tariff === "daynight" ? nSteps : nightStart, maxPerStep);
    } else {
      placeDailyEnergy(load, baseIdx, rem, eveStart, maxPerStep);
    }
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

/**
 * Deterministic daily cloud transmittance factor (0.32..1.32) representing realistic multi-day
 * overcast stretches and sunny spells while keeping the annual solar yield exact after normalisation.
 */
export function dailySolarCloud(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  const w =
    0.26 * Math.sin((2 * Math.PI * 19 * d) / DAYS + 0.5) +
    0.20 * Math.cos((2 * Math.PI * 31 * d) / DAYS + 1.8) +
    0.16 * Math.sin((2 * Math.PI * 53 * d) / DAYS + 2.9) +
    0.12 * Math.cos((2 * Math.PI * 89 * d) / DAYS + 0.3);
  return Math.max(0.25, Math.min(1.32, 0.96 + w));
}

function orientationFactor(x, orientation) {
  const s = Math.sin(Math.PI * x);
  if (orientation === "flat") return Math.pow(s, 1.1);
  if (orientation === "east_west") {
    const e = Math.exp(-Math.pow((x - 0.27) / 0.24, 2));
    const w = Math.exp(-Math.pow((x - 0.73) / 0.24, 2));
    return Math.pow(s, 0.7) * (e + w);
  }
  if (orientation === "east") return 0.3 * Math.pow(s, 1.2) + 0.7 * Math.pow(s, 0.7) * Math.exp(-Math.pow((x - 0.26) / 0.28, 2));
  if (orientation === "west") return 0.3 * Math.pow(s, 1.2) + 0.7 * Math.pow(s, 0.7) * Math.exp(-Math.pow((x - 0.74) / 0.28, 2));
  return Math.pow(s, 1.6);
}

/** Whether Daylight Saving Time shifts civil clock +1 h ahead of solar time on `day`. */
export function isDstDay(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  return d >= 85 && d < 298; // late March through late October (flipped in southern hemisphere)
}

/** Relative solar output (0..1) at a given day/hour, before annual normalisation. */
export function solarShape(day, hour, hemisphere = "north", orientation = "south", dst = true) {
  const len = dayLengthHours(day, hemisphere);
  const noon = dst && isDstDay(day, hemisphere) ? 13 : 12;
  const rise = noon - len / 2;
  const set = noon + len / 2;
  if (hour <= rise || hour >= set) return 0;
  const x = (hour - rise) / len; // 0..1
  return orientationFactor(x, orientation) * solarSeason(day, hemisphere);
}

/** Build the year as arrays of kWh per 15-minute step. */
export function buildYear(input, prices = null) {
  const n = DAYS * STEPS_PER_DAY;
  const load = new Float64Array(n);
  const sun = new Float64Array(n);
  const hemi = input.hemisphere || "north";
  const orientation = input.pv_orientation || "south";
  const useWeather = input.solar_weather !== false;
  const useDst = input.dst !== false;

  // Solar first so real-time PV-surplus appliances (solar boiler diverter, solar EV charger)
  // see genuine quarter-hour surplus rather than a fixed midday clock.
  let sunSum = 0;
  for (let d = 0; d < DAYS; d++) {
    const cloud = useWeather ? dailySolarCloud(d, hemi) : 1;
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const hour = s / 4 + 0.125;
      const w = solarShape(d, hour, hemi, orientation, useDst) * cloud;
      sun[d * STEPS_PER_DAY + s] = w;
      sunSum += w;
    }
  }
  const annualPv = (input.pv_kwp || 0) * (input.yield_kwh_per_kwp ?? DEFAULTS.yield_kwh_per_kwp);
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

  // Base consumption: weights × season × weekday factor, normalised to the annual total.
  let loadSum = 0;
  for (let d = 0; d < DAYS; d++) {
    const weekday = (d + 3) % 7; // day 0 = a Thursday; 5,6 = weekend
    const weekendFactor = input.profile === "business" ? (weekday >= 5 ? 0.25 : 1) : weekday >= 5 ? 1.08 : 0.97;
    const season = consumptionSeason(d, hemi);
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      const hour = Math.floor(s / 4);
      const w = hourWeight(input.profile, hour) * season * weekendFactor;
      load[d * STEPS_PER_DAY + s] = w;
      loadSum += w;
    }
  }
  const loadScale = loadSum > 0 ? (input.consumption_kwh || 0) / loadSum : 0;
  for (let i = 0; i < n; i++) load[i] *= loadScale;
  // measured load (from a smart-meter file) replaces the standard base profile
  if (input.measured && input.measured.length === n) { for (let i = 0; i < n; i++) load[i] = input.measured[i]; }

  // Extra appliances layered on top: weather-driven loads first, then solar/dynamic-aware loads.
  const tariff = input.tariff || "flat";
  const hasFlexible = (input.heat_pump_kwh > 0 && input.heat_pump_type === "smart") || input.boiler_kwh > 0 || input.ev_kwh > 0;
  const stepP = hasFlexible ? (prices || stepPrices(input)) : null;

  addHeatPumpLoad(load, input.heat_pump_kwh, input.heat_pump_type || "all_electric", stepP, tariff, hemi);
  addApplianceLoad(load, input.ac_kwh, AC_SHAPE, coolingWeight, hemi);
  if (input.other_kwh > 0) {
    const pat = input.other_pattern || "constant";
    const shape = pat === "daytime" ? EV_SHAPES.daytime : pat === "evening" ? EV_SHAPES.evening : pat === "summer" ? AC_SHAPE : CONSTANT_SHAPE;
    const seas = pat === "summer" ? coolingWeight : pat === "winter" ? heatingElectricWeight : flatSeason;
    addApplianceLoad(load, input.other_kwh, shape, seas, hemi);
  }
  addBoilerLoad(load, sun, input.boiler_kwh, input.boiler_mode || "standard", stepP, tariff, input.night_from ?? 23, input.night_to ?? 7, hemi);
  addEvLoad(load, sun, input.ev_kwh, input.ev_charging || "evening", input.ev_power_kw ?? 7.4, stepP, tariff, input.night_from ?? 23, input.night_to ?? 7, hemi);

  return { load, sun, measuredSun };
}

/**
 * Dispatch one year: solar covers load first, surplus charges the battery,
 * battery covers deficits, the rest is exported / imported.
 */
export function dispatch(load, sun, batteryKwh, prices = null, opts = null) {
  const n = load.length;
  const cap = batteryKwh;
  const minSoc = (BATTERY.minSocPct / 100) * cap;
  const maxEnergyPerStep = cap * BATTERY.powerFactorC * STEP_H;
  const eff = Math.sqrt(BATTERY.roundTrip);
  const allowGridExport = !!(opts && opts.gridExport && prices && cap > 0);
  const taxRefund = allowGridExport && opts.taxRefundOnExport ? Math.max(0, Number(opts.energyTax) || 0) : 0;
  const margin = opts && opts.margin != null ? Math.max(0, Number(opts.margin)) : GRID_CHARGE_MARGIN;

  let soc = minSoc, solarSoc = 0;
  let produced = 0, consumed = 0, direct = 0, charged = 0, discharged = 0, solarDischarged = 0, exported = 0, imported = 0;
  let gridCharged = 0, gridExported = 0, gridToGridExport = 0, solarToGridExport = 0;
  // Time-varying prices: per day a cheap and an expensive threshold. In cheap steps the
  // battery keeps its charge (the grid is cheap) and may top up from the grid when the
  // day's spread pays for the round-trip loss; in other steps it covers the load.
  let low = -Infinity, arbitrage = false;
  let dayMinImp = 0, dayMinExp = 0, highExp = Infinity;
  const dayBuf = prices && cap > 0 ? new Float64Array(STEPS_PER_DAY) : null;
  const expBuf = allowGridExport ? new Float64Array(STEPS_PER_DAY) : null;
  // Solar surplus still to come today, per step (the day-ahead prices and the solar forecast are
  // both known a day ahead). Grid charging leaves room for it, so free solar is never pushed out.
  const surplusRest = new Float64Array(prices && cap > 0 ? n : 0);
  const deficitRest = new Float64Array(allowGridExport ? n : 0);
  if (prices && cap > 0) {
    for (let d = 0; d < n; d += STEPS_PER_DAY) {
      let acc = 0, defAcc = 0;
      for (let k = d + STEPS_PER_DAY - 1; k >= d; k--) {
        acc += Math.max(0, sun[k] - load[k]);
        surplusRest[k] = acc;
        if (allowGridExport) {
          defAcc += Math.max(0, load[k] - sun[k]);
          deficitRest[k] = defAcc;
        }
      }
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
      dayMinImp = min;
      let peakVal = max;
      highExp = Infinity;
      if (allowGridExport) {
        for (let k = 0; k < STEPS_PER_DAY; k++) expBuf[k] = prices.exp[i + k];
        expBuf.sort();
        dayMinExp = expBuf[0];
        const maxExp = expBuf[STEPS_PER_DAY - 1];
        const q85Exp = expBuf[Math.floor(STEPS_PER_DAY * 0.85)];
        const maxSellEff = maxExp + taxRefund;
        if (maxSellEff > peakVal) peakVal = maxSellEff;
        highExp = q85Exp;
      }
      arbitrage = peakVal * BATTERY.roundTrip - min > margin;
      low = arbitrage
        ? Math.min(min + 0.25 * (max - min), q25, peakVal * BATTERY.roundTrip - margin)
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
    let stepDischarged = 0;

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
        stepDischarged = give;
      }
    }
    // Optional dynamic peak export: only sell spare charge above today's remaining own home deficit,
    // and only when export revenue (including any double-tax refund on grid-charged kWh) beats cost.
    if (allowGridExport && !cheap && stepCharged === 0 && prices.exp[i] >= highExp && prices.exp[i] > 0) {
      const remPower = maxEnergyPerStep - stepDischarged;
      const keepSoc = minSoc + Math.min(cap - minSoc, deficitRest[i] / eff);
      const spareSoc = Math.max(0, soc - keepSoc);
      if (remPower > 0 && spareSoc > 1e-9) {
        const gridSoc = Math.max(0, (soc - minSoc) - solarSoc);
        const canSellGrid = gridSoc > 1e-9 && (prices.exp[i] + taxRefund) * BATTERY.roundTrip - dayMinImp > margin;
        const canSellSolar = solarSoc > 1e-9 && prices.exp[i] * BATTERY.roundTrip - Math.max(0, dayMinExp) > margin;
        const sellableSoc = (canSellGrid ? gridSoc : 0) + (canSellSolar ? solarSoc : 0);
        const takeSoc = Math.min(spareSoc, sellableSoc, remPower / eff);
        if (takeSoc > 1e-9) {
          const fromGridSoc = canSellGrid ? Math.min(takeSoc, gridSoc) : 0;
          const fromSolarSoc = Math.max(0, takeSoc - fromGridSoc);
          const giveGrid = takeSoc * eff;
          soc -= takeSoc;
          solarSoc = Math.max(0, solarSoc - fromSolarSoc);
          discharged += giveGrid;
          gridExported += giveGrid;
          gridToGridExport += fromGridSoc * eff;
          solarToGridExport += fromSolarSoc * eff;
          surplus += giveGrid;
        }
      }
    }
    exported += surplus;
    imported += deficit;
    importSeries[i] = deficit;
    exportSeries[i] = surplus;
    socSeries[i] = cap > 0 ? soc / cap : 0;
  }
  if (cap > 0) cycles = discharged / (cap * (1 - BATTERY.minSocPct / 100));

  return { produced, consumed, direct, charged, discharged, solarDischarged, exported, imported, gridCharged, gridExported, gridToGridExport, solarToGridExport, cycles, importSeries, exportSeries, socSeries };
}

function costOfSeries(r, prices, taxRefund = 0) {
  let c = 0;
  for (let i = 0; i < r.importSeries.length; i++) c += r.importSeries[i] * prices.imp[i] - r.exportSeries[i] * prices.exp[i];
  if (taxRefund > 0 && r.gridToGridExport > 0) c -= r.gridToGridExport * taxRefund;
  return c;
}

function costOf(imported, exported, input) {
  const fee = Math.max(0, Number(input.feed_in_fee) || 0);
  if (input.net_metering === "annual") {
    // Export is netted against import over the year at the import price;
    // any surplus beyond that earns the export price; feed-in fee applies per exported kWh.
    const net = imported - exported;
    const base = net >= 0 ? net * input.import_price : net * input.export_price;
    return base + exported * fee;
  }
  return imported * input.import_price - exported * (input.export_price - fee);
}

function netCapex(input) {
  const subPct = Math.max(0, Math.min(100, Number(input.subsidy_pct) || 0)) / 100;
  const subAmt = Math.max(0, Number(input.subsidy_amount) || 0);
  const rawPv = (input.pv_kwp || 0) * (input.pv_cost_per_kwp || 0);
  const rawBat = (input.battery_kwh || 0) * (input.battery_cost_per_kwh || 0);
  let pvCapex = rawPv * (1 - subPct);
  let batCapex = rawBat * (1 - subPct);
  if (subAmt > 0) {
    if (batCapex > 0) {
      const batSub = Math.min(batCapex, subAmt);
      batCapex -= batSub;
      pvCapex = Math.max(0, pvCapex - (subAmt - batSub));
    } else {
      pvCapex = Math.max(0, pvCapex - subAmt);
    }
  }
  return { pvCapex, batCapex };
}

/** Run the three scenarios the page compares. */
export function simulate(raw) {
  const input = { ...DEFAULTS, ...raw };
  const prices = stepPrices(input);
  if (prices) input.net_metering = "none"; // netting is a flat-tariff concept
  const { load, sun, measuredSun } = buildYear(input, prices);
  // with measured solar the "before" picture is the home as measured, not a home without panels
  const zeroSun = measuredSun || new Float64Array(load.length);

  // Auto-scale grid-charge margin for high-unit currencies (JPY, HUF, PLN, SEK, INR, ...)
  const margin = input.grid_charge_margin != null
    ? Math.max(0, Number(input.grid_charge_margin))
    : (input.import_price > 1 ? input.import_price * 0.1 : GRID_CHARGE_MARGIN);
  const dispatchOpts = prices
    ? {
        margin,
        gridExport: !!(input.battery_grid_export && input.tariff === "dynamic"),
        energyTax: Math.max(0, Number(input.energy_tax) || 0),
        taxRefundOnExport: !!input.tax_refund_on_export,
      }
    : null;
  const taxRefund = dispatchOpts && dispatchOpts.gridExport && dispatchOpts.taxRefundOnExport ? dispatchOpts.energyTax : 0;

  const base = dispatch(load, zeroSun, 0, prices);
  const pvOnly = dispatch(load, sun, 0, prices);
  const pvBat = dispatch(load, sun, input.battery_kwh, prices, dispatchOpts);

  const cost = (r) => (prices ? costOfSeries(r, prices, taxRefund) : costOf(r.imported, r.exported, input));
  const costBase = cost(base);
  const costPv = cost(pvOnly);
  const costPvBat = cost(pvBat);

  const { pvCapex, batCapex } = netCapex(input);

  const savingPv = costBase - costPv;
  const savingBat = costPv - costPvBat;
  const savingTotal = costBase - costPvBat;

  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const eff = Math.sqrt(BATTERY.roundTrip);
  const solarSelfUsedPreLoss = pvBat.direct + Math.max(0, pvBat.charged - pvBat.gridCharged - pvBat.solarToGridExport / eff);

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
      gridExported: pvBat.gridExported,
      gridToGridExport: pvBat.gridToGridExport,
      taxRefunded: pvBat.gridToGridExport * taxRefund,
      exported: pvBat.exported,
      imported: pvBat.imported,
      cycles: Math.round(pvBat.cycles),
      selfConsumptionPct: pct(solarSelfUsedPreLoss, pvBat.produced),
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
  const input = { ...DEFAULTS, ...raw };
  let best = null;
  for (const r of rows) {
    if (!(r.kwh > 0)) continue;
    const capex = netCapex({ ...input, battery_kwh: r.kwh }).batCapex;
    const value = lifetimeValue(r.saving, capex);
    if (!best || (Number.isFinite(value) && (!Number.isFinite(best.expected) || value > best.expected))) {
      best = { ...r, capex, expected: value };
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

/**
 * Compare concrete home upgrades on the visitor's own inputs and prices, ranked by payback:
 * smart EV charging, solar boiler diverter, smart heat-pump schedule, solar panels, and best battery.
 */
export function compareOptions(raw, { result = null, verdict = null } = {}) {
  const input = { ...DEFAULTS, ...raw };
  const baseSim = result || simulate(input);
  const v = verdict || batteryVerdict(input);
  const noBatCost = baseSim.pv.cost;
  const options = [];

  const unitScale = input.battery_cost_per_kwh > 0 ? input.battery_cost_per_kwh / 600 : 1;
  const minSaving = 10 * unitScale;
  const round10 = (v) => Math.max(10, Math.round(v / 10) * 10);

  if (input.pv_kwp > 0 && !baseSim.measuredSolar) {
    options.push({
      id: "solar",
      saving: baseSim.pv.saving,
      capex: baseSim.pv.capex,
      paybackYears: baseSim.pv.paybackYears,
      kwp: input.pv_kwp,
    });
  }
  if (input.ev_kwh > 0 && (input.ev_charging === "evening" || input.ev_charging === "night")) {
    const targetMode = input.tariff === "dynamic" ? "smart" : (input.pv_kwp > 0 ? "daytime" : "smart");
    const alt = simulate({ ...input, battery_kwh: 0, ev_charging: targetMode });
    const saving = Math.max(0, noBatCost - alt.pv.cost);
    if (saving > minSaving) {
      options.push({ id: "smart_ev", saving, capex: 0, paybackYears: 0, mode: targetMode });
    }
  }
  if (input.boiler_kwh > 0 && input.boiler_mode !== "solar" && input.pv_kwp > 0) {
    const alt = simulate({ ...input, battery_kwh: 0, boiler_mode: "solar" });
    const saving = Math.max(0, noBatCost - alt.pv.cost);
    const capex = round10(400 * unitScale);
    if (saving > minSaving) {
      options.push({ id: "solar_boiler", saving, capex, paybackYears: capex / saving });
    }
  }
  if (input.heat_pump_kwh > 0 && input.heat_pump_type === "all_electric") {
    const alt = simulate({ ...input, battery_kwh: 0, heat_pump_type: "smart" });
    const saving = Math.max(0, noBatCost - alt.pv.cost);
    const capex = round10(150 * unitScale);
    if (saving > minSaving) {
      options.push({ id: "smart_heat_pump", saving, capex, paybackYears: capex / saving });
    }
  }
  if (v) {
    options.push({
      id: "battery",
      saving: v.saving,
      capex: v.capex,
      paybackYears: v.paybackYears,
      kwh: v.kwh,
      answer: v.answer,
    });
  }

  options.sort((a, b) => {
    const pa = a.paybackYears === null ? Infinity : a.paybackYears;
    const pb = b.paybackYears === null ? Infinity : b.paybackYears;
    return pa - pb;
  });
  return options;
}

/**
 * Multi-year cumulative cashflow projection including electricity price inflation,
 * financing/discount interest rate, panel degradation, battery degradation, and subsidies.
 */
export function projectLifetime(raw, result = null) {
  const input = { ...DEFAULTS, ...raw };
  const r = result || simulate(input);
  const years = Math.max(1, Math.min(30, Math.round(Number(input.projection_years) || 15)));
  const infl = (Number(input.price_inflation_pct) || 0) / 100;
  const intr = Math.max(0, Number(input.interest_pct) || 0) / 100;
  const pvDeg = Math.max(0, Math.min(20, Number(input.pv_degradation_pct) || 0)) / 100;
  const batDeg = Math.max(0, Math.min(20, Number(input.battery_degradation_pct) || 0)) / 100;

  const projectStream = (capex, savingY1, deg) => {
    const cumulative = [-capex];
    let cum = -capex;
    let paybackYears = capex <= 0 && savingY1 > 0 ? 0 : null;
    for (let y = 1; y <= 40; y++) {
      const prev = cum;
      const flow = (savingY1 * Math.pow(1 - deg, y - 1) * Math.pow(1 + infl, y - 1)) / Math.pow(1 + intr, y);
      cum += flow;
      if (y <= years) cumulative.push(cum);
      if (paybackYears === null && prev < 0 && cum >= 0 && flow > 0) {
        paybackYears = (y - 1) + (-prev) / flow;
      }
    }
    return { capex, cumulative, netValue: cumulative[years], paybackYears };
  };

  const pv = projectStream(r.pv.capex, r.pv.saving, pvDeg);
  const battery = projectStream(r.battery.capex, r.battery.saving, batDeg);

  // Combined solar + battery stream sums the two separately degraded streams accurately
  const totalCapex = r.pv.capex + r.battery.capex;
  const totalCum = [-totalCapex];
  let tCum = -totalCapex;
  let totalPb = totalCapex <= 0 && (r.pv.saving + r.battery.saving) > 0 ? 0 : null;
  for (let y = 1; y <= 40; y++) {
    const prev = tCum;
    const fPv = (r.pv.saving * Math.pow(1 - pvDeg, y - 1) * Math.pow(1 + infl, y - 1)) / Math.pow(1 + intr, y);
    const fBat = (r.battery.saving * Math.pow(1 - batDeg, y - 1) * Math.pow(1 + infl, y - 1)) / Math.pow(1 + intr, y);
    const flow = fPv + fBat;
    tCum += flow;
    if (y <= years) totalCum.push(tCum);
    if (totalPb === null && prev < 0 && tCum >= 0 && flow > 0) {
      totalPb = (y - 1) + (-prev) / flow;
    }
  }
  return {
    years,
    pv,
    battery,
    total: { capex: totalCapex, cumulative: totalCum, netValue: totalCum[years], paybackYears: totalPb },
  };
}
