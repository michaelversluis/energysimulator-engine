# Contributing to Energy Simulator Engine

Thanks for helping make solar and home battery simulations honest, transparent and accurate worldwide!

The calculation engine in `sim/` powers [energysimulator.eu](https://energysimulator.eu) (29 countries, 11 languages) and is licensed under **Apache 2.0** with **zero runtime dependencies**.

## High-impact ways to contribute right now

1. **Smart-meter parsers (`sim/meter.js`):** Add support for a utility or grid-operator CSV/XML export format we do not parse yet (e.g. Fingrid Datahub, ČEZ/EG.D, E-REDES, Moj Elektro, Tibber, Discovergy, Wiener Netze, Fronius, SMA). Always strip names, addresses, EANs and meter IDs from sample files first.
2. **Local tariff & tax rules (`sim/engine.js`):** Report or model country-specific rules that materially change payback (multi-window TOU tariffs, peak demand/capacity charges, feed-in penalties, net-billing quirks) with a public source link and effective date.
3. **Openly licensed hourly wholesale prices (`scripts/fetch-prices.mjs`):** Add fetchers for countries with public, reusable day-ahead price data (CC BY 4.0 or equivalent open licence — licence must be documented in the JSON metadata and `NOTICE`).
4. **Real-world validation benchmarks:** Share anonymized results from a real metered home with solar + battery next to what `npm run benchmark -- path/to/meter.csv` predicts.

Check the open [`good first issue`](https://github.com/michaelversluis/energysimulator-engine/labels/good%20first%20issue) list if you want a concrete place to start!

## Quickstart

Requires **Node.js 20+**, no `npm install` needed (zero runtime dependencies):

```bash
git clone https://github.com/michaelversluis/energysimulator-engine.git
cd energysimulator-engine
npm test
```

To test the engine against your own smart-meter export locally:

```bash
npm run benchmark -- path/to/your-meter.csv
```

## Repo layout

- `sim/engine.js` — pure 15-minute simulation engine (35,040 steps/year, zero DOM, zero network)
- `sim/engine.test.js` — unit and physics-invariant tests
- `sim/meter.js` — browser-local smart-meter parser (P1/HomeWizard, Fluvius, AEMO NEM12, Green Button ESPI XML, Octopus Energy CSV, generic CSV)
- `sim/meter.test.js` — parser fixtures and regression tests
- `sim/engine.d.ts` — TypeScript definitions (keep in sync with `sim/engine.js` exports)

## Engineering rules

- **Zero dependencies & zero network calls** inside `sim/`. Everything must run identically in Node.js and plain browsers.
- **Every calculation or parser change comes with a test** in `sim/engine.test.js` or `sim/meter.test.js`, plus an update to `sim/engine.d.ts` and `README.md` if options or limits change.
- **Open licences only** for price or reference datasets, with attribution included in the output file and `NOTICE`.
- **Vendor-neutral:** no hardware brand, installer or affiliate bias in the engine.
- Run `npm test` before opening a pull request.

All contributions are accepted under the **Apache-2.0** licence.
