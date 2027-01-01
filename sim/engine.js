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
  pv_existing: false, // true when solar panels are already owned (sunk cost: excludes solar purchase from capex, payback, lifetime & compareOptions)
  yield_kwh_per_kwp: 1000,
  pv_orientation: "south", // 'south' | 'east_west' | 'flat' | 'east' | 'west'
  pv_tilt: 35, // roof tilt angle in degrees (0 = horizontal, 35 = typical pitched roof, 60+ = steep)
  pv2_kwp: 0, // optional second roof plane capacity in kWp (e.g. garage or west face)
  pv2_orientation: "west", // 'south' | 'east_west' | 'flat' | 'east' | 'west'
  pv2_tilt: 35, // second roof plane tilt angle in degrees
  pv_shading_pct: 0, // optional roof shading loss percentage (0..60, reduces annual yield and low-angle sun)
  local_solar: null, // optional 8760 hourly local solar irradiance array (e.g. NASA POWER ALLSKY_SFC_SW_DWN)
  local_temp: null, // optional 365 daily or 8760 hourly local outdoor temperature array (°C)
  solar_weather: true, // realistic deterministic cloudiness on solar (false = smooth clear-sky)
  dst: true, // shift solar noon by +1 h in summer (Daylight Saving Time)
  battery_kwh: 0,
  battery_max_kw: 0, // optional max battery charge/discharge power in kW (0 = auto 0.5C; e.g. 0.8 for an 800 W plug-in battery; up to 100 kW)
  battery_min_soc_pct: 10, // minimum state-of-charge floor in % (0..20; default 10% for gross datasheet kWh, set 0% if entering net usable kWh)
  battery_round_trip_pct: 90, // AC-AC round-trip efficiency in % (60..98; default 90%, e.g. 80-85% for AC-coupled packs)
  battery_standby_w: 0, // optional continuous battery/hybrid inverter standby draw in W (0..250; e.g. 30-80 W = ~260-700 kWh/yr)
  dispatch_mode: "heuristic", // 'heuristic' (fast ~3 ms daily rules) | 'optimal' (rolling 14:00 day-ahead DP optimizer with causal 7-day load & solar forecast)
  battery_location: "indoor", // 'indoor' (conditioned ~20°C) | 'garage' (unheated garage/shed) | 'outdoor' (exterior wall/enclosure)
  curtail_negative: false, // curtail solar surplus to 0 kW during steps with negative effective export price
  max_export_kw: null, // optional grid export limit in kW (null = unlimited, 0 = zero-export, e.g. 5 for 5 kW cap)
  backup_reserve_pct: 0, // percentage of battery_kwh reserved for grid outages (0..80; up to 100 for pure backup storage)
  grid_outage_hours_per_day: 0, // average daily grid outage duration in hours (0..18; deterministic evening-weighted schedule)
  blackout_hours: 72, // multi-day continuous blackout stress-test duration in hours (1..168; default 72 h EU preparedness standard)
  generator_price_per_kwh: 0, // optional backup petrol/diesel generator fuel cost per kWh during grid outages (local currency)
  essential_load_kw: 0.4, // essential emergency load in kW (fridge, Wi-Fi, lights, pump) for backup survival hours
  import_price: 0.3,
  export_price: 0.08,
  feed_in_fee: 0, // per-kWh export fee (e.g. NL terugleverkosten), deducted on every exported kWh
  capacity_tariff_per_kw_year: 0, // annual grid charge per kW of average monthly 15-min peak (e.g. ~50 €/kW/yr in BE Flanders)
  capacity_min_kw: 2.5, // statutory minimum billed monthly peak in kW (2.5 kW in Flanders; 0 for pure peak billing)
  peak_shaving_kw: 0, // optional grid-import cap (kW) for battery/V2H peak shaving (0 = auto when capacity tariff > 0)
  grid_power_limit_kw: 0, // optional contracted grid import power limit in kW (0 = unlimited, clamped 0..100; e.g. 3, 4.5 or 6 kW for IT/ES meters)
  net_metering: "none", // 'none' | 'annual' (flat tariff only)
  tariff: "flat", // 'flat' | 'daynight' | 'tou' | 'dynamic'
  night_price: 0.22, // daynight: import price during night hours (import_price = day price)
  night_from: 23, // daynight: first night hour
  night_to: 7, // daynight: first day hour
  tou_schedule: null, // tou: preset key in TOU_PRESETS or array of { from, to, import, export?, days?: 'all'|'weekday'|'weekend'|'saturday'|'sunday', season?: 'all'|'winter'|'summer' }; half hours as 17.5
  spot_prices: null, // dynamic: 8760 hourly OR 35040 quarter-hourly day-ahead prices (per kWh) for the chosen country
  spot_prices_dst: false, // false (default): spot_prices are fixed standard time (like bundled data/prices/*.json) and shift +1 h on DST days when dst=true; set true if spot_prices are already in local DST wall-clock time
  spot_mode: "shifted", // 'shifted' (shift spot_prices average to import_price/export_price) | 'direct' (raw wholesale + VAT + energy_tax + markups)
  spot_vat_pct: 0, // direct dynamic mode: VAT % added to wholesale spot_prices on grid import (e.g. 21 in NL/BE, 19 in DE)
  spot_export_vat_pct: 0, // direct dynamic mode: optional VAT % on grid export (0 when residential feed-in is paid excl. VAT)
  import_markup: 0, // direct dynamic mode: supplier per-kWh markup added on grid import (local currency/kWh)
  export_markup: 0, // direct dynamic mode: supplier per-kWh fee subtracted on grid export (negative = bonus added to export)
  standing_charge_year: 0, // fixed annual supplier standing charge (local currency/yr; cancels out of PV/battery savings)
  battery_grid_export: false, // dynamic / tou: allow battery to discharge spare charge back to grid at peak prices
  energy_tax: 0, // per-kWh energy tax in import_price (e.g. 0.134 in NL) for double-tax trading calculations
  tax_refund_on_export: false, // dynamic + battery_grid_export: refund energy_tax on grid-to-grid battery export
  grid_charge_margin: null, // optional custom spread margin per kWh; auto-scales for high-unit currencies when null
  pv_cost_per_kwp: 1100,
  battery_cost_per_kwh: 600,
  subsidy_pct: 0, // optional percentage subsidy or VAT refund on investment (e.g. 21 for 21% VAT refund)
  subsidy_amount: 0, // optional flat subsidy subtracted from investment (battery first, then solar)
  subsidy_spread_years: 0, // 0 = upfront Year-0 discount; >0 (clamped 0..20) = equal annual tax-credit installments over Years 1..N (e.g. 10 for IT detrazione fiscale)
  price_inflation_pct: 0, // annual electricity price growth (%) for multi-year cashflow projection
  interest_pct: 0, // annual interest / financing discount rate (%) for multi-year cashflow projection
  pv_degradation_pct: 0.5, // annual solar panel yield degradation (%)
  battery_degradation_pct: 2.0, // annual battery capacity/saving degradation (%)
  annual_maintenance: 0, // optional annual maintenance / insurance cost in local currency
  inverter_replacement_cost: 0, // optional one-time inverter replacement cost in local currency
  inverter_replacement_year: 12, // year in which inverter_replacement_cost is incurred (1..30)
  projection_years: 15, // horizon for projectLifetime()
  currency: "€",
  hemisphere: "north", // 'north' | 'south' (shifts seasons by half a year for AU/NZ/ZA)
  heat_pump_kwh: 0, // annual heat-pump electricity (HDD/COP cold-snap weather model)
  heat_pump_type: "all_electric", // 'all_electric' | 'smart' | 'hybrid'
  ev_kwh: 0, // annual EV home charging electricity (discrete sessions at ev_power_kw)
  ev_charging: "evening", // 'evening' | 'night' | 'daytime' | 'smart'
  ev_power_kw: 7.4, // EV home charger power in kW (typically 3.7, 7.4 or 11 kW)
  v2h_enabled: false, // Vehicle-to-Home: use parked EV battery as bidirectional home storage
  v2h_kwh: 20, // usable V2H reserve from the EV battery (kWh, preserving driving range)
  v2h_power_kw: 7.4, // bidirectional V2H charger power limit (kW)
  v2h_schedule: "workdays", // 'workdays' (away Mon-Fri 08-17) | 'parttime' (away 3 days) | 'home' (always plugged in)
  v2h_cost: 1500, // incremental cost of bidirectional V2H charger over standard wallbox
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
  { code: "KES", symbol: "KSh", name: "Kenyan Shilling" },
  { code: "NGN", symbol: "₦", name: "Nigerian Naira" },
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

export const V2H_ROUND_TRIP = 0.88; // AC bidirectional charger + onboard converter round-trip efficiency
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Whether a V2H-capable EV is parked and plugged in at home on `day` (0..364) and `hour` (0..23). */
export function isV2hPluggedIn(day, hour, schedule = "workdays") {
  if (schedule === "home") return true;
  const weekday = (day + 3) % 7; // 0=Mon..4=Fri, 5=Sat, 6=Sun
  if (weekday >= 5) return true;
  if (schedule === "parttime" && (weekday === 2 || weekday === 4)) return true; // Wed & Fri at home
  return hour < 8 || hour >= 17;
}

/**
 * Compute monthly 15-minute peak grid import powers (kW) and billed peaks (floored at `minKw`),
 * matching capacity tariffs such as Flanders (Fluvius), Sweden, Norway and commercial demand charges.
 */
export function monthlyPeaks(importSeries, minKw = 2.5) {
  const floor = Math.max(0, Number(minKw) || 0);
  const peaks = [];
  const billed = [];
  let d0 = 0;
  for (let m = 0; m < 12; m++) {
    const from = d0 * STEPS_PER_DAY;
    const to = (d0 + MONTH_DAYS[m]) * STEPS_PER_DAY;
    let maxStep = 0;
    for (let i = from; i < to; i++) if (importSeries[i] > maxStep) maxStep = importSeries[i];
    const rawKw = maxStep / STEP_H;
    peaks.push(rawKw);
    billed.push(Math.max(floor, rawKw));
    d0 += MONTH_DAYS[m];
  }
  const avgPeakKw = peaks.reduce((a, b) => a + b, 0) / 12;
  const avgBilledKw = billed.reduce((a, b) => a + b, 0) / 12;
  return { peaks, billed, avgPeakKw, avgBilledKw };
}

/**
 * Build a deterministic 365×96 (15-minute) grid-outage mask (1 = grid down, 0 = grid up).
 * Places exactly `Math.round(hoursPerDay * 4)` outage steps per day centered around the
 * evening peak (18:00–22:00) with a balanced 5-day ±2 h rotation so outages realistically
 * exercise late-afternoon solar curtailment, evening peak load, and post-discharge backup
 * reserve while keeping total annual outage hours exact (`round(hoursPerDay * 4) * 0.25 * 365`).
 */
export function buildOutageMask(hoursPerDay) {
  const n = DAYS * STEPS_PER_DAY;
  const mask = new Uint8Array(n);
  const h = Math.max(0, Math.min(18, Number(hoursPerDay) || 0));
  const dailySteps = Math.round(h * 4);
  if (dailySteps <= 0) return mask;
  for (let d = 0; d < DAYS; d++) {
    const shift = (((d * 7) % 5) - 2) * 4; // -8, -4, 0, +4, +8 steps (±2 h)
    const center = 80 + shift; // 20:00 ± 2 h (18:00–22:00 at 4 h/day)
    const start = center - Math.floor(dailySteps / 2);
    const base = d * STEPS_PER_DAY;
    for (let k = 0; k < dailySteps; k++) {
      const s = ((start + k) % STEPS_PER_DAY + STEPS_PER_DAY) % STEPS_PER_DAY;
      mask[base + s] = 1;
    }
  }
  return mask;
}

// Grid charging only when the day's price spread pays for the round-trip loss with this
// margin left (per kWh); otherwise the battery would cycle for a few cents.
export const GRID_CHARGE_MARGIN = 0.03;

// ---- tariffs ------------------------------------------------------------

/** Built-in multi-window Time-of-Use (TOU) tariff presets (representative 2025–2026 residential schedules). */
export const TOU_PRESETS = {
  uk_octopus_flux: {
    label: "UK Octopus Flux (3-tier)",
    country: "GB", currency: "£", import_price: 0.26, export_price: 0.14,
    windows: [
      { from: 2, to: 5, import: 0.15, export: 0.08, days: "all" },
      { from: 16, to: 19, import: 0.37, export: 0.28, days: "all" },
    ],
  },
  uk_octopus_go: {
    label: "UK Octopus Go (night EV)",
    country: "GB", currency: "£", import_price: 0.26, export_price: 0.15,
    windows: [
      { from: 0, to: 5, import: 0.08, export: 0.15, days: "all" },
    ],
  },
  uk_octopus_iog: {
    label: "UK Intelligent Octopus Go (7p night)",
    country: "GB", currency: "£", import_price: 0.27, export_price: 0.15,
    windows: [
      { from: 23.5, to: 5.5, import: 0.07, export: 0.15, days: "all" },
    ],
  },
  es_20td: {
    label: "Spain 2.0TD (Valle / Llano / Punta)",
    country: "ES", currency: "€", import_price: 0.18, export_price: 0.06,
    windows: [
      { from: 0, to: 8, import: 0.11, export: 0.06, days: "weekday" },
      { from: 10, to: 14, import: 0.27, export: 0.06, days: "weekday" },
      { from: 18, to: 22, import: 0.27, export: 0.06, days: "weekday" },
      { from: 0, to: 24, import: 0.11, export: 0.06, days: "weekend" },
    ],
  },
  us_ca_nem3: {
    label: "California NEM 3.0 (TOU peak)",
    country: "US", currency: "$", import_price: 0.28, export_price: 0.04,
    windows: [
      { from: 0, to: 6, import: 0.24, export: 0.03, days: "all" },
      { from: 16, to: 21, import: 0.54, export: 0.18, days: "all" },
    ],
  },
  // Mainland Portugal, daily cycle (ciclo diário): the same hours every day of the week.
  // Hours in force until the meter is switched over (1 Jul to 31 Dec 2027), with winter / summer legal time:
  // https://www.erse.pt/media/s0wh5zf0/periodoshorariosele.pdf
  pt_trihoraria: {
    label: "Portugal Tri-horária (daily cycle, until the 2027 switch)",
    country: "PT", currency: "€", import_price: 0.22, export_price: 0.06,
    windows: [
      { from: 22, to: 8, import: 0.13, export: 0.06, days: "all" },
      { from: 9, to: 10.5, import: 0.31, export: 0.06, days: "all", season: "winter" },
      { from: 18, to: 20.5, import: 0.31, export: 0.06, days: "all", season: "winter" },
      { from: 10.5, to: 13, import: 0.31, export: 0.06, days: "all", season: "summer" },
      { from: 19.5, to: 21, import: 0.31, export: 0.06, days: "all", season: "summer" },
    ],
  },
  // Hours after the switch, all year round (ERSE Directive 3/2026, art. 2):
  // https://www.erse.pt/media/3hanbooq/diretiva-n%C2%BA-3_2026-19-de-agosto-aprova-os-per%C3%ADodos-hor%C3%A1rios.pdf
  pt_trihoraria_2027: {
    label: "Portugal Tri-horária (daily cycle, new 2027 hours)",
    country: "PT", currency: "€", import_price: 0.22, export_price: 0.06,
    windows: [
      { from: 22.5, to: 8.5, import: 0.13, export: 0.06, days: "all" },
      { from: 17.5, to: 21.5, import: 0.31, export: 0.06, days: "all" },
    ],
  },
  it_f123: {
    label: "Italy F1 / F2 / F3 (ARERA)",
    country: "IT", currency: "€", import_price: 0.23, export_price: 0.10,
    // Italian national public holidays (0-based day-of-year, non-leap): all-day F3 like Sunday
    // (1 Jan, 6 Jan, Easter Monday, 25 Apr, 1 May, 2 Jun, 15 Aug, 1 Nov, 8 Dec, 25 Dec, 26 Dec).
    holidays: [0, 5, 110, 114, 120, 152, 226, 304, 341, 358, 359],
    windows: [
      { from: 8, to: 19, import: 0.31, export: 0.10, days: "weekday" },
      { from: 7, to: 8, import: 0.27, export: 0.10, days: "weekday" },
      { from: 19, to: 23, import: 0.27, export: 0.10, days: "weekday" },
      { from: 7, to: 23, import: 0.27, export: 0.10, days: "saturday" },
    ],
  },
  fr_hchp: {
    label: "France Heures Creuses / Pleines",
    country: "FR", currency: "€", import_price: 0.27, export_price: 0.13,
    windows: [
      { from: 22, to: 6, import: 0.20, export: 0.13, days: "all" },
    ],
  },
};

