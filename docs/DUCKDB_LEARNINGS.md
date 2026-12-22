# What we learned about DuckDB

This file is the short, honest answer to: *what did building TrialWatch teach us about DuckDB?* Each section says which analytical problem we solved, which technique or algorithm we used, which DuckDB features did the work, and where to find the code. Numbers are measured on this project's data (13,617 trials) on an Apple M5 Pro with Chrome 159. Nothing here is a general benchmark.

## At a glance

| # | Section | Analytical problem | Technique / algorithm | DuckDB features | Code |
|---|---|---|---|---|---|
| 1 | Read nested JSON | 13,617 deeply nested registry records, no table in sight | Schema inference to explore, declared schema to transform | `read_json_auto`, `read_json(columns=...)`, STRUCT, LIST | [scripts/transform_data.py](../scripts/transform_data.py), [experiments/explore_schema.sql](../experiments/explore_schema.sql) |
| 2 | Flatten to relational tables | Turn arrays of conditions, interventions and sites into rows you can join | Explode arrays, keep the key and the order | `UNNEST`, `generate_subscripts`, dot notation on STRUCTs, `CREATE MACRO` | [sql/01_trials.sql](../sql/01_trials.sql) to [sql/04_locations.sql](../sql/04_locations.sql) |
| 3 | Partial dates | Dates arrive as `2021-04-13` or `2021-04` | Store the date and its precision, never invent a day | `CASE`, `TRY_CAST`, macros | [sql/00_macros.sql](../sql/00_macros.sql) |
| 4 | Write Parquet | Make 60.5 MB of JSON small and fast to scan | Sort by the columns people filter on, ZSTD, small row groups | `COPY ... TO ... (FORMAT PARQUET)` | [scripts/transform_data.py](../scripts/transform_data.py), [experiments/measure_layout.py](../experiments/measure_layout.py) |
| 5 | Query Parquet in the browser | No server, no database to host | Download once, verify SHA-256, query from memory | DuckDB-Wasm, `registerFileBuffer`, the Parquet extension | [web/src/adapters/duckdb/engine.ts](../web/src/adapters/duckdb/engine.ts) |
| 6 | Overview and Insights | Trends, distributions, concentration | Window functions, percentiles, pivots, conditional aggregation | `SUM() OVER`, `LAG`, `quantile_cont`, `PIVOT`, `FILTER` | [web/src/application/queries.ts](../web/src/application/queries.ts) |
| 7 | Data-quality rules | Find records that may deserve a manual look | Each rule is a SQL predicate; all counts in one pass; reasons built per row | `count(*) FILTER`, `NOT EXISTS`, `list_filter`, scalar subquery | [web/src/domain/dataQuality.ts](../web/src/domain/dataQuality.ts) |
| 8 | Safe SQL for users | Let people type SQL without trusting them | Bound parameters, identifier allowlists, a guard, and an engine lock-down | prepared statements, `allowed_paths`, `enable_external_access`, `lock_configuration` | [web/src/domain/sqlGuard.ts](../web/src/domain/sqlGuard.ts) |
| 9 | Run it in a browser | Keep the page responsive, allow Cancel | Serialised queue, row cap while streaming, worker restart to cancel | `conn.send` streaming, Arrow | [web/src/adapters/duckdb/engine.ts](../web/src/adapters/duckdb/engine.ts) |

## 1. Reading nested JSON

**Problem.** Each ClinicalTrials.gov record is a nested document: `protocolSection.statusModule.startDateStruct.date`, arrays of conditions, arrays of structs for interventions and sites. We fetched 13,617 of them as JSONL (60.5 MB).

**What DuckDB did.** `read_json_auto` sampled the file and built the whole schema as nested `STRUCT` and `LIST` types, with no code from us:

```sql
DESCRIBE SELECT * FROM read_json_auto('data/raw/trials.jsonl', sample_size=-1);
-- protocolSection  STRUCT(identificationModule STRUCT(nctId VARCHAR, ...), statusModule STRUCT(...), ...)
```

You then navigate with dot notation: `protocolSection.statusModule.overallStatus`.

**What we learned.**

