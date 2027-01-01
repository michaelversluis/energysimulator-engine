import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseAemo, parseCaiso, parseElexon, parseEmber, parseEnerginet, toHourly, yearSeries, SOURCES } from "../scripts/fetch-prices.mjs";

test("AEMO: 5-minute interval-ending AEST stamps land in the right local hour", () => {
  const csv = "REGION,SETTLEMENTDATE,TOTALDEMAND,RRP,PERIODTYPE\n" +
    "NSW1,2025/01/01 00:05:00,7000,100,TRADE\n" + // 00:00–00:05 local = hour 0
    "NSW1,2025/01/01 01:00:00,7000,200,TRADE\n" + // 00:55–01:00 local = still hour 0
    "NSW1,2025/01/01 01:05:00,7000,300,TRADE\n";  // 01:00–01:05 local = hour 1
  const s = yearSeries(toHourly([parseAemo(csv)]), 2025, 10);
  assert.equal(s[0], 0.15); // (100 + 200) / 2 per MWh -> per kWh
  assert.equal(s[1], 0.3);
});

test("CAISO: only LMP rows count, GMT start time shifted to Pacific standard time", () => {
  const csv = "INTERVALSTARTTIME_GMT,INTERVALENDTIME_GMT,OPR_DT,OPR_HR,OPR_INTERVAL,NODE_ID_XML,NODE_ID,NODE,MARKET_RUN_ID,LMP_TYPE,XML_DATA_ITEM,PNODE_RESMRID,GRP_TYPE,POS,MW,GROUP\n" +
    "2025-01-01T08:00:00-00:00,2025-01-01T09:00:00-00:00,2025-01-01,1,0,X,X,X,DAM,LMP,LMP_PRC,X,ALL_APNODES,0,50,1\n" +
    "2025-01-01T08:00:00-00:00,2025-01-01T09:00:00-00:00,2025-01-01,1,0,X,X,X,DAM,MCC,LMP_CONG_PRC,X,ALL_APNODES,0,-3,1\n";
  const s = yearSeries(toHourly([parseCaiso(csv)]), 2025, -8);
  assert.equal(s[0], 0.05); // 08:00 UTC = 00:00 PST
});

test("Elexon: half-hours without traded volume are skipped", () => {
  const rows = [
    { startTime: "2025-01-01T00:00:00Z", dataProvider: "APXMIDP", price: 80, volume: 100 },
    { startTime: "2025-01-01T00:30:00Z", dataProvider: "APXMIDP", price: 0, volume: 0 },
    { startTime: "2025-01-01T00:30:00Z", dataProvider: "N2EXMIDP", price: 0, volume: 0 },
  ];
  const s = yearSeries(toHourly([parseElexon(rows)]), 2025, 0);
  assert.equal(s[0], 0.08);
});

test("Energinet: merges hourly Elspotprices and 15-min DayAheadPrices into UTC+1 hours", () => {
  const ds1 = parseEnerginet([
    { HourUTC: "2024-12-31T23:00:00", SpotPriceDKK: 745 }, // 2025-01-01 00:00 CET
  ], "SpotPriceDKK", "DayAheadPriceDKK", 1);
  const ds2 = parseEnerginet([
    { TimeUTC: "2025-01-01T00:00:00", DayAheadPriceDKK: 600 },
    { TimeUTC: "2025-01-01T00:15:00", DayAheadPriceDKK: 800 },
  ], "DayAheadPriceDKK", "SpotPriceDKK", 1);
  const s = yearSeries(toHourly([ds1, ds2]), 2025, 1);
  assert.equal(s[0], 0.745);
  assert.equal(s[1], 0.7);
});

test("Ember: UTC timestamps shift to local standard time and apply FX scaling", () => {
  const csv = "Country,ISO3 Code,Datetime (UTC),Datetime (Local),Price (EUR/MWhe)\n" +
    "Finland,FIN,2024-12-31 22:00:00,2025-01-01 00:00:00,40.00\n" +
    "Finland,FIN,2024-12-31 23:00:00,2025-01-01 01:00:00,50.00\n";
  const s = yearSeries(toHourly([parseEmber(csv, 1)]), 2025, 2);
  assert.equal(s[0], 0.04);
  assert.equal(s[1], 0.05);
  const sFx = yearSeries(toHourly([parseEmber(csv, 25)]), 2025, 2);
  assert.equal(sFx[0], 1.0);
});

test("only openly licensed countries are fetched (no GB; ES and IE via Ember CC BY 4.0)", () => {
  assert.ok(!("GB" in SOURCES));
  assert.equal(SOURCES.ES.license, "CC BY 4.0");
  assert.equal(SOURCES.IE.license, "CC BY 4.0");
});

test("yearSeries preserves previous-day diurnal curve across multi-hour missing-day gaps", () => {
  const first = Math.floor(Date.UTC(2026, 0, 1) / 3_600_000) - 1;
  const sums = new Map();
  // Day 0 has distinct hourly prices (0..23 EUR/MWh); Day 1 is completely missing; Day 2 resumes
  for (let h = 0; h < 24; h++) sums.set(first + h, [(h + 10) * 10, 1]);
  for (let h = 48; h < 72; h++) sums.set(first + h, [99, 1]);
  const s = yearSeries(sums, 2026, 1);
  assert.equal(s[24], s[23], "first 2 missing hours carry forward previous hour");
  assert.equal(s[25], s[23]);
  assert.equal(s[26], s[2], "from 3rd missing hour onward, copies same hour 24h earlier");
  assert.equal(s[36], s[12], "noon of missing day matches previous day noon");
  assert.equal(s[48], 0.099, "resumes real data cleanly on day 2");
});

test("every dynamic country has a full year with timezone, source, licence and credit", () => {
  for (const cc of Object.keys(SOURCES)) {
    const d = JSON.parse(readFileSync(new URL(`../data/prices/${cc}.json`, import.meta.url)));
    assert.equal(d.hourly.length, 8760, cc);
    assert.ok(d.timezone && d.source && d.license && d.credit && d.unit, cc);
    assert.ok(d.unit.startsWith(SOURCES[cc].currency + "/kWh"), cc);
  }
});
