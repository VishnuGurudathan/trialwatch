/**
 * Data-quality review rules.
 *
 * Two kinds, always shown differently in the UI:
 *   registry : based on a field the registry itself publishes (e.g. lastKnownStatus, overallStatus)
 *   ours     : TrialWatch analytical rules. A flag means "may deserve a look", never "is wrong".
 *
 * `predicate` is a SQL boolean expression over alias `t` (trials) and uses the view
 * `dataset_meta(as_of)` so results are reproducible against the dataset snapshot date.
 * No user input is ever interpolated into these strings.
 */

export type RuleKind = "registry" | "ours";
export type CategoryId = "missing" | "freshness" | "dates" | "status" | "results";

export interface Rule {
  id: string;
  category: CategoryId;
  kind: RuleKind;
  label: string;
  explain: string;
  predicate: string;
  /** informational rules are counted but not treated as a review flag */
  informational?: boolean;
}

export const CATEGORIES: { id: CategoryId; label: string; blurb: string }[] = [
  { id: "missing", label: "Missing information", blurb: "Important fields that are empty." },
  { id: "freshness", label: "Verification freshness", blurb: "How recently the sponsor last verified the record." },
  { id: "dates", label: "Date consistency", blurb: "Dates that contradict each other. Compared at the coarser of the two precisions (month vs day)." },
  { id: "status", label: "Recruitment status review", blurb: "Status that may be out of step with the dates." },
  { id: "results", label: "Results completeness", blurb: "Whether results are posted for finished studies." },
];

// Month-precision dates are stored as the 1st of the month. Compare at month level when either side is month-precision.
const before = (a: string, b: string, pa: string, pb: string) =>
  `CASE WHEN t.${pa} = 'month' OR t.${pb} = 'month' THEN date_trunc('month', t.${a}) < date_trunc('month', t.${b}) ELSE t.${a} < t.${b} END`;
const AS_OF = "(SELECT as_of FROM dataset_meta)";
// Last day covered by a possibly month-precision date.
const endOf = (d: string, p: string) =>
  `CASE WHEN t.${p} = 'month' THEN t.${d} + INTERVAL 1 MONTH - INTERVAL 1 DAY ELSE t.${d} END`;
const ACTIVE = "t.overall_status IN ('RECRUITING','NOT_YET_RECRUITING','ENROLLING_BY_INVITATION','ACTIVE_NOT_RECRUITING')";

