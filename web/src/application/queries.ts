import { RULES, reviewRules, ruleById } from "../domain/dataQuality";
import type { Rule } from "../domain/dataQuality";
import type { SqlParam, TrialFilter } from "../domain/types";
import { isNctId } from "../domain/types";

export interface Built { sql: string; params: SqlParam[] }
export interface NamedQuery { id: string; title: string; note?: string; sql: string }

// ---------- Overview ----------
export const OVERVIEW_METRICS: NamedQuery = {
  id: "metrics",
  title: "Headline numbers",
  sql: `SELECT count(*)                                              AS total,
       count(*) FILTER (WHERE overall_status = 'RECRUITING')   AS recruiting,
       count(*) FILTER (WHERE overall_status = 'COMPLETED')    AS completed,
       count(*) FILTER (WHERE has_results)                     AS with_results
FROM trials`,
};

export const dqFlagTotal = (): NamedQuery => ({
  id: "flag-total",
  title: "Records with at least one review flag",
  sql: `SELECT count(*) AS flagged FROM trials t\nWHERE ${reviewRules.map((r) => `(${r.predicate})`).join("\n   OR ")}`,
});

export const OVERVIEW_CHARTS: NamedQuery[] = [
  { id: "by-status", title: "Trials by recruitment status", sql: `SELECT overall_status AS label, count(*) AS value\nFROM trials GROUP BY 1 ORDER BY 2 DESC` },
  { id: "by-type", title: "Trials by study type", sql: `SELECT study_type AS label, count(*) AS value\nFROM trials GROUP BY 1 ORDER BY 2 DESC` },
  { id: "by-phase", title: "Trials by phase", sql: `SELECT coalesce(phase, 'No phase') AS label, count(*) AS value\nFROM trials GROUP BY 1 ORDER BY 2 DESC` },
  { id: "top-conditions", title: "Top conditions", note: "A trial can list several conditions, so counts overlap.", sql: `SELECT condition AS label, count(*) AS value\nFROM trial_conditions GROUP BY 1 ORDER BY 2 DESC LIMIT 12` },
  { id: "top-sponsors", title: "Top lead sponsors", sql: `SELECT lead_sponsor AS label, count(*) AS value\nFROM trials WHERE lead_sponsor IS NOT NULL\nGROUP BY 1 ORDER BY 2 DESC LIMIT 12` },
  { id: "by-country", title: "Trials by country", note: "Counts trials with at least one site in the country.", sql: `SELECT country AS label, count(DISTINCT nct_id) AS value\nFROM trial_locations WHERE country IS NOT NULL\nGROUP BY 1 ORDER BY 2 DESC LIMIT 12` },
];

// ---------- Insights ----------
export const INSIGHTS: NamedQuery[] = [
  { id: "per-year", title: "Trials started per year",
    note: "Bars: trials started. The line is the running total. Uses window functions (SUM OVER, LAG).",
    sql: `WITH yearly AS (
  SELECT year(start_date) AS year, count(*) AS trials
  FROM trials WHERE start_date IS NOT NULL GROUP BY 1
)
SELECT year, trials,
       sum(trials) OVER (ORDER BY year) AS running_total,
       round(100.0 * (trials - lag(trials) OVER (ORDER BY year)) / lag(trials) OVER (ORDER BY year), 1) AS yoy_pct
FROM yearly WHERE year >= 1995 ORDER BY year` },
  { id: "duration", title: "Trial duration by phase (months, start to completion)",
    note: "Median and 90th percentile (quantile_cont). Only studies with both dates in order. Mixes actual and estimated completion dates.",
    sql: `SELECT phase, count(*) AS trials,
       quantile_cont(months, 0.1) AS p10, quantile_cont(months, 0.5) AS median, quantile_cont(months, 0.9) AS p90
FROM (SELECT phase, date_diff('month', start_date, completion_date) AS months
      FROM trials
      WHERE phase IS NOT NULL AND start_date IS NOT NULL AND completion_date IS NOT NULL AND completion_date >= start_date)
GROUP BY phase HAVING count(*) >= 20 ORDER BY median DESC` },
  { id: "enrollment", title: "Enrollment size by phase (participants)",
    note: "Range bar shows the 10th to 90th percentile; the marker is the median. Actual and estimated enrollment are mixed.",
    sql: `SELECT phase, count(*) AS trials,
       quantile_cont(enrollment_count, 0.1) AS p10,
       quantile_cont(enrollment_count, 0.5) AS median,
       quantile_cont(enrollment_count, 0.9) AS p90
FROM trials
WHERE phase IS NOT NULL AND enrollment_count IS NOT NULL
GROUP BY phase HAVING count(*) >= 20 ORDER BY median DESC` },
  { id: "sponsor-concentration", title: "Sponsor concentration",
    note: "Cumulative share of all trials held by the largest sponsors (CTE + window function).",
    sql: `WITH per_sponsor AS (
  SELECT lead_sponsor, count(*) AS trials FROM trials WHERE lead_sponsor IS NOT NULL GROUP BY 1
)
SELECT lead_sponsor, trials,
       round(100.0 * sum(trials) OVER (ORDER BY trials DESC, lead_sponsor) / sum(trials) OVER (), 1) AS cumulative_pct
FROM per_sponsor ORDER BY trials DESC, lead_sponsor LIMIT 15` },
  { id: "results-by-class", title: "Results posted for completed studies, by sponsor class",
    note: "Share of COMPLETED studies with results. Not every study is required to post results.",
    sql: `SELECT lead_sponsor_class AS label, count(*) AS completed,
       round(100.0 * count(*) FILTER (WHERE has_results) / count(*), 1) AS pct_with_results
FROM trials WHERE overall_status = 'COMPLETED' AND lead_sponsor_class IS NOT NULL
GROUP BY 1 HAVING count(*) >= 20 ORDER BY pct_with_results DESC` },
  { id: "status-phase", title: "Status by phase",
    note: "Heatmap built from a PIVOT-style grouping. Darker means more trials.",
    sql: `SELECT overall_status AS status, coalesce(phase, 'No phase') AS phase, count(*) AS trials\nFROM trials GROUP BY 1, 2` },
  { id: "sites", title: "Sites per trial by phase",
    note: "Median number of sites (join to trial_locations). Trials with no listed site count as 0.",
    sql: `SELECT t.phase, count(*) AS trials, quantile_cont(coalesce(s.sites, 0), 0.5) AS median_sites, max(coalesce(s.sites, 0)) AS max_sites
FROM trials t
LEFT JOIN (SELECT nct_id, count(*) AS sites FROM trial_locations GROUP BY 1) s USING (nct_id)
WHERE t.phase IS NOT NULL
GROUP BY t.phase HAVING count(*) >= 20 ORDER BY median_sites DESC` },
];

