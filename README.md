# Energy Simulator engine

[![npm version](https://img.shields.io/npm/v/energysimulator-engine)](https://www.npmjs.com/package/energysimulator-engine) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

Is a home battery worth it? This engine answers that with a full year of 15-minute steps:
your use, your roof, your prices. It is the engine behind [energysimulator.eu](https://energysimulator.eu).

- Plain JavaScript modules. No dependencies, no network calls, works in browsers and in Node.
- Works with a yearly total or with a smart-meter export (generic CSV, HomeWizard/P1 NL, Fluvius BE, e-distribuzione IT / wide daily matrix, Fingrid FI, Enedis Linky FR, ČEZ/EG.D CZ, E-REDES PT, Moj Elektro SI, Wiener Netze AT, Tibber/Discovergy/Fronius/SMA DACH, NEM12 AU, Green Button XML US/CA, Octopus UK/EU), plus optional heat pump, EV, V2H, electric boiler, AC or other extra loads.
- One price, day/night, multi-window Time-of-Use (TOU) or real 2026 hourly wholesale prices across 22 countries.
- Says "no" when a battery does not earn itself back.

## Free for everyone

You may use, change, build in, sell and share this code, privately or in a business, without asking
and without paying. Keep the licence and notice files with it, and say what you changed. You may not
present your version as the official Energy Simulator. Price data has its own terms, see [NOTICE](NOTICE).

| You want to | Do this |
| --- | --- |
| Just know if a battery is worth it | Go to [energysimulator.eu](https://energysimulator.eu) |
| Put the simulator on your website, no code | Copy a snippet from [energysimulator.eu/for-your-website](https://energysimulator.eu/for-your-website) |
| Build your own page | Start from [examples/index.html](examples/index.html) |
| Use it in an app or on a server | Import `sim/engine.js`, see below |
| Use another language | Port `sim/engine.js`: one file, with tests to check your version against |

To open the example, run `python3 -m http.server` in this folder and go to
`http://localhost:8000/examples/`.

## Use in code

Install from npm:

```bash
npm install energysimulator-engine
```

Or import `sim/engine.js` directly in the browser / Node (zero dependencies):

```js
import { batteryVerdict, simulate } from "energysimulator-engine";

const home = {
  consumption_kwh: 3500, pv_kwp: 4, yield_kwh_per_kwp: 950,
  import_price: 0.30, export_price: 0.08, battery_cost_per_kwh: 600,
};
const v = batteryVerdict(home);
// v.answer: "yes" | "maybe" | "no"; v.kwh: best size; v.low, v.expected, v.high: result over its life

const year = simulate({ ...home, battery_kwh: 5 }); // costs, savings, self-sufficiency, payback
```

With a meter file:

```js
import { parseCsv, toYear, importMeterCsv, importMeterCsvs, validateMeterFiles } from "energysimulator-engine/meter";
```
*(Pass multiple monthly exports, such as 12 Italian e-distribuzione monthly CSVs, to `importMeterCsvs(texts)` to merge and deduplicate chronologically with built-in file count, size and binary guards. Full-year 35,040-row imports parse in under 20 ms on desktop / ~40 ms on mobile with zero dependencies.)*

Hourly or quarter-hourly prices: pass `tariff: "dynamic"` and `spot_prices` (`8,760` hourly values from `data/prices/<country>.json` across 22 countries for full year 2026, OR native `35,040` quarter-hourly EPEX/market prices), either shifted to match your `import_price`/`export_price` averages or direct (`spot_mode: "direct"`).
Multi-window Time-of-Use (TOU) tariffs: pass `tariff: "tou"` and `tou_schedule` — either a built-in preset key from `TOU_PRESETS` (`"uk_octopus_flux"`, `"uk_octopus_go"`, `"uk_octopus_iog"`, `"es_20td"`, `"us_ca_nem3"`, `"pt_trihoraria"`, `"pt_trihoraria_2027"`, `"it_f123"`, `"fr_hchp"`) or a custom array of `{ from, to, import, export?, days?: "all" | "weekday" | "weekend" | "saturday" | "sunday", season?: "all" | "winter" | "summer" }` windows. Window edges go down to a quarter-hour (`17.5` = 17:30), `season: "summer"` means the Daylight Saving Time days, separate `"saturday"` / `"sunday"` rules plus national public `holidays` (such as Italy's 11 ARERA F3 public holidays) model real European tariffs cleanly. Supports asymmetric peak export prices, smart EV/boiler/heat-pump shifting, and optional `battery_grid_export`.
For southern-hemisphere countries (Australia, New Zealand, South Africa, Brazil), pass `hemisphere: "south"`.

Solar, tariffs & trading options:
- `pv_existing`: `false` (default, counts panels as a new purchase) | `true` (panels are already on the roof — excludes solar purchase cost from capex, payback, `projectLifetime().total` and `compareOptions()`)
- `pv_orientation`: `"south"` (default) | `"east_west"` | `"flat"` | `"east"` | `"west"` — plus roof tilt angle (`pv_tilt`, default `35°`), optional second roof plane (`pv2_kwp`, `pv2_orientation`, `pv2_tilt`), and optional roof shading loss (`pv_shading_pct`, `0–60%`)
- `local_solar`, `local_temp`: optional real local hourly solar irradiance (8,760 values, e.g. NASA POWER) and outdoor temperatures (365 daily or 8,760 hourly °C) for exact city-level sunshine, heat-pump COP and AC cooling
- `solar_weather`: `true` (default, deterministic multi-day cloudiness) | `false` (smooth clear-sky)
- `dst`: `true` (default, shifts summer solar noon AND standard-time `spot_prices` by +1 h on Daylight Saving Time days so wholesale prices align with local smart-meter timestamps; pass `spot_prices_dst: true` if your custom `spot_prices` are already in local DST wall-clock time) | `false`
- `CURRENCIES`: 28 world currencies (including `KES` and `NGN`) with automatic spread-margin and upgrade-cost scaling for high-unit currencies (JPY, HUF, PLN, SEK, NOK, INR, KES, NGN, ...)
- `battery_max_kw`, `curtail_negative`, `max_export_kw`: battery inverter charge/discharge power cap (up to 100 kW, e.g. `0.8` kW for plug-in batteries), negative-price solar curtailment, and fixed grid export caps (`0` = zero-export)
- `backup_reserve_pct`, `grid_outage_hours_per_day`, `blackout_hours`, `generator_price_per_kwh`, `essential_load_kw` + `buildOutageMask()` + `result.backup`: honest backup reserve (up to 100% pure backup storage), deterministic evening-weighted grid outage simulation, summer & winter continuous multi-day blackout survival check (default 72 h EU preparedness standard), net monthly cost for power security, and avoided diesel/petrol generator fuel savings
- `battery_location` (`"indoor"` | `"garage"` | `"outdoor"`) + `batteryClimate()` + `result.climate`: climate-aware battery calendar aging (Arrhenius heat acceleration in warm southern garages/outdoors) and cold-climate freeze-protection self-heating energy & cold stress below 0 °C in northern winters, driven by real `local_temp` or `dailyOutdoorTemp()`
- `battery_min_soc_pct` (`0..20`, default `10`), `battery_round_trip_pct` (`60..98`, default `90`% AC-AC), `battery_standby_w` (`0..250` W continuous inverter standby draw), and `dispatch_mode` (`"heuristic"` | `"optimal"`): configurable BMS floor (set `0` when entering net usable kWh), configurable real-world AC-AC round-trip efficiency (e.g. `80-85%` for AC-coupled packs), realistic continuous standby loss modeling, and an optional rolling 14:00 day-ahead Dynamic Programming optimizer using published day-ahead prices (34 h horizon), strictly causal trailing 7-day load and solar estimation (zero future-load or future-solar cheating), and 2-pass solar vs. grid-origin pool separation when `tax_refund_on_export` is active
- `feed_in_fee`: per-kWh export fee deducted on every exported kWh (e.g. Dutch *terugleverkosten*, works on all tariffs including annual net metering)
- `capacity_tariff_per_kw_year`, `capacity_min_kw`, `peak_shaving_kw`, `grid_power_limit_kw` + `monthlyPeaks()` + `result.gridLimit`: monthly 15-minute peak-demand billing (e.g. Belgian Flanders Fluvius *capaciteitstarief*, Sweden, Norway) and contracted meter import limits (e.g. 3 / 4.5 / 6 kW Italian *potenza contrattuale* or Spanish *potencia contratada*) with automatic battery/V2H peak shaving, exceedance step/hour tracking, and peak-safe dynamic grid charging
- `v2h_enabled`, `v2h_kwh`, `v2h_power_kw`, `v2h_schedule` (`"workdays"` | `"parttime"` | `"home"`), `v2h_cost`: bidirectional Vehicle-to-Home EV storage modelled alongside or instead of a stationary home battery
- `battery_grid_export`, `energy_tax`, `tax_refund_on_export`: opt-in dynamic peak export from the battery, modelling double energy tax on grid-to-grid cycles (`tax_refund_on_export: false`) vs certified tax refund (`tax_refund_on_export: true`)
- `subsidy_pct`, `subsidy_amount`, `subsidy_spread_years`, `price_inflation_pct`, `interest_pct`, `pv_degradation_pct`, `battery_degradation_pct`, `annual_maintenance`, `inverter_replacement_cost`, `inverter_replacement_year` + `projectLifetime(input)`: multi-year cumulative cashflow projection, upfront subsidies or multi-year annual tax-credit deductions (e.g. 10-year Italian *detrazione fiscale*), and real discounted payback
- `compareOptions(input)`: compares concrete home upgrades (smart EV charging, solar boiler diverter, smart heat-pump schedule, V2H bidirectional charger, solar panels, best battery) ranked by payback on your own inputs
- `compareTariffs(baseInput, tariffs)` + `spot_mode: "direct"`, `spot_vat_pct`, `import_markup`, `export_markup`, `standing_charge_year`: compares multiple electricity tariffs or contracts (flat, day/night, TOU, dynamic wholesale + VAT + supplier markup + standing charge, double-tax refund) side by side on the exact same home or smart-meter profile, ranked cheapest-first with effective weighted import/export prices and savings vs. your baseline contract

Extra appliances (each defaults to `0` and is added on top of `consumption_kwh` or `measured` with realistic weather, power and surplus physics):
- `heat_pump_kwh`, `heat_pump_type`: `"all_electric"` (degree-day & temperature-dependent COP with winter cold snaps + hot-water base) | `"smart"` (shifts 35% thermal buffer + hot water to midday solar or cheapest dynamic hours) | `"hybrid"` (gas boiler takes over below ~2 °C)
- `ev_kwh`, `ev_charging`: `"evening"` | `"night"` | `"daytime"` (real PV-surplus wallbox with grid top-up) | `"smart"` (cheapest dynamic hours or PV surplus), `ev_power_kw` (default `7.4` kW, discrete ~28 kWh sessions)
- `boiler_kwh`, `boiler_mode`: `"standard"` | `"solar"` (real 2 kW PV-surplus diverter with winter/grid fallback) | `"night"` (night timer or cheapest dynamic hours)
- `ac_kwh` — summer heatwave cooling curve (Cooling Degree Days above 18.5 °C)
- `other_kwh`, `other_pattern`: `"constant"` | `"daytime"` | `"evening"` | `"summer"` | `"winter"` (pool pump, spa, induction, home server, ...)

## How the answer works

The engine picks the battery size that leaves the most over its life: savings minus purchase price.

| Case | Battery life | Yearly saving |
| --- | --- | --- |
| Cautious | 12 years | 25% lower |
| Expected | 15 years | as simulated |
| Favourable | 15 years | 25% higher |

All cases count 2% wear and 2% interest per year. **Yes** means earned back in the cautious case too,
**maybe** only in the expected case, **no** not in the expected case. These percentages are a choice,
not a forecast; they are in `VERDICT` in `sim/engine.js`.

### Worked example

For the home in the code snippet above (3,500 kWh/yr, 4 kWp solar at 950 kWh/kWp, €0.30 import, €0.08 export, €600/kWh battery):

- **Grid only:** €1,050/yr
- **With solar:** €491/yr (33% self-sufficient)
- **Best battery size (`2.5 kWh`, €1,500):** €353/yr — saves **€138/yr** (52% self-sufficient, 10.8 yr simple payback)
- **Lifetime result after purchase, wear and interest:** **−€510** (cautious) · **+€62** (expected) · **+€452** (favourable) → **`maybe`**

A `5 kWh` battery (€3,000) saves more per year (€228/yr, 64% self-sufficient), but leaves less over its life because doubling the size doubles the cost without doubling the saving.

## Validation

Run **`npm run validate`** (also enforced in GitHub Actions CI) to reproduce the first four benchmarks locally against the committed public, zero-PII reference datasets in `data/validation/` (`knmi-debilt-2025.json` and `nedu-e1a-2025.json`) plus `data/prices/NL.json`:

| Benchmark | Reproducibility | What was compared | Result |
| --- | --- | --- | --- |
| **Dutch standard home + real weather** (18 flat & dynamic scenarios) | **Reproducible (`npm run validate`, CI)** | Synthetic `home_wfh` + calibrated cloudiness vs **MFFBAS/NEDU E1A 2025** 15-min profile + **KNMI De Bilt 2025** 35° South POA irradiance | 5 kWh battery saving: **−0.4% bias**, **5.5% MAE (€11.6/yr)**; direct solar self-sufficiency **0.9 pp MAE**; 5 kWh self-sufficiency **1.4 pp MAE**; verdict agreement **17/18 (94%)** |
| **Solar cloudiness calibration** (18 scenarios, clear-sky vs weather) | **Reproducible (`npm run validate`, CI)** | Synthetic `dailySolarCloud()` (CV 0.39) vs clear-sky against **KNMI De Bilt 2025** 35° South POA | Battery-saving bias cut from **+9.3%** (clear-sky) to **+2.1% (+€4.7/yr)** |
| **Heat-pump weather & COP** | **Reproducible (`npm run validate`, CI)** | Synthetic `dailyOutdoorTemp()` vs real **KNMI De Bilt 2025** hourly temperatures (3,500 kWh base + 3,500 kWh heat pump + 6 kWp + 10 kWh) | Annual bill within **0.75%**, battery saving within **3.1%**, self-sufficiency **0.0 pp** |
| **2-channel smart meter vs inverter metering** (35,040 steps) | **Reproducible (`npm run validate`, CI)** | Standard P1 net import + export (`measured` + `measured_export`) vs gross 3-channel metering on flat & dynamic NL tariffs | **0.0000% difference** in annual battery savings on both flat and dynamic tariffs |
| **Partial-year CSV annualization** (six 60-day slices across all seasons) | **Reproducible (`npm run validate`, CI)** | `importMeterCsv()` shape mode vs full-year NEDU E1A 2025 + KNMI POA 35° | **2.1% MAE** on annual kWh and **1.8% MAE** on 5 kWh battery saving |
| **Individual Dutch smart-meter cohort** (9 anonymized residential P1 sites) | *Author-reported (private telemetry not committed for privacy)* | Synthetic profiles vs real 15-minute individual homes | Near-zero median bias (**+1.6%** median error on winter dynamic arbitrage), wide home-to-home spread (**~30% MAE**, similar to NEDU E1A) and **~2x higher real 15-min peak power** (median **5.4x** mean power vs **2.5x** smooth profile) |
| **Full-year 2026 dynamic electricity invoice** (8,712 hours, 12.4 MWh import / 5.4 MWh export) | *Author-reported (anonymized customer bill not committed for privacy)* | `data/prices/NL.json` + `v0.18.2` automatic DST alignment vs real hourly Dutch EPEX billing | Wholesale EPEX MAE **€0.19/MWh** (down from €10.57/MWh without DST alignment); annual import bill matches within **€0.37 (0.016%)** (€2,271.56 vs €2,271.19) |
| **Measured 261 kWh physical battery hardware** (327 days, 31,376 quarter-hours, 2026) | *Author-reported (anonymized commercial telemetry not committed for privacy)* | Simultaneous P1 main meter + dedicated 3-phase battery meter vs `simulate()` | Measured **69.5% gross AC-AC RTE**, **212 W median idle standby** (278 W in Jan winter heating), **81.0% active cycling RTE**. Idealized 90% RTE / 0 W standby overstates flat-tariff savings by **+75%** (€2,060 vs €1,175); setting measured `battery_standby_w` + `battery_round_trip_pct` closes **~72%** of the gap (remaining gap = 3-phase BMS tracking deadband) |
| **2 Dutch residential PV / EV homes** (12 months 15-min P1, 2025-2026) | *Author-reported (anonymized customer telemetry not committed for privacy)* | `importMeterCsv()` + `v0.18.1` Optimal DP across 5 / 10 / 20 kWh and 0 W / 50 W standby | 100% strict monotonicity with `tax_refund_on_export: true`; 20 kWh Optimal DP yields **€770-€809/yr** (no refund) and **€942-€950/yr** (with refund); 50 W continuous standby costs **€89-€97/yr** |

**Practical takeaway:** On a typical home, the built-in synthetic model matches official Dutch 15-minute load and KNMI weather data within ~5-7% on annual battery savings. For an individual household, especially one with an EV, heat pump or a kW **capacity tariff** (where real 15-minute spikes are ~2x higher than any smooth profile), uploading your own smart-meter CSV/XML file plus realistic standby draw (`battery_standby_w`) and AC-AC efficiency (`battery_round_trip_pct`) is the single biggest accuracy upgrade.

## Known limits

- Deterministic mid-latitude cloudiness and roof orientation/tilt profiles, scaled to your yield (unless you supply `local_solar` / `local_temp`). No live weather forecast.
- Defaults to 90% AC-AC round-trip efficiency, 10% min SoC, 0 W standby and 0.5C power unless configured (`battery_round_trip_pct`, `battery_min_soc_pct`, `battery_standby_w`, `battery_max_kw`); real AC-coupled hardware typically runs at 80-85% active RTE plus 30-80 W standby and small BMS tracking losses.
- Every battery size uses a single per-kWh unit price (`battery_cost_per_kwh`).
- Smooth synthetic profiles understate short 15-minute household power spikes (~2.5x mean vs ~5.4x measured); upload real 15-minute meter data for peak-shaving / capacity-tariff accuracy.
- No vehicle-to-grid (V2G) export or grid balancing / imbalance-market trading (FCR, aFRR).

The full list is at [energysimulator.eu/assumptions](https://energysimulator.eu/assumptions).

## Develop

`npm test` runs all unit tests (Node 20 or newer). `npm run validate` runs the public KNMI De Bilt 2025 + MFFBAS/NEDU E1A 2025 validation suite (also checked in CI). `npm run benchmark -- path/to/meter.csv` runs an anonymized smart-meter file through the engine and prints metrics. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Code: Apache 2.0. Price data keeps the licence of its source; see [NOTICE](NOTICE).
Made by [WVE](https://wve.nl), the Netherlands.
