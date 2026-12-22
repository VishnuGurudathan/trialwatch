# Methodology

How the numbers in TrialWatch are produced, what they can and cannot tell you, and every data-quality rule. The source of truth for the rules is [web/src/domain/dataQuality.ts](../web/src/domain/dataQuality.ts); the SQL for each chart is in [web/src/application/queries.ts](../web/src/application/queries.ts) and is shown in the app under **Show SQL**.

## 1. The data

- **Source:** ClinicalTrials.gov API v2 (API version 2.0.5 at fetch time), fetched with [TrialMap](https://pypi.org/project/trialmap/) 0.3.1.
- **Three different dates, do not mix them up.** Registry data timestamp: 2026-12-18T10:00:05 (what the API says its data is as of). Fetch: 2026-12-21, 05:23:05 to 05:23:47 UTC (42 seconds; API version 2.0.5; TrialMap 0.3.1). Parquet generated: 2026-12-21, 05:24:23 UTC. These are recorded in `data/raw/trials.manifest.json` and `web/public/data/manifest.json`. A reader reproducing this will get a later registry timestamp and different records, because the registry changes daily.
- **Snapshot date (used by the rules):** 2026-12-18, the registry data timestamp. All "as of" comparisons use this date, held in the `dataset_meta(as_of)` view, so results do not change with the day you open the page.
- **Size:** 13,617 unique trials, 26,658 condition rows, 22,913 intervention rows, 105,636 location rows.
- **Not included:** study results sections, and contact names, emails and phone numbers (left out of the declared schema on purpose).

### Sampling and its bias

This is **not** a random sample and **not** the full registry. We set a quota per overall status (so rare statuses such as WITHDRAWN or SUSPENDED appear), and for large statuses we split the quota across start-date eras. Inside each stratum we take the first N studies in the API's default order. Consequences:

- Share of each status is shaped by our quotas. For example, "Completed 32.9%" describes this sample, not the registry.
- Counts of conditions, sponsors or countries are indicative only.
- Some old strata (RECRUITING or ACTIVE before 2010) could not fill their quota. That is expected: very few old trials are still active.
- Percentages inside a group (for example, share of completed studies without results by sponsor class) are less affected than totals, but still depend on which records were first in API order. We do not claim they represent the registry.

## 2. Dates

ClinicalTrials.gov publishes dates as `YYYY-MM-DD` or, often, `YYYY-MM`. TrialWatch never invents a day.

- `parse_partial_date` returns a DATE (first of the month for month-only values) and `date_precision` returns `'day'` or `'month'`. Both are stored. In this sample: 7,052 start dates have day precision, 6,355 month precision and 210 are missing.
- **ACTUAL vs ESTIMATED** is stored per date in `*_type` columns. Some older records have no type at all (5,213 start dates here). They are treated as unspecified, not as ACTUAL.
- **Comparing two dates:** if either has month precision, both are truncated to the month before comparing. This avoids saying "completion before start" when two dates fall in the same month.
- **"Has this date passed?"** A month-only date covers the whole month, so it counts as passed only once the month has ended (date + 1 month - 1 day is before the snapshot date).

## 3. Overview and Insights

| Panel | Method |
|---|---|
| Status mix | `count(*)` grouped by status, percentage with `SUM(count(*)) OVER ()` |
| Trials per year | Grouped by start year (known start dates only), cumulative total and year-over-year change with window functions |
| Planned duration by phase | `date_diff('month', start, completion)` for studies with both dates, then `quantile_cont` at 0.1, 0.5, 0.9 per phase. Month-precision dates make results approximate to about a month. Planned, not actual, duration for trials still running |
| Enrollment by phase | `quantile_cont` of enrollment count, per phase. Enrollment may be estimated or actual depending on the record |
| Sponsor concentration | Sponsors ranked by trial count, cumulative share through a running `SUM() OVER` |
| Results by sponsor class | `count(*) FILTER` of completed studies with and without `has_results`, by lead sponsor class |
| Status by phase heatmap | Group by status and phase |
| Sites per trial | `LEFT JOIN` to per-trial site counts so trials with no site count as zero |

Median and percentiles use linear interpolation (`quantile_cont`). Nothing is imputed: rows with a missing input are excluded from that panel, and the panel says so.

## 4. Data-quality rules

A flag means **"may deserve a look"**. It is not an error count and not a finding of non-compliance. Each rule is a SQL predicate over the `trials` table (alias `t`).

Kinds: **Registry** = based on a field the registry itself publishes; **TrialWatch rule** = our own check.

| Category | Rule | Kind | What it checks | Count |
|---|---|---|---|---:|
| Missing | No lead sponsor | TrialWatch | `lead_sponsor IS NULL` | 0 |
| Missing | No study start date | TrialWatch | `start_date IS NULL` | 210 |
| Missing | No completion date | TrialWatch | `completion_date IS NULL` | 910 |
| Missing | No condition listed | TrialWatch | no rows in `trial_conditions` (anti-join) | 10 |
| Missing | No study location | TrialWatch | no rows in `trial_locations` (anti-join) | 1,424 |
| Freshness | Not verified in 12 months | TrialWatch | `status_verified_date` older than 12 months before the snapshot | 10,090 |
| Freshness | No verification date | TrialWatch | `status_verified_date IS NULL` | 0 |
| Freshness | lastKnownStatus populated | Registry | the registry set `lastKnownStatus` | see app |
| Dates | Completion before start | TrialWatch | precision-aware comparison | 0 |
| Dates | Primary completion after completion | TrialWatch | precision-aware comparison | 1 |
| Dates | ACTUAL date in the future | TrialWatch | ACTUAL start or completion after the snapshot | 0 |
| Status | Active but estimated completion passed | TrialWatch | active status, ESTIMATED completion whose month has ended | 531 |
| Status | Not yet recruiting, start passed | TrialWatch | NOT_YET_RECRUITING with a start date already past | 649 |
| Status | status UNKNOWN | Registry | the registry's own UNKNOWN status | 1,820 |
| Status | Missing or unrecognised status | TrialWatch | status empty or not in the documented list | see app |
| Results | Completed, no results posted | TrialWatch | COMPLETED and no results | 3,542 |
| Results | Completed FDA-regulated drug, no results | TrialWatch | as above and flagged FDA-regulated drug | 94 |
| Results | results available | Registry | informational, not counted as a flag | 1,581 |

Counts are from the 2026-12-18 snapshot. "see app" means the exact figure is shown on the Data Quality page and was not copied here. 11,141 of 13,617 trials match at least one review rule (the informational rule is excluded). The largest contributor is the 12-month freshness rule, which says more about registry update habits than about quality.

**Reading the results rules carefully.** Not every completed study is required to post results. The FDA-regulated drug rule is closer to where posting is commonly expected, but whether a specific study had to post depends on legal details this data does not contain. Treat the numbers as a prompt for manual review.

## 5. Reproducing a number

Open the SQL Playground, pick an example query or paste the SQL from any **Show SQL** panel, and run it. The same SQL run in desktop DuckDB against `web/public/data/*.parquet` gives the same result: the end-to-end tests compare the UI's numbers with values computed independently that way.

## 6. Known limits

- Sample bias (section 1).
- Snapshot in time. Registry records change daily.
- Dates are only as good as what sponsors enter.
- The `phase` label combines the registry's phase list into one string (for example "Phase 1/Phase 2"). Studies with no phase (observational, device and others) have none.

*This is analysis of public registry data. It is not medical, clinical, legal or regulatory advice, and it is not a substitute for professional review.*