// ---------- Explorer ----------
export const SORTS = {
  nct_id: "t.nct_id", title: "t.brief_title", study_type: "t.study_type", phase: "t.phase",
  status: "t.overall_status", sponsor: "t.lead_sponsor", completion: "t.completion_date",
} as const;
export type SortKey = keyof typeof SORTS;
export const isSortKey = (s: string): s is SortKey => s in SORTS;

/** Escape LIKE wildcards so user text is matched literally. */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const placeholders = (n: number) => Array(n).fill("?").join(", ");

export function explorerQuery(f: TrialFilter, sort: SortKey, desc: boolean, page: number, pageSize: number): Built {
  const where: string[] = [];
  const params: SqlParam[] = [];
  const q = f.q.trim();
  if (q) {
    if (isNctId(q.toUpperCase())) { where.push("t.nct_id = ?"); params.push(q.toUpperCase()); }
    else if (/^NCT\d{0,7}$/i.test(q)) { where.push("t.nct_id LIKE ? ESCAPE '\\'"); params.push(escapeLike(q.toUpperCase()) + "%"); }
    else {
      where.push("(t.brief_title ILIKE ? ESCAPE '\\' OR t.official_title ILIKE ? ESCAPE '\\')");
      const like = `%${escapeLike(q)}%`;
      params.push(like, like);
    }
  }
  if (f.statuses.length) { where.push(`t.overall_status IN (${placeholders(f.statuses.length)})`); params.push(...f.statuses); }
  if (f.studyTypes.length) { where.push(`t.study_type IN (${placeholders(f.studyTypes.length)})`); params.push(...f.studyTypes); }
  if (f.phases.length) { where.push(`coalesce(t.phase, 'No phase') IN (${placeholders(f.phases.length)})`); params.push(...f.phases); }
  if (f.sponsor) { where.push("t.lead_sponsor = ?"); params.push(f.sponsor); }
  if (f.condition) { where.push("EXISTS (SELECT 1 FROM trial_conditions c WHERE c.nct_id = t.nct_id AND c.condition = ?)"); params.push(f.condition); }
  if (f.country) { where.push("EXISTS (SELECT 1 FROM trial_locations l WHERE l.nct_id = t.nct_id AND l.country = ?)"); params.push(f.country); }

  const orderCol = SORTS[sort];
  const sql = `SELECT t.nct_id, t.brief_title, t.study_type, t.phase, t.overall_status, t.lead_sponsor,
       t.completion_date, t.completion_date_precision,
       count(*) OVER () AS total_count
FROM trials t
${where.length ? "WHERE " + where.join("\n  AND ") : ""}
ORDER BY ${orderCol} ${desc ? "DESC" : "ASC"} NULLS LAST, t.nct_id
LIMIT ? OFFSET ?`;
  params.push(pageSize, Math.max(0, page) * pageSize);
  return { sql, params };
}