/**
 * Per 15-minute step import and export prices for the chosen tariff, or null for the flat
 * tariff (one price all year, the original model).
 * - daynight: import_price by day, night_price between night_from and night_to; export flat.
 * - tou: multi-window Time-of-Use schedule (preset key in TOU_PRESETS or array of window rules)
 *   supporting asymmetric import/export prices, weekday/weekend/saturday/sunday schedules, quarter-hour
 *   window edges (17.5 = 17:30) and winter/summer windows (summer = Daylight Saving Time days).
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
  if (input.tariff === "tou") {
    const preset = typeof input.tou_schedule === "string" ? TOU_PRESETS[input.tou_schedule] : null;
    const windows = Array.isArray(input.tou_schedule) ? input.tou_schedule : preset ? preset.windows : null;
    if (windows && windows.length) {
      const baseImp = preset ? preset.import_price : input.import_price;
      const baseExp = preset ? preset.export_price : input.export_price;
      const imp = new Float64Array(n), exp = new Float64Array(n);
      // Precompute one day of quarter-hours per day type: [weekday, saturday, sunday] x [winter, summer].
      const table = (summer, dayType) => ({
        summer, dayType,
        imp: new Float64Array(STEPS_PER_DAY).fill(baseImp),
        exp: new Float64Array(STEPS_PER_DAY).fill(baseExp),
      });
      const winterTables = [table(false, "weekday"), table(false, "saturday"), table(false, "sunday")];
      const summerTables = [table(true, "weekday"), table(true, "saturday"), table(true, "sunday")];
      const matchDay = (dMode, dayType) =>
        dMode === "all" ||
        dMode === dayType ||
        (dMode === "weekend" && (dayType === "saturday" || dayType === "sunday"));
      for (const w of windows) {
        if (!w || typeof w !== "object") continue;
        const from = Number(w.from), to = Number(w.to);
        const wImp = Number(w.import);
        const wExp = w.export != null ? Number(w.export) : null;
        if (!Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(wImp)) continue;
        const dMode = w.days || "all", sMode = w.season || "all";
        for (const t of [...winterTables, ...summerTables]) {
          if (!matchDay(dMode, t.dayType)) continue;
          if (sMode !== "all" && sMode !== (t.summer ? "summer" : "winter")) continue;
          for (let s = 0; s < STEPS_PER_DAY; s++) {
            const h = s * STEP_H;
            const hit = (from === 0 && to >= 24) || (from < to ? (h >= from && h < to) : from > to ? (h >= from || h < to) : false);
            if (!hit) continue;
            t.imp[s] = wImp;
            if (wExp !== null && Number.isFinite(wExp)) t.exp[s] = wExp;
          }
        }
      }
      const holidayList = Array.isArray(input.tou_holidays)
        ? input.tou_holidays
        : (preset && Array.isArray(preset.holidays) ? preset.holidays : null);
      const holidaySet = holidayList && holidayList.length ? new Set(holidayList) : null;
      for (let d = 0; d < DAYS; d++) {
        const wd = (d + 3) % 7; // 0=Mon..4=Fri, 5=Sat, 6=Sun
        const dtIdx = (holidaySet && holidaySet.has(d)) ? 2 : (wd === 5 ? 1 : wd === 6 ? 2 : 0);
        const t = (isDstDay(d, input.hemisphere) ? summerTables : winterTables)[dtIdx];
        const base = d * STEPS_PER_DAY;
        for (let s = 0; s < STEPS_PER_DAY; s++) {
          imp[base + s] = t.imp[s];
          exp[base + s] = t.exp[s] - fee;
        }
      }
      return { imp, exp };
    }
  }
  if (input.tariff === "dynamic" && input.spot_prices && input.spot_prices.length >= DAYS * 24) {
    const spot = input.spot_prices;
    const isQuarterHour = spot.length >= n;
    const shiftSpotDst = input.dst !== false && !input.spot_prices_dst;
    const hemi = input.hemisphere || "north";
    const aligned = new Float64Array(n);
    for (let d = 0; d < DAYS; d++) {
      const dstBack = shiftSpotDst && isDstDay(d, hemi);
      const base = d * STEPS_PER_DAY;
      for (let s = 0; s < STEPS_PER_DAY; s++) {
        const i = base + s;
        if (isQuarterHour) {
          aligned[i] = spot[dstBack ? Math.max(0, i - 4) : i];
        } else {
          const h = i >> 2;
          aligned[i] = spot[dstBack ? Math.max(0, h - 1) : h];
        }
      }
    }
    const imp = new Float64Array(n), exp = new Float64Array(n);
    if (input.spot_mode === "direct") {
      const vatImp = 1 + Math.max(0, Number(input.spot_vat_pct) || 0) / 100;
      const vatExp = 1 + Math.max(0, Number(input.spot_export_vat_pct) || 0) / 100;
      const eTax = Math.max(0, Number(input.energy_tax) || 0);
      const impM = Number(input.import_markup) || 0;
      const expM = Number(input.export_markup) || 0;
      for (let i = 0; i < n; i++) {
        const p = aligned[i];
        imp[i] = p * vatImp + eTax + impM;
        exp[i] = p * vatExp - expM - fee;
      }
      return { imp, exp };
    }
    let sum = 0;
    for (let i = 0; i < n; i++) sum += aligned[i];
    const avg = sum / n;
    const addImp = input.import_price - avg, addExp = input.export_price - fee - avg;
    for (let i = 0; i < n; i++) {
      const p = aligned[i];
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
function heatingElectricWeight(day, hemisphere = "north", tempFn = null) {
  const t = tempFn ? tempFn(day) : dailyOutdoorTemp(day, hemisphere);
  return Math.max(0, 15.5 - t) / heatPumpCop(t);
}
// Cooling Degree Days: active only on warm/hot summer days and heatwaves.
function coolingWeight(day, hemisphere = "north", tempFn = null) {
  const t = tempFn ? tempFn(day) : dailyOutdoorTemp(day, hemisphere);
  return Math.pow(Math.max(0, t - 18.5), 1.4);
}
const flatSeason = () => 1;

/** Convert an optional 365-day or 8760-hour local outdoor temperature array into 365 daily means (°C). */
export function resolveLocalTemp(localTemp) {
  if (!localTemp || !localTemp.length) return null;
  if (localTemp.length >= DAYS * 24) {
    const out = new Float64Array(DAYS);
    for (let d = 0; d < DAYS; d++) {
      let s = 0, cnt = 0;
      const off = d * 24;
      for (let h = 0; h < 24; h++) {
        const v = Number(localTemp[off + h]);
        if (Number.isFinite(v) && v > -90 && v < 70) { s += v; cnt++; }
      }
      out[d] = cnt > 0 ? s / cnt : 10;
    }
    return out;
  }
  if (localTemp.length >= DAYS) {
    const out = new Float64Array(DAYS);
    for (let d = 0; d < DAYS; d++) {
      const v = Number(localTemp[d]);
      out[d] = Number.isFinite(v) && v > -90 && v < 70 ? v : 10;
    }
    return out;
  }
  return null;
}

/**
 * Compute climate-adjusted battery degradation and cold-weather self-heating energy for
 * `battery_location`:
 * - "indoor" (default): conditioned 18–22 °C, zero climate wear penalty, zero heater draw.
 * - "garage": thermally buffered unheated garage/shed (warmer in hot summers, cooler in winter).
 * - "outdoor": exterior wall/cabinet exposed to local ambient temperatures (Arrhenius heat aging
 *   above 22 °C and LFP freeze-protection self-heating + cold-charge stress below 2 °C / 0 °C).
 * Uses real `local_temp` (e.g. NASA POWER) when provided, otherwise `dailyOutdoorTemp()`.
 */
export function batteryClimate(raw = {}, batteryKwh = null) {
  const input = { ...DEFAULTS, ...raw };
  const loc = input.battery_location === "garage" || input.battery_location === "outdoor" ? input.battery_location : "indoor";
  const baseDeg = Math.max(0, Math.min(20, Number(input.battery_degradation_pct ?? DEFAULTS.battery_degradation_pct)));
  const cap = batteryKwh != null ? Math.max(0, Number(batteryKwh) || 0) : Math.max(0, Number(input.battery_kwh) || 0);
  if (loc === "indoor") {
    return {
      location: "indoor",
      avgTempC: 20,
      minTempC: 18,
      maxTempC: 22,
      hotDays: 0,
      freezingDays: 0,
      baseDegradationPct: baseDeg,
      effectiveDegradationPct: baseDeg,
      climateWearPenaltyPct: 0,
      heaterKwhYear: 0,
    };
  }
  const localDaily = resolveLocalTemp(input.local_temp);
  const hemi = input.hemisphere || "north";
  let sumT = 0, minT = Infinity, maxT = -Infinity;
  let hotDays = 0, freezingDays = 0;
  let arrhSum = 0;
  let coldDegDays = 0;

  for (let d = 0; d < DAYS; d++) {
    const outT = localDaily ? localDaily[d] : dailyOutdoorTemp(d, hemi);
    // Garage buffers winter cold toward house thermal mass (~45% toward 18 °C), while in summer
    // heat it traps inverter/roof warmth instead of cooling down. Outdoor follows ambient + solar cabinet warmth.
    const cellEnvT = loc === "garage"
      ? (outT < 20 ? 0.55 * outT + 0.45 * 18 : 0.85 * outT + 0.15 * 20 + (outT > 24 ? 2.5 : 0))
      : outT + (outT > 24 ? 3.0 : 0);
    sumT += cellEnvT;
    if (cellEnvT < minT) minT = cellEnvT;
    if (cellEnvT > maxT) maxT = cellEnvT;
    if (cellEnvT > 28) hotDays++;
    if (cellEnvT < 0) freezingDays++;
    if (cellEnvT > 22) {
      // Arrhenius calendar-aging factor (Ea/R ≈ 4200 K, ~1.55x at 30 °C, ~2.25x at 38 °C, capped at 3.5x).
      const f = Math.exp(4200 * (1 / 295.15 - 1 / (cellEnvT + 273.15)));
      arrhSum += Math.min(3.5, Math.max(1, f));
    } else {
      arrhSum += 1;
    }
    if (cellEnvT < 2) coldDegDays += (2 - cellEnvT);
  }
  const hotFactor = arrhSum / DAYS;
  const hotExtra = baseDeg * 0.6 * Math.max(0, hotFactor - 1);
  const coldExtra = Math.min(1.2, freezingDays * 0.008);
  const climateWearPenaltyPct = Math.min(6.0, hotExtra + coldExtra);
  const effectiveDegradationPct = Math.min(20, baseDeg + climateWearPenaltyPct);
  // Thermostatic LFP freeze-protection pad (~0.04 kWh per kWh capacity per degree-day below 2 °C).
  const heaterKwhYear = cap > 0 ? cap * coldDegDays * 0.04 : 0;

  return {
    location: loc,
    avgTempC: sumT / DAYS,
    minTempC: minT,
    maxTempC: maxT,
    hotDays,
    freezingDays,
    baseDegradationPct: baseDeg,
    effectiveDegradationPct,
    climateWearPenaltyPct,
    heaterKwhYear,
  };
}

function simulateBlackoutSurvival(sun, batteryKwh, startSocKwh, startDay, hours, essentialKw, maxStepKwh, roundTrip = BATTERY.roundTrip) {
  const totalSteps = Math.max(1, Math.round(hours * 4));
  if (!(batteryKwh > 0) || !(essentialKw > 0)) return 0;
  const eff = Math.sqrt(Math.max(0.6, Math.min(0.98, roundTrip)));
  let soc = Math.max(0, Math.min(batteryKwh, startSocKwh));
  const stepLoad = essentialKw * STEP_H;
  const n = DAYS * STEPS_PER_DAY;
  // Start blackout at 18:00 (realistic worst-case right after sunset).
  const offset = startDay * STEPS_PER_DAY + 72;
  for (let k = 0; k < totalSteps; k++) {
    const p = sun[(offset + k) % n];
    const direct = Math.min(stepLoad, p);
    const surplus = p - direct;
    const deficit = stepLoad - direct;
    if (surplus > 0) {
      const room = (batteryKwh - soc) / eff;
      const take = Math.min(surplus, room, maxStepKwh);
      soc += take * eff;
    } else if (deficit > 0) {
      const avail = Math.min(soc * eff, maxStepKwh);
      if (avail + 1e-9 < deficit) {
        const frac = deficit > 0 ? Math.max(0, avail / deficit) : 0;
        return (k + frac) * STEP_H;
      }
      soc = Math.max(0, soc - deficit / eff);
    }
  }
  return totalSteps * STEP_H;
}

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