export const RULES: Rule[] = [
  { id: "missing_sponsor", category: "missing", kind: "ours", label: "No lead sponsor",
    explain: "leadSponsor.name is empty.", predicate: "t.lead_sponsor IS NULL" },
  { id: "missing_start", category: "missing", kind: "ours", label: "No study start date",
    explain: "startDateStruct is empty.", predicate: "t.start_date IS NULL" },
  { id: "missing_completion", category: "missing", kind: "ours", label: "No completion date",
    explain: "completionDateStruct is empty.", predicate: "t.completion_date IS NULL" },
  { id: "missing_condition", category: "missing", kind: "ours", label: "No condition listed",
    explain: "The study has no rows in trial_conditions.",
    predicate: "NOT EXISTS (SELECT 1 FROM trial_conditions c WHERE c.nct_id = t.nct_id)" },
  { id: "missing_location", category: "missing", kind: "ours", label: "No study location",
    explain: "The study has no rows in trial_locations.",
    predicate: "NOT EXISTS (SELECT 1 FROM trial_locations l WHERE l.nct_id = t.nct_id)" },

  { id: "stale_verification", category: "freshness", kind: "ours", label: "Not verified in the last 12 months",
    explain: "statusVerifiedDate is more than 12 months before the dataset snapshot date.",
    predicate: `t.status_verified_date < ${AS_OF} - INTERVAL 12 MONTH` },
  { id: "missing_verification", category: "freshness", kind: "ours", label: "No verification date",
    explain: "statusVerifiedDate is empty.", predicate: "t.status_verified_date IS NULL" },
  { id: "last_known_status", category: "freshness", kind: "registry", label: "lastKnownStatus populated",
    explain: "The registry sets lastKnownStatus when the status has not been confirmed recently. This is an official registry field.",
    predicate: "t.last_known_status IS NOT NULL" },

  { id: "completion_before_start", category: "dates", kind: "ours", label: "Completion before start",
    explain: "completion date is earlier than the start date.",
    predicate: `t.start_date IS NOT NULL AND t.completion_date IS NOT NULL AND (${before("completion_date", "start_date", "completion_date_precision", "start_date_precision")})` },
  { id: "primary_after_completion", category: "dates", kind: "ours", label: "Primary completion after completion",
    explain: "primary completion date is later than the overall completion date.",
    predicate: `t.primary_completion_date IS NOT NULL AND t.completion_date IS NOT NULL AND (${before("completion_date", "primary_completion_date", "completion_date_precision", "primary_completion_date_precision")})` },
  { id: "actual_in_future", category: "dates", kind: "ours", label: "ACTUAL date in the future",
    explain: "A date marked ACTUAL is later than the dataset snapshot date. Estimated dates are not checked here.",
    predicate: `(t.start_date_type = 'ACTUAL' AND t.start_date > ${AS_OF}) OR (t.completion_date_type = 'ACTUAL' AND t.completion_date > ${AS_OF})` },

  { id: "stale_active", category: "status", kind: "ours", label: "Active status but estimated completion has passed",
    explain: "Status says the study is still active, yet its ESTIMATED completion date is before the snapshot date.",
    predicate: `${ACTIVE} AND t.completion_date_type = 'ESTIMATED' AND ${endOf("completion_date", "completion_date_precision")} < ${AS_OF}` },
  { id: "not_yet_recruiting_started", category: "status", kind: "ours", label: "Not yet recruiting, start date has passed",
    explain: "Status is NOT_YET_RECRUITING but the start date is already in the past.",
    predicate: `t.overall_status = 'NOT_YET_RECRUITING' AND t.start_date IS NOT NULL AND ${endOf("start_date", "start_date_precision")} < ${AS_OF}` },
  { id: "unknown_status", category: "status", kind: "registry", label: "status UNKNOWN",
    explain: "The registry assigns UNKNOWN when a study has not been verified for a long time. This is an official registry status.",
    predicate: "t.overall_status = 'UNKNOWN'" },
  { id: "unexpected_status", category: "status", kind: "ours", label: "Missing or unrecognised status",
    explain: "overallStatus is empty or not one of the documented values.",
    predicate: `t.overall_status IS NULL OR t.overall_status NOT IN ('COMPLETED','RECRUITING','NOT_YET_RECRUITING','ACTIVE_NOT_RECRUITING','ENROLLING_BY_INVITATION','TERMINATED','WITHDRAWN','SUSPENDED','UNKNOWN','AVAILABLE','NO_LONGER_AVAILABLE','TEMPORARILY_NOT_AVAILABLE','APPROVED_FOR_MARKETING')` },

  { id: "completed_no_results", category: "results", kind: "ours", label: "Completed, no results posted",
    explain: "Status is COMPLETED and no results are posted. Many studies are not required to post results, so this is a prompt to look, not a violation.",
    predicate: "t.overall_status = 'COMPLETED' AND NOT t.has_results" },
  { id: "completed_fda_drug_no_results", category: "results", kind: "ours", label: "Completed FDA-regulated drug study, no results",
    explain: "Same as above, narrowed to studies flagged as FDA-regulated drug studies, where results posting is more commonly expected.",
    predicate: "t.overall_status = 'COMPLETED' AND NOT t.has_results AND t.is_fda_regulated_drug" },
  { id: "has_results", category: "results", kind: "registry", label: "results available",
    explain: "hasResults is true. Informational, not a flag.", predicate: "t.has_results", informational: true },
];

export const ruleById = (id: string): Rule | undefined => RULES.find((r) => r.id === id);
export const reviewRules = RULES.filter((r) => !r.informational);
