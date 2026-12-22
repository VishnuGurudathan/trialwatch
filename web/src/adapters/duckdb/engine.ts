import * as duckdb from "@duckdb/duckdb-wasm";
import ehWasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import ehWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import type { DatasetCatalog, EngineInfo, QueryEngine, QueryOptions } from "../../application/ports";
import type { DatasetManifest, QueryResult, SqlParam } from "../../domain/types";
import { toCell } from "./arrow";

// Self-hosted bundle (no CDN): the app works offline and the CSP can stay `connect-src 'self'`.
// Only the exception-handling ("eh") build is shipped: every current browser supports it, and
// leaving out the older "mvp" fallback saves ~40 MB of static files.
const BUNDLES: duckdb.DuckDBBundles = {
  mvp: { mainModule: ehWasm, mainWorker: ehWorker },
  eh: { mainModule: ehWasm, mainWorker: ehWorker },
};

const TABLES = ["trials", "trial_conditions", "trial_interventions", "trial_locations"] as const;
const DEFAULT_MAX_ROWS = 1000;
const DEFAULT_TIMEOUT_MS = 30_000;
const MEMORY_LIMIT = "1GB";
const EXPORT_FILE = "export_result.parquet"; // scratch file in the Wasm virtual FS for COPY ... TO

export class QueryAborted extends Error {
  constructor(reason: "timeout" | "cancelled", ms?: number) {
    super(reason === "timeout" ? `Query stopped: it ran longer than ${(ms ?? 0) / 1000}s.` : "Query cancelled.");
    this.name = "QueryAborted";
  }
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

export class DuckDBWasmEngine implements QueryEngine {
  private db: duckdb.AsyncDuckDB | null = null;
  private conn: duckdb.AsyncDuckDBConnection | null = null;
  private ready: Promise<void>;
  private tail: Promise<void> = Promise.resolve();
  private abortActive: ((e: Error) => void) | null = null;
  /** queries waiting in the queue; cancel() must be able to stop these too */
  private pending = new Set<{ cancelled: boolean }>();
  private meta: EngineInfo | null = null;
  private manifest: DatasetManifest | null = null;

  constructor(
    private readonly catalog: DatasetCatalog,
    private readonly onStatus: (s: "loading" | "ready" | "error", detail?: string) => void = () => {},
  ) {
    this.ready = this.initialize();
    this.ready.catch(() => {}); // surfaced via onStatus and on first query
  }

  whenReady(): Promise<void> { return this.ready; }
  info(): EngineInfo | null { return this.meta; }