function addHeatPumpLoad(load, annualKwh, type, prices, tariff, hemi, tempFn = null) {
  if (!(annualKwh > 0)) return;
  const isHybrid = type === "hybrid";
  const isSmart = type === "smart";
  const heatW = new Float64Array(DAYS);
  const dhwW = new Float64Array(DAYS);
  let heatSum = 0, dhwSum = 0;
  for (let d = 0; d < DAYS; d++) {
    const t = tempFn ? tempFn(d) : dailyOutdoorTemp(d, hemi);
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
  const useDynamic = isSmart && (tariff === "dynamic" || tariff === "tou") && !!prices;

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
        const fallback = (tariff === "dynamic" || tariff === "tou") && prices
          ? cheapestStepsOfDay(prices, baseIdx)
          : tariff === "daynight" ? nSteps : EVENING_STEPS;
        placeDailyEnergy(load, baseIdx, rem, fallback, BOILER_MAX_STEP_KWH);
      }
    } else {
      // Night timer (or cheapest hours when on dynamic / TOU tariff).
      const pref = (tariff === "dynamic" || tariff === "tou") && prices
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
        const fallback = (tariff === "dynamic" || tariff === "tou") && prices
          ? cheapestStepsOfDay(prices, baseIdx)
          : tariff === "daynight" ? nSteps : eveStart;
        placeDailyEnergy(load, baseIdx, rem, fallback, maxPerStep);
      }
    } else if (mode === "smart" && (tariff === "dynamic" || tariff === "tou") && prices) {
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
 * Deterministic daily cloud transmittance factor (0.15..1.55, daily CV ≈ 0.39) calibrated against
 * multi-year mid-latitude irradiance (KNMI De Bilt 2025–2026) and rooftop inverter output:
 * realistic overcast stretches and bright spells while keeping annual solar yield exact.
 */
export function dailySolarCloud(day, hemisphere = "north") {
  const d = seasonDay(day, hemisphere);
  const w =
    0.39 * Math.sin((2 * Math.PI * 19 * d) / DAYS + 0.5) +
    0.30 * Math.cos((2 * Math.PI * 31 * d) / DAYS + 1.8) +
    0.24 * Math.sin((2 * Math.PI * 53 * d) / DAYS + 2.9) +
    0.18 * Math.cos((2 * Math.PI * 89 * d) / DAYS + 0.3);
  return Math.max(0.15, Math.min(1.55, 0.96 + w));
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

/**
 * Relative seasonal solar incidence factor for roof tilt `tiltDeg` (0..90°) vs the reference
 * 35° mid-latitude roof. Steeper roofs catch relatively more low winter sun and less summer noon;
 * flatter roofs catch relatively more high summer sun. Returns 1.0 at the default 35° tilt.
 */
export function tiltSeasonFactor(day, tiltDeg = 35, orientation = "south", hemisphere = "north") {
  const beta = Number.isFinite(Number(tiltDeg)) ? Math.max(0, Math.min(90, Number(tiltDeg))) : 35;
  if (Math.abs(beta - 35) < 0.1) return 1;
  const DEG = Math.PI / 180;
  const d = seasonDay(day, hemisphere);
  const phi = 48 * DEG;
  const decl = 23.45 * DEG * Math.sin((2 * Math.PI * (284 + d + 1)) / DAYS);
  const zen = phi - decl; // noon zenith angle at mid-latitude
  const poa = (bDeg) => {
    const b = bDeg * DEG;
    const beam = Math.max(0.06, Math.cos(zen - b));
    const diff = (1 + Math.cos(b)) * 0.5;
    return 0.65 * beam + 0.35 * diff;
  };
  const ratio = poa(beta) / Math.max(0.1, poa(35));
  // Equator-facing planes get the full seasonal tilt shift; east/west/flat see ~40% of it.
  const weight = orientation === "south" ? 1 : 0.4;
  return 1 + (ratio - 1) * weight;
}

function addRoofPlane(sun, kwp, yieldPerKwp, orientation, hemi, useWeather, useDst, localSolar, tiltDeg = 35, shadingPct = 0) {
  if (!(kwp > 0)) return;
  const n = DAYS * STEPS_PER_DAY;
  const shade = Math.max(0, Math.min(60, Number(shadingPct) || 0)) / 100;
  const annualPv = kwp * yieldPerKwp * (1 - shade);
  if (!(annualPv > 0)) return;
  const plane = new Float64Array(n);
  let sum = 0;
  const hasLocal = !!(localSolar && localSolar.length >= DAYS * 24);
  for (let d = 0; d < DAYS; d++) {
    const cloud = useWeather ? dailySolarCloud(d, hemi) : 1;
    const tiltF = tiltSeasonFactor(d, tiltDeg, orientation, hemi);
    const len = dayLengthHours(d, hemi);
    const noon = useDst && isDstDay(d, hemi) ? 13 : 12;
    const rise = noon - len / 2, set = noon + len / 2;
    for (let s = 0; s < STEPS_PER_DAY; s++) {
      let w = 0;
      const hour = s / 4 + 0.125;
      const x = hour > rise && hour < set ? (hour - rise) / len : -1;
      if (hasLocal) {
        const hIdx = d * 24 + (s >> 2);
        const cur = Math.max(0, Number(localSolar[hIdx]) || 0);
        const nxt = Math.max(0, Number(localSolar[Math.min(DAYS * 24 - 1, hIdx + 1)]) || 0);
        const frac = (s & 3) * 0.25;
        w = cur + (nxt - cur) * frac;
        if (w > 0 && orientation !== "flat" && x >= 0) {
          const flatW = orientationFactor(x, "flat");
          const oriRatio = flatW > 0.05 ? Math.max(0.35, Math.min(2.0, orientationFactor(x, orientation) / flatW)) : 1;
          w *= oriRatio;
        }
        w *= tiltF;
      } else {
        w = solarShape(d, hour, hemi, orientation, useDst) * cloud * tiltF;
      }
      if (w > 0 && shade > 0 && x >= 0) {
        // Trees and nearby roofs block low-angle morning/evening sun more strongly than high midday sun.
        w *= 1 - 0.35 * shade * (1 - Math.sin(Math.PI * x));
      }
      plane[d * STEPS_PER_DAY + s] = w;
      sum += w;
    }
  }
  const scale = sum > 0 ? annualPv / sum : 0;
  for (let i = 0; i < n; i++) sun[i] += plane[i] * scale;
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
  const yieldKwh = input.yield_kwh_per_kwp ?? DEFAULTS.yield_kwh_per_kwp;
  const tilt1 = input.pv_tilt ?? DEFAULTS.pv_tilt;
  const tilt2 = input.pv2_tilt ?? DEFAULTS.pv2_tilt;
  const shading = input.pv_shading_pct ?? DEFAULTS.pv_shading_pct;

  // Solar first so real-time PV-surplus appliances (solar boiler diverter, solar EV charger)
  // see genuine quarter-hour surplus rather than a fixed midday clock.
  addRoofPlane(sun, input.pv_kwp || 0, yieldKwh, orientation, hemi, useWeather, useDst, input.local_solar, tilt1, shading);
  addRoofPlane(sun, Math.max(0, Number(input.pv2_kwp) || 0), yieldKwh, input.pv2_orientation || "west", hemi, useWeather, useDst, input.local_solar, tilt2, shading);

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
  const localDailyT = resolveLocalTemp(input.local_temp);
  const tempFn = localDailyT ? (d) => localDailyT[d] : null;
  const coolFn = (d, h) => coolingWeight(d, h, tempFn);
  const heatFn = (d, h) => heatingElectricWeight(d, h, tempFn);

  addHeatPumpLoad(load, input.heat_pump_kwh, input.heat_pump_type || "all_electric", stepP, tariff, hemi, tempFn);
  addApplianceLoad(load, input.ac_kwh, AC_SHAPE, coolFn, hemi);
  if (input.other_kwh > 0) {
    const pat = input.other_pattern || "constant";
    const shape = pat === "daytime" ? EV_SHAPES.daytime : pat === "evening" ? EV_SHAPES.evening : pat === "summer" ? AC_SHAPE : CONSTANT_SHAPE;
    const seas = pat === "summer" ? coolFn : pat === "winter" ? heatFn : flatSeason;
    addApplianceLoad(load, input.other_kwh, shape, seas, hemi);
  }
  addBoilerLoad(load, sun, input.boiler_kwh, input.boiler_mode || "standard", stepP, tariff, input.night_from ?? 23, input.night_to ?? 7, hemi);
  addEvLoad(load, sun, input.ev_kwh, input.ev_charging || "evening", input.ev_power_kw ?? 7.4, stepP, tariff, input.night_from ?? 23, input.night_to ?? 7, hemi);

  return { load, sun, measuredSun };
}

/**
 * Rolling 14:00 day-ahead Dynamic Programming (Bellman) planner for `dispatch_mode: "optimal"`.
 * Plans over `H` quarter-hour steps (up to 34 h: today 14:00..23:45 + tomorrow 00:00..23:45)
 * using published day-ahead prices plus strictly causal trailing 7-day average load AND solar
 * forecasts (zero future-load or future-solar cheating). Evaluates exact continuous piecewise-
 * linear kinks plus grid kinks so small 15-min loads on large 20-100 kWh batteries suffer zero
 * discretization loss.
 *
 * When `taxRefund > 0 && allowGridExport`, runs a clean 2-pass pool separation:
 *   Pass 1 (`V`): exact value-to-go WITHOUT tax refund (solar storage, home load, tax-free export),
 *                 so stored solar is never overvalued by a refund it cannot receive.
 *   Pass 2 (`Vgrid`): exact value-to-go for grid-originated kWh ONLY (charged strictly from grid
 *                     within residual headroom left after forecast solar, eligible for `pExp + taxRefund`).
 */
function planOptimalHorizon(load, sun, prices, startIdx, horizon, execSteps, span, maxStep, eff, allowGridExport, taxRefund, curtailNeg, maxExportStep, peakLimitStep, cycleWear, initSolarSoc = 0) {
  const S = 20;
  const stride = S + 1;
  const stepKwh = span / S;
  const n = load.length;
  const H = Math.min(horizon, n - startIdx);
  const storeSteps = Math.min(execSteps + 1, H + 1);
  const needGridPass = allowGridExport && taxRefund > 0;
  const baseStoreLen = needGridPass ? H + 1 : storeSteps;
  const Vstore = new Float64Array(baseStoreLen * stride);
  let vNext = new Float64Array(stride);
  let vCurr = new Float64Array(stride);

  // Terminal salvage value at end of horizon: average import price of last 24h × eff × 0.85
  // (prevents artificially dumping the battery at 23:45 tomorrow).
  let pSum = 0, pCnt = 0;
  const tailStart = Math.max(startIdx, startIdx + H - STEPS_PER_DAY);
  for (let idx = tailStart; idx < startIdx + H; idx++) { pSum += prices.imp[idx]; pCnt++; }
  const termVal = pCnt > 0 ? Math.max(0, (pSum / pCnt) * eff * 0.85) : 0;
  for (let s = 0; s <= S; s++) vNext[s] = -s * stepKwh * termVal;
  if (H < baseStoreLen) Vstore.set(vNext, H * stride);

  const interp = (arr, socKwh) => {
    const u = socKwh / stepKwh;
    if (u <= 0) return arr[0];
    if (u >= S) return arr[S];
    const lo = Math.floor(u);
    const frac = u - lo;
    return arr[lo] + (arr[lo + 1] - arr[lo]) * frac;
  };

  // Precompute strictly causal trailing 7-day average load AND solar forecasts (days < startDay only).
  const fLoad = new Float64Array(H);
  const fSun = new Float64Array(H);
  const startDay = Math.floor(startIdx / STEPS_PER_DAY);
  for (let k = 0; k < H; k++) {
    const stepInDay = (startIdx + k) % STEPS_PER_DAY;
    if (startDay === 0) {
      fLoad[k] = load[stepInDay];
      fSun[k] = sun[stepInDay];
    } else {
      let sumL = 0, sumS = 0, cnt = 0;
      const fromD = Math.max(0, startDay - 7);
      for (let d = fromD; d < startDay; d++) {
        const pIdx = d * STEPS_PER_DAY + stepInDay;
        sumL += load[pIdx];
        sumS += sun[pIdx];
        cnt++;
      }
      fLoad[k] = cnt > 0 ? sumL / cnt : load[stepInDay];
      fSun[k] = cnt > 0 ? sumS / cnt : sun[stepInDay];
    }
  }

  const maxDeltaStates = Math.min(S, Math.ceil((maxStep * eff) / stepKwh) + 1);
  const candBuf = new Float64Array(6 + 2 * maxDeltaStates + 1);

  // ---- Pass 1: Baseline value-to-go WITHOUT tax refund (exact for solar + home load + tax-free export) ----
  for (let k = H - 1; k >= 0; k--) {
    const idx = startIdx + k;
    const net = fLoad[k] - fSun[k];
    const def = net > 0 ? net : 0;
    const sur = net < 0 ? -net : 0;
    const pImp = prices.imp[idx];
    const rawExp = prices.exp[idx];
    const pExp = (curtailNeg && rawExp < 0) ? 0 : rawExp;
    const pSell = pExp; // Never credit solar pool with energy-tax refund
    const maxChgSoc = maxStep * eff;
    const maxDisSoc = allowGridExport ? maxStep / eff : Math.min(maxStep, def) / eff;
    const gridHeadroom = peakLimitStep > 0 ? Math.max(0, peakLimitStep - def) : Infinity;

    for (let s = 0; s <= S; s++) {
      const soc0 = s * stepKwh;
      let nc = 0;
      const push = (v) => {
        const c = v < 0 ? 0 : (v > span ? span : v);
        candBuf[nc++] = c;
      };
      // Exact continuous piecewise-linear kinks of single-step cost:
      push(soc0);
      if (sur > 0) push(soc0 + Math.min(sur, maxStep) * eff);
      const maxTotIn = Math.min(maxStep, sur + gridHeadroom);
      if (maxTotIn > 0) push(soc0 + maxTotIn * eff);
      if (def > 0) push(soc0 - Math.min(def, maxStep) / eff);
      if (allowGridExport && maxDisSoc > 0) push(soc0 - maxDisSoc);
      // Plus reachable grid kinks of V_next:
      const sMin = Math.max(0, s - maxDeltaStates);
      const sMax = Math.min(S, s + maxDeltaStates);
      for (let s2 = sMin; s2 <= sMax; s2++) {
        const target = s2 * stepKwh;
        const dSoc = target - soc0;
        if (dSoc >= -maxDisSoc - 1e-9 && dSoc <= maxChgSoc + 1e-9) push(target);
      }

      let best = Infinity;
      for (let c = 0; c < nc; c++) {
        const soc1 = candBuf[c];
        const dSoc = soc1 - soc0;
        let stepCost;
        if (dSoc >= 0) {
          const inKwh = dSoc / eff;
          if (inKwh > maxStep + 1e-9) continue;
          const fromSun = Math.min(sur, inKwh);
          const gridIn = inKwh - fromSun;
          if (gridIn > gridHeadroom + 1e-9) continue;
          const remSun = Math.min(maxExportStep, sur - fromSun);
          stepCost = (def + gridIn) * pImp - remSun * pExp + cycleWear * dSoc;
        } else {
          const outKwh = (-dSoc) * eff;
          if (outKwh > maxStep + 1e-9) continue;
          const toHome = Math.min(def, outKwh);
          const toGrid = outKwh - toHome;
          if (toGrid > 1e-9 && !allowGridExport) continue;
          const remDef = def - toHome;
          const expSun = Math.min(maxExportStep, sur);
          const expBat = Math.min(Math.max(0, maxExportStep - expSun), toGrid);
          stepCost = remDef * pImp - expSun * pExp - expBat * pSell + cycleWear * (-dSoc);
        }
        const tot = stepCost + interp(vNext, soc1);
        if (tot < best) best = tot;
      }
      vCurr[s] = best;
    }

    const tmp = vNext;
    vNext = vCurr;
    vCurr = tmp;
    if (k < baseStoreLen) Vstore.set(vNext, k * stride);
  }

  if (!needGridPass) return { V: Vstore, Vgrid: null, S, stride, stepKwh };

  // ---- Pass 2: Grid-originated arbitrage pool (strictly grid-charged kWh eligible for taxRefund) ----
  // Forward-roll forecast solar occupancy under Pass 1 so grid-to-grid arbitrage never crowds out free solar.
  const baseMv = (kNext, uSoc) => {
    const off = kNext * stride;
    const u = Math.max(0, Math.min(S - 1e-9, uSoc / stepKwh));
    const lo = Math.floor(u);
    return (Vstore[off + lo] - Vstore[off + lo + 1]) / stepKwh;
  };
  const remCap = new Float64Array(H + 1);
  const remDef = new Float64Array(H);
  const remExpCap = new Float64Array(H);
  let sSol = Math.min(span, Math.max(0, initSolarSoc));
  remCap[0] = Math.max(0, span - sSol);
  for (let k = 0; k < H; k++) {
    const idx = startIdx + k;
    const net = fLoad[k] - fSun[k];
    let def = net > 0 ? net : 0;
    let sur = net < 0 ? -net : 0;
    let chg = 0;
    if (sur > 0 && sSol < span - 1e-9) {
      const take = Math.min(sur, (span - sSol) / eff, maxStep);
      sSol += take * eff;
      sur -= take;
      chg = take;
    }
    let dis = 0;
    const pImp = prices.imp[idx];
    const rawExp = prices.exp[idx];
    const pExp = (curtailNeg && rawExp < 0) ? 0 : rawExp;
    if (def > 0 && chg === 0 && sSol > 1e-9) {
      const vh = baseMv(k + 1, Math.max(0, sSol - 1e-6));
      if (pImp > vh / eff + cycleWear) {
        const give = Math.min(def, sSol * eff, maxStep);
        sSol = Math.max(0, sSol - give / eff);
        def -= give;
        dis += give;
      }
    }
    if (chg === 0 && pExp > 0 && sSol > 1e-9 && dis < maxStep - 1e-9) {
      const vh = baseMv(k + 1, Math.max(0, sSol - 1e-6));
      if (pExp * eff > vh + cycleWear) {
        const expRoom = maxExportStep < Infinity ? Math.max(0, maxExportStep - sur) : Infinity;
        const give = Math.min(sSol * eff, maxStep - dis, expRoom);
        sSol = Math.max(0, sSol - give / eff);
        sur += give;
      }
    }
    remCap[k + 1] = Math.max(0, span - sSol);
    remDef[k] = def;
    remExpCap[k] = maxExportStep < Infinity ? Math.max(0, maxExportStep - sur) : Infinity;
  }

  const VgridStore = new Float64Array(storeSteps * stride);
  vNext.fill(0);
  for (let s = 0; s <= S; s++) vNext[s] = -s * stepKwh * termVal;
  if (H < storeSteps) VgridStore.set(vNext, H * stride);

  for (let k = H - 1; k >= 0; k--) {
    const idx = startIdx + k;
    const def = remDef[k];
    const pImp = prices.imp[idx];
    const rawExp = prices.exp[idx];
    const pExp = (curtailNeg && rawExp < 0) ? 0 : rawExp;
    const pSellGrid = pExp + taxRefund;
    const capNext = remCap[k + 1];
    const expCap = remExpCap[k];
    const gridHeadroom = peakLimitStep > 0 ? Math.max(0, peakLimitStep - def) : Infinity;
    const maxChgSoc = Math.min(maxStep, gridHeadroom) * eff;
    const maxDisSoc = maxStep / eff;

    for (let s = 0; s <= S; s++) {
      const soc0 = s * stepKwh;
      // Strictly respect forecast solar headroom `capNext` (only exceed if physically unable to discharge faster).
      const minReach = Math.max(0, soc0 - maxDisSoc);
      const hiBound = Math.max(capNext, minReach);
      let nc = 0;
      const push = (v) => {
        const c = v < minReach ? minReach : (v > hiBound ? hiBound : v);
        candBuf[nc++] = c;
      };
      if (soc0 <= hiBound) push(soc0);
      if (capNext > soc0 && maxChgSoc > 0) push(Math.min(capNext, soc0 + maxChgSoc));
      if (def > 0) push(soc0 - Math.min(def, maxStep) / eff);
      if (maxDisSoc > 0) push(minReach);
      push(Math.max(minReach, Math.min(hiBound, capNext)));
      const sMin = Math.max(0, s - maxDeltaStates);
      const sMax = Math.min(S, s + maxDeltaStates);
      for (let s2 = sMin; s2 <= sMax; s2++) {
        const target = s2 * stepKwh;
        const dSoc = target - soc0;
        if (dSoc >= -maxDisSoc - 1e-9 && dSoc <= maxChgSoc + 1e-9 && target <= hiBound + 1e-9) {
          push(target);
        }
      }

      // Opportunity cost if gridSoc physically spills into forecast solar space (displaced solar dumped at pExp)
      const crowdCost = Math.max(0, baseMv(k + 1, Math.max(0, span - 1e-6)) - pExp / eff);
      let best = Infinity;
      for (let c = 0; c < nc; c++) {
        const soc1 = candBuf[c];
        const dSoc = soc1 - soc0;
        let stepCost;
        if (dSoc >= 0) {
          if (soc1 > capNext + 1e-9 && dSoc > 1e-9) continue;
          const gridIn = dSoc / eff;
          if (gridIn > maxStep + 1e-9 || gridIn > gridHeadroom + 1e-9) continue;
          stepCost = (def + gridIn) * pImp + cycleWear * dSoc;
        } else {
          const outKwh = (-dSoc) * eff;
          if (outKwh > maxStep + 1e-9) continue;
          const toHome = Math.min(def, outKwh);
          const toGrid = Math.min(expCap, outKwh - toHome);
          const remD = def - toHome;
          stepCost = remD * pImp - toGrid * pSellGrid + cycleWear * (-dSoc);
        }
        const spill = Math.max(0, soc1 - capNext);
        const tot = stepCost + spill * crowdCost + interp(vNext, soc1);
        if (tot < best) best = tot;
      }
      vCurr[s] = best;
    }

    const tmp = vNext;
    vNext = vCurr;
    vCurr = tmp;
    if (k < storeSteps) VgridStore.set(vNext, k * stride);
  }
  return { V: Vstore, Vgrid: VgridStore, S, stride, stepKwh };
}

/**
 * Dispatch one year: solar covers load first, surplus charges the battery,
 * battery covers deficits, the rest is exported / imported.
 */
export function dispatch(load, sun, batteryKwh, prices = null, opts = null) {
  const n = load.length;
  const cap = batteryKwh;
  const minSocPct = opts && opts.minSocPct != null && Number.isFinite(Number(opts.minSocPct))
    ? Math.max(0, Math.min(20, Number(opts.minSocPct)))
    : BATTERY.minSocPct;
  const minSoc = (minSocPct / 100) * cap;
  const backupReservePct = opts && Number(opts.backupReservePct) > 0 ? Math.min(100, Number(opts.backupReservePct)) : 0;
  const backupReserveKwh = cap * (backupReservePct / 100);
  const normalMinSoc = Math.max(minSoc, backupReserveKwh);
  const outageMask = opts && opts.outageMask && opts.outageMask.length >= n ? opts.outageMask : null;
  const customBatKw = opts && Number(opts.batteryMaxKw) > 0 ? Math.min(100, Number(opts.batteryMaxKw)) : 0;
  const maxEnergyPerStep = cap > 0 ? (customBatKw > 0 ? customBatKw : cap * BATTERY.powerFactorC) * STEP_H : 0;
  const curtailNeg = !!(opts && opts.curtailNegative);
  const flatNetExport = opts && opts.flatNetExport != null && Number.isFinite(Number(opts.flatNetExport)) ? Number(opts.flatNetExport) : null;
  const maxExportStep = opts && opts.maxExportKw != null && opts.maxExportKw !== "" && Number.isFinite(Number(opts.maxExportKw)) && Number(opts.maxExportKw) >= 0
    ? Number(opts.maxExportKw) * STEP_H
    : Infinity;
  const batRoundTrip = opts && opts.roundTrip != null && Number.isFinite(Number(opts.roundTrip))
    ? Math.max(0.6, Math.min(0.98, Number(opts.roundTrip)))
    : BATTERY.roundTrip;
  const eff = Math.sqrt(batRoundTrip);
  const v2hCap = opts && opts.v2hKwh > 0 ? Number(opts.v2hKwh) : 0;
  const v2hMaxStep = v2hCap > 0 ? Math.max(1.4, Math.min(22, Number(opts.v2hPowerKw) || 7.4)) * STEP_H : 0;
  const v2hSchedule = (opts && opts.v2hSchedule) || "workdays";
  const v2hEff = Math.sqrt(V2H_ROUND_TRIP);
  const hasStorage = cap > 0 || v2hCap > 0;
  const peakTargetKw = opts && opts.peakTargetKw > 0 ? Number(opts.peakTargetKw) : 0;
  const peakLimitStep = peakTargetKw > 0 ? peakTargetKw * STEP_H : 0;
  // Reserve energy proportional to actual excess peak power, exclusively for peak shaving.
  const reqReserve = opts && opts.peakReserveKwh > 0 ? Number(opts.peakReserveKwh) : 0;
  const fullPeakReserveSoc = peakLimitStep > 0 && cap > 0
    ? normalMinSoc + Math.min(cap - normalMinSoc, reqReserve > 0 ? reqReserve / eff : Math.min(0.25 * (cap - normalMinSoc), 1.5))
    : normalMinSoc;
  let peakReserveSoc = fullPeakReserveSoc;
  const v2hPeakReserve = peakLimitStep > 0 && v2hCap > 0
    ? Math.min(v2hCap, reqReserve > 0 && cap === 0 ? reqReserve / v2hEff : Math.min(0.2 * v2hCap, 2.0))
    : 0;
  const allowGridExport = !!(opts && opts.gridExport && prices && cap > 0);
  const taxRefund = allowGridExport && opts.taxRefundOnExport ? Math.max(0, Number(opts.energyTax) || 0) : 0;
  const margin = opts && opts.margin != null ? Math.max(0, Number(opts.margin)) : GRID_CHARGE_MARGIN;
  const useOptimal = !!(opts && opts.dispatchMode === "optimal" && prices && cap > normalMinSoc + 1e-6);
  const optSpan = cap - normalMinSoc;
  const optCycleWear = Math.max(0.002, margin * 0.05);
  let optPlan = null;
  let optPlanStart = 0;

  // Shadow marginal value (€/kWh stored inside battery) from DP value-to-go table at step offset `k+1`.
  const marginalVal = (plan, nextK, usableSoc, useGrid = false) => {
    const tbl = useGrid ? plan.Vgrid : plan.V;
    if (!tbl) return 0;
    const off = nextK * plan.stride;
    const u = Math.max(0, Math.min(plan.S - 1e-9, usableSoc / plan.stepKwh));
    const lo = Math.floor(u);
    const dv = tbl[off + lo] - tbl[off + lo + 1];
    return dv / plan.stepKwh;
  };

  let soc = peakLimitStep > 0 && cap > 0 ? fullPeakReserveSoc : normalMinSoc, solarSoc = 0;
  let v2hSoc = 0, v2hSolarSoc = 0;
  let produced = 0, consumed = 0, direct = 0, charged = 0, discharged = 0, solarDischarged = 0, exported = 0, imported = 0, curtailed = 0;
  let outageLoad = 0, outageUnmet = 0;
  let gridCharged = 0, gridExported = 0, gridToGridExport = 0, solarToGridExport = 0;
  let v2hCharged = 0, v2hDischarged = 0, v2hSolarDischarged = 0, v2hGridCharged = 0;
  // Time-varying prices: per day a cheap and an expensive threshold. In cheap steps the
  // battery keeps its charge (the grid is cheap) and may top up from the grid when the
  // day's spread pays for the round-trip loss; in other steps it covers the load.
  let low = -Infinity, arbitrage = false;
  let dayMinImp = 0, dayMinExp = 0, highExp = Infinity;
  const dayBuf = prices && hasStorage ? new Float64Array(STEPS_PER_DAY) : null;
  const expBuf = allowGridExport ? new Float64Array(STEPS_PER_DAY) : null;
  // Solar surplus still to come today, per step (the day-ahead prices and the solar forecast are
  // both known a day ahead). Grid charging leaves room for it, so free solar is never pushed out.
  const surplusRest = new Float64Array(prices && hasStorage ? n : 0);
  const deficitRest = new Float64Array(allowGridExport ? n : 0);
  if (prices && hasStorage) {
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
  const outageUnmetSeries = outageMask ? new Float64Array(n) : null;
  let cycles = 0;

  for (let i = 0; i < n; i++) {
    const dayIdx = Math.floor(i / STEPS_PER_DAY);
    const stepInDay = i % STEPS_PER_DAY;
    // Rolling 14:00 day-ahead replan (step 56 = 14:00 CET, after EPEX day-ahead publication).
    if (useOptimal && (i === 0 || stepInDay === 56)) {
      const horizon = i === 0 ? 56 : 136; // initial 14h, then 34h (today 14:00..23:45 + tomorrow 00:00..23:45)
      const execSteps = i === 0 ? 56 : STEPS_PER_DAY;
      optPlan = planOptimalHorizon(load, sun, prices, i, horizon, execSteps, optSpan, maxEnergyPerStep, eff, allowGridExport, taxRefund, curtailNeg, maxExportStep, peakLimitStep, optCycleWear, solarSoc);
      optPlanStart = i;
    }
    if (peakLimitStep > 0 && cap > 0 && stepInDay === 0) {
      // On sunny days leave room for free rooftop solar (it refills the battery before evening peaks);
      // on dark winter days hold the full peak-shaving reserve ready.
      let daySunSurplus = 0;
      for (let k = 0; k < STEPS_PER_DAY; k++) daySunSurplus += Math.max(0, sun[i + k] - load[i + k]);
      peakReserveSoc = Math.max(normalMinSoc, fullPeakReserveSoc - daySunSurplus * eff);
    }
    if (prices && hasStorage && stepInDay === 0) {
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
        highExp = Math.max(q85Exp, maxExp - 0.25 * (maxExp - dayMinExp));
      }
      const rt = cap > 0 ? batRoundTrip : V2H_ROUND_TRIP;
      arbitrage = peakVal * rt - min > margin;
      low = arbitrage
        ? Math.min(min + 0.25 * (max - min), q25, peakVal * rt - margin)
        : -Infinity; // flat day: behave like the flat model
    }
    const cheap = prices ? prices.imp[i] <= low : false;
    const v2hHere = v2hCap > 0 && isV2hPluggedIn(dayIdx, stepInDay >> 2, v2hSchedule);
    const l = load[i], p = sun[i];
    produced += p;
    consumed += l;

    // Grid outage step: no grid import or grid export; dynamic arbitrage disabled.
    if (outageMask && outageMask[i]) {
      outageLoad += l;
      const stepHasStorage = cap > 0 || v2hHere;
      if (!stepHasStorage) {
        // Standard grid-tied PV inverter without battery shuts down during blackouts (anti-islanding).
        curtailed += p;
        outageUnmet += l;
        outageUnmetSeries[i] = l;
        importSeries[i] = 0;
        exportSeries[i] = 0;
        socSeries[i] = 0;
        continue;
      }
      // Hybrid EPS / off-grid island mode: solar powers load directly & charges storage,
      // storage discharges all the way down to 0 kWh (unlocking backup reserve), excess solar is curtailed.
      const used = Math.min(l, p);
      direct += used;
      let surplus = p - used;
      let deficit = l - used;
      let stepCharged = 0;
      let v2hStepCharged = 0;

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
      if (v2hHere && surplus > 0) {
        const room = (v2hCap - v2hSoc) / v2hEff;
        const take = Math.min(surplus, room, v2hMaxStep);
        if (take > 0) {
          v2hSoc += take * v2hEff;
          v2hSolarSoc += take * v2hEff;
          v2hCharged += take;
          surplus -= take;
          v2hStepCharged = take;
        }
      }
      if (deficit > 0) {
        if (cap > 0 && stepCharged === 0) {
          const avail = Math.max(0, soc * eff);
          const give = Math.min(deficit, avail, maxEnergyPerStep);
          if (give > 0) {
            const draw = give / eff;
            const solarFrac = soc > 0 ? Math.min(1, solarSoc / soc) : 0;
            soc = Math.max(0, soc - draw);
            solarSoc = Math.max(0, solarSoc - draw * solarFrac);
            discharged += give;
            solarDischarged += give * solarFrac;
            deficit -= give;
          }
        }
        if (v2hHere && deficit > 0 && v2hStepCharged === 0) {
          const avail = Math.max(0, v2hSoc * v2hEff);
          const give = Math.min(deficit, avail, v2hMaxStep);
          if (give > 0) {
            const draw = give / v2hEff;
            const solarFrac = v2hSoc > 0 ? Math.min(1, v2hSolarSoc / v2hSoc) : 0;
            v2hSoc = Math.max(0, v2hSoc - draw);
            v2hSolarSoc = Math.max(0, v2hSolarSoc - draw * solarFrac);
            v2hDischarged += give;
            v2hSolarDischarged += give * solarFrac;
            deficit -= give;
          }
        }
      }
      if (surplus > 0) curtailed += surplus;
      if (deficit > 0) {
        outageUnmet += deficit;
        outageUnmetSeries[i] = deficit;
      }
      importSeries[i] = 0;
      exportSeries[i] = 0;
      socSeries[i] = cap > 0 ? soc / cap : (v2hCap > 0 ? v2hSoc / v2hCap : 0);
      continue;
    }

    const used = Math.min(l, p);
    direct += used;
    let surplus = p - used;
    let deficit = l - used;
    let stepCharged = 0;
    let stepDischarged = 0;
    let v2hStepCharged = 0;
    let v2hStepDischarged = 0;

    // 1. Solar surplus charges stationary battery first, then parked V2H car battery.
    if (cap > 0 && surplus > 0) {
      const effStepExp = prices ? (curtailNeg && prices.exp[i] < 0 ? 0 : prices.exp[i]) : 0;
      const shouldStoreSun = !useOptimal || (marginalVal(optPlan, i - optPlanStart + 1, Math.max(0, soc - normalMinSoc)) * eff > effStepExp - 1e-6);
      if (shouldStoreSun) {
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
    }
    if (v2hHere && surplus > 0) {
      const room = (v2hCap - v2hSoc) / v2hEff;
      const take = Math.min(surplus, room, v2hMaxStep);
      if (take > 0) {
        v2hSoc += take * v2hEff;
        v2hSolarSoc += take * v2hEff;
        v2hCharged += take;
        surplus -= take;
        v2hStepCharged = take;
      }
    }

    // 2. Peak shaving FIRST (even during cheap hours, because one 15-min spike sets the monthly bill).
    const wasPeak = peakLimitStep > 0 && deficit > peakLimitStep;
    if (wasPeak) {
      let needShave = deficit - peakLimitStep;
      if (cap > 0 && needShave > 0) {
        const avail = Math.max(0, (soc - normalMinSoc) * eff);
        const give = Math.min(needShave, avail, maxEnergyPerStep);
        if (give > 0) {
          const draw = give / eff;
          const usable = soc - normalMinSoc;
          const solarFrac = usable > 0 ? Math.min(1, solarSoc / usable) : 0;
          soc -= draw;
          solarSoc = Math.max(0, solarSoc - draw * solarFrac);
          discharged += give;
          solarDischarged += give * solarFrac;
          deficit -= give;
          needShave -= give;
          stepDischarged += give;
        }
      }
      if (v2hHere && needShave > 0) {
        const avail = v2hSoc * v2hEff;
        const give = Math.min(needShave, avail, v2hMaxStep);
        if (give > 0) {
          const draw = give / v2hEff;
          const solarFrac = v2hSoc > 0 ? Math.min(1, v2hSolarSoc / v2hSoc) : 0;
          v2hSoc -= draw;
          v2hSolarSoc = Math.max(0, v2hSolarSoc - draw * solarFrac);
          v2hDischarged += give;
          v2hSolarDischarged += give * solarFrac;
          deficit -= give;
          v2hStepDischarged += give;
        }
      }
    }

    // 3. Cheap grid charging (never exceeds peakLimitStep when capacity/peak-shaving is active).
    if (useOptimal && cap > 0 && stepDischarged === 0) {
      const gridHeadroom = peakLimitStep > 0 ? Math.max(0, peakLimitStep - deficit) : Infinity;
      let remPower = Math.min(maxEnergyPerStep - stepCharged, gridHeadroom);
      const nextK = i - optPlanStart + 1;
      const pImp = prices.imp[i];
      // Charge in slices along the DP marginal-value curve until buying from grid stops beating stored value.
      while (remPower > 1e-9 && soc < cap - 1e-9) {
        const uSoc = Math.max(0, soc - normalMinSoc);
        const gridSoc = Math.max(0, uSoc - solarSoc);
        const vSol = marginalVal(optPlan, nextK, uSoc);
        const vGrd = optPlan.Vgrid ? marginalVal(optPlan, nextK, gridSoc, true) : 0;
        const vHold = vGrd > vSol ? vGrd : vSol;
        if (pImp + optCycleWear >= vHold * eff) break;
        const binIdx = Math.min(optPlan.S - 1, Math.floor(uSoc / optPlan.stepKwh));
        const toBinTopSol = Math.max(1e-6, Math.min(cap, normalMinSoc + (binIdx + 1) * optPlan.stepKwh) - soc);
        let toBinTop = toBinTopSol;
        if (optPlan.Vgrid) {
          const gIdx = Math.min(optPlan.S - 1, Math.floor(gridSoc / optPlan.stepKwh));
          const toBinTopGrd = Math.max(1e-6, ((gIdx + 1) * optPlan.stepKwh) - gridSoc);
          if (toBinTopGrd < toBinTop) toBinTop = toBinTopGrd;
        }
        const take = Math.min(toBinTop / eff, (cap - soc) / eff, remPower);
        if (take <= 1e-9) break;
        soc += take * eff;
        charged += take;
        gridCharged += take;
        deficit += take;
        stepCharged += take;
        remPower -= take;
      }
    } else if (cheap && arbitrage) {
      const gridHeadroom = peakLimitStep > 0 ? Math.max(0, peakLimitStep - deficit) : Infinity;
      let remHeadroom = gridHeadroom;
      if (cap > 0 && stepDischarged === 0 && remHeadroom > 1e-9) {
        const target = Math.max(normalMinSoc, cap - surplusRest[i] * eff);
        const room = Math.max(0, target - soc) / eff;
        const take = Math.min(room, maxEnergyPerStep - stepCharged, remHeadroom);
        if (take > 0) {
          soc += take * eff;
          charged += take;
          gridCharged += take;
          deficit += take;
          stepCharged += take;
          remHeadroom -= take;
        }
      }
      if (v2hHere && v2hStepDischarged === 0 && remHeadroom > 1e-9) {
        const remSunAfterBat = Math.max(0, surplusRest[i] - Math.max(0, cap - soc) / eff);
        const target = Math.max(0, v2hCap - remSunAfterBat * v2hEff);
        const room = Math.max(0, target - v2hSoc) / v2hEff;
        const take = Math.min(room, v2hMaxStep - v2hStepCharged, remHeadroom);
        if (take > 0) {
          v2hSoc += take * v2hEff;
          v2hCharged += take;
          v2hGridCharged += take;
          deficit += take;
          v2hStepCharged += take;
        }
      }
    }
    if (useOptimal && cheap && arbitrage && v2hHere && v2hStepDischarged === 0) {
      const remHeadroom = peakLimitStep > 0 ? Math.max(0, peakLimitStep - deficit) : Infinity;
      if (remHeadroom > 1e-9) {
        const remSunAfterBat = Math.max(0, surplusRest[i] - Math.max(0, cap - soc) / eff);
        const target = Math.max(0, v2hCap - remSunAfterBat * v2hEff);
        const room = Math.max(0, target - v2hSoc) / v2hEff;
        const take = Math.min(room, v2hMaxStep - v2hStepCharged, remHeadroom);
        if (take > 0) {
          v2hSoc += take * v2hEff;
          v2hCharged += take;
          v2hGridCharged += take;
          deficit += take;
          v2hStepCharged += take;
        }
      }
    }

    // 3b. Peak-shaving reserve top-up: when a real peak drew the reserve down, gently refill
    // from the grid during low-load steps (staying strictly below peakLimitStep) so winter months
    // without solar still shave monthly capacity peaks.
    if (peakLimitStep > 0 && cap > 0 && stepDischarged === 0 && soc < peakReserveSoc - 1e-6 && deficit < peakLimitStep * 0.85) {
      const allowTopUp = !prices || cheap || (stepInDay < 28); // prefer cheap/night hours on variable tariffs
      if (allowTopUp) {
        const headroom = Math.max(0, peakLimitStep - deficit);
        const room = (peakReserveSoc - soc) / eff;
        const take = Math.min(room, maxEnergyPerStep - stepCharged, headroom);
        if (take > 0) {
          soc += take * eff;
          charged += take;
          gridCharged += take;
          deficit += take;
          stepCharged += take;
        }
      }
    }

    // 3c. Backup reserve top-up: after recovering from an outage, restore stationary battery
    // up to backupReserveKwh (from solar surplus first in step 1, then grid up to maxEnergyPerStep).
    if (backupReserveKwh > 0 && cap > 0 && stepDischarged === 0 && soc < backupReserveKwh - 1e-9) {
      const headroom = peakLimitStep > 0 ? Math.max(0, peakLimitStep - deficit) : Infinity;
      const room = (backupReserveKwh - soc) / eff;
      const take = Math.min(room, maxEnergyPerStep - stepCharged, headroom);
      if (take > 0) {
        soc += take * eff;
        charged += take;
        gridCharged += take;
        deficit += take;
        stepCharged += take;
      }
    }

    // 4. Normal discharge to cover remaining load (skipped during active peak-shaving steps so
    // the battery holds the peak limit across the whole event instead of draining in hour 1).
    if (useOptimal && deficit > 0 && !wasPeak && cap > 0 && stepCharged === 0) {
      let remPower = maxEnergyPerStep - stepDischarged;
      const nextK = i - optPlanStart + 1;
      const pImp = prices.imp[i];
      while (deficit > 1e-9 && remPower > 1e-9 && soc > peakReserveSoc + 1e-9) {
        const uSoc = Math.max(0, soc - normalMinSoc);
        const solarFrac = uSoc > 0 ? Math.min(1, solarSoc / uSoc) : 0;
        const gridSoc = Math.max(0, uSoc - solarSoc);
        const vSol = marginalVal(optPlan, nextK, Math.max(0, uSoc - 1e-6));
        const vGrd = optPlan.Vgrid ? Math.max(vSol, marginalVal(optPlan, nextK, Math.max(0, gridSoc - 1e-6), true)) : vSol;
        const vHold = optPlan.Vgrid ? solarFrac * vSol + (1 - solarFrac) * vGrd : vSol;
        if (pImp <= vHold / eff + optCycleWear) break;
        const binIdx = Math.max(0, Math.ceil(uSoc / optPlan.stepKwh) - 1);
        const binBot = Math.max(peakReserveSoc, normalMinSoc + binIdx * optPlan.stepKwh);
        const maxDraw = Math.max(1e-6, soc - binBot);
        const give = Math.min(deficit, maxDraw * eff, remPower);
        if (give <= 1e-9) break;
        const draw = give / eff;
        soc -= draw;
        solarSoc = Math.max(0, solarSoc - draw * solarFrac);
        discharged += give;
        solarDischarged += give * solarFrac;
        deficit -= give;
        stepDischarged += give;
        remPower -= give;
      }
    }
    if (deficit > 0 && !cheap && !wasPeak) {
      if (!useOptimal && cap > 0 && stepCharged === 0) {
        const avail = Math.max(0, (soc - peakReserveSoc) * eff);
        const give = Math.min(deficit, avail, maxEnergyPerStep - stepDischarged);
        if (give > 0) {
          const draw = give / eff;
          const usable = soc - normalMinSoc;
          const solarFrac = usable > 0 ? Math.min(1, solarSoc / usable) : 0;
          soc -= draw;
          solarSoc = Math.max(0, solarSoc - draw * solarFrac);
          discharged += give;
          solarDischarged += give * solarFrac;
          deficit -= give;
          stepDischarged += give;
        }
      }
      if (v2hHere && deficit > 0 && v2hStepCharged === 0) {
        const avail = Math.max(0, (v2hSoc - v2hPeakReserve) * v2hEff);
        const give = Math.min(deficit, avail, v2hMaxStep - v2hStepDischarged);
        if (give > 0) {
          const draw = give / v2hEff;
          const solarFrac = v2hSoc > 0 ? Math.min(1, v2hSolarSoc / v2hSoc) : 0;
          v2hSoc -= draw;
          v2hSolarSoc = Math.max(0, v2hSolarSoc - draw * solarFrac);
          v2hDischarged += give;
          v2hSolarDischarged += give * solarFrac;
          deficit -= give;
          v2hStepDischarged += give;
        }
      }
    }
    // Optional dynamic peak export: only sell spare charge when export revenue beats opportunity cost.
    if (useOptimal && allowGridExport && stepCharged === 0 && prices.exp[i] > 0) {
      let remPower = maxEnergyPerStep - stepDischarged;
      let exportRoom = maxExportStep < Infinity ? Math.max(0, maxExportStep - surplus) : Infinity;
      const nextK = i - optPlanStart + 1;
      const pExp = prices.exp[i];
      while (remPower > 1e-9 && exportRoom > 1e-9 && soc > peakReserveSoc + 1e-9) {
        const uSoc = Math.max(0, soc - normalMinSoc);
        const gridSoc = Math.max(0, uSoc - solarSoc);
        const vSol = marginalVal(optPlan, nextK, Math.max(0, uSoc - 1e-6));
        const vGrd = optPlan.Vgrid ? Math.max(vSol, marginalVal(optPlan, nextK, Math.max(0, gridSoc - 1e-6), true)) : vSol;
        const canSellGrid = gridSoc > 1e-9 && (pExp + taxRefund) * eff > vGrd + optCycleWear;
        const canSellSolar = solarSoc > 1e-9 && pExp * eff > vSol + optCycleWear;
        if (!canSellGrid && !canSellSolar) break;
        const binIdx = Math.max(0, Math.ceil(uSoc / optPlan.stepKwh) - 1);
        const binBot = Math.max(peakReserveSoc, normalMinSoc + binIdx * optPlan.stepKwh);
        let maxSlice = Math.max(1e-6, soc - binBot);
        if (optPlan.Vgrid && canSellGrid && gridSoc > 1e-9) {
          const gIdx = Math.max(0, Math.ceil(gridSoc / optPlan.stepKwh) - 1);
          const gSlice = Math.max(1e-6, gridSoc - gIdx * optPlan.stepKwh);
          if (gSlice < maxSlice) maxSlice = gSlice;
        }
        const sellableSoc = (canSellGrid ? gridSoc : 0) + (canSellSolar ? solarSoc : 0);
        const takeSoc = Math.min(maxSlice, sellableSoc, remPower / eff, exportRoom / eff);
        if (takeSoc <= 1e-9) break;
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
        stepDischarged += giveGrid;
        remPower -= giveGrid;
        exportRoom -= giveGrid;
      }
    } else if (allowGridExport && !cheap && stepCharged === 0 && prices.exp[i] >= highExp && prices.exp[i] > 0) {
      const remPower = maxEnergyPerStep - stepDischarged;
      const keepSoc = Math.max(peakReserveSoc, normalMinSoc + Math.min(cap - normalMinSoc, deficitRest[i] / eff));
      const spareSoc = Math.max(0, soc - keepSoc);
      if (remPower > 0 && spareSoc > 1e-9) {
        const gridSoc = Math.max(0, (soc - normalMinSoc) - solarSoc);
        const canSellGrid = gridSoc > 1e-9 && (prices.exp[i] + taxRefund) * batRoundTrip - dayMinImp > margin;
        const canSellSolar = solarSoc > 1e-9 && prices.exp[i] * batRoundTrip - Math.max(0, dayMinExp) > margin;
        const sellableSoc = (canSellGrid ? gridSoc : 0) + (canSellSolar ? solarSoc : 0);
        const exportRoom = maxExportStep < Infinity ? Math.max(0, maxExportStep - surplus) : Infinity;
        const takeSoc = Math.min(spareSoc, sellableSoc, remPower / eff, exportRoom / eff);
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
    if (surplus > 0) {
      const stepExp = prices ? prices.exp[i] : flatNetExport;
      if (curtailNeg && stepExp !== null && stepExp < 0) {
        curtailed += surplus;
        surplus = 0;
      } else if (surplus > maxExportStep) {
        curtailed += surplus - maxExportStep;
        surplus = maxExportStep;
      }
    }
    exported += surplus;
    imported += deficit;
    importSeries[i] = deficit;
    exportSeries[i] = surplus;
    socSeries[i] = cap > 0 ? soc / cap : (v2hCap > 0 ? v2hSoc / v2hCap : 0);
  }
  if (cap > 0) cycles = discharged / (cap * Math.max(0.1, 1 - minSocPct / 100));

  return { produced, consumed, direct, charged, discharged, solarDischarged, exported, imported, curtailed, outageLoad, outageUnmet, gridCharged, gridExported, gridToGridExport, solarToGridExport, v2hCharged, v2hDischarged, v2hSolarDischarged, v2hGridCharged, cycles, importSeries, exportSeries, socSeries, outageUnmetSeries };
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

function resolveSpreadYears(input) {
  return Math.round(Math.min(20, Math.max(0, Number(input.subsidy_spread_years) || 0)));
}

function simplePayback(capex, saving, subsidy, spreadYrs) {
  if (!(saving > 0)) return null;
  if (spreadYrs <= 0 || !(subsidy > 0)) return capex / saving;
  const annualCredit = subsidy / spreadYrs;
  const inflowDuring = saving + annualCredit;
  if (inflowDuring * spreadYrs >= capex) return capex / inflowDuring;
  return spreadYrs + (capex - inflowDuring * spreadYrs) / saving;
}

function netCapex(input) {
  const subPct = Math.max(0, Math.min(100, Number(input.subsidy_pct) || 0)) / 100;
  const subAmt = Math.max(0, Number(input.subsidy_amount) || 0);
  const rawPv = input.pv_existing
    ? 0
    : ((input.pv_kwp || 0) + Math.max(0, Number(input.pv2_kwp) || 0)) * (input.pv_cost_per_kwp || 0);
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
  const pvSubsidy = rawPv - pvCapex;
  const batSubsidy = rawBat - batCapex;
  return { pvCapex, batCapex, rawPv, rawBat, pvSubsidy, batSubsidy };
}

/** Run the three scenarios the page compares. */
export function simulate(raw) {
  const input = { ...DEFAULTS, ...raw };
  const prices = stepPrices(input);
  if (prices) input.net_metering = "none"; // netting is a flat-tariff concept
  const { load, sun, measuredSun } = buildYear(input, prices);
  // with measured solar the "before" picture is the home as measured, not a home without panels
  const zeroSun = measuredSun || new Float64Array(load.length);

  // Auto-scale grid-charge margin for high-unit currencies (JPY, HUF, PLN, SEK, INR, KES, NGN, ...)
  let refImportPrice = input.import_price;
  if (prices && input.spot_mode === "direct") {
    let s = 0;
    for (let i = 0; i < prices.imp.length; i++) s += prices.imp[i];
    refImportPrice = s / prices.imp.length;
  }
  const margin = input.grid_charge_margin != null
    ? Math.max(0, Number(input.grid_charge_margin))
    : (refImportPrice > 1 ? refImportPrice * 0.1 : GRID_CHARGE_MARGIN);
  const capRate = Math.max(0, Number(input.capacity_tariff_per_kw_year) || 0);
  const minPeakKw = Math.max(0, Number(input.capacity_min_kw ?? 2.5));
  const customPeakKw = Math.max(0, Number(input.peak_shaving_kw) || 0);
  const gridLimitKw = Math.max(0, Math.min(100, Number(input.grid_power_limit_kw) || 0));
  const v2hEnabled = !!input.v2h_enabled && Number(input.v2h_kwh) > 0;
  const v2hKwh = v2hEnabled ? Math.max(0, Number(input.v2h_kwh) || 0) : 0;
  const v2hPowerKw = Math.max(1.4, Math.min(22, Number(input.v2h_power_kw) || 7.4));
  const v2hSchedule = input.v2h_schedule || "workdays";
  const batteryKwh = Math.max(0, Number(input.battery_kwh) || 0);
  const batteryMaxKw = Number(input.battery_max_kw) > 0 ? Math.min(100, Number(input.battery_max_kw)) : 0;
  const batteryMinSocPct = input.battery_min_soc_pct != null && Number.isFinite(Number(input.battery_min_soc_pct))
    ? Math.max(0, Math.min(20, Number(input.battery_min_soc_pct)))
    : BATTERY.minSocPct;
  const batteryRoundTripPct = input.battery_round_trip_pct != null && Number.isFinite(Number(input.battery_round_trip_pct))
    ? Math.max(60, Math.min(98, Number(input.battery_round_trip_pct)))
    : Math.round(BATTERY.roundTrip * 100);
  const batRoundTrip = batteryRoundTripPct / 100;
  const batteryStandbyW = Math.max(0, Math.min(250, Number(input.battery_standby_w) || 0));
  const dispatchMode = input.dispatch_mode === "optimal" ? "optimal" : "heuristic";
  const backupReservePct = Math.max(0, Math.min(100, Number(input.backup_reserve_pct) || 0));
  const outageHoursPerDay = Math.max(0, Math.min(18, Number(input.grid_outage_hours_per_day) || 0));
  const blackoutHours = Math.max(1, Math.min(168, Math.round(Number(input.blackout_hours ?? DEFAULTS.blackout_hours) || 72)));
  const outageDailySteps = Math.round(outageHoursPerDay * 4);
  const outageHoursPerYear = outageDailySteps * STEP_H * DAYS;
  const outageMask = outageDailySteps > 0 ? buildOutageMask(outageHoursPerDay) : null;
  const generatorPrice = Math.max(0, Number(input.generator_price_per_kwh) || 0);
  const essentialLoadKw = input.essential_load_kw == null
    ? DEFAULTS.essential_load_kw
    : (Number.isFinite(Number(input.essential_load_kw)) ? Math.max(0, Number(input.essential_load_kw)) : DEFAULTS.essential_load_kw);
  // When generator_price_per_kwh > 0, outage steps shift from grid import to generator fuel cost so
  // battery savings honestly capture avoided diesel/petrol cost. When generator_price_per_kwh === 0,
  // grid-connected billing stays untouched (so blackouts never artificially reduce electricity bills),
  // while a clean resilience pass computes backup.outageCoveredPct & outageUnmetKwh.
  const useOutageInCost = !!(outageMask && generatorPrice > 0);
  const curtailNeg = !!input.curtail_negative && (!!prices || input.net_metering !== "annual");
  const maxExportKw = input.max_export_kw != null && input.max_export_kw !== "" && Number.isFinite(Number(input.max_export_kw)) && Number(input.max_export_kw) >= 0
    ? Number(input.max_export_kw)
    : null;
  const flatNetExport = (Number(input.export_price) || 0) - Math.max(0, Number(input.feed_in_fee) || 0);
  const gridLimitOpts = (curtailNeg || maxExportKw !== null) ? { curtailNegative: curtailNeg, maxExportKw, flatNetExport } : null;
  const baseGridOpts = measuredSun ? gridLimitOpts : null;
  const baseOpts = useOutageInCost ? { ...(baseGridOpts || {}), outageMask } : baseGridOpts;
  const pvOpts = useOutageInCost ? { ...(gridLimitOpts || {}), outageMask } : gridLimitOpts;

  const base = dispatch(load, zeroSun, 0, prices, baseOpts);
  const pvOnly = dispatch(load, sun, 0, prices, pvOpts);

  const basePeaks = monthlyPeaks(base.importSeries, minPeakKw);
  const pvPeaks = monthlyPeaks(pvOnly.importSeries, minPeakKw);

  const resolvePeakTarget = (batKwh, carKwh) => {
    if (customPeakKw > 0) return customPeakKw;
    let autoPeakCap = 0;
    if (capRate > 0) {
      const batPower = batKwh > 0 ? (batteryMaxKw > 0 ? batteryMaxKw : batKwh * BATTERY.powerFactorC) : 0;
      const storPower = batPower + (carKwh > 0 ? v2hPowerKw : 0);
      const batFloorPct = Math.max(batteryMinSocPct, backupReservePct);
      const storUsable = batKwh * (1 - batFloorPct / 100) + carKwh;
      // Sustainable peak shave over a multi-hour evening/EV peak (power AND energy limited).
      const shaveKw = Math.min(storPower * 0.85, (storUsable * Math.sqrt(batRoundTrip)) / 5.0);
      autoPeakCap = Math.max(minPeakKw, pvPeaks.avgPeakKw - shaveKw);
    }
    if (gridLimitKw > 0 && (batKwh > 0 || carKwh > 0)) {
      return autoPeakCap > 0 ? Math.min(autoPeakCap, gridLimitKw) : gridLimitKw;
    }
    return autoPeakCap;
  };

  const makeOpts = (batKwh, carKwh) => {
    const peakTargetKw = resolvePeakTarget(batKwh, carKwh);
    const hasCustom = !!(prices || peakTargetKw > 0 || carKwh > 0 || (batKwh > 0 && (batteryMaxKw > 0 || backupReservePct > 0 || batteryMinSocPct !== BATTERY.minSocPct || batteryRoundTripPct !== Math.round(BATTERY.roundTrip * 100) || dispatchMode === "optimal")) || curtailNeg || maxExportKw !== null || useOutageInCost);
    if (!hasCustom) return null;
    const excessKw = peakTargetKw > 0 ? Math.max(0, pvPeaks.avgPeakKw - peakTargetKw) : 0;
    return {
      margin,
      gridExport: !!(prices && input.battery_grid_export && (input.tariff === "dynamic" || input.tariff === "tou")),
      energyTax: Math.max(0, Number(input.energy_tax) || 0),
      taxRefundOnExport: !!input.tax_refund_on_export,
      peakTargetKw,
      peakReserveKwh: excessKw * 4.8,
      v2hKwh: carKwh,
      v2hPowerKw,
      v2hSchedule,
      batteryMaxKw,
      minSocPct: batteryMinSocPct,
      roundTrip: batRoundTrip,
      dispatchMode,
      backupReservePct: batKwh > 0 ? backupReservePct : 0,
      outageMask: useOutageInCost ? outageMask : null,
      curtailNegative: curtailNeg,
      maxExportKw,
      flatNetExport,
    };
  };

  const v2hOpts = v2hEnabled ? makeOpts(0, v2hKwh) : null;
  const pvV2h = v2hEnabled ? dispatch(load, sun, 0, prices, v2hOpts) : pvOnly;
  const batOpts = makeOpts(batteryKwh, v2hKwh);
  const taxRefund = batOpts && batOpts.gridExport && batOpts.taxRefundOnExport ? batOpts.energyTax : 0;
  let batLoad = load;
  const standbyKwh = batteryKwh > 0 && batteryStandbyW > 0 ? (batteryStandbyW / 1000) * DAYS * 24 : 0;
  if (standbyKwh > 0) {
    const standbyStep = (batteryStandbyW / 1000) * STEP_H;
    batLoad = new Float64Array(load.length);
    for (let i = 0; i < load.length; i++) batLoad[i] = load[i] + standbyStep;
  }
  const pvBat = batteryKwh > 0
    ? dispatch(batLoad, sun, batteryKwh, prices, batOpts)
    : pvV2h;

  const pvV2hPeaks = v2hEnabled ? monthlyPeaks(pvV2h.importSeries, minPeakKw) : pvPeaks;
  const pvBatPeaks = batteryKwh > 0 ? monthlyPeaks(pvBat.importSeries, minPeakKw) : pvV2hPeaks;

  const capCost = (pk) => (capRate > 0 ? pk.avgBilledKw * capRate : 0);
  const baseCapCost = capCost(basePeaks);
  const pvCapCost = capCost(pvPeaks);
  const v2hCapCost = capCost(pvV2hPeaks);
  const batCapCost = capCost(pvBatPeaks);

  const climate = batteryClimate(input, batteryKwh);
  const heaterCostYear = batteryKwh > 0 && climate.heaterKwhYear > 0
    ? climate.heaterKwhYear * refImportPrice
    : 0;
  const standingCharge = Math.max(0, Number(input.standing_charge_year) || 0);
  const energyCost = (r) =>
    (prices ? costOfSeries(r, prices, taxRefund) : costOf(r.imported, r.exported, input)) +
    (useOutageInCost ? r.outageUnmet * generatorPrice : 0);
  const costBase = energyCost(base) + baseCapCost + standingCharge;
  const costPv = energyCost(pvOnly) + pvCapCost + standingCharge;
  const costPvV2h = v2hEnabled ? energyCost(pvV2h) + v2hCapCost + standingCharge : costPv;
  const costPvBat = batteryKwh > 0 ? energyCost(pvBat) + batCapCost + standingCharge + heaterCostYear : costPvV2h;

  const spreadYrs = resolveSpreadYears(input);
  const { pvCapex: netPvCapex, batCapex: netBatCapex, rawPv, rawBat, pvSubsidy, batSubsidy } = netCapex(input);
  const subPct = Math.max(0, Math.min(100, Number(input.subsidy_pct) || 0)) / 100;
  const rawV2h = v2hEnabled ? Math.max(0, Number(input.v2h_cost) || 0) : 0;
  const netV2hCapex = rawV2h * (1 - subPct);
  const v2hSubsidy = rawV2h - netV2hCapex;
  const pvCapex = spreadYrs > 0 ? rawPv : netPvCapex;
  const batCapex = spreadYrs > 0 ? rawBat : netBatCapex;
  const v2hCapex = spreadYrs > 0 ? rawV2h : netV2hCapex;
  const totalSubsidy = spreadYrs > 0 ? (pvSubsidy + batSubsidy + v2hSubsidy) : 0;

  const savingPv = costBase - costPv;
  const savingV2h = costPv - costPvV2h;
  const savingBat = costPvV2h - costPvBat;
  const savingTotal = costBase - costPvBat;

  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const eff = Math.sqrt(batRoundTrip);
  const solarSelfUsedPreLoss =
    pvBat.direct +
    Math.max(0, pvBat.charged - pvBat.gridCharged - pvBat.solarToGridExport / eff) +
    Math.max(0, pvBat.v2hCharged - pvBat.v2hGridCharged);
  const totalSolarDischarged = pvBat.solarDischarged + pvBat.v2hSolarDischarged;

  const newCapex = pvCapex + batCapex + v2hCapex;
  const newSaving = input.pv_existing ? savingV2h + savingBat : savingTotal;

  let outageLoadKwh = 0, outageUnmetKwh = 0;
  if (outageMask) {
    if (useOutageInCost) {
      outageLoadKwh = pvBat.outageLoad;
      outageUnmetKwh = pvBat.outageUnmet;
    } else if (batteryKwh > 0 || v2hEnabled) {
      const resOpts = { ...(batOpts || {}), backupReservePct: batteryKwh > 0 ? backupReservePct : 0, outageMask };
      const outageRes = dispatch(load, sun, batteryKwh, prices, resOpts);
      outageLoadKwh = outageRes.outageLoad;
      outageUnmetKwh = outageRes.outageUnmet;
    } else {
      for (let i = 0; i < load.length; i++) if (outageMask[i]) outageLoadKwh += load[i];
      outageUnmetKwh = outageLoadKwh;
    }
  }
  const outageCoveredKwh = Math.max(0, outageLoadKwh - outageUnmetKwh);
  const outageCoveredPct = outageHoursPerYear > 0
    ? (outageLoadKwh > 0 ? Math.max(0, Math.min(100, (outageCoveredKwh / outageLoadKwh) * 100)) : 0)
    : null;
  const generatorSaving = useOutageInCost
    ? Math.max(0, (pvOnly.outageUnmet - pvBat.outageUnmet) * generatorPrice)
    : 0;
  const reserveKwh = batteryKwh * (backupReservePct / 100);
  const avgLoadKw = pvBat.consumed / (DAYS * 24);
  const batPowerKw = batteryKwh > 0 ? (batteryMaxKw > 0 ? batteryMaxKw : batteryKwh * BATTERY.powerFactorC) : 0;
  const maxStepKwh = batPowerKw * STEP_H;
  const summerDay = input.hemisphere === "south" ? 355 : 172;
  const winterDay = input.hemisphere === "south" ? 197 : 15;
  const summerSurvivedHours = simulateBlackoutSurvival(sun, batteryKwh, batteryKwh, summerDay, blackoutHours, essentialLoadKw, maxStepKwh, batRoundTrip);
  const winterSurvivedHours = simulateBlackoutSurvival(sun, batteryKwh, batteryKwh, winterDay, blackoutHours, essentialLoadKw, maxStepKwh, batRoundTrip);
  const winterReserveSurvivedHours = simulateBlackoutSurvival(sun, batteryKwh, reserveKwh, winterDay, blackoutHours, essentialLoadKw, maxStepKwh, batRoundTrip);
  const climateFade = climate.location === "indoor" ? VERDICT.fade : climate.effectiveDegradationPct / 100;
  const lifetimeEnergyCredit = batteryKwh > 0
    ? lifetimeValue(Math.max(0, savingBat), 0, VERDICT.years, spreadYrs > 0 ? batSubsidy / spreadYrs : 0, spreadYrs, climateFade)
    : 0;
  const netMonthlyCostForSecurity = batteryKwh > 0
    ? Math.max(0, batCapex - lifetimeEnergyCredit) / (VERDICT.years * 12)
    : 0;

  let pvMaxStep = 0, batMaxStep = 0;
  let pvExceedSteps = 0, batExceedSteps = 0;
  const pvImp = pvOnly.importSeries;
  const batImp = pvBat.importSeries;
  const limitEps = gridLimitKw + 1e-6;
  for (let i = 0; i < pvImp.length; i++) {
    const pvS = pvImp[i];
    const batS = batImp[i];
    if (pvS > pvMaxStep) pvMaxStep = pvS;
    if (batS > batMaxStep) batMaxStep = batS;
    if (gridLimitKw > 0) {
      if (pvS * 4 > limitEps) pvExceedSteps++;
      if (batS * 4 > limitEps) batExceedSteps++;
    }
  }
  const gridLimit = {
    limitKw: gridLimitKw,
    pvExceedSteps,
    pvExceedHours: pvExceedSteps * STEP_H,
    batExceedSteps,
    batExceedHours: batExceedSteps * STEP_H,
    pvMaxPeakKw: pvMaxStep * 4,
    batMaxPeakKw: batMaxStep * 4,
  };

  return {
    input,
    measuredSolar: !!measuredSun,
    pvExisting: !!input.pv_existing,
    base: {
      cost: costBase,
      imported: base.imported,
      exported: base.exported,
      avgMonthlyPeakKw: basePeaks.avgPeakKw,
      billedPeakKw: basePeaks.avgBilledKw,
      capacityCost: baseCapCost,
    },
    pv: {
      cost: costPv,
      saving: savingPv,
      produced: pvOnly.produced,
      selfConsumed: pvOnly.direct,
      exported: pvOnly.exported,
      imported: pvOnly.imported,
      curtailed: pvOnly.curtailed,
      avgMonthlyPeakKw: pvPeaks.avgPeakKw,
      billedPeakKw: pvPeaks.avgBilledKw,
      capacityCost: pvCapCost,
      selfConsumptionPct: pct(pvOnly.direct, pvOnly.produced),
      selfSufficiencyPct: pct(pvOnly.direct, pvOnly.consumed),
      capex: pvCapex,
      paybackYears: !input.pv_existing ? simplePayback(pvCapex, savingPv, pvSubsidy, spreadYrs) : null,
    },
    v2h: {
      enabled: v2hEnabled,
      cost: costPvV2h,
      saving: savingV2h,
      discharged: pvV2h.v2hDischarged,
      gridCharged: pvV2h.v2hGridCharged,
      avgMonthlyPeakKw: pvV2hPeaks.avgPeakKw,
      billedPeakKw: pvV2hPeaks.avgBilledKw,
      capacityCost: v2hCapCost,
      peakShavingSaving: pvCapCost - v2hCapCost,
      capex: v2hCapex,
      paybackYears: v2hEnabled ? simplePayback(v2hCapex, savingV2h, v2hSubsidy, spreadYrs) : null,
    },
    battery: {
      cost: costPvBat,
      saving: savingBat,
      savingTotal,
      selfConsumed: pvBat.direct + totalSolarDischarged,
      shifted: pvBat.discharged + pvBat.v2hDischarged,
      gridCharged: pvBat.gridCharged + pvBat.v2hGridCharged,
      gridExported: pvBat.gridExported,
      gridToGridExport: pvBat.gridToGridExport,
      taxRefunded: pvBat.gridToGridExport * taxRefund,
      v2hDischarged: pvBat.v2hDischarged,
      avgMonthlyPeakKw: pvBatPeaks.avgPeakKw,
      billedPeakKw: pvBatPeaks.avgBilledKw,
      capacityCost: batCapCost,
      peakShavingSaving: (v2hEnabled ? v2hCapCost : pvCapCost) - batCapCost,
      exported: pvBat.exported,
      imported: pvBat.imported,
      curtailed: pvBat.curtailed,
      standbyKwh,
      minSocPct: batteryMinSocPct,
      roundTripPct: batteryRoundTripPct,
      dispatchMode,
      cycles: Math.round(pvBat.cycles),
      selfConsumptionPct: pct(solarSelfUsedPreLoss, pvBat.produced),
      selfSufficiencyPct: pct(pvBat.direct + totalSolarDischarged, pvBat.consumed),
      capex: batCapex,
      paybackYears: simplePayback(batCapex, savingBat, batSubsidy, spreadYrs),
      paybackTotalYears: simplePayback(newCapex, newSaving, totalSubsidy, spreadYrs),
    },
    backup: {
      reservePct: backupReservePct,
      reserveKwh,
      essentialLoadKw,
      reserveHoursEssential: essentialLoadKw > 0 ? (reserveKwh * eff) / essentialLoadKw : 0,
      fullBatteryHoursEssential: essentialLoadKw > 0 ? (batteryKwh * eff) / essentialLoadKw : 0,
      fullBatteryHoursAvgLoad: avgLoadKw > 0 ? (batteryKwh * eff) / avgLoadKw : 0,
      reserveHoursAvgLoad: avgLoadKw > 0 ? (reserveKwh * eff) / avgLoadKw : 0,
      outageHoursPerYear,
      outageLoadKwh,
      outageCoveredKwh,
      outageUnmetKwh,
      outageCoveredPct,
      generatorSaving,
      blackoutHours,
      summerSurvivedHours,
      summerSurvives: summerSurvivedHours >= blackoutHours - 1e-6,
      winterSurvivedHours,
      winterSurvives: winterSurvivedHours >= blackoutHours - 1e-6,
      winterReserveSurvivedHours,
      netMonthlyCostForSecurity,
    },
    climate: { ...climate, heaterCostYear },
    gridLimit,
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
 *  discounted for interest (plus optional annual tax-credit installments), minus the upfront purchase price. */
export function lifetimeValue(saving, capex, years = VERDICT.years, annualTaxCredit = 0, spreadYears = 0, fade = VERDICT.fade) {
  let v = -capex;
  for (let y = 1; y <= years; y++) {
    const energy = saving * (1 - fade) ** (y - 1);
    const credit = y <= spreadYears && annualTaxCredit > 0 ? annualTaxCredit : 0;
    v += (energy + credit) / (1 + VERDICT.discount) ** y;
  }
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
  const spreadYrs = resolveSpreadYears(input);
  const climate = batteryClimate(input, 10);
  const fade = climate.location === "indoor" ? VERDICT.fade : climate.effectiveDegradationPct / 100;
  let best = null;
  for (const r of rows) {
    if (!(r.kwh > 0)) continue;
    const c = netCapex({ ...input, battery_kwh: r.kwh });
    const capex = spreadYrs > 0 ? c.rawBat : c.batCapex;
    const annualCredit = spreadYrs > 0 ? c.batSubsidy / spreadYrs : 0;
    const value = lifetimeValue(r.saving, capex, VERDICT.years, annualCredit, spreadYrs, fade);
    if (!best || (Number.isFinite(value) && (!Number.isFinite(best.expected) || value > best.expected))) {
      best = { ...r, capex, annualCredit, expected: value };
    }
  }
  if (!best) return null;
  const low = lifetimeValue(best.saving * (1 - VERDICT.swing), best.capex, VERDICT.cautiousYears, best.annualCredit, spreadYrs, fade);
  const high = lifetimeValue(best.saving * (1 + VERDICT.swing), best.capex, VERDICT.years, best.annualCredit, spreadYrs, fade);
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
      const unmet = pvBat.outageUnmetSeries ? pvBat.outageUnmetSeries[i] : 0;
      const used = unmet > 0 && unmet >= load[i] - 1e-12 ? 0 : Math.min(load[i], sun[i]);
      direct += used; consumed += load[i]; produced += sun[i];
      imported += pvBat.importSeries[i]; exported += pvBat.exportSeries[i];
      battery += Math.max(0, load[i] - used - pvBat.importSeries[i] - unmet);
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

  const totalPvKwp = (input.pv_kwp || 0) + Math.max(0, Number(input.pv2_kwp) || 0);
  if (totalPvKwp > 0 && !baseSim.measuredSolar && !input.pv_existing) {
    options.push({
      id: "solar",
      saving: baseSim.pv.saving,
      capex: baseSim.pv.capex,
      paybackYears: baseSim.pv.paybackYears,
      kwp: totalPvKwp,
    });
  }
  if (input.ev_kwh > 0 && (input.ev_charging === "evening" || input.ev_charging === "night")) {
    const targetMode = (input.tariff === "dynamic" || input.tariff === "tou") ? "smart" : (input.pv_kwp > 0 ? "daytime" : "smart");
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
  if (input.ev_kwh > 0 && !input.v2h_enabled) {
    const alt = simulate({ ...input, battery_kwh: 0, v2h_enabled: true });
    const saving = Math.max(0, alt.v2h.saving);
    const capex = round10((Number(input.v2h_cost) || 1500) * unitScale);
    if (saving > minSaving) {
      options.push({ id: "v2h", saving, capex, paybackYears: capex / saving, kwh: input.v2h_kwh });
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
 * financing/discount interest rate, panel degradation, battery degradation, subsidies,
 * optional annual maintenance and optional one-time inverter replacement.
 */
export function projectLifetime(raw, result = null) {
  const input = { ...DEFAULTS, ...raw };
  const r = result || simulate(input);
  const years = Math.max(1, Math.min(30, Math.round(Number(input.projection_years) || 15)));
  const spreadYrs = resolveSpreadYears(input);
  const infl = (Number(input.price_inflation_pct) || 0) / 100;
  const intr = Math.max(0, Number(input.interest_pct) || 0) / 100;
  const pvDeg = Math.max(0, Math.min(20, Number(input.pv_degradation_pct) || 0)) / 100;
  const batClimate = r.climate || batteryClimate(input);
  const batDeg = Math.max(0, Math.min(20, batClimate.effectiveDegradationPct)) / 100;
  const maint = Math.max(0, Number(input.annual_maintenance) || 0);
  const invCost = Math.max(0, Number(input.inverter_replacement_cost) || 0);
  const invYear = Math.max(1, Math.min(30, Math.round(Number(input.inverter_replacement_year) || 12)));
  const opsInYear = (y) => (maint + (y === invYear ? invCost : 0)) / Math.pow(1 + intr, y);

  const c = netCapex(input);
  const subPct = Math.max(0, Math.min(100, Number(input.subsidy_pct) || 0)) / 100;
  const v2hEnabled = !!input.v2h_enabled && Number(input.v2h_kwh) > 0;
  const rawV2h = v2hEnabled ? Math.max(0, Number(input.v2h_cost) || 0) : 0;
  const v2hSubsidy = rawV2h * subPct;

  const pvUpfront = spreadYrs > 0 ? c.rawPv : r.pv.capex;
  const v2hUpfront = spreadYrs > 0 ? rawV2h : r.v2h.capex;
  const batUpfront = spreadYrs > 0 ? c.rawBat : r.battery.capex;
  const pvTaxCredit = spreadYrs > 0 ? c.pvSubsidy : 0;
  const v2hTaxCredit = spreadYrs > 0 ? v2hSubsidy : 0;
  const batTaxCredit = spreadYrs > 0 ? c.batSubsidy : 0;

  const projectStream = (capex, savingY1, deg, applyOps = false, taxCreditTotal = 0) => {
    const annualTaxCredit = spreadYrs > 0 ? taxCreditTotal / spreadYrs : 0;
    const cumulative = [-capex];
    let cum = -capex;
    const active = capex > 0 || savingY1 > 0;
    let paybackYears = capex <= 0 && savingY1 > 0 && !(applyOps && (maint > 0 || invCost > 0)) ? 0 : null;
    for (let y = 1; y <= 40; y++) {
      const prev = cum;
      const gross = (savingY1 * Math.pow(1 - deg, y - 1) * Math.pow(1 + infl, y - 1)) / Math.pow(1 + intr, y);
      const credit = y <= spreadYrs && annualTaxCredit > 0 ? annualTaxCredit / Math.pow(1 + intr, y) : 0;
      const flow = gross + credit - (applyOps && active ? opsInYear(y) : 0);
      cum += flow;
      if (y <= years) cumulative.push(cum);
      if (cum < 0) paybackYears = null;
      else if (paybackYears === null && prev < 0 && cum >= 0 && flow > 0) {
        paybackYears = (y - 1) + (-prev) / flow;
      }
    }
    return { capex, cumulative, netValue: cumulative[years], paybackYears, taxCreditTotal, annualTaxCredit, spreadYears: spreadYrs };
  };

  const hasStorage = input.battery_kwh > 0 || input.v2h_enabled;
  const pv = input.pv_existing
    ? { capex: 0, cumulative: Array(years + 1).fill(0), netValue: 0, paybackYears: null, taxCreditTotal: 0, annualTaxCredit: 0, spreadYears: spreadYrs }
    : projectStream(pvUpfront, r.pv.saving, pvDeg, !hasStorage, pvTaxCredit);
  const v2h = projectStream(v2hUpfront, r.v2h.saving, batDeg, false, v2hTaxCredit);
  const battery = projectStream(batUpfront, r.battery.saving, batDeg, Boolean(input.pv_existing), batTaxCredit);

  // Combined new-investment stream sums separately degraded streams (excludes sunk solar when pv_existing is true)
  const pvNewSaving = input.pv_existing ? 0 : r.pv.saving;
  const totalCapex = (input.pv_existing ? 0 : pvUpfront) + v2hUpfront + batUpfront;
  const totalTaxCredit = (input.pv_existing ? 0 : pvTaxCredit) + v2hTaxCredit + batTaxCredit;
  const totalAnnualTaxCredit = spreadYrs > 0 ? totalTaxCredit / spreadYrs : 0;
  const totalCum = [-totalCapex];
  let tCum = -totalCapex;
  const storSaving = r.v2h.saving + r.battery.saving;
  const totalActive = totalCapex > 0 || pvNewSaving + storSaving > 0;
  let totalPb = totalCapex <= 0 && (pvNewSaving + storSaving) > 0 && !(maint > 0 || invCost > 0) ? 0 : null;
  for (let y = 1; y <= 40; y++) {
    const prev = tCum;
    const fPv = pvNewSaving ? (pvNewSaving * Math.pow(1 - pvDeg, y - 1) * Math.pow(1 + infl, y - 1)) / Math.pow(1 + intr, y) : 0;
    const fBat = (storSaving * Math.pow(1 - batDeg, y - 1) * Math.pow(1 + infl, y - 1)) / Math.pow(1 + intr, y);
    const credit = y <= spreadYrs && totalAnnualTaxCredit > 0 ? totalAnnualTaxCredit / Math.pow(1 + intr, y) : 0;
    const flow = fPv + fBat + credit - (totalActive ? opsInYear(y) : 0);
    tCum += flow;
    if (y <= years) totalCum.push(tCum);
    if (tCum < 0) totalPb = null;
    else if (totalPb === null && prev < 0 && tCum >= 0 && flow > 0) {
      totalPb = (y - 1) + (-prev) / flow;
    }
  }
  return {
    years,
    spreadYears: spreadYrs,
    annualMaintenance: maint,
    inverterReplacementCost: invCost,
    inverterReplacementYear: invYear,
    pv,
    v2h,
    battery,
    total: {
      capex: totalCapex,
      cumulative: totalCum,
      netValue: totalCum[years],
      paybackYears: totalPb,
      taxCreditTotal: totalTaxCredit,
      annualTaxCredit: totalAnnualTaxCredit,
      spreadYears: spreadYrs,
    },
  };
}

/**
 * Compare multiple electricity tariffs or supplier contracts side by side on the exact
 * same home, solar, appliance, battery, or smart-meter profile.
 *
 * Each entry in `tariffs` is a plain object `{ id, label, baseline?, meta?, ...overrides }`
 * where any simulation tariff field (`tariff`, `import_price`, `export_price`, `feed_in_fee`,
 * `night_price`, `tou_schedule`, `spot_prices`, `spot_mode`, `spot_vat_pct`, `import_markup`,
 * `export_markup`, `standing_charge_year`, `energy_tax`, `tax_refund_on_export`,
 * `battery_grid_export`, `net_metering`, `curtail_negative`, ...) overrides `baseRaw`.
 *
 * Returns rows ranked cheapest-first (`rank: 1..N`) with `savingVsBaseline` computed against
 * the first entry marked `baseline: true` (or the first entry in `tariffs` if none is marked).
 */
export function compareTariffs(baseRaw = {}, tariffs = []) {
  if (!Array.isArray(tariffs) || tariffs.length === 0) return [];
  const rows = tariffs.map((entry, idx) => {
    const t = entry && typeof entry === "object" ? entry : {};
    const { id, label, baseline, meta, ...overrides } = t;
    const r = simulate({ ...baseRaw, ...overrides });
    const standingCharge = Math.max(0, Number(r.input.standing_charge_year) || 0);
    const annualCost = r.battery.cost;
    const capacityCost = r.battery.capacityCost;
    const energyCost = annualCost - standingCharge - capacityCost;
    const importedKwh = r.battery.imported;
    const exportedKwh = r.battery.exported;

    let importCost = 0;
    let exportRevenue = 0;
    if (r.series.prices) {
      const impS = r.series.pvBat.importSeries;
      const expS = r.series.pvBat.exportSeries;
      const pImp = r.series.prices.imp;
      const pExp = r.series.prices.exp;
      for (let i = 0; i < impS.length; i++) {
        importCost += impS[i] * pImp[i];
        exportRevenue += expS[i] * pExp[i];
      }
    } else {
      const fee = Math.max(0, Number(r.input.feed_in_fee) || 0);
      importCost = importedKwh * r.input.import_price;
      if (r.input.net_metering === "annual") {
        const netted = Math.min(importedKwh, exportedKwh);
        const excess = Math.max(0, exportedKwh - importedKwh);
        exportRevenue = netted * r.input.import_price + excess * r.input.export_price - exportedKwh * fee;
      } else {
        exportRevenue = exportedKwh * (r.input.export_price - fee);
      }
    }

    return {
      _idx: idx,
      id: id != null ? String(id) : `tariff_${idx + 1}`,
      label: label != null ? String(label) : (id != null ? String(id) : `Tariff ${idx + 1}`),
      tariff: r.input.tariff,
      baseline: !!baseline,
      annualCost,
      energyCost,
      standingCharge,
      capacityCost,
      taxRefunded: r.battery.taxRefunded,
      importedKwh,
      exportedKwh,
      curtailedKwh: r.battery.curtailed,
      importCost,
      exportRevenue,
      avgImportPrice: importedKwh > 0 ? importCost / importedKwh : null,
      avgExportPrice: exportedKwh > 0 ? exportRevenue / exportedKwh : null,
      batterySaving: r.battery.saving,
      paybackYears: r.battery.paybackYears,
      savingVsBaseline: 0,
      savingVsCheapest: 0,
      rank: 0,
      meta: meta !== undefined ? meta : null,
      result: r,
    };
  });

  const baselineRow = rows.find((x) => x.baseline) || rows[0];
  const baselineCost = baselineRow.annualCost;
  rows.sort((a, b) => a.annualCost - b.annualCost || a._idx - b._idx);
  const cheapestCost = rows[0].annualCost;

  return rows.map((row, i) => {
    const { _idx, ...clean } = row;
    clean.rank = i + 1;
    clean.savingVsBaseline = baselineCost - clean.annualCost;
    clean.savingVsCheapest = clean.annualCost - cheapestCost;
    return clean;
  });
}
