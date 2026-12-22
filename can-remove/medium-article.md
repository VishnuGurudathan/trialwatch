# Exploring DuckDB-Wasm: Building a Clinical Trial Analytics Explorer Without a Database Server

*Using public clinical trial data to explore JSON, Parquet, analytical SQL and browser-based computing.*

![TrialWatch overview](screenshots/overview.png)

```
BUILD TIME (once)                              RUN TIME (every visitor)
ClinicalTrials.gov API                         Browser downloads 4 Parquet files
   |  [TrialMap] fetch                            |  SHA-256 check
   v                                              v
raw JSON 60.5 MB                               [DuckDB-Wasm] in a web worker
   |  [DuckDB, Python] flatten + write            |  SQL
   v                                              v
4 Parquet files 4.1 MB --> static hosting      charts, tables, quality checks, exports
```

I wanted to learn what DuckDB can really do, so I gave myself a problem that fits it: take a pile of nested public registry data, turn it into something small, and let anyone ask SQL questions about it from a web page, with no database server anywhere. The result is TrialWatch. This post is about what I learned, including the parts that did not work.

Everything below comes from the project's own code and measurements. For reproducibility: the registry's data timestamp was 2026-12-18, I fetched the records on 2026-12-21 (API version 2.0.5, TrialMap 0.3.1), and generated the Parquet files minutes later. The numbers are from one laptop and one 13,617-trial sample, so read them as a field report, not a benchmark.

## 1. The idea

ClinicalTrials.gov publishes records for studies run around the world. Each record is a large nested JSON document. That is a good test for an analytics engine: deep structure, arrays inside arrays, dates that are sometimes a day and sometimes only a month, and questions that are all aggregates ("how long do Phase 3 trials plan to run?").

I was also inspired by the AccessMRF site and the DuckDB post about how it runs healthcare price data in the browser. The idea that stuck with me: if the data is public and small enough, you can ship it to the user and skip the server.

## 2. Getting the data, and a nod to TrialMap

