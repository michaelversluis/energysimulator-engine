export const STEPS_PER_DAY: 96;
export const DAYS: 365;
export const GRID_CHARGE_MARGIN: number;

export type ProfileName = "home" | "home_wfh" | "business";
export type NetMeteringMode = "none" | "annual";
export type TariffMode = "flat" | "daynight" | "tou" | "dynamic";
export type SpotPricingMode = "shifted" | "direct";
export type TouPresetName = "uk_octopus_flux" | "uk_octopus_go" | "uk_octopus_iog" | "es_20td" | "us_ca_nem3" | "pt_trihoraria" | "pt_trihoraria_2027" | "it_f123" | "fr_hchp";
export type BatteryLocation = "indoor" | "garage" | "outdoor";
export type DispatchMode = "heuristic" | "optimal";

export interface TouWindow {
  /** Start hour, in quarter-hour steps (17.5 = 17:30). */
  from: number;
  /** End hour (exclusive); smaller than `from` wraps past midnight. */
  to: number;
  import: number;
  export?: number;
  days?: "all" | "weekday" | "weekend" | "saturday" | "sunday";
  /** "summer" = Daylight Saving Time days, "winter" = the rest. Default "all". */
  season?: "all" | "winter" | "summer";
}

export interface TouPreset {
  label: string;
  country: string;
  currency: string;
  import_price: number;
  export_price: number;
  holidays?: number[];
  windows: TouWindow[];
}

export const TOU_PRESETS: Record<TouPresetName, TouPreset>;
export type VerdictAnswer = "yes" | "maybe" | "no";
export type Hemisphere = "north" | "south";
export type PvOrientation = "south" | "east_west" | "flat" | "east" | "west";
export type HeatPumpType = "all_electric" | "smart" | "hybrid";
export type EvChargingMode = "evening" | "night" | "daytime" | "smart";
export type V2hSchedule = "workdays" | "parttime" | "home";
export type BoilerMode = "standard" | "solar" | "night";
export type OtherLoadPattern = "constant" | "daytime" | "evening" | "summer" | "winter";

export interface CurrencyInfo {
  code: string;
  symbol: string;
  name: string;
}

export const CURRENCIES: CurrencyInfo[];

export const APPLIANCE_PRESETS: {
  heat_pump_kwh: number;
  ev_kwh: number;
  boiler_kwh: number;
  ac_kwh: number;
  other_kwh: number;
};

export interface ProfileDefinition {
  label: string;
  eveningPeak: number;
}

export const PROFILES: Record<ProfileName, ProfileDefinition>;

export interface SimulationInput {
  consumption_kwh?: number;
  profile?: ProfileName;
  pv_kwp?: number;
  pv_existing?: boolean;
  yield_kwh_per_kwp?: number;
  pv_orientation?: PvOrientation;
  pv_tilt?: number;
  pv2_kwp?: number;
  pv2_orientation?: PvOrientation;
  pv2_tilt?: number;
  pv_shading_pct?: number;
  local_solar?: ArrayLike<number> | null;
  local_temp?: ArrayLike<number> | null;
  solar_weather?: boolean;
  dst?: boolean;
  battery_kwh?: number;
  battery_max_kw?: number;
  battery_min_soc_pct?: number;
  battery_round_trip_pct?: number;
  battery_standby_w?: number;
  dispatch_mode?: DispatchMode;
  battery_location?: BatteryLocation;
  curtail_negative?: boolean;
  max_export_kw?: number | null;
  backup_reserve_pct?: number;
  grid_outage_hours_per_day?: number;
  blackout_hours?: number;
  generator_price_per_kwh?: number;
  essential_load_kw?: number;
  import_price?: number;
  export_price?: number;
  feed_in_fee?: number;
  capacity_tariff_per_kw_year?: number;
  capacity_min_kw?: number;
  peak_shaving_kw?: number;
  grid_power_limit_kw?: number;
  net_metering?: NetMeteringMode;
  tariff?: TariffMode;
  night_price?: number;
  night_from?: number;
  night_to?: number;
  tou_schedule?: TouPresetName | TouWindow[] | null;
  tou_holidays?: number[] | null;
  spot_prices?: ArrayLike<number> | null;
  spot_prices_dst?: boolean;
  spot_mode?: SpotPricingMode;
  spot_vat_pct?: number;
  spot_export_vat_pct?: number;
  import_markup?: number;
  export_markup?: number;
  standing_charge_year?: number;
  battery_grid_export?: boolean;
  energy_tax?: number;
  tax_refund_on_export?: boolean;
  grid_charge_margin?: number | null;
  pv_cost_per_kwp?: number;
  battery_cost_per_kwh?: number;
  subsidy_pct?: number;
  subsidy_amount?: number;
  subsidy_spread_years?: number;
  price_inflation_pct?: number;
  interest_pct?: number;
  pv_degradation_pct?: number;
  battery_degradation_pct?: number;
  annual_maintenance?: number;
  inverter_replacement_cost?: number;
  inverter_replacement_year?: number;
  projection_years?: number;
  currency?: string;
  hemisphere?: Hemisphere;
  heat_pump_kwh?: number;
  heat_pump_type?: HeatPumpType;
  ev_kwh?: number;
  ev_charging?: EvChargingMode;
  ev_power_kw?: number;
  v2h_enabled?: boolean;
  v2h_kwh?: number;
  v2h_power_kw?: number;
  v2h_schedule?: V2hSchedule;
  v2h_cost?: number;
  boiler_kwh?: number;
  boiler_mode?: BoilerMode;
  ac_kwh?: number;
  other_kwh?: number;
  other_pattern?: OtherLoadPattern;
  measured?: ArrayLike<number> | null;
  measured_export?: ArrayLike<number> | null;
}