- Inference is great for exploring, risky for production. Our pytest on three hand-made records failed with `Could not find key "officialTitle" in struct` because that field did not appear in the tiny sample, so it was not in the inferred schema. The real data had it everywhere, so we would never have noticed. The fix is to **declare the schema** with `read_json(path, columns={...})`. Output was byte-for-byte equal in content (0 differing rows in all four tables), and the declared schema is now also the contract with the API.
- A declared schema gives **data minimisation for free**: contact names, emails and phone numbers are present in the raw records, but they are not in the declared schema, so they are never read into the analytical tables.
- Mixed-precision dates make inference fall back to `VARCHAR` (see section 3).

## 2. Flattening to relational tables

**Problem.** Questions like "top 20 conditions" or "sites per trial" need one row per condition or per site, with the trial key preserved.

**Technique.** Explode each array with `UNNEST`, keep `nct_id` as the link, keep the order with `generate_subscripts`:

```sql
SELECT nct_id, condition, ordinal FROM (
  SELECT protocolSection.identificationModule.nctId AS nct_id,
         unnest(protocolSection.conditionsModule.conditions) AS condition,
         generate_subscripts(protocolSection.conditionsModule.conditions, 1) AS ordinal
  FROM raw_studies);
```

Result: 13,617 trials became four tables: `trials` (13,617 rows), `trial_conditions` (26,658), `trial_interventions` (22,913), `trial_locations` (105,636).

**What we learned.**

- `UNNEST` of an array of STRUCTs gives you a STRUCT column; read fields with `iv."type"`. Quote words like `type`, `class` and `name`.
- Not everything needs its own table. Collaborators stayed a **list column** (`VARCHAR[]`) in `trials`; Parquet stores it natively and `unnest(collaborators)` expands it on demand.
- `CREATE MACRO` keeps repeated logic (date parsing, phase labels) in one place.
- Missing values stay `NULL`. We checked that no record was dropped: raw count, row count and distinct key count must all match, or the script stops.

## 3. Partial dates: the one real data-modelling trap

**Problem.** 6,355 of 13,617 start dates are month-only (7,052 are full days, 210 are missing) (`2021-04`). Turning that into `2021-04-01` silently invents a day, and comparing it with a real day creates false alarms.

**Technique.** Store the date and its precision in two columns (`start_date`, `start_date_precision`), keep ACTUAL and ESTIMATED in a third (`start_date_type`), and make every comparison **precision-aware**: if either side is month precision, truncate both to the month.

```sql
CASE WHEN start_date_precision = 'month' OR completion_date_precision = 'month'
     THEN date_trunc('month', completion_date) < date_trunc('month', start_date)
     ELSE completion_date < start_date END
```

A month-only date also means *the end of that month* when asking "has it already passed?", so the status rule adds one month and subtracts one day.

**Honest result.** In this sample the registry's own validation leaves almost no contradictions: `completion_before_start` found 0 records and `primary_after_completion` found 1. The precision-aware logic is correct, but it did not rescue us from many false alarms here. The status-versus-dates rule is where records appear (531). We also found 5,213 start dates with no ACTUAL/ESTIMATED flag at all (older records), which stay "unspecified".

## 4. Writing Parquet

**Problem.** 60.5 MB of JSON is too big to ship to a browser and slow to scan.

**Technique.** `COPY (SELECT ...) TO 'trials.parquet' (FORMAT PARQUET, COMPRESSION zstd, ROW_GROUP_SIZE 2048)` from a table pre-sorted by `overall_status, phase`.

Measured with [experiments/measure_layout.py](../experiments/measure_layout.py) on `trials`:

| Layout | Size | Row groups | Row groups a status+phase filter can skip (from min/max stats) |
|---|---:|---:|---:|
| Sorted, ZSTD, row group 2048 (shipped) | 1,827,070 B | 7 | **5** |
| Unsorted, ZSTD, row group 2048 | 1,951,058 B | 7 | 0 |
| Sorted, Snappy | 2,756,678 B | 7 | 5 |
| Sorted, uncompressed | 5,117,221 B | 7 | 5 |
| Sorted, ZSTD, one big row group | 1,587,676 B | 1 | 0 |

