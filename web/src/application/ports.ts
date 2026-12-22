import type { DatasetManifest, QueryResult, SqlParam } from "../domain/types";

export interface QueryOptions {
  /** stop reading after this many rows (default 1000) */
  maxRows?: number;
  /** cancel the query after this many milliseconds (default 30000) */
  timeoutMs?: number;
}

export interface EngineInfo {
  duckdbVersion: string;
  bundle: string;
  /** bytes of Parquet downloaded (and checksum-verified) at start-up */
  datasetBytes: number;
}

/** Port: anything that can run read-only SQL over the TrialWatch tables. */
export interface QueryEngine {
  /** Runs one statement. Use `params` (bound as `?`) for any user-supplied value. */
  query(sql: string, params?: SqlParam[], opts?: QueryOptions): Promise<QueryResult>;
  /** Runs a query and returns it as a Parquet file (written by DuckDB's COPY ... TO). */
  exportParquet(sql: string): Promise<Uint8Array>;
  /** Cancels whatever is currently running. */
  cancel(): Promise<void>;
  info(): EngineInfo | null;
}

/** Port: where the dataset comes from (local static files today, remote URLs later). */
export interface DatasetCatalog {
  loadManifest(): Promise<DatasetManifest>;
  /** URL for a table file, resolved from the manifest, never from user input */
  fileUrl(file: string): string;
}
