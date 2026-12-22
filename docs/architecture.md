# Architecture

TrialWatch has two halves: a **build-time pipeline** (Python, DuckDB) that makes four Parquet files, and a **static web app** (React, DuckDB-Wasm) that queries them in the browser. There is no analytical backend.

```mermaid
flowchart LR
  A["ClinicalTrials.gov API v2"] -->|"TrialMap (fetch_trials.py)"| B["data/raw/trials.jsonl + manifest"]
  B -->|"DuckDB read_json + sql/*.sql (transform_data.py)"| C["web/public/data/*.parquet + manifest.json"]
  C -->|"vite build"| D["web/dist (static files)"]
  D -->|"nginx-unprivileged"| E["Browser"]
  E --> F["DuckDB-Wasm worker"]
```

## Layers in the web app

```
src/domain/        pure TypeScript. No imports from other layers or libraries.
                   types, data-quality rules, SQL guard, CSV writer, dictionary, example queries
src/application/   ports (QueryEngine, DatasetCatalog) and SQL builders. Imports domain only.
src/adapters/      DuckDB-Wasm engine, static catalog. Implements ports.
src/ui/            React pages and components. Talks to ports, never to DuckDB directly.
                   engine-context.tsx is the one composition root that wires an adapter in.
```

The rules are enforced by dependency-cruiser ([web/.dependency-cruiser.cjs](../web/.dependency-cruiser.cjs)), run with `npm run lint:arch`, and in CI. It already caught one violation during development (a download helper that lived in `adapters` but was imported by the UI; moved to `ui/download.ts`).

Why bother in a small project: the **SQL builders and rules are the product**. Keeping them free of React and free of DuckDB-Wasm means they are unit-tested (17 tests) without a browser, and the engine could be swapped (desktop DuckDB in tests, another engine later) by implementing one interface.

```ts
// web/src/application/ports.ts (abridged)
interface QueryEngine {
  query(sql: string, params?: SqlParam[], opts?: { maxRows?: number; timeoutMs?: number }): Promise<QueryResult>;
  exportParquet(sql: string): Promise<Uint8Array>;
  cancel(): Promise<void>;
  info(): EngineInfo | null; // duckdb version, bundle, dataset bytes
}
interface DatasetCatalog { loadManifest(): Promise<DatasetManifest>; fileUrl(file: string): string }
```

## Runtime flow

```mermaid
sequenceDiagram
  participant UI as React UI
  participant E as DuckDB-Wasm engine (worker)
  participant S as Static server
  UI->>E: start()
  E->>S: GET manifest.json
  E->>S: GET 4 Parquet files + parquet extension
  E->>E: verify SHA-256, registerFileBuffer
  E->>E: lock down (allowed_paths, no external access, lock_configuration)
  E->>E: CREATE VIEW over read_parquet(...)
  UI->>E: query(sql, params)
  E-->>UI: Arrow batches, capped at 1000 rows
```

## Decisions

**ADR 1. No analytical backend.** The dataset is 4.1 MB and the questions are analytical, so shipping the data and running SQL on the user's machine gives zero server cost and nothing to attack except static files. Cost: a 34 MB WebAssembly download on first visit. Not suitable for private data.

**ADR 2. Hexagonal layout for the web app.** See above. Kept to four folders and four lint rules, no framework or DI container.

**ADR 3. Full download instead of HTTP range reads.** DuckDB-Wasm can do range reads, but only when `filesystem: { forceFullHTTPReads: false }` is set (we first missed this and thought it did not work; details in [DUCKDB_LEARNINGS.md](DUCKDB_LEARNINGS.md)). We still download each file once, check it against the manifest's SHA-256 and register it as an in-memory buffer, because a range read never sees the whole file and so cannot be checksummed. Revisit if the data grows beyond tens of MB.

**ADR 4. Self-host everything, including the Parquet extension.** Needed for the strict CSP and for privacy: the page makes no request to any other origin.

**ADR 5. Engine lock-down is the security boundary, the SQL guard is not.** A tokenizer-based guard can always be bypassed by a cleverer string. DuckDB's own settings cannot be changed after `lock_configuration`.

**ADR 6. Data-quality rules as data.** One list of SQL predicates drives counts, per-record reasons, exports and the "Show SQL" view.

**ADR 7. ECharts for charts, lazy-loaded pages.** One charting library covers bars, lines, heatmap and range bars. Every page except Overview is loaded on demand, so the CodeMirror editor and the extra charts are not part of the first download.

**ADR 8. Not implemented: DuckLake.** At 4 MB, plain Parquet files plus a manifest are enough. A catalog layer would add moving parts without helping this dataset.

**ADR 9. Browser support.** Single-threaded `eh` WebAssembly bundle only; the `mvp` bundle was dropped (saves about 40 MB of build output). Tested in Chrome only.

## Deployment

The web image is a multi-stage build (node:22-alpine, then nginxinc/nginx-unprivileged:1.28-alpine), 99 MB. nginx serves static files with security headers, gzip, a wasm MIME type, immutable caching for hashed assets, `/healthz`, and an SPA fallback. [docker-compose.yml](../docker-compose.yml) defines `web`, plus profile-gated `fetch`, `transform` and `dev` services. Details of the hardening are in [security.md](security.md).