export interface ResolvedSimulationInput {
  consumption_kwh: number;
  profile: ProfileName;
  pv_kwp: number;
  pv_existing: boolean;
  yield_kwh_per_kwp: number;
  pv_orientation: PvOrientation;
  pv_tilt: number;
  pv2_kwp: number;
  pv2_orientation: PvOrientation;
  pv2_tilt: number;
  pv_shading_pct: number;
  local_solar: ArrayLike<number> | null;
  local_temp: ArrayLike<number> | null;
  solar_weather: boolean;
  dst: boolean;
  battery_kwh: number;
  battery_max_kw: number;
  battery_min_soc_pct: number;
  battery_round_trip_pct: number;
  battery_standby_w: number;
  dispatch_mode: DispatchMode;
  battery_location: BatteryLocation;
  curtail_negative: boolean;
  max_export_kw: number | null;
  backup_reserve_pct: number;
  grid_outage_hours_per_day: number;
  blackout_hours: number;
  generator_price_per_kwh: number;
  essential_load_kw: number;
  import_price: number;
  export_price: number;
  feed_in_fee: number;
  capacity_tariff_per_kw_year: number;
  capacity_min_kw: number;
  peak_shaving_kw: number;
  grid_power_limit_kw: number;
  net_metering: NetMeteringMode;
  tariff: TariffMode;
  night_price: number;
  night_from: number;
  night_to: number;
  tou_schedule: TouPresetName | TouWindow[] | null;
  spot_prices: ArrayLike<number> | null;
  spot_prices_dst: boolean;
  spot_mode: SpotPricingMode;
  spot_vat_pct: number;
  spot_export_vat_pct: number;
  import_markup: number;
  export_markup: number;
  standing_charge_year: number;
  battery_grid_export: boolean;
  energy_tax: number;
  tax_refund_on_export: boolean;
  grid_charge_margin: number | null;
  pv_cost_per_kwp: number;
  battery_cost_per_kwh: number;
  subsidy_pct: number;
  subsidy_amount: number;
  subsidy_spread_years: number;
  price_inflation_pct: number;
  interest_pct: number;
  pv_degradation_pct: number;
  battery_degradation_pct: number;
  annual_maintenance: number;
  inverter_replacement_cost: number;
  inverter_replacement_year: number;
  projection_years: number;
  currency: string;
  hemisphere: Hemisphere;
  heat_pump_kwh: number;
  heat_pump_type: HeatPumpType;
  ev_kwh: number;
  ev_charging: EvChargingMode;
  ev_power_kw: number;
  v2h_enabled: boolean;
  v2h_kwh: number;
  v2h_power_kw: number;
  v2h_schedule: V2hSchedule;
  v2h_cost: number;
  boiler_kwh: number;
  boiler_mode: BoilerMode;
  ac_kwh: number;
  other_kwh: number;
  other_pattern: OtherLoadPattern;
  measured?: ArrayLike<number> | null;
  measured_export?: ArrayLike<number> | null;
}

export const DEFAULTS: ResolvedSimulationInput;

export const BATTERY: {
  minSocPct: number;
  powerFactorC: number;
  roundTrip: number;
};

export const V2H_ROUND_TRIP: number;

export interface MonthlyPeaks {
  peaks: number[];
  billed: number[];
  avgPeakKw: number;
  avgBilledKw: number;
}

export const VERDICT: {
  years: number;
  cautiousYears: number;
  fade: number;
  discount: number;
  swing: number;
};

export interface StepPrices {
  imp: Float64Array;
  exp: Float64Array;
}

