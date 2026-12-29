export interface ParseStampOptions {
  mdFirst?: boolean;
}

export interface MeterReading {
  t: number;
  kwh: number;
  dt: number;
  exp?: number;
}

export interface ParsedCsv {
  readings: MeterReading[];
  interval: number;
  hasExport: boolean;
  multi: boolean;
  format?: "fluvius" | "nem12" | "greenbutton";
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
  /** True when source intervals exceed 15 minutes and were split evenly across 15-minute steps, flattening short kW peaks. */
  peaksFlattened: boolean;
  columns: ParsedCsv["columns"];
  warnings: string[];
  readings: number;
  format?: "fluvius" | "nem12" | "greenbutton";
  export?: Float64Array;
  exportKwhYear?: number;
};

export function parseStamp(s: string, options?: ParseStampOptions): number;
export function parseCsv(text: string): ParsedCsv;
export function toYear(readings: MeterReading[], options?: ToYearOptions): YearLoad;
export function importMeterCsv(text: string, options?: ImportMeterOptions): ImportedMeter;
