-- What does DuckDB infer from the raw ClinicalTrials.gov JSON?  Run with the DuckDB CLI or the Python API:
--   duckdb -c ".read experiments/explore_schema.sql"
-- read_json_auto samples the file and builds nested STRUCT / LIST types for you. Great for exploration.
-- (The production transform in scripts/transform_data.py declares the schema explicitly instead.)

CREATE TABLE raw AS
SELECT * FROM read_json_auto('data/raw/trials.jsonl', format='newline_delimited',
                             maximum_object_size=16777216, sample_size=-1);

-- The inferred schema, one top-level column at a time.
DESCRIBE raw;

-- Navigate nested structs with dot notation, arrays with UNNEST.
SELECT protocolSection.identificationModule.nctId,
       protocolSection.designModule.phases,
       protocolSection.statusModule.startDateStruct.date
FROM raw LIMIT 5;

-- Dates arrive at two precisions ('2021-04-13' and '2021-04'): inference has to fall back to VARCHAR.
SELECT length(protocolSection.statusModule.startDateStruct.date) AS date_length, count(*)
FROM raw GROUP BY 1 ORDER BY 1;