export interface YearSeries {
  load: Float64Array;
  sun: Float64Array;
  measuredSun: Float64Array | null;
}

export interface DispatchResult {
  produced: number;
  consumed: number;
  direct: number;
  charged: number;
  discharged: number;
  solarDischarged: number;
  exported: number;
  imported: number;
  curtailed: number;
  outageLoad: number;
  outageUnmet: number;
  gridCharged: number;
  gridExported: number;
  gridToGridExport: number;
  solarToGridExport: number;
  v2hCharged: number;
  v2hDischarged: number;
  v2hSolarDischarged: number;
  v2hGridCharged: number;
  cycles: number;
  importSeries: Float64Array;
  exportSeries: Float64Array;
  socSeries: Float32Array;
  outageUnmetSeries: Float64Array | null;
}

export interface BackupSummary {
  reservePct: number;
  reserveKwh: number;
  essentialLoadKw: number;
  reserveHoursEssential: number;
  fullBatteryHoursEssential: number;
  fullBatteryHoursAvgLoad: number;
  reserveHoursAvgLoad: number;
  outageHoursPerYear: number;
  outageLoadKwh: number;
  outageCoveredKwh: number;
  outageUnmetKwh: number;
  outageCoveredPct: number | null;
  generatorSaving: number;
  blackoutHours: number;
  summerSurvivedHours: number;
  summerSurvives: boolean;
  winterSurvivedHours: number;
  winterSurvives: boolean;
  winterReserveSurvivedHours: number;
  netMonthlyCostForSecurity: number;
}

export interface BatteryClimateSummary {
  location: BatteryLocation;
  avgTempC: number;
  minTempC: number;
  maxTempC: number;
  hotDays: number;
  freezingDays: number;
  baseDegradationPct: number;
  effectiveDegradationPct: number;
  climateWearPenaltyPct: number;
  heaterKwhYear: number;
  heaterCostYear?: number;
}

export interface GridLimitSummary {
  limitKw: number;
  pvExceedSteps: number;
  pvExceedHours: number;
  batExceedSteps: number;
  batExceedHours: number;
  pvMaxPeakKw: number;
  batMaxPeakKw: number;
}

export interface SimulationResult {
  input: ResolvedSimulationInput;
  measuredSolar: boolean;
  pvExisting: boolean;
  base: {
    cost: number;
    imported: number;
    exported: number;
    avgMonthlyPeakKw: number;
    billedPeakKw: number;
    capacityCost: number;
  };
  pv: {
    cost: number;
    saving: number;
    produced: number;
    selfConsumed: number;
    exported: number;
    imported: number;
    curtailed: number;
    avgMonthlyPeakKw: number;
    billedPeakKw: number;
    capacityCost: number;
    selfConsumptionPct: number;
    selfSufficiencyPct: number;
    capex: number;
    paybackYears: number | null;
  };
  v2h: {
    enabled: boolean;
    cost: number;
    saving: number;
    discharged: number;
    gridCharged: number;
    avgMonthlyPeakKw: number;
    billedPeakKw: number;
    capacityCost: number;
    peakShavingSaving: number;
    capex: number;
    paybackYears: number | null;
  };
  battery: {
    cost: number;
    saving: number;
    savingTotal: number;
    selfConsumed: number;
    shifted: number;
    gridCharged: number;
    gridExported: number;
    gridToGridExport: number;
    taxRefunded: number;
    v2hDischarged: number;
    avgMonthlyPeakKw: number;
    billedPeakKw: number;
    capacityCost: number;
    peakShavingSaving: number;
    exported: number;
    imported: number;
    curtailed: number;
    standbyKwh: number;
    minSocPct: number;
    roundTripPct: number;
    dispatchMode: DispatchMode;
    cycles: number;
    selfConsumptionPct: number;
    selfSufficiencyPct: number;
    capex: number;
    paybackYears: number | null;
    paybackTotalYears: number | null;
  };
  backup: BackupSummary;
  climate: BatteryClimateSummary & { heaterCostYear: number };
  gridLimit: GridLimitSummary;
  series: {
    load: Float64Array;
    sun: Float64Array;
    pvBat: DispatchResult;
    prices: StepPrices | null;
  };
}

export interface DayView {
  load: number[];
  sun: number[];
  imported: number[];
  exported: number[];
  soc: number[];
}

export interface SweepRow {
  kwh: number;
  saving: number;
  savingTotal: number;
  selfSufficiencyPct: number;
  paybackYears: number | null;
  cycles: number;
}

export interface BatteryVerdict {
  answer: VerdictAnswer;
  kwh: number;
  saving: number;
  capex: number;
  paybackYears: number | null;
  low: number;
  expected: number;
  high: number;
}

