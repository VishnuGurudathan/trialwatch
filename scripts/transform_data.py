#!/usr/bin/env python3
"""Transform raw ClinicalTrials.gov JSONL into analytical Parquet files with DuckDB.

    data/raw/trials.jsonl  --DuckDB-->  web/public/data/*.parquet + manifest.json

DuckDB does all the work: read_json reads the nested records with a declared schema, SQL in sql/*.sql
flattens it into four relational tables, and COPY ... TO writes ZSTD-compressed Parquet.
Input and output record counts are checked, so records are never silently dropped.

Usage:
    python scripts/transform_data.py
    python scripts/transform_data.py --row-group-size 2048 --out-dir /tmp/experiment
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
SQL_DIR = ROOT / "sql"
TABLES = ["trials", "trial_conditions", "trial_interventions", "trial_locations"]

# Explicit schema for the raw records. Why not read_json_auto in production?
#  * Inference depends on the data: if a field never appears in a batch it silently vanishes from the
#    inferred schema and later SQL fails. A declared schema gives the same columns every time.
#  * It documents the contract with the API, and fields NOT listed here (people's names, emails, phones)
#    are never read at all: data minimisation at read time.
# (Use `experiments/explore_schema.sql` to see what read_json_auto infers.)
_DATE = 'STRUCT(date VARCHAR, "type" VARCHAR)'
RAW_COLUMNS = {
    "protocolSection": (
        'STRUCT('
        'identificationModule STRUCT(nctId VARCHAR, briefTitle VARCHAR, officialTitle VARCHAR, '
        'organization STRUCT(fullName VARCHAR, "class" VARCHAR)), '
        'statusModule STRUCT(statusVerifiedDate VARCHAR, overallStatus VARCHAR, lastKnownStatus VARCHAR, whyStopped VARCHAR, '
        f'startDateStruct {_DATE}, primaryCompletionDateStruct {_DATE}, completionDateStruct {_DATE}, '
        f'studyFirstPostDateStruct {_DATE}, lastUpdatePostDateStruct {_DATE}, resultsFirstPostDateStruct {_DATE}), '
        'sponsorCollaboratorsModule STRUCT(leadSponsor STRUCT("name" VARCHAR, "class" VARCHAR), '
        'collaborators STRUCT("name" VARCHAR, "class" VARCHAR)[]), '
        'oversightModule STRUCT(isFdaRegulatedDrug BOOLEAN, isFdaRegulatedDevice BOOLEAN), '
        'conditionsModule STRUCT(conditions VARCHAR[]), '
        'designModule STRUCT(studyType VARCHAR, phases VARCHAR[], '
        'designInfo STRUCT(allocation VARCHAR, interventionModel VARCHAR, primaryPurpose VARCHAR, maskingInfo STRUCT(masking VARCHAR)), '
        'enrollmentInfo STRUCT(count BIGINT, "type" VARCHAR)), '
        'armsInterventionsModule STRUCT(interventions STRUCT("type" VARCHAR, "name" VARCHAR, otherNames VARCHAR[])[]), '
        'contactsLocationsModule STRUCT(locations STRUCT(facility VARCHAR, city VARCHAR, state VARCHAR, country VARCHAR, '
        'status VARCHAR, geoPoint STRUCT(lat DOUBLE, lon DOUBLE))[])'
        ')'
    ),
    "hasResults": "BOOLEAN",
}

SQL_FILES = ["00_macros.sql", "01_trials.sql", "02_conditions.sql", "03_interventions.sql", "04_locations.sql"]


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def sql_literal(path: Path) -> str:
    """Quote a filesystem path as a SQL string literal (COPY does not accept parameters)."""
    return "'" + str(path).replace("'", "''") + "'"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--raw", default=str(ROOT / "data/raw/trials.jsonl"))
    ap.add_argument("--fetch-manifest", default=None, help="defaults to <raw>.manifest.json next to the raw file")
    ap.add_argument("--out-dir", default=str(ROOT / "web/public/data"))
    ap.add_argument("--row-group-size", type=int, default=2048,
                    help="rows per Parquet row group for trials (smaller = finer predicate pushdown)")
    ap.add_argument("--compression", default="zstd", choices=["zstd", "snappy", "gzip", "uncompressed"])
    args = ap.parse_args()

    raw = Path(args.raw)
    out_dir = Path(args.out_dir)
    if not raw.is_file():
        print(f"Raw file not found: {raw}. Run scripts/fetch_trials.py first.", file=sys.stderr)
        return 1
    fetch_manifest_path = Path(args.fetch_manifest) if args.fetch_manifest else raw.with_suffix(".manifest.json")
    fetch_manifest = json.loads(fetch_manifest_path.read_text()) if fetch_manifest_path.is_file() else {}
    out_dir.mkdir(parents=True, exist_ok=True)

    con = duckdb.connect()  # in-memory
    cols = ", ".join(f"'{k}': '{v}'" for k, v in RAW_COLUMNS.items())
    con.execute(
        f"CREATE TABLE raw_studies AS SELECT * FROM read_json(?, format='newline_delimited', "
        f"maximum_object_size=16777216, columns={{{cols}}})",
        [str(raw)],
    )
    raw_count = con.execute("SELECT count(*) FROM raw_studies").fetchone()[0]
    print(f"Read {raw_count} raw records")

    for name in SQL_FILES:
        con.execute((SQL_DIR / name).read_text())

    # Integrity checks: one trials row per raw record, unique NCT IDs, no NULL keys.
    trials_count = con.execute("SELECT count(*) FROM trials").fetchone()[0]
    distinct = con.execute("SELECT count(DISTINCT nct_id) FROM trials").fetchone()[0]
    null_keys = con.execute("SELECT count(*) FROM trials WHERE nct_id IS NULL").fetchone()[0]
    if not (trials_count == raw_count == distinct) or null_keys:
        print(f"Integrity check failed: raw={raw_count} trials={trials_count} distinct={distinct} null_keys={null_keys}",
              file=sys.stderr)
        return 2

    files = {}
    for table in TABLES:
        final = out_dir / f"{table}.parquet"
        tmp = out_dir / f"{table}.parquet.tmp"
        rg = args.row_group_size if table == "trials" else max(args.row_group_size, 20000)
        con.execute(
            f"COPY (SELECT * FROM {table}) TO {sql_literal(tmp)} "
            f"(FORMAT PARQUET, COMPRESSION {args.compression}, ROW_GROUP_SIZE {rg})"
        )
        tmp.replace(final)  # atomic replace; never leave a partial file
        rows = con.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
        cols = [{"name": r[0], "type": r[1]} for r in con.execute(f"DESCRIBE {table}").fetchall()]
        files[table] = {"file": final.name, "rows": rows, "bytes": final.stat().st_size,
                        "sha256": sha256_of(final), "row_group_size": rg, "columns": cols}
        print(f"  {table:<20} {rows:>8} rows  {final.stat().st_size / 1e3:>9.1f} KB")

    manifest = {
        "generated_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "source": fetch_manifest.get("source"),
        "client": fetch_manifest.get("client"),
        "api_version": fetch_manifest.get("api_version"),
        "api_data_timestamp": fetch_manifest.get("api_data_timestamp"),
        "extraction_utc": fetch_manifest.get("extraction_finished_utc"),
        "sampling": fetch_manifest.get("sampling"),
        "raw": {"file": raw.name, "records": raw_count, "bytes": raw.stat().st_size,
                "sha256": fetch_manifest.get("file_sha256") or sha256_of(raw)},
        "parquet": {"compression": args.compression, "tables": files},
        "excluded_on_purpose": ["location and central contacts (names, emails, phones)",
                                "overall officials", "responsible party person names",
                                "full results section"],
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    total = sum(f["bytes"] for f in files.values())
    print(f"\nParquet total {total / 1e6:.2f} MB vs raw JSONL {raw.stat().st_size / 1e6:.1f} MB "
          f"({raw.stat().st_size / total:.1f}x smaller). Manifest: {out_dir / 'manifest.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