Whole dataset: **60.5 MB JSONL to 4.11 MB Parquet (14.7x smaller)**, four files.

**What we learned.**

- ZSTD was 2.8x smaller than uncompressed and 1.5x smaller than Snappy here.
- Sorting did not cost size (it was slightly smaller) and is what makes row-group skipping possible. With no sort, a filter skipped nothing.
- At 13k rows, a filtered count takes about 1 to 1.6 ms on desktop in every layout. **Layout matters for bytes read, not CPU, at this size.** The skipping benefit only becomes visible when files are read over a network. In the browser it needs range reads, which work but are switched off by default and are not used by the shipped app (section 5).
- DuckDB rounded our smallest requested row group (512) up: we still got 7 groups.
- `parquet_metadata('trials.parquet')` lets you see the statistics in SQL. It is one of the example queries.

## 5. Querying Parquet in the browser

**Problem.** Run SQL against these files with no server.

**What worked.** DuckDB-Wasm 1.32.0 (engine v1.4.3). The app downloads the four files once (4,105,669 bytes), checks each against the SHA-256 in `manifest.json`, hands them to DuckDB with `registerFileBuffer`, and creates views over `read_parquet(...)`. Measured cold start, five fresh browser contexts, localhost: **median 1.37 s** to ready.

**Three things that surprised us.**

1. **Parquet is an extension, and the browser downloaded it from the internet.** In DuckDB-Wasm 1.4.3 the first `read_parquet` fetched `parquet.duckdb_extension.wasm` (3.05 MB) from `extensions.duckdb.org`. It worked silently in dev. Our strict Content-Security-Policy (`connect-src 'self'`) blocked it and the app failed to start. That is how we found out. The fix: self-host the extension and point DuckDB at it with `SET custom_extension_repository`. A pinned SHA-256 and a fetch script make it reproducible, and the app now makes **zero requests to other origins**. If you deploy DuckDB-Wasm and care about privacy or offline use, check this.
2. **A lock-down can break your own data.** `SET enable_external_access=false` also blocked reading our registered Parquet files, because views are evaluated at query time. The fix is `SET allowed_paths=[...]` with the exact file names *before* disabling external access.
3. **HTTP range reads work, but not by default.** This was a false negative in our first attempt, and the cause was a missing setting. We tried `registerFileURL` (with and without `directIO`), `read_parquet('https://...')` and `allowFullHTTPReads: false` against servers that return correct `206` responses, and DuckDB-Wasm 1.32 always downloaded the whole file (or refused to open it). Reading the worker code showed why: the range path only runs when `forceFullHTTPReads` is false, and by default the engine behaved as if it were true. With `await db.open({ filesystem: { forceFullHTTPReads: false } })` a filtered count over `trials.parquet` (1,827,070 bytes) produced this on the server: one `GET` with `Range: bytes=0-0`, one `HEAD` with `Range: bytes=0-`, then six `GET` range requests of 8 KB to 25 KB each (about 99 KB requested in total, some ranges overlap, roughly 5% of the file), and the correct answer (2,151 recruiting trials). We tested this on localhost with a small Node server that supports `Range`, Chrome 159, DuckDB-Wasm 1.32.0. We did not test it over a real network, through a CDN, or on files much larger than 2 MB. The shipped app still downloads whole files, on purpose: it verifies a SHA-256 over each file before using it, and a range read never sees the whole file, so the two approaches conflict. At 4 MB the full download is the safer choice. For larger data you would swap the checksum for per-file signatures or accept the trade-off.

## 6. Overview and Insights: analytics in SQL

| Question | Technique | Features |
|---|---|---|
| Status mix with percentages | Grand total in the same pass | `SUM(count(*)) OVER ()` |
| Trials started per year, running total, growth | One CTE, two window functions | `SUM() OVER (ORDER BY)`, `LAG` |
| Planned duration by phase (p10, median, p90) | Linear-interpolated percentiles | `quantile_cont`, `date_diff` |
| Enrollment size by phase | Same, shown as range bars | `quantile_cont` |
| Sponsor concentration | Cumulative share of the largest sponsors | CTE + running `SUM() OVER` |
| Results posted by sponsor class | Conditional aggregation | `count(*) FILTER (WHERE ...)`, `HAVING` |
| Status by phase heatmap | Group then plot | `GROUP BY`, ECharts heatmap |
| Sites per trial | Join with a pre-aggregated subquery, keep trials with zero sites | `LEFT JOIN`, `quantile_cont` |

