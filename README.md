# TrialWatch

**Repository:** [https://github.com/YOUR-USERNAME/trialwatch](https://github.com/YOUR-USERNAME/trialwatch) (placeholder, replace `YOUR-USERNAME` once pushed)

A clinical-trial registry explorer that runs **entirely in your browser**. The analytics engine is [DuckDB-Wasm](https://duckdb.org/docs/api/wasm/overview.html). There is no analytical backend: the page downloads four small Parquet files (4.1 MB) from static hosting and answers every question with SQL on your own machine.

The data is a 13,617-trial sample of public records from ClinicalTrials.gov, fetched with TrialMap and turned into Parquet with DuckDB.

> **Powered by [TrialMap](https://pypi.org/project/trialmap/).** The data download uses the open-source TrialMap Python library (v0.3.1, [source on GitHub](https://github.com/robertkalapurackal/trialmap)) to talk to the ClinicalTrials.gov API. See [Data download](#data-download-powered-by-trialmap).

The main goal of this project is **learning what DuckDB can do**. TrialWatch shows one slice of it (DuckDB in a pipeline and in the browser). DuckDB is a full embedded analytical database that also runs in Python and backend services, stores data in its own files, connects to PostgreSQL, MySQL and SQLite, and reads lakehouse formats; see the [DuckDB docs](https://duckdb.org/docs/) and [Why DuckDB](https://duckdb.org/why_duckdb). Read [docs/DUCKDB_LEARNINGS.md](docs/DUCKDB_LEARNINGS.md) for the section-by-section write-up (problem, technique, DuckDB features, where it shines and where it does not). The blog draft is [docs/medium-article.md](docs/medium-article.md).

![Overview](docs/screenshots/overview.png)

## Why this project

Public registry data is the kind of data DuckDB is good at: large nested documents, analytical questions, no transactions. TrialWatch asks questions such as:

- How are trials spread across status, phase and sponsor class?
- How long do trials of each phase plan to run?
- Which records have not been re-verified in a year, or say "recruiting" while their completion date has passed?
- Which completed studies have no posted results?

Every number in the app has a **Show SQL** button, and the SQL Playground lets you write your own.

**Inspiration.** The "no server, SQL in the browser" idea comes from [AccessMRF](https://www.accessmrf.com/) and the DuckDB post [AccessMRF: browser healthcare prices](https://duckdb.org/2026/12/15/accessmrf-browser-healthcare-prices). TrialWatch is an independent learning project and has no affiliation with either. It does not implement their DuckLake approach (see [Limitations](#limitations)).

## Quick start

You need Node 22+ and Python 3.12+ (or just Docker or Podman for the container route).

```bash
git clone https://github.com/YOUR-USERNAME/trialwatch.git
cd trialwatch
make setup     # install Python and web dependencies, fetch the DuckDB Parquet extension (SHA-256 verified)
make dev       # http://localhost:5173
```

The prebuilt dataset is in `web/public/data/`, so `make dev` works without downloading anything from the registry.

Other targets: `make build`, `make test`, `make lint`, `make audit`, `make up` (hardened container on http://localhost:8080), `make down`, `make data` (rebuild the dataset), `make lock` (re-pin Python dependencies). Run `make help` for the list.

**Behind a corporate TLS-inspection proxy?** Certificate errors such as "self-signed certificate in chain" are expected. Do not turn verification off. The pipeline uses [truststore](https://pypi.org/project/truststore/) so Python trusts your operating system's certificates; for Node set `NODE_USE_SYSTEM_CA=1`; for container builds pass your CA file as the optional `corp_ca` build secret (see [.env.example](.env.example) and [deploy/pipeline.Dockerfile](deploy/pipeline.Dockerfile)).

## Data download (powered by TrialMap)

[TrialMap](https://pypi.org/project/trialmap/) is an open-source Python client for the ClinicalTrials.gov API v2. [scripts/fetch_trials.py](scripts/fetch_trials.py) uses version 0.3.1 and relies on it for the parts that are tedious to get right:

- `CTGovClient.iter_studies(...)` for **pagination** over `nextPageToken`, so the script just loops over studies;
- **retries with backoff, rate limiting and timeouts**, which matter when a fetch makes dozens of requests;
- `fields=` to ask only for the modules we need, `filter_overall_status=` and `filter_advanced=` to split the fetch into strata;
- `raw=True` to get the registry JSON untouched, which is exactly what DuckDB wants to read next;
- `version()` to record the API version in the manifest.

Thanks to the TrialMap project for making this step a few lines of code. If you work with ClinicalTrials.gov from Python, it is worth a look: [PyPI](https://pypi.org/project/trialmap/) | [GitHub](https://github.com/robertkalapurackal/trialmap).

**What was fetched.** A stratified sample: a quota per overall status, and for the large statuses a split into start-date eras. Within each stratum we take the first N records in the API's default order, so this is **not a random sample** and the totals are not registry-wide totals. The run on 2026-12-21 returned 13,617 unique trials (60,546,234 bytes of JSONL) in 42 seconds, API version 2.0.5, data timestamp 2026-12-18. `data/raw/*.manifest.json` records every stratum, count and checksum. The pre-2010 RECRUITING and ACTIVE strata fell short of their quotas, which is expected because very few old trials are still recruiting.

### Data source and terms (read before redistributing)

Source: ClinicalTrials.gov, courtesy of the U.S. National Library of Medicine. TrialWatch is not endorsed by or affiliated with NLM, NIH or HHS.

The ClinicalTrials.gov terms page ([clinicaltrials.gov/about-site/terms-conditions](https://clinicaltrials.gov/about-site/terms-conditions)) is rendered by JavaScript, and we could not read its text with our tooling. A search summary of it says that publications or distributions of the data should attribute ClinicalTrials.gov, keep the data current, show the date it was processed and state any modifications, that some records may carry third-party copyright, and that users may not claim proprietary rights in the database or present it as anything other than a U.S. Government database. We have not verified that wording against the live page. NLM's separate terms for its downloadable data (which we read) ask for the phrase "Courtesy of the U.S. National Library of Medicine", no implied endorsement, and, for anyone who redistributes the data, either keeping it current or saying clearly that it may not be the most current. We do not know whether those NLM terms apply to API access.

What this repository does: the Parquet files in `web/public/data/` are a modified, partial snapshot (processed 2026-12-21, registry data timestamp 2026-12-18, a stratified sample of 13,617 trials, contact details removed, dates and phases reshaped). It is not current and not complete.

**Before you publish the Parquet files, the article or a hosted copy, read the live terms in a browser and get legal or compliance review. This section is a working note, not legal advice.**

## From JSON to Parquet with DuckDB

[scripts/transform_data.py](scripts/transform_data.py) reads the JSONL with a **declared schema** (not inference) and runs the SQL files in [sql/](sql/):

```sql
-- sql/01_trials.sql (excerpt)
SELECT
  protocolSection.identificationModule.nctId                        AS nct_id,
  protocolSection.statusModule.overallStatus                        AS overall_status,
  parse_partial_date(protocolSection.statusModule.startDateStruct.date) AS start_date,
  date_precision(protocolSection.statusModule.startDateStruct.date)     AS start_date_precision,
  phase_label(protocolSection.designModule.phases)                  AS phase,
  ...
FROM raw_studies;

-- sql/02_conditions.sql (excerpt): one row per condition
SELECT nct_id, condition, ordinal FROM (
  SELECT protocolSection.identificationModule.nctId AS nct_id,
         unnest(protocolSection.conditionsModule.conditions) AS condition,
         generate_subscripts(protocolSection.conditionsModule.conditions, 1) AS ordinal
  FROM raw_studies);
```

| File | Rows | Size |
|---|---:|---:|
| trials.parquet | 13,617 | 1,827,070 B |
| trial_conditions.parquet | 26,658 | 232,163 B |
| trial_interventions.parquet | 22,913 | 379,982 B |
| trial_locations.parquet | 105,636 | 1,666,454 B |
| **Total** | | **4,105,669 B (4.11 MB)** vs 60.5 MB JSONL, 14.7x smaller |

Files are ZSTD compressed, `trials` is sorted by `overall_status, phase` and written in 2,048-row groups. Contact names, emails and phone numbers are in the raw JSON but are deliberately left out of the schema, so they never reach the analytical files. [docs/methodology.md](docs/methodology.md) covers partial dates and every rule.

## Architecture

```mermaid
flowchart LR
  subgraph Build["Build time (Python)"]
    API["ClinicalTrials.gov API v2"] --> TM["TrialMap 0.3.1<br/>pagination, retries, raw JSON"]
    TM --> RAW["raw JSONL + manifest"]
    RAW -->|DuckDB read_json + SQL| PQ["4 Parquet files + manifest.json"]
  end
  style TM fill:#fde68a,stroke:#b45309,stroke-width:3px
  PQ -->|static files| HOST["nginx (static only)"]
  subgraph Browser["Browser"]
    HOST -->|download once, SHA-256 checked| WASM["DuckDB-Wasm in a Web Worker"]
    UI["React UI"] -->|ports| ENG["QueryEngine adapter"]
    ENG --> WASM
  end
```

The web app follows a small hexagonal layout, checked automatically by dependency-cruiser (`npm run lint:arch`):

```mermaid
flowchart TB
  UI["ui (React pages, components)"] --> APP["application (ports, SQL builders)"]
  APP --> DOM["domain (types, rules, guard, CSV)"]
  AD["adapters (DuckDB-Wasm, static catalog)"] --> APP
  UI -. "only engine-context.tsx wires adapters" .-> AD
```

More in [docs/architecture.md](docs/architecture.md).

## Pages

| Page | What it does |
|---|---|
| **Overview** | Counts, status mix, trials per year, phase and sponsor charts, all from SQL |
| **Trial Explorer** | Filter by status, phase, type, country, sponsor class, text. Filters live in the URL. Detail drawer per trial. CSV and Parquet export |
| **Insights** | Planned duration and enrollment by phase (percentiles), sponsor concentration, results posting, status by phase heatmap, sites per trial |
| **Data Quality** | 18 rules grouped in five categories, each marked Registry or TrialWatch rule, with the exact SQL, matching records and export |
| **SQL Playground** | CodeMirror editor, 17 example queries tagged by DuckDB capability, schema browser, run, cancel, row cap, CSV and Parquet export, shareable URL |
| **Data** | Dataset manifest, file sizes, checksums, columns and what was left out on purpose |

| Explorer | Data quality |
|---|---|
| ![Explorer](docs/screenshots/explorer.png) | ![Data quality](docs/screenshots/data-quality.png) |
| **Insights** | **SQL Playground** |
| ![Insights](docs/screenshots/insights.png) | ![SQL Playground](docs/screenshots/sql-playground.png) |

## DuckDB capabilities used

| Capability | Where |
|---|---|
| `read_json` with declared schema, STRUCT and LIST types | pipeline |
| `UNNEST`, `generate_subscripts`, SQL macros | pipeline |
| `COPY ... TO` Parquet, ZSTD, row groups, `parquet_metadata()` | pipeline, Playground |
| DuckDB-Wasm in a Web Worker, `registerFileBuffer`, Parquet extension | browser engine |
| Window functions (`SUM OVER`, `LAG`) | Overview, Insights |
| `quantile_cont`, `PIVOT`, `FILTER`, `HAVING` | Insights, Data Quality |
| `list_filter` with `lambda`, list columns | Data Quality, Explorer |
| Anti-join with `NOT EXISTS`, CTEs, scalar subqueries | Data Quality |
| Prepared statements | Explorer filters |
| `SUMMARIZE`, `DESCRIBE`, `EXPLAIN ANALYZE` | Playground examples |
| `allowed_paths`, `enable_external_access`, `lock_configuration` | engine lock-down |
| `COPY` to Parquet inside Wasm, Arrow streaming | exports, row cap |

The full explanation of each is in [docs/DUCKDB_LEARNINGS.md](docs/DUCKDB_LEARNINGS.md).

## Measured results

Measured with [experiments/measure_browser.mjs](experiments/measure_browser.mjs) on an Apple M5 Pro (24 GB), macOS, Chrome 159 headless, from localhost with no compression. These are one machine's numbers for a small dataset, not a benchmark.

| Measurement | Result |
|---|---|
| Cold start to ready (median of 5) | 1,370 ms |
| Parquet downloaded | 4,105,669 B |
| `count(*)` / filtered count | 5.7 ms / 6.5 ms |
| `GROUP BY` on trials / on 105,636 locations | 6.3 ms / 9.3 ms |
| join + `GROUP BY` | 13.9 ms |
| window functions / `quantile_cont` | 7.5 ms / 6.7 ms |
| all data-quality counts in one query | 9.1 ms |
| WebAssembly file | 34.2 MB (7.8 MB gzip) |
| Parquet extension | 3.05 MB |

Times include the round trip to the worker and Arrow conversion. Raw data in [docs/browser-measurements.json](docs/browser-measurements.json); layout experiment in [docs/layout-measurements.json](docs/layout-measurements.json).

## Example results

Run on this sample (13,617 trials, snapshot 2026-12-18). Every one is an example query in the Playground; full outputs in [docs/example-results.json](docs/example-results.json).

- Completed 4,480 (32.9%), Recruiting 2,151, Unknown 1,820, Terminated 1,540.
- Interventional 9,491, Observational 3,944, Expanded access 182.
- Most common conditions: Breast Cancer 283, Healthy 221, Obesity 182, Prostate Cancer 178.
- Median planned duration: Phase 1/Phase 2 45 months, Phase 2 40, Phase 3 36.5, Phase 4 28.
- 10,090 records were last verified more than 12 months before the snapshot.
- Completed studies without posted results, by sponsor class: Other government 95.1%, Other 84.7%, NIH 82.0%, Industry 65.8%. Not every study is required to post results, so read this as a pattern, not a compliance finding.

## Project structure

```
trialwatch/
  scripts/            fetch_trials.py (TrialMap), transform_data.py (DuckDB)
  sql/                macros and table-building SQL
  experiments/        layout and browser measurements, schema exploration
  tests/              pipeline tests (pytest)
  web/
    src/domain/       pure TypeScript: types, DQ rules, SQL guard, CSV, examples
    src/application/  ports and SQL builders
    src/adapters/     DuckDB-Wasm engine, static catalog
    src/ui/           React pages and components
    tests/            unit (vitest) and end-to-end (Playwright, real Chrome)
    public/data/      Parquet files and manifest.json
  deploy/             nginx config, Dockerfiles, security headers
  docs/               learnings, methodology, security, architecture, article
```

## Security summary

The app is static files plus a browser engine, so the main risks are the user's SQL, supply chain and the web server. In short: a strict Content-Security-Policy with no third-party origins, a DuckDB engine locked down with `allowed_paths`, `enable_external_access=false` and `lock_configuration=true` (the SQL guard is a courtesy, not the boundary), bound parameters for all filters, SHA-256 checks on the data and the extension, hash-pinned Python dependencies, `npm ci --ignore-scripts`, and a container that runs as a non-root user with a read-only filesystem and all capabilities dropped. Details and test evidence: [docs/security.md](docs/security.md). That document is a draft engineering summary, not an attestation or an audit of record.

## Testing

```bash
make test                   # vitest (17), pytest (2), dependency-cruiser layer rules
cd web && npx playwright test   # 10 end-to-end tests in real Chrome; UI numbers are compared with independent desktop-DuckDB values
```

The end-to-end suite also ran against the production build with the strict CSP (zero violations, zero requests leaving localhost) and against the running hardened container.

Not yet exercised: the GitHub Actions workflow (never run), hadolint, trivy and gitleaks (not installed locally), and Docker itself (containers were tested with Podman).

## Limitations

- **Sample, not census.** Stratified by status and era, first records in API order. Do not quote totals as registry totals.
- **Snapshot.** Data is as of 2026-12-18. Refresh with `make data`, then commit the new Parquet files and manifest.
- **Everything ships to the browser.** Fine for public data, wrong for anything private.
- **Full download by design.** DuckDB-Wasm can read only the byte ranges a query needs (we measured about 99 KB for a filtered count on a 1.8 MB file, with `filesystem: { forceFullHTTPReads: false }`, on localhost). The app does not use it, because it verifies a SHA-256 over each whole file first. At 4 MB the download is cheap. It scales to tens of MB, not to gigabytes; see the learnings doc for the trade-off.
- **Heavy first visit.** 34 MB of WebAssembly (cached afterwards).
- **Chrome only tested.** Only the `eh` WebAssembly build is shipped.
- **Data-quality flags are prompts to look**, not error counts. Many reflect normal registry behaviour.

## Refreshing the data

```bash
make data          # fetch (network) then transform (offline); updates web/public/data and manifest.json
make test
```

With containers: `docker compose --profile data run --rm fetch` then `docker compose --profile data run --rm transform`. The transform service runs with no network at all.

## Credits

- [TrialMap](https://pypi.org/project/trialmap/) for ClinicalTrials.gov access.
- [DuckDB](https://duckdb.org/) and DuckDB-Wasm.
- [ClinicalTrials.gov](https://clinicaltrials.gov/) (U.S. National Library of Medicine) for the public data.
- [AccessMRF](https://www.accessmrf.com/) and the DuckDB blog post for the idea.
- Apache ECharts, React, Vite, Tailwind CSS, CodeMirror.

## Disclaimer

TrialWatch is an analysis and learning tool built on a partial snapshot of public registry data. It is not medical, clinical, legal or regulatory advice and must not be used to choose treatment, enrol in a trial, or judge a sponsor's compliance. Verify anything that matters on ClinicalTrials.gov. Nothing in this repository is a security or compliance attestation.
