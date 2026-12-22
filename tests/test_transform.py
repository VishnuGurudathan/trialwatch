"""Pipeline test on three hand-made records: no network, runs in a second.

Checks the things that are easy to get wrong when flattening nested registry JSON:
partial dates, ACTUAL vs ESTIMATED, array unnesting, NULL handling, and that no record is dropped.
"""
import datetime
import json
import subprocess
import sys
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent


def study(nct):
    return {
        "protocolSection": {
            "identificationModule": {"nctId": nct, "briefTitle": f"Title {nct}", "organization": {"fullName": "Org", "class": "OTHER"}},
            "statusModule": {"overallStatus": "COMPLETED", "statusVerifiedDate": "2020-03",
                             "startDateStruct": {"date": "2019-01-15", "type": "ACTUAL"},
                             "completionDateStruct": {"date": "2020-03", "type": "ESTIMATED"}},
            "sponsorCollaboratorsModule": {"leadSponsor": {"name": "Sponsor A", "class": "INDUSTRY"},
                                           "collaborators": [{"name": "Collab 1", "class": "OTHER"}]},
            "conditionsModule": {"conditions": ["Asthma", "Cough"]},
            "designModule": {"studyType": "INTERVENTIONAL", "phases": ["PHASE2", "PHASE3"], "enrollmentInfo": {"count": 100, "type": "ACTUAL"}},
            "armsInterventionsModule": {"interventions": [{"type": "DRUG", "name": "Drug X", "otherNames": ["DX"]}]},
            "contactsLocationsModule": {"locations": [{"facility": "Site 1", "city": "Paris", "country": "France",
                                                       "contacts": [{"name": "Secret Person", "email": "x@example.com"}]}]},
        },
        "hasResults": True,
    }


def test_transform(tmp_path):
    a = study("NCT00000001")
    b = study("NCT00000002")
    b["protocolSection"]["conditionsModule"] = {}                   # no conditions
    b["protocolSection"].pop("contactsLocationsModule")             # no locations
    b["protocolSection"]["statusModule"].pop("startDateStruct")     # no start date
    b["hasResults"] = False
    c = study("NCT00000003")
    c["protocolSection"]["statusModule"]["startDateStruct"] = {"date": "2018-07"}  # month precision, no type

    raw = tmp_path / "trials.jsonl"
    raw.write_text("\n".join(json.dumps(x) for x in (a, b, c)) + "\n")
    out = tmp_path / "out"
    subprocess.run([sys.executable, "-I", str(ROOT / "scripts/transform_data.py"), "--raw", str(raw), "--out-dir", str(out)], check=True)

    def q(sql):
        return duckdb.sql(sql).fetchall()

    t = f"'{out}/trials.parquet'"
    assert q(f"SELECT count(*), count(DISTINCT nct_id) FROM {t}") == [(3, 3)]            # nothing dropped
    assert q(f"SELECT phase FROM {t} WHERE nct_id='NCT00000001'") == [("Phase 2 / Phase 3",)]
    assert q(f"SELECT start_date, start_date_precision, start_date_type FROM {t} WHERE nct_id='NCT00000003'") == [(datetime.date(2018, 7, 1), "month", None)]
    assert q(f"SELECT start_date FROM {t} WHERE nct_id='NCT00000002'") == [(None,)]       # missing stays NULL, never invented
    assert q(f"SELECT completion_date_type FROM {t} WHERE nct_id='NCT00000001'") == [("ESTIMATED",)]
    assert q(f"SELECT collaborators FROM {t} WHERE nct_id='NCT00000001'") == [(["Collab 1"],)]
    assert q(f"SELECT count(*) FROM '{out}/trial_conditions.parquet'") == [(4,)]          # 2 + 0 + 2
    assert q(f"SELECT count(*) FROM '{out}/trial_interventions.parquet'") == [(3,)]
    assert q(f"SELECT count(*) FROM '{out}/trial_locations.parquet'") == [(2,)]           # trial b has none
    cols = {r[0] for r in q(f"DESCRIBE SELECT * FROM '{out}/trial_locations.parquet'")}
    assert not {"contacts", "email", "name", "phone"} & cols                              # contact people are NOT carried over
    manifest = json.loads((out / "manifest.json").read_text())
    assert manifest["raw"]["records"] == 3 and manifest["parquet"]["tables"]["trials"]["rows"] == 3


def test_transform_fails_loudly_on_missing_input(tmp_path):
    r = subprocess.run([sys.executable, "-I", str(ROOT / "scripts/transform_data.py"), "--raw", str(tmp_path / "nope.jsonl")],
                       capture_output=True, text=True, check=False)
    assert r.returncode == 1 and "Raw file not found" in r.stderr