export const FILTER_OPTIONS = {
  statuses: "SELECT overall_status AS v, count(*) AS n FROM trials WHERE overall_status IS NOT NULL GROUP BY 1 ORDER BY 2 DESC",
  studyTypes: "SELECT study_type AS v, count(*) AS n FROM trials WHERE study_type IS NOT NULL GROUP BY 1 ORDER BY 2 DESC",
  phases: "SELECT coalesce(phase, 'No phase') AS v, count(*) AS n FROM trials GROUP BY 1 ORDER BY 2 DESC",
};

export type SuggestKind = "condition" | "sponsor" | "country";
export function suggestQuery(kind: SuggestKind, text: string): Built {
  const like = `%${escapeLike(text.trim())}%`;
  const target = {
    condition: "SELECT condition AS v, count(*) AS n FROM trial_conditions WHERE condition ILIKE ? ESCAPE '\\' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 12",
    sponsor: "SELECT lead_sponsor AS v, count(*) AS n FROM trials WHERE lead_sponsor ILIKE ? ESCAPE '\\' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 12",
    country: "SELECT country AS v, count(DISTINCT nct_id) AS n FROM trial_locations WHERE country ILIKE ? ESCAPE '\\' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 12",
  }[kind];
  return { sql: target, params: [like] };
}

export const trialDetailQueries = (nct: string) => ({
  trial: { sql: "SELECT * FROM trials WHERE nct_id = ?", params: [nct] as SqlParam[] },
  conditions: { sql: "SELECT condition FROM trial_conditions WHERE nct_id = ? ORDER BY ordinal", params: [nct] as SqlParam[] },
  interventions: { sql: "SELECT intervention_type, intervention_name FROM trial_interventions WHERE nct_id = ?", params: [nct] as SqlParam[] },
  locations: { sql: "SELECT facility, city, state, country, location_status FROM trial_locations WHERE nct_id = ? ORDER BY country, state, city LIMIT 100", params: [nct] as SqlParam[] },
  siteCount: { sql: "SELECT count(*) AS n FROM trial_locations WHERE nct_id = ?", params: [nct] as SqlParam[] },
});

// ---------- Data quality ----------
export const dqCountsQuery = (): NamedQuery => ({
  id: "dq-counts",
  title: "Records matching each rule",
  sql: `SELECT count(*) AS total,\n${RULES.map((r) => `  count(*) FILTER (WHERE ${r.predicate}) AS ${r.id}`).join(",\n")}\nFROM trials t`,
});

export const dqRateBySponsorClass = (): NamedQuery => ({
  id: "dq-by-class",
  title: "Review-flag rate by sponsor class",
  note: "Share of each group's records with at least one review flag. Groups under 20 trials are hidden.",
  sql: `SELECT coalesce(lead_sponsor_class, 'Unknown') AS label, count(*) AS trials,
       round(100.0 * count(*) FILTER (WHERE ${reviewRules.map((r) => `(${r.predicate})`).join(" OR ")}) / count(*), 1) AS flagged_pct
FROM trials t GROUP BY 1 HAVING count(*) >= 20 ORDER BY flagged_pct DESC`,
});

export function dqRecordsQuery(ruleIds: string[], page: number, pageSize: number): Built {
  const rules = ruleIds.map(ruleById).filter((r): r is Rule => !!r); // allowlist: unknown ids are dropped
  if (!rules.length) return { sql: "SELECT 1 WHERE false", params: [] };
  const reasons = `list_filter([${rules.map((r) => `CASE WHEN ${r.predicate} THEN '${r.id}' END`).join(", ")}], lambda x: x IS NOT NULL)`;
  const sql = `SELECT t.nct_id, t.brief_title, t.overall_status, t.lead_sponsor, t.status_verified_date,
       ${reasons} AS reasons,
       count(*) OVER () AS total_count
FROM trials t
WHERE ${rules.map((r) => `(${r.predicate})`).join("\n   OR ")}
ORDER BY len(${reasons}) DESC, t.nct_id
LIMIT ? OFFSET ?`;
  return { sql, params: [pageSize, Math.max(0, page) * pageSize] };
}

/** Same filter, no paging: used for CSV / Parquet download of every match. */
export function dqExportQuery(ruleIds: string[]): string {
  const rules = ruleIds.map(ruleById).filter((r): r is Rule => !!r);
  if (!rules.length) return "SELECT 1 AS none WHERE false";
  const reasons = `array_to_string(list_filter([${rules.map((r) => `CASE WHEN ${r.predicate} THEN '${r.id}' END`).join(", ")}], lambda x: x IS NOT NULL), '; ')`;
  return `SELECT t.nct_id, t.brief_title, t.overall_status, t.lead_sponsor, t.status_verified_date, ${reasons} AS reasons
FROM trials t
WHERE ${rules.map((r) => `(${r.predicate})`).join(" OR ")}
ORDER BY t.nct_id`;
}

export const SCHEMA_QUERY = "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'main' ORDER BY table_name, ordinal_position";