Sample real results (full tables in the app, every card has **Show SQL**):

- Completed 4,480 (32.9%), Recruiting 2,151 (15.8%), Unknown 1,820 (13.4%).
- Median planned duration: Phase 1/Phase 2 45 months, Phase 3 36.5, Phase 4 28.
- Completed studies with no posted results: 84.7% for sponsor class OTHER, 65.8% for INDUSTRY. Not every study must post results, so this is a pattern, not a compliance finding.

## 7. Data quality as plain SQL

**Problem.** Find records that "may deserve a manual look", and always say why.

**Technique.** Every rule is one SQL boolean predicate, labelled either **Registry** (uses a field the registry publishes, like `lastKnownStatus`) or **TrialWatch rule** (our own). Two things come from the same list of predicates:

1. **All counts in one scan**, using `count(*) FILTER (WHERE <predicate>)` once per rule.
2. **The reasons for each row**, using `list_filter([CASE WHEN <p1> THEN 'id1' END, ...], lambda x: x IS NOT NULL)`.

Missing conditions and missing sites use `NOT EXISTS` against the child tables (an anti-join), not a count column that could go stale.

**Real counts** (13,617 trials, snapshot 2026-12-18): not verified in 12 months 10,090; status UNKNOWN 1,820; no study location 1,424; no completion date 910; active status but estimated completion passed 531; not yet recruiting but start date passed 649; completed with no results 3,542; completed FDA-regulated drug study with no results 94; no lead sponsor 0. In total 11,141 records match at least one rule, mostly because most records are not re-verified every year.

**What we learned.** Because rules are data, the UI, the downloads, and the "Show SQL" view all come from one definition. And a flag count is not an error count: we label it that way everywhere.

## 8. Letting people type SQL safely

Layers, from cheap to strong:

1. **Bound parameters** for every filter in the Trial Explorer. A unit test sends `x'; DROP TABLE trials; --` through every filter and checks it only ever appears in the parameter list. Sort columns come from an allowlist. `LIKE` wildcards in user text are escaped.
2. **A guard** for the Playground: one statement, a first-keyword allowlist (`SELECT`, `WITH`, `DESCRIBE`, `SUMMARIZE`, `EXPLAIN`, `PIVOT`...), and a deny-list that ignores text inside comments and strings. This is a friendly early error, not the security boundary.
3. **The engine lock-down, which is the boundary.** `allowed_paths` (our four files and one export scratch file), `enable_external_access=false`, `autoinstall/autoload_known_extensions=false`, `memory_limit`, `lock_configuration=true`. The end-to-end test sends `SELECT * FROM read_parquet('https://example.com/a.parquet')`, which passes the guard, and DuckDB itself answers: *"file system operations are disabled by configuration"*.

## 9. Running a database in a web page

- **Cancel means restarting the worker.** There is no reliable way to stop a running query inside the Wasm worker, so Cancel and the 30 s timeout terminate and recreate it (about a second). We found two bugs in our first version through tests: a Cancel pressed while the query was still queued did nothing, and the restart briefly showed a full-page "Loading" that wiped the page state.
- **Stream and cap.** `conn.send()` returns record batches. We stop reading at 1,000 rows (and tell the user), so `SELECT * FROM trial_locations` (105,636 rows) never fills memory.
- **Arrow gotchas.** DuckDB integers arrive as `BigInt`, `DATE` as a number of milliseconds, `DECIMAL` as a typed array. One small `toCell` function normalises them.
- **Timing needs care.** Our first Playground showed about 33 ms for every query. Timed inside the engine, a filtered count took about 3 ms; the rest was the main thread busy re-rendering. We let React paint first. Now: **4 to 14 ms** per query end to end (table below).

