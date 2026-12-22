# I Ran a Database Inside a Web Page: What DuckDB Taught Me

*A hands-on look at DuckDB using 13,617 clinical trials, JSON, Parquet and zero servers.*

![TrialWatch overview](screenshots/overview.png)

I wanted to understand what DuckDB is actually good at, not just read about it. So I picked a messy, realistic problem: public clinical trial records, which arrive as deeply nested JSON. Could I build an analytics app on them with no database server at all?

Yes. The app is called TrialWatch. It downloads 4 MB of data into your browser and answers SQL questions on your own machine. This post covers what DuckDB is, where I used it, what it was good at, and what surprised me. The code is on GitHub: [https://github.com/YOUR-USERNAME/trialwatch](https://github.com/YOUR-USERNAME/trialwatch). All numbers come from my own runs on one laptop (Apple M5 Pro, Chrome) on a sample of the data, so treat them as a field report, not a benchmark.

## What DuckDB is, in plain words

DuckDB is a database that runs inside your program instead of next to it. You do not deploy a separate database server, though you still need the DuckDB library or runtime: you import it in Python, or load it as WebAssembly in a browser, and start writing SQL. It is built for analytics: questions like "how many trials per year" or "what is the median duration by phase", where you scan many rows and summarise them. It can also query files directly: point it at JSON, CSV or Parquet and ask questions, with no import step.

## The big picture

```
 BUILD TIME (once, on my machine)
 ---------------------------------------------------------------
  ClinicalTrials.gov API
        |
        |  [TrialMap]  Python client: pagination, retries, raw JSON
        v
  raw JSON, 60.5 MB
        |
        |  [DuckDB in Python]  read JSON, flatten, write Parquet
        v
  4 Parquet files, 4.1 MB  ---->  static web hosting (plain files)

 RUN TIME (on every visitor's machine)
 ---------------------------------------------------------------
  Browser downloads the files, checks their checksums
        |
        v
  [DuckDB-Wasm]  SQL engine in a background worker
        |
        v
  Charts, tables, data-quality checks, SQL editor, CSV/Parquet export
```

Two tools in the pipeline, one DuckDB engine running in the browser, and no server running any SQL.

## Step 1: Fetching (and a thank you to TrialMap)

For the download I used [TrialMap](https://pypi.org/project/trialmap/), an open-source Python library for the ClinicalTrials.gov API ([GitHub](https://github.com/robertkalapurackal/trialmap)). It handles the boring, error-prone parts: pagination, retries, rate limiting and timeouts, and it can return the raw JSON untouched. My script is a loop over its `iter_studies` call with a quota per trial status. It runs only at build time, so the finished app never contacts the registry. For reproducibility, three dates matter: the registry's data timestamp was 2026-12-18 (10:00:05), I fetched the records on 2026-12-21 (a 42-second run, API version 2.0.5, TrialMap 0.3.1), and the Parquet files were generated a few minutes later.

One honest note: this is a stratified sample (a quota per status, first records in API order), not a random one. My totals describe my sample, not the whole registry.

## Step 2: DuckDB turns nested JSON into Parquet

A trial record looks like `protocolSection.statusModule.overallStatus`, with arrays of conditions and sites inside. DuckDB reads it as nested types and lets you use dot notation:

```sql
SELECT protocolSection.statusModule.overallStatus AS status,
       count(*) AS trials
FROM read_json('trials.jsonl', format = 'newline_delimited')
GROUP BY 1 ORDER BY 2 DESC;
```

No loader, no schema file. To turn an array into rows, one function does it: `SELECT nct_id, unnest(conditions) AS condition FROM ...`. That gave me four tables: 13,617 trials, 26,658 conditions, 22,913 interventions and 105,636 locations.

**A lesson.** DuckDB can guess the schema from the data, which is great for exploring. But my test on three small records failed because one field did not appear in the guess. For the real pipeline I declare the schema. That also gave me a privacy win: contact names, emails and phones are in the raw data, but not in my declared schema, so they never reach the output.

**Parquet.** One `COPY` command wrote each table, compressed with ZSTD and sorted by status and phase. 60.5 MB of JSON became 4.1 MB of Parquet, about 14.7 times smaller. I compared six file layouts. With sorted data, a status filter could skip 5 of 7 chunks of the file using only built-in statistics. Unsorted data skipped none. At this tiny size query time was about the same either way (1 to 1.6 ms), so layout mostly changes how many bytes you read, which matters more as data grows.

## Step 3: The database inside the browser

DuckDB-Wasm is DuckDB compiled to WebAssembly. The page downloads the four files, checks their checksums, and runs SQL in a background worker. On my laptop the app was ready in about 1.4 seconds, and typical queries took single-digit milliseconds (a join with a group-by took about 14 ms). Every chart is a SQL query, and each has a "Show SQL" button.

The analytics use features DuckDB makes easy:

- **Window functions** for running totals and year-over-year change.
- **`quantile_cont`** for medians and percentiles (median planned duration: 45 months for Phase 1/2, 28 months for Phase 4).
- **`FILTER`** for many conditional counts in one scan.
- **`PIVOT`** to turn rows into columns in one statement.
- **Anti-joins** to find trials with no listed condition or site.

I also wrote 18 data-quality rules, each one a SQL condition. For example, 531 trials in my sample are flagged as still active although their estimated completion month has passed. That is a flag for a human to look at, not necessarily an error (the sponsor may simply not have updated the record). Because the rules are plain SQL, the same definitions produce the counts, the per-row reasons and the downloads. A flag means "worth a look", not "wrong".

## DuckDB is more than a browser database

TrialWatch uses DuckDB in the browser, but that is one corner of what it does. DuckDB is a full embedded analytical database. It is not just a Parquet reader and not just a web tool. It runs in Python and other languages, inside backend services and data pipelines. Among its capabilities:

- **A full-featured SQL engine with extensive analytical capabilities:** joins, CTEs, window functions, subqueries, aggregations, `PIVOT`, transactions and more.
- **Persistent storage:** tables, views and indexes in its own database file.
- **A vectorised execution engine and query optimiser** built for analytical workloads.
- **Data engineering without a separate ETL tool:** read, transform, join and export across formats.
- **Connections to other databases,** such as PostgreSQL, MySQL and SQLite.
- **Cloud and lakehouse support:** object storage and formats such as Parquet, Iceberg, Delta Lake and DuckLake.
- **Extensions** for geospatial work, more file formats and specialised functions.

Typical uses in normal applications: data pipelines over JSON, CSV and Parquet; reporting and dashboards; an analytical SQL engine embedded in a Python, Java or Go service; exploring data and preparing features for machine learning; filtering document metadata in AI and retrieval systems; querying data lakes in object storage without importing everything first; and local analytics in the browser or at the edge.

My project uses only a slice of this: JSON reading, Parquet writing, the SQL engine and DuckDB-Wasm. I did not use persistent database files, the database connectors or the lakehouse formats. To go further, these are the official resources: the [DuckDB website](https://duckdb.org/), the [source code on GitHub](https://github.com/duckdb/duckdb), the [documentation](https://duckdb.org/docs/2.0/), [Why DuckDB](https://duckdb.org/why_duckdb), the [SQL introduction](https://duckdb.org/docs/2.0/sql/introduction), the [extensions overview](https://duckdb.org/docs/2.0/core_extensions/overview), the [concurrency guide](https://duckdb.org/docs/2.0/connect/concurrency) and the [Quack client-server protocol](https://duckdb.org/quack/).

## Where DuckDB fits, compared with other tools

This table is my reasoning from general characteristics and from what I built. I did not benchmark these systems against each other, and 13,000 rows would not separate them anyway. Check the vendors' documentation for details.

| | DuckDB | SQLite | PostgreSQL | pandas / Polars | Cloud warehouse (BigQuery, Snowflake) |
|---|---|---|---|---|---|
| Runs inside your app, no server | Yes | Yes | No | Yes | No |
| Runs in a browser | Yes (WebAssembly) | Yes (official WebAssembly build) | Not normally (community ports exist) | Only via Python-in-browser projects | No |
| Built for analytics (columnar) | Yes | No, row-based, aimed at transactions | Mainly row-based, aimed at transactions | In-memory dataframes | Yes |
| Queries JSON / Parquet files directly | Yes, built in | JSON functions yes, Parquet needs an extension | Needs loading or extensions | Reads files, then holds them in memory | Loading or external tables |
| SQL | Full, with analytics extras | Good, fewer analytics features | Full | Mostly code, not SQL | Full |
| Concurrent writers | Yes within one process. Across processes only via the Quack client-server protocol (beta) | One writer at a time, readers can overlap | Yes, built for many clients | No | Yes |
| Size sweet spot | One machine | Small to medium | Server-sized | Fits in memory | Very large |
| Cost to run | None | None | You host it | None | Pay per use |

**On concurrency, precisely.** DuckDB does support concurrent writes, but its model differs from PostgreSQL's, and the picture has changed recently. Inside one process, multiple threads can read and write, and changes that do not conflict proceed together (appends never conflict; two threads editing the same row do, and the second one fails). In the classic in-process mode, that one process is the only writer: several other processes can only read. To let several processes write to the same DuckDB database, DuckDB now offers [Quack](https://duckdb.org/quack/), a client-server protocol that turns DuckDB into a client-server database. It first shipped in DuckDB 1.5.3, and DuckDB 2.0 ships a more polished version. Per DuckDB's own [FAQ](https://duckdb.org/quack/faq), Quack is still in a beta state and the protocol is not yet stable, so check its status before you rely on it. DuckDB's [concurrency documentation](https://duckdb.org/docs/2.0/connect/concurrency) also points to DuckLake with a PostgreSQL catalog as another route. I read these pages on 2026-12-21. I did not test Quack myself. TrialWatch never needs any of this, since it is read-only.

**Why DuckDB won here:** my data started as files, the input was nested JSON, every question was analytical, the same engine ran in my Python pipeline and in the browser, and hosting was just static files.

**When I would pick something else:** an application with many independent users making frequent changes (orders, accounts, bookings) belongs on PostgreSQL. A tiny embedded store for app settings or transactions suits SQLite. Private data should not be shipped to a browser. Data far larger than one machine suits a cloud warehouse.

**They work together.** A common and sensible setup is PostgreSQL for the transactional application data and DuckDB for analytical processing on top of it. They complement each other more than they compete.

## Security: what I did and what I did not do

TrialWatch serves public data only. That matters, because anything you ship to a browser can be read by the user. Given that, the risks that remained were hostile SQL, supply chain and web server setup. What I built:

- **User SQL.** The app has a SQL editor, so I assumed hostile input. Filters use bound parameters. A guard rejects anything except one read-only statement. But a text guard can be fooled, so it is only a courtesy. The real boundary is DuckDB's own configuration: allowed file list, external access off, extension install off, configuration locked. I tested it by sending a query against a web URL, which passes my guard. DuckDB itself refused it.
- **No outside requests.** A strict Content-Security-Policy means the page talks only to its own origin. That holds only if the policy and every runtime dependency actually enforce it, so I checked: a production build under the policy showed no policy violations and no requests leaving localhost in Chrome. I self-host the WebAssembly engine and the Parquet extension, with the extension pinned by checksum.
- **Data integrity.** The app checks every Parquet file against a SHA-256 in a manifest before using it. That checks integrity, not authenticity: it catches corruption and half-finished deploys. It does not protect against a compromised host, since the manifest comes from the same place and an attacker who can change one can change both.
- **Data minimisation.** Personal contact details in the raw data never reach the output files.
- **Supply chain and server.** Python dependencies are pinned with hashes, npm installs skip scripts, and the container runs as a non-root user with a read-only filesystem and all capabilities dropped.

What I have not done: a third-party review, or a run of my CI security scans. This section is a description of my own design and tests. It is not an audit or a certification.

## Things that surprised me

**Parquet support downloaded itself.** In the browser build, reading Parquet pulled an extension from the internet at runtime. It worked silently until I added a strict security policy and the app broke. Now I host that file myself. Worth checking if you deploy DuckDB-Wasm.

**Locking the engine down broke my own data.** Turning off external file access also blocked my registered files, until I whitelisted them first.

**Range reads work, but not by default.** DuckDB can fetch only the parts of a remote file a query needs. At first I concluded it did not work, because it downloaded the whole file every time. Reading the engine's code showed the cause: by default it acts as if full reads are forced. After I set `forceFullHTTPReads: false`, a filtered count on a 1.8 MB file made six small range requests, about 99 KB in total (roughly 5% of the file), and returned the right answer. That was on localhost only. My app still downloads whole files, because it verifies a checksum over each one, and a range read never sees the whole file.

**My timings were wrong at first.** Every query looked like it took about 33 ms. The database was fine. My page was busy redrawing, and my timer counted that. Measure in the right place.

**It is not light on first load.** I ship the single-threaded `eh` build of DuckDB-Wasm 1.32.0, which runs DuckDB engine v1.4.3 (my Python pipeline uses DuckDB 2.0.1). Its `.wasm` file is 34.2 MB uncompressed. Gzipped it is 7.8 MB, which is the figure my build reports; what a visitor actually downloads depends on your server's compression. The browser caches it afterwards, but that is the real price of "no server".

## Takeaways

1. DuckDB lets you treat files as a database. For analytics on JSON, CSV or Parquet, that removes a lot of plumbing.
2. Nested data is a first-class citizen. Dot notation and `UNNEST` replaced what would normally be a loading script.
3. Parquet plus DuckDB is a strong pair: small files, fast scans, and skipping data using built-in statistics.
4. DuckDB-Wasm makes "analytics without a server" real for public data, with trade-offs in first-load size and security setup.
5. DuckDB is a full analytical database well beyond the browser, and it complements transactional databases like PostgreSQL.
6. Write down what did not work, and then go back and check why. My "it does not work" turned out to be a missing setting.

## Try it

The code, a section-by-section "what I learned about DuckDB" file, the SQL for every chart, and the tests are in the project repository: [https://github.com/YOUR-USERNAME/trialwatch](https://github.com/YOUR-USERNAME/trialwatch). Thanks to the TrialMap project for making the data step simple, and to the AccessMRF site and the DuckDB blog post that inspired the idea.

*Data: ClinicalTrials.gov, courtesy of the U.S. National Library of Medicine. TrialWatch is not endorsed by or affiliated with NLM, NIH or HHS. It uses a partial, modified snapshot (registry data timestamp 2026-12-18) and is not current or complete. This is a learning project, not medical, clinical or regulatory advice. Check the data terms on ClinicalTrials.gov and get appropriate review before republishing the data.*
