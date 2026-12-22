-- One row per site. Contact people (names, emails, phones) are deliberately NOT carried
-- into the analytical dataset: the app does not need them (data minimisation).
CREATE OR REPLACE TABLE trial_locations AS
SELECT
    nct_id,
    loc.facility        AS facility,
    loc.city            AS city,
    loc.state           AS state,
    loc.country         AS country,
    loc.status          AS location_status,
    loc.geoPoint.lat    AS latitude,
    loc.geoPoint.lon    AS longitude
FROM (
    SELECT
        protocolSection.identificationModule.nctId                          AS nct_id,
        unnest(protocolSection.contactsLocationsModule.locations)           AS loc
    FROM raw_studies
)
ORDER BY country, nct_id;
