-- JSON array -> relational rows. UNNEST explodes the list; generate_subscripts keeps the order.
CREATE OR REPLACE TABLE trial_conditions AS
SELECT
    nct_id,
    condition,
    ordinal
FROM (
    SELECT
        protocolSection.identificationModule.nctId                      AS nct_id,
        unnest(protocolSection.conditionsModule.conditions)             AS condition,
        generate_subscripts(protocolSection.conditionsModule.conditions, 1) AS ordinal
    FROM raw_studies
)
WHERE condition IS NOT NULL AND trim(condition) <> ''
ORDER BY condition, nct_id;
