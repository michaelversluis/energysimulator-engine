# Energy Simulator engine

Is a home battery worth it? This engine answers that with a full year of 15-minute steps:
your use, your roof, your prices. It is the engine behind [energysimulator.eu](https://energysimulator.eu).

- Plain JavaScript modules. No dependencies, no network calls, works in browsers and in Node.
- Works with a yearly total or with a smart-meter export (generic CSV, HomeWizard/P1, Fluvius BE, NEM12 AU, Green Button XML US/CA, Octopus UK/EU), plus optional heat pump, EV, V2H, electric boiler, AC or other extra loads.
- One price, day/night prices or hourly prices.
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

Install directly from GitHub (`npm install github:michaelversluis/energysimulator-engine`), or import `sim/engine.js` directly:

```js
import { batteryVerdict, simulate } from "./sim/engine.js";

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
import { parseCsv, toYear } from "./sim/meter.js";
```

Hourly prices: pass `tariff: "dynamic"` and `spot_prices`, the `hourly` list from `data/prices/<country>.json`
(shifted to match your `import_price` and `export_price` averages, keeping the real hourly pattern).
For southern-hemisphere countries (Australia, New Zealand, South Africa), pass `hemisphere: "south"`.

Solar, tariffs & trading options:
- `pv_orientation`: `"south"` (default) | `"east_west"` | `"flat"` | `"east"` | `"west"` — plus optional second roof plane (`pv2_kwp`, `pv2_orientation`) for asymmetric or split roofs
- `local_solar`, `local_temp`: optional real local hourly solar irradiance (8,760 values, e.g. NASA POWER) and outdoor temperatures (365 daily or 8,760 hourly °C) for exact city-level sunshine, heat-pump COP and AC cooling
- `solar_weather`: `true` (default, deterministic multi-day cloudiness) | `false` (smooth clear-sky)
- `dst`: `true` (default, shifts summer solar noon +1 h for Daylight Saving Time) | `false`
- `CURRENCIES`: 26 world currencies with automatic spread-margin and upgrade-cost scaling for high-unit currencies (JPY, HUF, PLN, SEK, NOK, INR, ...)
- `feed_in_fee`: per-kWh export fee deducted on every exported kWh (e.g. Dutch *terugleverkosten*, works on all tariffs including annual net metering)
- `capacity_tariff_per_kw_year`, `capacity_min_kw`, `peak_shaving_kw` + `monthlyPeaks()`: monthly 15-minute peak-demand billing (e.g. Belgian Flanders Fluvius *capaciteitstarief*, Sweden, Norway) with battery/V2H peak shaving and peak-safe dynamic grid charging
- `v2h_enabled`, `v2h_kwh`, `v2h_power_kw`, `v2h_schedule` (`"workdays"` | `"parttime"` | `"home"`), `v2h_cost`: bidirectional Vehicle-to-Home EV storage modelled alongside or instead of a stationary home battery
- `battery_grid_export`, `energy_tax`, `tax_refund_on_export`: opt-in dynamic peak export from the battery, modelling double energy tax on grid-to-grid cycles (`tax_refund_on_export: false`) vs certified tax refund (`tax_refund_on_export: true`)
- `subsidy_pct`, `subsidy_amount`, `price_inflation_pct`, `interest_pct`, `pv_degradation_pct`, `battery_degradation_pct` + `projectLifetime(input)`: multi-year cumulative cashflow projection and real discounted payback
- `compareOptions(input)`: compares concrete home upgrades (smart EV charging, solar boiler diverter, smart heat-pump schedule, V2H bidirectional charger, solar panels, best battery) ranked by payback on your own inputs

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
- **With solar:** €484/yr (34% self-sufficient)
- **Best battery size (`2.5 kWh`, €1,500):** €339/yr — saves **€146/yr** (54% self-sufficient, 10.3 yr simple payback)
- **Lifetime result after purchase, wear and interest:** **−€459** (cautious) · **+€143** (expected) · **+€554** (favourable) → **`maybe`**

A `5 kWh` battery (€3,000) saves more per year (€240/yr, 66% self-sufficient), but leaves less over its life because doubling the size doubles the cost without doubling the saving.

## Known limits

- Deterministic mid-latitude cloudiness and roof orientation profiles, scaled to your yield. No local forecast, tilt angle or shading.
- 90% round-trip efficiency and 0.5C power for every battery.
- Every battery size costs the same per kWh.
- No local weather forecast, tilt angle or shading, vehicle-to-grid (V2G) export or imbalance-market trading.
- The results have not yet been checked against measured homes.

The full list is at [energysimulator.eu/assumptions](https://energysimulator.eu/assumptions).

## Develop

`npm test` runs all tests (Node 20 or newer). `npm run benchmark -- path/to/meter.csv` runs an anonymized smart-meter file through the engine and prints validation metrics. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Code: Apache 2.0. Price data keeps the licence of its source; see [NOTICE](NOTICE).
Made by [WVE](https://wve.nl), the Netherlands.