export interface MonthlyRow {
  month: number;
  direct: number;
  battery: number;
  imported: number;
  exported: number;
  consumed: number;
  produced: number;
}

export interface DispatchOptions {
  margin?: number;
  gridExport?: boolean;
  energyTax?: number;
  taxRefundOnExport?: boolean;
  peakTargetKw?: number;
  v2hKwh?: number;
  v2hPowerKw?: number;
  v2hSchedule?: V2hSchedule;
  batteryMaxKw?: number;
  minSocPct?: number;
  roundTrip?: number;
  dispatchMode?: DispatchMode;
  backupReservePct?: number;
  outageMask?: ArrayLike<number> | null;
  curtailNegative?: boolean;
  maxExportKw?: number | null;
  flatNetExport?: number | null;
}

export interface LifetimeStream {
  capex: number;
  cumulative: number[];
  netValue: number;
  paybackYears: number | null;
  taxCreditTotal: number;
  annualTaxCredit: number;
  spreadYears: number;
}

export interface LifetimeProjection {
  years: number;
  spreadYears: number;
  annualMaintenance: number;
  inverterReplacementCost: number;
  inverterReplacementYear: number;
  pv: LifetimeStream;
  v2h: LifetimeStream;
  battery: LifetimeStream;
  total: LifetimeStream;
}

export interface ComparisonOption {
  id: "solar" | "smart_ev" | "solar_boiler" | "smart_heat_pump" | "v2h" | "battery";
  saving: number;
  capex: number;
  paybackYears: number | null;
  kwp?: number;
  kwh?: number;
  mode?: EvChargingMode;
  answer?: VerdictAnswer;
}

export interface TariffComparisonOption extends SimulationInput {
  id?: string;
  label?: string;
  baseline?: boolean;
  meta?: unknown;
}

export interface TariffComparisonRow {
  id: string;
  label: string;
  tariff: TariffMode;
  baseline: boolean;
  annualCost: number;
  energyCost: number;
  standingCharge: number;
  capacityCost: number;
  taxRefunded: number;
  importedKwh: number;
  exportedKwh: number;
  curtailedKwh: number;
  importCost: number;
  exportRevenue: number;
  avgImportPrice: number | null;
  avgExportPrice: number | null;
  batterySaving: number;
  paybackYears: number | null;
  savingVsBaseline: number;
  savingVsCheapest: number;
  rank: number;
  meta: unknown;
  result: SimulationResult;
}

export function stepPrices(input: SimulationInput): StepPrices | null;
export function batteryClimate(raw?: SimulationInput, batteryKwh?: number | null): BatteryClimateSummary;
export function isV2hPluggedIn(day: number, hour: number, schedule?: V2hSchedule): boolean;
export function monthlyPeaks(importSeries: ArrayLike<number>, minKw?: number): MonthlyPeaks;
export function buildOutageMask(hoursPerDay: number): Uint8Array;
export function dailyOutdoorTemp(day: number, hemisphere?: Hemisphere): number;
export function resolveLocalTemp(localTemp: ArrayLike<number> | null | undefined): Float64Array | null;
export function heatPumpCop(tempC: number): number;
export function dailySolarCloud(day: number, hemisphere?: Hemisphere): number;
export function isDstDay(day: number, hemisphere?: Hemisphere): boolean;
export function solarShape(day: number, hour: number, hemisphere?: Hemisphere, orientation?: PvOrientation, dst?: boolean): number;
export function buildYear(input: SimulationInput, prices?: StepPrices | null): YearSeries;
export function dispatch(
  load: ArrayLike<number>,
  sun: ArrayLike<number>,
  batteryKwh: number,
  prices?: StepPrices | null,
  opts?: DispatchOptions | null,
): DispatchResult;
export function simulate(raw?: SimulationInput): SimulationResult;
export function dayView(result: SimulationResult, day: number): DayView;
export function sweepBattery(raw?: SimulationInput, sizes?: number[]): SweepRow[];
export function lifetimeValue(saving: number, capex: number, years?: number, annualTaxCredit?: number, spreadYears?: number, fade?: number): number;
export function batteryVerdict(raw?: SimulationInput, rows?: SweepRow[]): BatteryVerdict | null;
export function monthly(result: SimulationResult): MonthlyRow[];
export function compareOptions(raw?: SimulationInput, precomputed?: { result?: SimulationResult | null; verdict?: BatteryVerdict | null }): ComparisonOption[];
export function compareTariffs(baseRaw?: SimulationInput, tariffs?: TariffComparisonOption[]): TariffComparisonRow[];
export function projectLifetime(raw?: SimulationInput, result?: SimulationResult | null): LifetimeProjection;
