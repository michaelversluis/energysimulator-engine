export interface ParseStampOptions {
  mdFirst?: boolean;
}

export interface MeterReading {
  t: number;
  kwh: number;
  dt: number;
  exp?: number;
}

export type MeterFormat =
  | "fluvius"
  | "nem12"
  | "greenbutton"
  | "e-distribuzione"
  | "wide-daily"
  | "fingrid"
  | "enedis"
  | "eredes"
  | "mojelektro"
  | "cez"
  | "wiener-netze"
  | "fronius"
  | "sma"
  | "tibber"
  | "discovergy"
  | "octopus"
  | "obis-pivoted";

export interface ParsedCsv {
  readings: MeterReading[];
  interval: number;
  hasExport: boolean;
  multi: boolean;
  format?: MeterFormat;
  columns: {
    time: string;
    value: string;
    export?: string;
  };
  warnings: string[];
}

export interface ToYearOptions {
  key?: "kwh" | "exp";
  fillFrom?: Array<[number, number]> | null;
}

export interface YearLoadFull {
  load: Float64Array;
  days: number;
  kwhYear: number;
  mode: "full";
  filledDays: number;
  fillFrom: Array<[number, number]>;
}

export interface YearLoadShape {
  load: Float64Array;
  days: number;
  kwhYear: number;
  mode: "shape";
  perDay: number;
}

export type YearLoad = YearLoadFull | YearLoadShape;

export interface ImportMeterOptions {
  /** Set true (or > 0) when a 15-minute kW capacity tariff is enabled so >15-min files emit a peak-flattening warning. */
  capacityTariff?: boolean | number;
}

export type ImportedMeter = YearLoad & {
  interval: number;
  /** True when the file interval exceeds 15 min or any reading spans multiple 15-min steps (flattening short kW peaks). */
  peaksFlattened: boolean;
  /** Number of readings whose duration spans more than one 15-minute step (Math.round(dt / 15) > 1). */
  flattenedReadings: number;
  columns: ParsedCsv["columns"];
  warnings: string[];
  readings: number;
  fileCount: number;
  duplicatesSkipped: number;
  format?: MeterFormat;
  export?: Float64Array;
  exportKwhYear?: number;
};

export const METER_LIMITS: Readonly<{
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}>;

export function validateMeterFiles<T extends { name?: string; size?: number }>(files: ArrayLike<T>): T[];
export function parseStamp(s: string, options?: ParseStampOptions): number;
export function parseCsv(text: string): ParsedCsv;
export function toYear(readings: MeterReading[], options?: ToYearOptions): YearLoad;
export function importMeterCsv(text: string, options?: ImportMeterOptions): ImportedMeter;
export function importMeterCsvs(texts: string | string[], options?: ImportMeterOptions): ImportedMeter;