For the download I used [TrialMap](https://pypi.org/project/trialmap/), an open-source Python client for the ClinicalTrials.gov API v2 ([GitHub](https://github.com/robertkalapurackal/trialmap)). It handles pagination, retries, rate limiting and timeouts, and can hand back the raw registry JSON. My fetch script is a loop over `CTGovClient.iter_studies(raw=True, ...)` with a quota per status.

The result was 13,617 unique trials, 60.5 MB of JSONL, fetched in 42 seconds. It is a stratified sample, not a random one: a quota per status, first records in API order. I say so in the README, because it limits what the totals mean.

## 3. Reading nested JSON with DuckDB

DuckDB can read the JSONL directly. With `read_json_auto` it inferred a schema of nested `STRUCT` and `LIST` types, and I could write `protocolSection.statusModule.overallStatus` straight away. No loader, no schema file.

For exploring, inference is wonderful. For production, I learned not to trust it. My first test used three small hand-made records, and the pipeline failed with an error about a missing `officialTitle` key, because the field happened not to appear in the sample DuckDB looked at. The real data would have worked, and I would never have noticed the fragility. So the pipeline now declares its schema:

```sql
SELECT * FROM read_json(
  'data/raw/trials.jsonl',
  format = 'newline_delimited',
  maximum_object_size = 16777216,
  columns = { protocolSection: 'STRUCT(...)', hasResults: 'BOOLEAN' }
);
```

Bonus: the declared schema is also a privacy tool. The raw records contain contact names, emails and phone numbers. They are not in my schema, so they never reach the analytical files.

## 4. Flattening with UNNEST

Questions like "top conditions" need one row per condition. `UNNEST` does that, and `generate_subscripts` keeps the original order:

```sql
SELECT nct_id, condition, ordinal FROM (
  SELECT protocolSection.identificationModule.nctId AS nct_id,
         unnest(protocolSection.conditionsModule.conditions) AS condition,
         generate_subscripts(protocolSection.conditionsModule.conditions, 1) AS ordinal
  FROM raw_studies);
```

Four short SQL files turned the documents into four tables: 13,617 trials, 26,658 conditions, 22,913 interventions and 105,636 locations. I kept collaborators as a list column inside `trials`, because Parquet stores lists natively and `unnest` expands them whenever needed.

One real modelling problem was dates. Of 13,617 start dates, 7,052 are full days, 6,355 are month-only and 210 are missing. Turning `2021-04` into `2021-04-01` invents a day. I stored the date, its precision and whether it is ACTUAL or ESTIMATED, and made every comparison precision-aware. A month-only date counts as "passed" only once that month has ended.

## 5. Writing Parquet, and what layout actually did

The Parquet files come from one `COPY` per table. I wanted to know whether the choices matter, so I measured six layouts of the `trials` table:

| Layout | Size | Row groups skippable by a status+phase filter |
|---|---:|---:|
| sorted, ZSTD, 2048-row groups (shipped) | 1,827,070 B | 5 of 7 |
| unsorted, ZSTD | 1,951,058 B | 0 |
| sorted, Snappy | 2,756,678 B | 5 |
| sorted, uncompressed | 5,117,221 B | 5 |
| sorted, ZSTD, one big row group | 1,587,676 B | 0 of 1 |

All four files together are 4,105,669 bytes, against 60.5 MB of JSON: 14.7 times smaller. Two honest notes. First, on desktop DuckDB every layout answered the filter in about 1 to 1.6 ms, so at this size layout changes how many bytes you would read, not how fast the CPU works. Second, I asked for 512-row groups and still got 7 groups, so there is a floor.

## 6. DuckDB in the browser

DuckDB-Wasm runs the engine in a Web Worker. The page downloads the four files once, checks each against a SHA-256 in a manifest, registers them as in-memory files and creates views over `read_parquet`. On my machine (Apple M5 Pro, Chrome 159, localhost) cold start to ready had a median of 1.37 seconds across five runs.

Then SQL runs on the user's device. Measured medians in the browser: a `count(*)` in 5.7 ms, a join plus `GROUP BY` in 13.9 ms, a `GROUP BY` over 105,636 location rows in 9.3 ms, window functions in 7.5 ms, `quantile_cont` in 6.7 ms, and all the data-quality counts together in 9.1 ms. Those include the round trip to the worker.

My first Playground showed about 33 ms for every query, including trivial ones. The engine was not slow. The main thread was busy re-rendering the page, and my timer included that. Letting React paint first brought the numbers down to the figures above. If you benchmark DuckDB-Wasm, measure at the right place.

![SQL Playground](screenshots/sql-playground.png)

### Three things that did not go as expected

**Parquet is an extension, and it downloaded itself.** In the DuckDB-Wasm 1.32.0 package (DuckDB engine v1.4.3) the first `read_parquet` fetched a 3 MB extension from extensions.duckdb.org. It worked silently in development. When I turned on a strict Content-Security-Policy (`connect-src 'self'`), the app stopped starting, and that is how I found out. I now host the extension myself, pin its SHA-256, and point DuckDB at it with `SET custom_extension_repository`. The page makes no requests to other origins. If you deploy DuckDB-Wasm for privacy-sensitive users, check this.

**Locking the engine down broke my own data.** `SET enable_external_access=false` also blocked reading my registered files. The fix is to set `allowed_paths` to the exact file names first, then disable external access, then `lock_configuration=true`.

**Range reads work, but not by default.** This is the feature that makes the "query a big file over HTTP" story attractive. My first tests, in DuckDB-Wasm 1.32 against servers that return correct `206 Partial Content` responses, always downloaded the whole file, so I wrote it off. Later I read the engine's code and found the cause: the range path only runs when `forceFullHTTPReads` is false, and by default the engine behaved as if it were true. After `db.open({ filesystem: { forceFullHTTPReads: false } })`, a filtered count over my 1.8 MB `trials` file made six small range requests of 8 KB to 25 KB, about 99 KB in total (roughly 5% of the file), and returned the correct answer. That was on localhost only, so I make no claim about real networks or very large files. My app still downloads whole files, because it checks a SHA-256 over each file and a range read never sees the whole file.

The WebAssembly file is also big. I ship the single-threaded `eh` build of DuckDB-Wasm 1.32.0 (DuckDB engine v1.4.3): the `.wasm` file is 34.2 MB uncompressed and 7.8 MB gzipped (the gzip figure is what my build reports; the real transfer depends on your server's compression). It is cached after the first visit, but the first visit is heavy. That is the real price of "no server".

## 7. Analytics in SQL

The Overview and Insights pages are queries, nothing else, and each has a Show SQL button. Techniques used: `GROUP BY` with percentages from `SUM(count(*)) OVER ()`, `LAG` for year-over-year change, `quantile_cont` for percentiles, `PIVOT`, `FILTER` for conditional counts, and an anti-join with `NOT EXISTS`.

Some things the sample showed. Completed studies are 4,480 of 13,617 (32.9%), with 2,151 recruiting and 1,820 marked UNKNOWN. Median planned duration was 45 months for Phase 1/Phase 2, 40 for Phase 2, 36.5 for Phase 3 and 28 for Phase 4. Among completed studies, the share with no posted results was 65.8% for industry sponsors and 84.7% for the "other" class. Not every study is required to post results, and the sample is not random, so this is a pattern worth a look, not a conclusion about anyone.

![Insights](screenshots/insights.png)

## 8. Data quality as SQL

I wrote 18 rules, each one a SQL boolean over the `trials` table, and each labelled as either a **Registry** field (like `lastKnownStatus`) or a **TrialWatch rule** (mine). Because the rules are data, one list produces:

1. every count in a single scan, with `count(*) FILTER (WHERE rule)` per rule, and
2. the reasons for each flagged row, with `list_filter` over an array of `CASE` expressions.

The headline: 11,141 of 13,617 records match at least one rule. That sounds alarming and is not. Most of them come from one rule, "not re-verified in 12 months" (10,090). It says more about how often sponsors update records than about quality. I label every flag count as a prompt to look, not an error count. The more interesting rules were smaller (these are flags for a human to look at, not necessarily errors): 531 studies in my sample with an active status whose estimated completion date has passed, and 649 marked not yet recruiting whose start date is already past.

I also expected date contradictions and mostly did not find them: completion before start matched 0 records. The registry validates dates well. Reporting that honestly is part of the exercise.

![Data Quality](screenshots/data-quality.png)

## 9. Letting people run SQL safely

The Playground runs whatever you type, so I layered the defences. Filters in the Explorer use bound parameters. A guard rejects anything but a single read-only statement. But the guard is a courtesy, because string checks can be fooled. The real boundary is the engine lock-down: `allowed_paths`, no external access, no extension install, locked configuration. I tested it by sending `read_parquet('https://example.com/a.parquet')`, which passes the guard. DuckDB itself refuses with "file system operations are disabled by configuration".

Around that, the page makes no requests to other origins (a strict Content-Security-Policy, which holds only if the policy and every runtime dependency enforce it; I checked a production build in Chrome and saw no violations and no requests leaving localhost; the engine and the Parquet extension are self-hosted, and the extension is checksum-pinned), every Parquet file is checked against a SHA-256 before use, personal contact fields never enter the output files, Python dependencies are hash-pinned, and the container runs non-root with a read-only filesystem. Limits: everything shipped to a browser is readable, so this suits public data only; the checksum does not defend against a compromised host; and I have not had a third-party review or run my CI security scans. This is a description of my own design and tests, not an audit or certification.

Cancelling a query also needs care. There is no clean way to interrupt a query in the Wasm worker, so Cancel and the 30-second timeout restart the worker, which takes about a second.

## 10. Where DuckDB shines (and where it does not)

This is my reasoning from building this project, not a comparison I ran. I did not benchmark Postgres, SQLite, pandas or a cloud warehouse, and 13,000 rows would not tell them apart.

DuckDB fit well because:

- the data was a file, and I could query it without a load step or a server;
- the input was nested JSON, and `STRUCT`, `LIST` and `UNNEST` handled it directly;
- every question was analytical, and window functions, percentiles, `PIVOT`, `FILTER` and `SUMMARIZE` are built in;
- the same engine ran in my Python pipeline and in the browser, which no server database can do.

It would be the wrong choice for many concurrent writers, for private data (everything you ship to a browser is readable), for data larger than a browser tab, or for second-by-second freshness.

### A precise note on concurrency

DuckDB does support concurrent writes, but not in the way PostgreSQL does, and this has changed recently. Inside one process, multiple threads can read and write, and changes that do not conflict proceed together. In the classic in-process mode that one process is the only writer, and other processes can only read. To let several processes write to the same database, DuckDB now offers [Quack](https://duckdb.org/quack/), a client-server protocol that first shipped in DuckDB 1.5.3, with a more polished version in DuckDB 2.0. DuckDB's own [FAQ](https://duckdb.org/quack/faq) says Quack is still beta and the protocol is not yet stable, so check its status before relying on it (I read the pages on 2026-12-21 and did not test Quack). Many independent users making frequent changes is still PostgreSQL territory, and a common setup is PostgreSQL for the transactional data with DuckDB doing the analytics on top. See DuckDB's [concurrency documentation](https://duckdb.org/docs/2.0/connect/concurrency).

### DuckDB is more than a browser database

TrialWatch runs DuckDB in a browser, but DuckDB is a full embedded analytical database. It runs in Python and other languages, inside backend services and data pipelines. It has a full-featured SQL engine with extensive analytical capabilities (joins, CTEs, window functions, `PIVOT`, transactions), persistent storage in its own database file, a vectorised execution engine and optimiser, connections to PostgreSQL, MySQL and SQLite, support for object storage and formats such as Parquet, Iceberg, Delta Lake and DuckLake, and extensions for areas like geospatial work. Typical uses are data pipelines, reporting and dashboards, an analytical engine embedded in a service, feature preparation for machine learning, data lake queries, and local analytics at the edge. This project covers only a slice: JSON reading, Parquet writing, the SQL engine and DuckDB-Wasm. For the rest, see the [DuckDB website](https://duckdb.org/), the [source code on GitHub](https://github.com/duckdb/duckdb), the [documentation](https://duckdb.org/docs/2.0/), [Why DuckDB](https://duckdb.org/why_duckdb), the [SQL introduction](https://duckdb.org/docs/2.0/sql/introduction), the [extensions overview](https://duckdb.org/docs/2.0/core_extensions/overview), the [concurrency guide](https://duckdb.org/docs/2.0/connect/concurrency) and the [Quack client-server protocol](https://duckdb.org/quack/).

## 11. What I would do next

Try range reads over a real network and a CDN, and see how far the approach scales. Add a second snapshot to compare registry changes over time. Try the same pipeline on a larger sample to see where the browser gives out. And look at DuckLake, which I did not implement because 4 MB does not need it.

## Try it, and read the code

The code is on GitHub: [https://github.com/YOUR-USERNAME/trialwatch](https://github.com/YOUR-USERNAME/trialwatch). The project has a README, a "what we learned about DuckDB" file organised by technique, methodology notes for every rule, and tests (17 unit, 2 pipeline, 10 end-to-end in real Chrome that compare the UI's numbers with independently computed values). Thanks again to TrialMap for making the data step easy, and to the AccessMRF team and the DuckDB post for the idea.

*TrialWatch is a learning project on a partial snapshot of public data. It is not medical, clinical or regulatory advice. Verify anything that matters on ClinicalTrials.gov.*



         Use case         |                    How DuckDB helps                     
 -------------------------|--------------------------------------------------------- 
  Data engineering        | Transform JSON, CSV and Parquet using SQL               
  Analytics and reporting | Power dashboards and analytical queries                 
  Enterprise applications | Embed analytics inside backend services                 
  Microservices           | Perform local analytical processing                     
  Machine learning        | Prepare datasets and aggregate features                 
  RAG and AI systems      | Filter document metadata and analyse retrieval datasets 
  Data lakes              | Query supported files in object storage                 
  Edge and browser apps   | Run analytics locally without a database server         

