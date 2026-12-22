-- Registry dates come as 'YYYY-MM-DD' (day precision) or 'YYYY-MM' (month precision).
-- We keep the date AND its precision, so a month-only date is never presented as a real day.
CREATE OR REPLACE MACRO parse_partial_date(s) AS
    CASE length(s::VARCHAR)
        WHEN 10 THEN TRY_CAST(s::VARCHAR AS DATE)
        WHEN 7  THEN TRY_CAST(s::VARCHAR || '-01' AS DATE)
    END;

CREATE OR REPLACE MACRO date_precision(s) AS
    CASE length(s::VARCHAR) WHEN 10 THEN 'day' WHEN 7 THEN 'month' END;

-- 'PHASE2' -> 'Phase 2'; arrays like [PHASE2, PHASE3] -> 'Phase 2 / Phase 3'
CREATE OR REPLACE MACRO phase_label(phases) AS
    CASE WHEN phases IS NULL OR len(phases) = 0 THEN NULL
    ELSE array_to_string(
        list_transform(list_sort(phases), lambda p: CASE p
            WHEN 'NA' THEN 'Not Applicable'
            WHEN 'EARLY_PHASE1' THEN 'Early Phase 1'
            WHEN 'PHASE1' THEN 'Phase 1'
            WHEN 'PHASE2' THEN 'Phase 2'
            WHEN 'PHASE3' THEN 'Phase 3'
            WHEN 'PHASE4' THEN 'Phase 4'
            ELSE p END),
        ' / ')
    END;
