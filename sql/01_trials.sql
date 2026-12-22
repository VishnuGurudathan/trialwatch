-- One row per NCT ID. Nested STRUCT fields are read with dot notation.
-- Actual vs estimated is kept in *_type columns; missing values stay NULL.
CREATE OR REPLACE TABLE trials AS
SELECT
    protocolSection.identificationModule.nctId                         AS nct_id,
    protocolSection.identificationModule.briefTitle                    AS brief_title,
    protocolSection.identificationModule.officialTitle                 AS official_title,
    protocolSection.identificationModule.organization.fullName         AS organization,
    protocolSection.identificationModule.organization."class"          AS organization_class,

    protocolSection.designModule.studyType                             AS study_type,
    protocolSection.designModule.phases                                AS phases,
    phase_label(protocolSection.designModule.phases)                   AS phase,
    protocolSection.designModule.designInfo.allocation                 AS allocation,
    protocolSection.designModule.designInfo.interventionModel          AS intervention_model,
    protocolSection.designModule.designInfo.primaryPurpose             AS primary_purpose,
    protocolSection.designModule.designInfo.maskingInfo.masking        AS masking,
    protocolSection.designModule.enrollmentInfo.count                  AS enrollment_count,
    protocolSection.designModule.enrollmentInfo."type"                 AS enrollment_type,

    protocolSection.statusModule.overallStatus                         AS overall_status,
    protocolSection.statusModule.lastKnownStatus                       AS last_known_status,
    protocolSection.statusModule.whyStopped                            AS why_stopped,

    protocolSection.sponsorCollaboratorsModule.leadSponsor."name"      AS lead_sponsor,
    protocolSection.sponsorCollaboratorsModule.leadSponsor."class"     AS lead_sponsor_class,
    list_transform(protocolSection.sponsorCollaboratorsModule.collaborators, lambda c: c."name") AS collaborators,

    parse_partial_date(protocolSection.statusModule.startDateStruct.date)              AS start_date,
    date_precision(protocolSection.statusModule.startDateStruct.date)                  AS start_date_precision,
    protocolSection.statusModule.startDateStruct."type"                                AS start_date_type,
    parse_partial_date(protocolSection.statusModule.primaryCompletionDateStruct.date)  AS primary_completion_date,
    date_precision(protocolSection.statusModule.primaryCompletionDateStruct.date)      AS primary_completion_date_precision,
    protocolSection.statusModule.primaryCompletionDateStruct."type"                    AS primary_completion_date_type,
    parse_partial_date(protocolSection.statusModule.completionDateStruct.date)         AS completion_date,
    date_precision(protocolSection.statusModule.completionDateStruct.date)             AS completion_date_precision,
    protocolSection.statusModule.completionDateStruct."type"                           AS completion_date_type,
    parse_partial_date(protocolSection.statusModule.statusVerifiedDate)                AS status_verified_date,
    TRY_CAST(protocolSection.statusModule.studyFirstPostDateStruct.date::VARCHAR AS DATE) AS first_post_date,
    TRY_CAST(protocolSection.statusModule.lastUpdatePostDateStruct.date::VARCHAR AS DATE) AS last_update_post_date,
    TRY_CAST(protocolSection.statusModule.resultsFirstPostDateStruct.date::VARCHAR AS DATE) AS results_first_post_date,

    coalesce(hasResults, false)                                        AS has_results,
    protocolSection.oversightModule.isFdaRegulatedDrug                 AS is_fda_regulated_drug,
    protocolSection.oversightModule.isFdaRegulatedDevice               AS is_fda_regulated_device
FROM raw_studies
ORDER BY overall_status, phase, nct_id;   -- sorted so Parquet row groups can be skipped by filters