| Query (in Chrome, medians of 7) | ms |
|---|---:|
| `count(*)` over trials | 5.7 |
| filtered count (status and phase) | 6.5 |
| `GROUP BY` one column | 6.3 |
| join + `GROUP BY` (conditions x trials) | 13.9 |
| `GROUP BY` on 105,636 locations | 9.3 |
| window functions (per-year running total) | 7.5 |
| `quantile_cont` by phase | 6.7 |
| all data-quality counts (`FILTER`) | 9.1 |

Cost of the engine: the WebAssembly file is 34.2 MB (7.8 MB gzipped), plus 3.05 MB for the Parquet extension. It is cached after the first visit, but the first visit is heavy.

## Where DuckDB shines, and where it does not

This is reasoning from what we built, not a benchmark against other databases. We did not run Postgres, SQLite, BigQuery or pandas on this data, and 13k rows would not separate them anyway.

**It shines when**

- **The data is a file, not a database.** We went from JSONL to answering SQL without a load step, a schema migration, or a server. Reading JSON, Parquet and CSV directly is built in.
- **Nested data is the input.** STRUCT, LIST, `UNNEST` and dot notation made 13,617 nested documents into joinable tables in four short SQL files. Row stores such as Postgres or MySQL can do this with JSON functions, but you load first and the syntax is heavier.
- **The work is analytical.** `FILTER`, window functions, `quantile_cont`, `PIVOT`, `SUMMARIZE` are first-class (DuckDB also has `QUALIFY`, which we did not need here). Columnar storage plus vectorised execution is what makes scans and aggregations cheap.
- **You want zero infrastructure.** DuckDB runs in-process in Python and, via WebAssembly, in the browser. A traditional server database cannot do the second at all. Moving compute to the user's device meant no hosting cost beyond static files.
- **Parquet is the exchange format.** One engine both writes the files (pipeline) and reads them (browser).

**It is the wrong tool when**

- **Many users write concurrently** or you need an OLTP server (use Postgres or MySQL). DuckDB supports concurrent writes from threads inside one process, and in the classic mode other processes can only read. DuckDB's Quack client-server protocol (first in 1.5.3, polished in 2.0) lets several processes write, but its FAQ calls it beta with an unstable protocol as of 2026-12-21, and we did not test it. SQLite is the closer embedded comparison for transactional work.
- **You need access control.** Anything you ship to a browser is readable by the user. This is fine for public data and wrong for private data.
- **Data outgrows one machine's memory** or a browser tab. Our whole dataset is 4 MB; we did not test where the browser limit is.
- **You need fresh data every second.** A static Parquet snapshot is a daily or weekly refresh at best.
- **First-load size matters more than query speed.** 34 MB of WebAssembly is a real cost.

## Gotchas we hit (so you do not have to)

1. DuckDB Python 2.0 removed `fetchone()` on relations (use `con.execute(...).fetchone()`).
2. DuckDB 2.0 deprecates the `x -> ...` lambda. Use `lambda x: ...`. The browser engine (v1.4.3) accepts the new form.
3. Parquet in DuckDB-Wasm is an extension that downloads itself (section 5).
4. `enable_external_access=false` needs `allowed_paths` first (section 5).
5. HTTP range reads in DuckDB-Wasm 1.32 only happen if you set `filesystem: { forceFullHTTPReads: false }` in `db.open(...)`. With defaults it downloads whole files (section 5).
6. The npm `latest` tag of `@duckdb/duckdb-wasm` is a dev build; the newest stable was 1.32.0. Match `apache-arrow` to the version DuckDB-Wasm depends on (17.x) to avoid two copies of Arrow.
7. A `DECIMAL` result such as `round(x, 1)` needs explicit conversion from Arrow.
8. Node's blocking DuckDB-Wasm bindings hung on Parquet reads in our tests. We tested in real Chrome instead.
9. Row group size has a floor: requesting 512 still gave 2048-row groups.

## Not verified

- Behaviour with files much larger than 4 MB, or any remote hosting.
- Range reads over a real network or CDN, with compression in front, or on files much larger than 2 MB (only tested on localhost; the shipped app does not use range reads).
- Browsers other than Chrome 159 and the single-thread `eh` WebAssembly build; we ship only that build.
- Comparisons with other engines.

*This document describes a technical experiment on public registry data. It is not medical, clinical or regulatory advice.*
