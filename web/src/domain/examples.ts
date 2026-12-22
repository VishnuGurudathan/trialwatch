export interface Example {
  id: string;
  title: string;
  /** DuckDB capabilities this query demonstrates (shown as tags) */
  capabilities: string[];
  /** What question it answers and why DuckDB makes it easy */
  explanation: string;
  sql: string;
}

// Views available in the browser: trials, trial_conditions, trial_interventions, trial_locations, dataset_meta.
export const EXAMPLES: Example[] = [
  {
    id: "status-counts",
    title: "Trials by recruitment status, with percentage share",
    capabilities: ["GROUP BY", "Window function", "Parquet column projection"],
    explanation: "SUM(count(*)) OVER () computes the grand total on the same pass as the groups, so the percentage needs no subquery. Only the overall_status column is read from the Parquet file.",
    sql: `SELECT overall_status,
       count(*)                                          AS trials,
       round(100.0 * count(*) / sum(count(*)) OVER (), 1) AS pct
FROM trials
GROUP BY overall_status
ORDER BY trials DESC;`,
  },
  {
    id: "study-types",
    title: "Trials by study type, split by results availability",
    capabilities: ["Conditional aggregation (FILTER)", "GROUP BY"],
    explanation: "The FILTER clause lets one scan produce several conditional counts side by side, with no CASE expressions.",
    sql: `SELECT study_type,
       count(*)                              AS trials,
       count(*) FILTER (WHERE has_results)   AS with_results,
       count(*) FILTER (WHERE NOT has_results) AS without_results
FROM trials
GROUP BY study_type
ORDER BY trials DESC;`,
  },
  {
    id: "top-conditions",
    title: "Top 20 conditions",
    capabilities: ["JSON array to rows (UNNEST)", "Join", "Parquet predicate pushdown"],
    explanation: "Conditions arrive as a JSON array inside each study. The transform used UNNEST to turn it into one row per condition, so this is a plain GROUP BY. Joining back to trials adds the median enrollment.",
    sql: `SELECT c.condition,
       count(*)                                  AS trials,
       quantile_cont(t.enrollment_count, 0.5)    AS median_enrollment
FROM trial_conditions c
JOIN trials t USING (nct_id)
GROUP BY c.condition
ORDER BY trials DESC
LIMIT 20;`,
  },
  {
    id: "top-sponsors",
    title: "Top 20 lead sponsors and their share of the dataset",
    capabilities: ["CTE", "Window function", "Aggregation"],
    explanation: "A CTE counts trials per sponsor, then a running SUM() OVER an ordered window gives the cumulative share. This is the sponsor concentration curve in a few lines.",
    sql: `WITH per_sponsor AS (
  SELECT lead_sponsor, count(*) AS trials
  FROM trials
  WHERE lead_sponsor IS NOT NULL
  GROUP BY lead_sponsor
)
SELECT lead_sponsor, trials,
       round(100.0 * sum(trials) OVER (ORDER BY trials DESC, lead_sponsor)
             / sum(trials) OVER (), 1) AS cumulative_pct
FROM per_sponsor
ORDER BY trials DESC, lead_sponsor
LIMIT 20;`,
  },
  {
    id: "phases",
    title: "Trials by phase (including trials with no phase)",
    capabilities: ["GROUP BY", "NULL handling (COALESCE)"],
    explanation: "Observational studies have no phase. COALESCE keeps them visible as their own group instead of silently dropping them.",
    sql: `SELECT coalesce(phase, '(no phase: observational / other)') AS phase,
       count(*) AS trials
FROM trials
GROUP BY 1
ORDER BY trials DESC;`,
  },
  {
    id: "countries",
    title: "Trials and sites by country",
    capabilities: ["Join", "COUNT(DISTINCT)", "Aggregation"],
    explanation: "A study can have many sites in one country. COUNT(DISTINCT nct_id) counts studies; count(*) counts sites. Two measures from one join.",
    sql: `SELECT country,
       count(DISTINCT nct_id) AS trials,
       count(*)               AS sites
FROM trial_locations
WHERE country IS NOT NULL
GROUP BY country
ORDER BY trials DESC
LIMIT 25;`,
  },
  {
    id: "missing-fields",
    title: "How many records are missing each key field?",
    capabilities: ["FILTER", "Anti-join", "NULL handling"],
    explanation: "One pass counts missing values for many fields at once. Missing conditions and locations live in other tables, so they use anti-style NOT EXISTS checks.",
    sql: `SELECT
  count(*)                                           AS trials,
  count(*) FILTER (WHERE lead_sponsor IS NULL)        AS no_sponsor,
  count(*) FILTER (WHERE start_date IS NULL)          AS no_start_date,
  count(*) FILTER (WHERE completion_date IS NULL)     AS no_completion_date,
  count(*) FILTER (WHERE status_verified_date IS NULL) AS no_verified_date,
  count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM trial_conditions c WHERE c.nct_id = t.nct_id)) AS no_condition,
  count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM trial_locations l WHERE l.nct_id = t.nct_id))  AS no_location
FROM trials t;`,
  },
  {
    id: "old-verification",
    title: "Verification age in buckets",
    capabilities: ["Date functions", "CASE", "Scalar subquery"],
    explanation: "date_diff measures how many months passed between the sponsor's last verification and the dataset snapshot date (stored in dataset_meta, so results are reproducible).",
    sql: `SELECT CASE
         WHEN status_verified_date IS NULL THEN '0. no date'
         WHEN m <= 12 THEN '1. within 12 months'
         WHEN m <= 36 THEN '2. 1 to 3 years'
         WHEN m <= 60 THEN '3. 3 to 5 years'
         ELSE '4. over 5 years' END AS verification_age,
       count(*) AS trials
FROM (
  SELECT status_verified_date,
         date_diff('month', status_verified_date, (SELECT as_of FROM dataset_meta)) AS m
  FROM trials
)
GROUP BY 1
ORDER BY 1;`,
  },
  {
    id: "no-results",
    title: "Completed trials without results, by sponsor class",
    capabilities: ["Conditional aggregation", "ROUND / percentages", "HAVING"],
    explanation: "Share of completed studies with results posted, by sponsor class. Not every study must post results, so read this as a pattern, not a compliance statement.",
    sql: `SELECT lead_sponsor_class,
       count(*)                                         AS completed,
       count(*) FILTER (WHERE NOT has_results)          AS no_results,
       round(100.0 * count(*) FILTER (WHERE NOT has_results) / count(*), 1) AS pct_no_results
FROM trials
WHERE overall_status = 'COMPLETED'
GROUP BY lead_sponsor_class
HAVING count(*) >= 20
ORDER BY pct_no_results DESC;`,
  },
  {
    id: "date-inconsistency",
    title: "Date consistency checks in one pass (precision-aware)",
    capabilities: ["FILTER", "Date functions", "date_trunc", "CASE"],
    explanation: "Month-only dates are stored as the 1st of the month, so comparisons use date_trunc('month') when either side is month-precision. In this sample the registry's own validation leaves few or no contradictions; the status-versus-dates check is where records show up.",
    sql: `SELECT
  count(*) FILTER (WHERE start_date IS NOT NULL AND completion_date IS NOT NULL AND
      CASE WHEN start_date_precision = 'month' OR completion_date_precision = 'month'
           THEN date_trunc('month', completion_date) < date_trunc('month', start_date)
           ELSE completion_date < start_date END)                       AS completion_before_start,
  count(*) FILTER (WHERE primary_completion_date IS NOT NULL AND completion_date IS NOT NULL AND
      CASE WHEN primary_completion_date_precision = 'month' OR completion_date_precision = 'month'
           THEN date_trunc('month', primary_completion_date) > date_trunc('month', completion_date)
           ELSE primary_completion_date > completion_date END)          AS primary_after_completion,
  count(*) FILTER (WHERE overall_status IN ('RECRUITING','NOT_YET_RECRUITING','ENROLLING_BY_INVITATION','ACTIVE_NOT_RECRUITING')
      AND completion_date_type = 'ESTIMATED'
      AND CASE WHEN completion_date_precision = 'month'
               THEN completion_date + INTERVAL 1 MONTH - INTERVAL 1 DAY   -- a month-only date means the END of that month
               ELSE completion_date END < (SELECT as_of FROM dataset_meta)) AS active_but_estimated_completion_passed,
  count(*)                                                              AS trials_checked
FROM trials;`,
  },
  {
    id: "trials-per-year",
    title: "Trials started per year: running total and year-over-year change",
    capabilities: ["Window function (SUM OVER, LAG)", "CTE", "Date functions"],
    explanation: "LAG looks at the previous year's row to compute growth; a running SUM OVER an ordered window gives the cumulative count. Both come from one CTE.",
    sql: `WITH yearly AS (
  SELECT year(start_date) AS start_year, count(*) AS trials
  FROM trials
  WHERE start_date IS NOT NULL
  GROUP BY 1
)
SELECT start_year, trials,
       sum(trials) OVER (ORDER BY start_year)                         AS running_total,
       round(100.0 * (trials - lag(trials) OVER (ORDER BY start_year))
             / lag(trials) OVER (ORDER BY start_year), 1)             AS yoy_change_pct
FROM yearly
WHERE start_year >= 1995
ORDER BY start_year;`,
  },
  {
    id: "duration-by-phase",
    title: "Median and 90th percentile trial duration by phase",
    capabilities: ["quantile_cont", "Date arithmetic", "Aggregation"],
    explanation: "Built-in percentile aggregates. date_diff gives months between start and completion; only rows where both exist and are in order are used.",
    sql: `SELECT phase,
       count(*)                                                AS trials,
       quantile_cont(months, 0.5)                              AS median_months,
       quantile_cont(months, 0.9)                              AS p90_months
FROM (
  SELECT phase, date_diff('month', start_date, completion_date) AS months
  FROM trials
  WHERE phase IS NOT NULL AND start_date IS NOT NULL AND completion_date IS NOT NULL
    AND completion_date >= start_date
)
GROUP BY phase
ORDER BY median_months DESC;`,
  },
  {
    id: "status-pivot",
    title: "Status by study type as a pivot table",
    capabilities: ["PIVOT"],
    explanation: "DuckDB's PIVOT statement turns study types into columns without writing one CASE per column.",
    sql: `PIVOT (SELECT overall_status, study_type FROM trials)
ON study_type
USING count(*)
ORDER BY overall_status;`,
  },
  {
    id: "collaborators",
    title: "Most frequent collaborators (list column UNNEST)",
    capabilities: ["List column (VARCHAR[])", "UNNEST", "Nested Parquet types"],
    explanation: "collaborators is a native list column stored in Parquet. UNNEST expands it in the query, no separate table needed.",
    sql: `SELECT collaborator, count(*) AS trials
FROM (SELECT unnest(collaborators) AS collaborator FROM trials)
GROUP BY collaborator
ORDER BY trials DESC
LIMIT 20;`,
  },
  {
    id: "sponsor-variants",
    title: "Sponsor names that differ only by punctuation or case",
    capabilities: ["String functions", "regexp_replace", "HAVING", "list aggregate"],
    explanation: "Normalising names with lower() and regexp_replace() then grouping reveals the same organisation written several ways. A typical data-cleaning step.",
    sql: `SELECT lower(regexp_replace(lead_sponsor, '[^a-zA-Z0-9 ]', '', 'g')) AS normalised,
       count(DISTINCT lead_sponsor)                  AS spellings,
       list(DISTINCT lead_sponsor)                   AS variants
FROM trials
WHERE lead_sponsor IS NOT NULL
GROUP BY normalised
HAVING count(DISTINCT lead_sponsor) > 1
ORDER BY spellings DESC
LIMIT 20;`,
  },
  {
    id: "parquet-metadata",
    title: "Look inside the Parquet file: row groups and compression",
    capabilities: ["parquet_metadata()", "Parquet internals", "Column statistics"],
    explanation: "DuckDB can read a Parquet file's own metadata. Each row group stores min/max statistics, which is how filters skip data they do not need.",
    sql: `SELECT row_group_id, row_group_num_rows,
       compression,
       stats_min, stats_max,
       total_compressed_size, total_uncompressed_size
FROM parquet_metadata('trials.parquet')
WHERE path_in_schema = 'overall_status'
ORDER BY row_group_id;`,
  },
  {
    id: "explain-analyze",
    title: "See the query plan and Parquet scan work",
    capabilities: ["EXPLAIN ANALYZE", "Predicate pushdown", "Column projection"],
    explanation: "The plan shows the Parquet scan with the filter pushed into it and only the columns the query needs. Compare rows scanned with total rows.",
    sql: `EXPLAIN ANALYZE
SELECT count(*)
FROM trials
WHERE overall_status = 'RECRUITING' AND phase = 'Phase 3';`,
  },
  {
    id: "summarize",
    title: "SUMMARIZE: instant column profile",
    capabilities: ["SUMMARIZE", "Schema exploration"],
    explanation: "One statement returns type, min, max, approximate distinct count, null percentage and quantiles for every column.",
    sql: `SUMMARIZE trials;`,
  },
];
