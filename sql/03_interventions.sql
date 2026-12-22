-- Array of STRUCTs -> one row per intervention. unnest(list_of_structs, recursive := true)
-- would also work; we unnest once and read struct fields explicitly.
CREATE OR REPLACE TABLE trial_interventions AS
SELECT
    nct_id,
    iv."type"      AS intervention_type,
    iv."name"      AS intervention_name,
    iv.otherNames  AS other_names
FROM (
    SELECT
        protocolSection.identificationModule.nctId                  AS nct_id,
        unnest(protocolSection.armsInterventionsModule.interventions) AS iv
    FROM raw_studies
)
ORDER BY intervention_type, nct_id;
