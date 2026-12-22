#!/usr/bin/env python3
"""Measure how Parquet layout choices change file size and how much a filter can skip.

Builds several variants of trials.parquet from the raw JSONL (via sql/01_trials.sql) in a temp
directory and reports: file size, number of row groups, and how many row groups a filter on
(overall_status, phase) could skip using only the row-group min/max statistics.

    python experiments/measure_layout.py
"""
import json
import statistics
import tempfile
import time
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data/raw/trials.jsonl"
SQL = ROOT / "sql"

con = duckdb.connect()
con.execute("CREATE TABLE raw_studies AS SELECT * FROM read_json_auto(?, format='newline_delimited', maximum_object_size=16777216, sample_size=-1)", [str(RAW)])
con.execute((SQL / "00_macros.sql").read_text())
con.execute((SQL / "01_trials.sql").read_text())          # table `trials`, already sorted by status, phase
con.execute("CREATE TABLE trials_unsorted AS SELECT * FROM trials ORDER BY hash(nct_id)")  # a deliberately unsorted layout

out = {"raw_jsonl_bytes": RAW.stat().st_size, "rows": con.execute("SELECT count(*) FROM trials").fetchone()[0], "variants": []}
tmp = Path(tempfile.mkdtemp(prefix="tw_layout_"))

def variant(name, table, codec, rg):
    f = tmp / f"{name}.parquet"
    con.execute(f"COPY (SELECT * FROM {table}) TO '{f}' (FORMAT PARQUET, COMPRESSION {codec}, ROW_GROUP_SIZE {rg})")
    n_groups = con.execute(f"SELECT count(DISTINCT row_group_id) FROM parquet_metadata('{f}')").fetchone()[0]
    # Row groups that cannot contain overall_status='RECRUITING' AND phase='Phase 3', judged only from min/max stats.
    can_skip = con.execute(f"""
        WITH s AS (
          SELECT row_group_id,
                 max(CASE WHEN path_in_schema='overall_status' THEN stats_min END) AS st_min,
                 max(CASE WHEN path_in_schema='overall_status' THEN stats_max END) AS st_max,
                 max(CASE WHEN path_in_schema='phase' THEN stats_min END) AS ph_min,
                 max(CASE WHEN path_in_schema='phase' THEN stats_max END) AS ph_max
          FROM parquet_metadata('{f}') GROUP BY row_group_id)
        SELECT count(*) FILTER (WHERE 'RECRUITING' < st_min OR 'RECRUITING' > st_max OR 'Phase 3' < ph_min OR 'Phase 3' > ph_max) FROM s""").fetchone()[0]
    times = []
    for _ in range(15):
        t = time.perf_counter()
        con.execute(f"SELECT count(*) FROM '{f}' WHERE overall_status='RECRUITING' AND phase='Phase 3'").fetchall()
        times.append((time.perf_counter() - t) * 1000)
    out["variants"].append({"name": name, "codec": codec, "row_group_size": rg, "bytes": f.stat().st_size,
                            "row_groups": n_groups, "row_groups_skippable_by_stats": can_skip,
                            "median_filter_query_ms": round(statistics.median(times), 2)})

for codec in ["uncompressed", "snappy", "zstd"]:
    variant(f"sorted_{codec}_rg2048", "trials", codec, 2048)
variant("unsorted_zstd_rg2048", "trials_unsorted", "zstd", 2048)
variant("sorted_zstd_rg512", "trials", "zstd", 512)
variant("sorted_zstd_rg122880", "trials", "zstd", 122880)

print(json.dumps(out, indent=2))
(ROOT / "docs/layout-measurements.json").write_text(json.dumps(out, indent=2))