  // ---------- start-up ----------
  private async initialize(): Promise<void> {
    this.onStatus("loading", "Starting DuckDB-Wasm");
    try {
      const bundle = await duckdb.selectBundle(BUNDLES);
      const worker = new Worker(bundle.mainWorker!);
      const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      await db.open({});

      this.onStatus("loading", "Loading dataset");
      const manifest = this.manifest ?? (this.manifest = await this.catalog.loadManifest());
      let bytes = 0;
      // Download each Parquet file once, verify its checksum, and hand it to DuckDB as an in-memory file.
      for (const name of TABLES) {
        const meta = manifest.parquet.tables[name];
        if (!meta) throw new Error(`Manifest is missing table ${name}`);
        const res = await fetch(this.catalog.fileUrl(meta.file));
        if (!res.ok) throw new Error(`Could not load ${meta.file} (HTTP ${res.status})`);
        const buf = await res.arrayBuffer();
        if ((await sha256Hex(buf)) !== meta.sha256) throw new Error(`Checksum mismatch for ${meta.file}. Rebuild the dataset.`);
        bytes += buf.byteLength;
        await db.registerFileBuffer(meta.file, new Uint8Array(buf));
      }

      const conn = await db.connect();
      // Parquet support is an extension in DuckDB-Wasm. Load it from OUR origin (see scripts/fetch-extension.mjs),
      // so the browser never contacts extensions.duckdb.org and the app works offline.
      const repo = new URL(`${import.meta.env.BASE_URL}extensions`, window.location.href).href.replace(/'/g, "''");
      await conn.query(`SET custom_extension_repository='${repo}'`);
      await conn.query("INSTALL parquet");
      await conn.query("LOAD parquet");
      for (const name of TABLES) {
        await conn.query(`CREATE VIEW ${name} AS SELECT * FROM read_parquet('${manifest.parquet.tables[name]!.file}')`);
      }
      // Snapshot date used by data-quality rules (so results do not change with today's date).
      const asOf = (manifest.api_data_timestamp ?? manifest.generated_utc).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("Manifest has no valid snapshot date");
      await conn.query(`CREATE VIEW dataset_meta AS SELECT DATE '${asOf}' AS as_of`);

      // Lock the engine down AFTER setup: no file/network access beyond the registered files,
      // a memory ceiling, and no further configuration changes.
      await conn.query(`SET memory_limit='${MEMORY_LIMIT}'`);
      // allowed_paths must be set BEFORE disabling external access: it whitelists exactly our files.
      const allowed = [...TABLES.map((t) => manifest.parquet.tables[t]!.file), EXPORT_FILE].map((f) => `'${f}'`).join(", ");
      await conn.query(`SET allowed_paths=[${allowed}]`);
      await conn.query("SET autoinstall_known_extensions=false");
      await conn.query("SET autoload_known_extensions=false");
      await conn.query("SET enable_external_access=false");
      await conn.query("SET lock_configuration=true");

      const v = await conn.query("SELECT version() AS v");
      this.db = db;
      this.conn = conn;
      this.meta = { duckdbVersion: String(v.getChildAt(0)?.get(0)), bundle: "eh", datasetBytes: bytes };
      this.onStatus("ready");
    } catch (e) {
      this.onStatus("error", e instanceof Error ? e.message : String(e));
      throw e;
    }
  }

  /** Terminate the worker (the only reliable way to stop a running query in Wasm) and start fresh. */
  private async reset(): Promise<void> {
    const old = this.db;
    this.db = null;
    this.conn = null;
    try { await old?.terminate(); } catch { /* already gone */ }
    this.ready = this.initialize();
    this.ready.catch(() => {});
  }

  async cancel(): Promise<void> {
    for (const p of this.pending) p.cancelled = true; // queued: will be rejected when their turn comes
    if (this.abortActive) this.abortActive(new QueryAborted("cancelled")); // running: stop it now
  }

  // ---------- queries ----------
  /** Runs `fn` one at a time, with timeout + cancel. */
  private async run<T>(fn: (conn: duckdb.AsyncDuckDBConnection) => Promise<T>, timeoutMs: number): Promise<T> {
    const prev = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((r) => (release = r));
    const ticket = { cancelled: false };
    this.pending.add(ticket);
    await prev;
    this.pending.delete(ticket);
    try {
      if (ticket.cancelled) throw new QueryAborted("cancelled");
      await this.ready;
      const conn = this.conn!;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const aborted = new Promise<never>((_, reject) => {
        this.abortActive = reject;
        timer = setTimeout(() => reject(new QueryAborted("timeout", timeoutMs)), timeoutMs);
      });
      try {
        return await Promise.race([fn(conn), aborted]);
      } catch (e) {
        if (e instanceof QueryAborted) await this.reset();
        throw e;
      } finally {
        clearTimeout(timer);
        this.abortActive = null;
      }
    } finally {
      release();
    }
  }

  async query(sql: string, params: SqlParam[] = [], opts: QueryOptions = {}): Promise<QueryResult> {
    const maxRows = opts.maxRows ?? DEFAULT_MAX_ROWS;
    const t0 = performance.now();
    return this.run(async (conn) => {
      const columns: QueryResult["columns"] = [];
      const rows: QueryResult["rows"] = [];
      let truncated = false;
      const pushBatch = (batch: { numRows: number; schema: { fields: { name: string; type: never }[] }; getChildAt(i: number): { get(i: number): unknown } | null }) => {
        const fields = batch.schema.fields;
        if (!columns.length) fields.forEach((f) => columns.push({ name: f.name, type: String(f.type) }));
        for (let i = 0; i < batch.numRows; i++) {
          if (rows.length >= maxRows) { truncated = true; return false; }
          const row: QueryResult["rows"][number] = {};
          fields.forEach((f, j) => { row[f.name] = toCell(batch.getChildAt(j)?.get(i), f.type); });
          rows.push(row);
        }
        return true;
      };

      if (params.length) {
        // Prepared statement: values are bound, never concatenated into SQL.
        const stmt = await conn.prepare(sql);
        try {
          const table = await stmt.query(...params);
          for (const batch of table.batches) if (pushBatch(batch as never) === false) break;
          if (!columns.length) table.schema.fields.forEach((f) => columns.push({ name: f.name, type: String(f.type) }));
        } finally { await stmt.close(); }
      } else {
        // Streaming: stop reading as soon as we have `maxRows`, so a huge result never fills memory.
        const reader = await conn.send(sql);
        try {
          for await (const batch of reader) if (pushBatch(batch as never) === false) break;
          if (!columns.length) reader.schema.fields.forEach((f) => columns.push({ name: f.name, type: String(f.type) }));
        } finally {
          if (truncated) await conn.cancelSent().catch(() => {});
        }
      }
      return { columns, rows, rowCount: rows.length, truncated, elapsedMs: performance.now() - t0 };
    }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  }

  async exportParquet(sql: string): Promise<Uint8Array> {
    const inner = sql.trim().replace(/;\s*$/, "");
    return this.run(async (conn) => {
      const file = EXPORT_FILE;
      await conn.query(`COPY (${inner}) TO '${file}' (FORMAT PARQUET, COMPRESSION ZSTD)`);
      const buf = await this.db!.copyFileToBuffer(file);
      await this.db!.dropFile(file);
      return buf;
    }, 60_000);
  }
}
