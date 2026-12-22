export type Cell = string | number | boolean | null | Cell[] | { [k: string]: Cell };
export type Row = Record<string, Cell>;

export interface Column {
  name: string;
  type: string;
}

export interface QueryResult {
  columns: Column[];
  rows: Row[];
  /** rows returned to the UI (after any cap) */
  rowCount: number;
  /** true when the result was cut at the row cap */
  truncated: boolean;
  elapsedMs: number;
}

export type SqlParam = string | number | boolean | null;

export interface TrialFilter {
  q: string;
  statuses: string[];
  studyTypes: string[];
  phases: string[];
  condition: string;
  sponsor: string;
  country: string;
}

export const EMPTY_FILTER: TrialFilter = {
  q: "", statuses: [], studyTypes: [], phases: [], condition: "", sponsor: "", country: "",
};

export interface TableMeta {
  file: string;
  rows: number;
  bytes: number;
  sha256: string;
  row_group_size: number;
  columns: Column[];
}

export interface DatasetManifest {
  generated_utc: string;
  source: string | null;
  client: string | null;
  api_version: string | null;
  api_data_timestamp: string | null;
  extraction_utc: string | null;
  sampling: string | null;
  raw: { file: string; records: number; bytes: number; sha256: string };
  parquet: { compression: string; tables: Record<string, TableMeta> };
  excluded_on_purpose: string[];
}

/** NCT IDs are NCT + 8 digits. Validated before being used in a URL or SQL value. */
export const NCT_RE = /^NCT\d{8}$/;
export const isNctId = (s: string): boolean => NCT_RE.test(s);
export const registryUrl = (nct: string): string | null =>
  isNctId(nct) ? `https://clinicaltrials.gov/study/${nct}` : null;
