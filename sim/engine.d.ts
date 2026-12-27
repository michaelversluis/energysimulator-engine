export const STEPS_PER_DAY: 96;
export const DAYS: 365;
export const GRID_CHARGE_MARGIN: number;

export type ProfileName = "home" | "home_wfh" | "business";
export type NetMeteringMode = "none" | "annual";
export type TariffMode = "flat" | "daynight" | "dynamic";
export type VerdictAnswer = "yes" | "maybe" | "no";
export type Hemisphere = "north" | "south";
export type PvOrientation = "south" | "east_west" | "flat" | "east" | "west";
export type HeatPumpType = "all_electric" | "smart" | "hybrid";
export type EvChargingMode = "evening" | "night" | "daytime" | "smart";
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
  yield_kwh_per_kwp?: number;
  pv_orientation?: PvOrientation;
  solar_weather?: boolean;
  dst?: boolean;
  battery_kwh?: number;
  import_price?: number;
  export_price?: number;
  feed_in_fee?: number;
  net_metering?: NetMeteringMode;
  tariff?: TariffMode;
  night_price?: number;
  night_from?: number;
  night_to?: number;
  spot_prices?: ArrayLike<number> | null;
  battery_grid_export?: boolean;
  energy_tax?: number;
  tax_refund_on_export?: boolean;
  grid_charge_margin?: number | null;
  pv_cost_per_kwp?: number;
  battery_cost_per_kwh?: number;
  subsidy_pct?: number;
  subsidy_amount?: number;
  price_inflation_pct?: number;
  interest_pct?: number;
  pv_degradation_pct?: number;
  battery_degradation_pct?: number;
  projection_years?: number;
  currency?: string;
  hemisphere?: Hemisphere;
  heat_pump_kwh?: number;
  heat_pump_type?: HeatPumpType;
  ev_kwh?: number;
  ev_charging?: EvChargingMode;
  ev_power_kw?: number;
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
  yield_kwh_per_kwp: number;
  pv_orientation: PvOrientation;
  solar_weather: boolean;
  dst: boolean;
  battery_kwh: number;
  import_price: number;
  export_price: number;
  feed_in_fee: number;
  net_metering: NetMeteringMode;
  tariff: TariffMode;
  night_price: number;
  night_from: number;
  night_to: number;
  spot_prices: ArrayLike<number> | null;
  battery_grid_export: boolean;
  energy_tax: number;
  tax_refund_on_export: boolean;
  grid_charge_margin: number | null;
  pv_cost_per_kwp: number;
  battery_cost_per_kwh: number;
  subsidy_pct: number;
  subsidy_amount: number;
  price_inflation_pct: number;
  interest_pct: number;
  pv_degradation_pct: number;
  battery_degradation_pct: number;
  projection_years: number;
  currency: string;
  hemisphere: Hemisphere;
  heat_pump_kwh: number;
  heat_pump_type: HeatPumpType;
  ev_kwh: number;
  ev_charging: EvChargingMode;
  ev_power_kw: number;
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
  gridCharged: number;
  gridExported: number;
  gridToGridExport: number;
  solarToGridExport: number;
  cycles: number;
  importSeries: Float64Array;
  exportSeries: Float64Array;
  socSeries: Float32Array;
}

export interface SimulationResult {
  input: ResolvedSimulationInput;
  measuredSolar: boolean;
  base: {
    cost: number;
    imported: number;
    exported: number;
  };
  pv: {
    cost: number;
    saving: number;
    produced: number;
    selfConsumed: number;
    exported: number;
    imported: number;
    selfConsumptionPct: number;
    selfSufficiencyPct: number;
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
    exported: number;
    imported: number;
    cycles: number;
    selfConsumptionPct: number;
    selfSufficiencyPct: number;
    capex: number;
    paybackYears: number | null;
    paybackTotalYears: number | null;
  };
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
}

export interface LifetimeStream {
  capex: number;
  cumulative: number[];
  netValue: number;
  paybackYears: number | null;
}

export interface LifetimeProjection {
  years: number;
  pv: LifetimeStream;
  battery: LifetimeStream;
  total: LifetimeStream;
}

export interface ComparisonOption {
  id: "solar" | "smart_ev" | "solar_boiler" | "smart_heat_pump" | "battery";
  saving: number;
  capex: number;
  paybackYears: number | null;
  kwp?: number;
  kwh?: number;
  mode?: EvChargingMode;
  answer?: VerdictAnswer;
}

export function stepPrices(input: SimulationInput): StepPrices | null;
export function dailyOutdoorTemp(day: number, hemisphere?: Hemisphere): number;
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
export function lifetimeValue(saving: number, capex: number, years?: number): number;
export function batteryVerdict(raw?: SimulationInput, rows?: SweepRow[]): BatteryVerdict | null;
export function monthly(result: SimulationResult): MonthlyRow[];
export function compareOptions(raw?: SimulationInput, precomputed?: { result?: SimulationResult | null; verdict?: BatteryVerdict | null }): ComparisonOption[];
export function projectLifetime(raw?: SimulationInput, result?: SimulationResult | null): LifetimeProjection;
