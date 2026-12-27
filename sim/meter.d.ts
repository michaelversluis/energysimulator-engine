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

export type ImportedMeter = YearLoad & {
  interval: number;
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
export function importMeterCsv(text: string): ImportedMeter;
