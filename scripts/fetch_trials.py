#!/usr/bin/env python3
"""Download a stratified sample of ClinicalTrials.gov studies as raw JSONL.

Uses the TrialMap client (https://pypi.org/project/trialmap/) for the v2 API:
pagination, retries with backoff, rate limiting and request timeouts come from the
library. Records are written exactly as the API returns them (`raw=True`), one JSON
object per line, so the original source stays preserved.

Sampling: the registry has ~600k studies, far too many for a browser demo. We take a
stratified sample by overall status and, for the large statuses, by study start era,
so rare statuses and old records are represented. It is NOT a statistical random
sample; see docs/methodology.md.

Usage:
    python scripts/fetch_trials.py --limit 14000
    python scripts/fetch_trials.py --limit 300 --out data/raw/smoke   # quick test
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

# Corporate networks often re-sign HTTPS traffic. truststore makes Python use the OS
# certificate store (verification stays ON). Never disable TLS verification instead.
try:
    import truststore

    truststore.inject_into_ssl()
except ImportError:  # optional; the default certifi bundle is used without it
    pass

import trialmap
from trialmap import CTGovClient

# Only these API modules are requested. resultsSection is excluded on purpose (it is
# very large); `hasResults` and the results posting dates in statusModule are kept.
FIELDS = [
    "IdentificationModule",
    "StatusModule",
    "SponsorCollaboratorsModule",
    "ConditionsModule",
    "DesignModule",
    "ArmsInterventionsModule",
    "ContactsLocationsModule",
    "OversightModule",
    "HasResults",
]

# Share of the sample per overall status. Rare statuses are fetched in full if smaller.
STATUS_SHARE = {
    "COMPLETED": 0.32,
    "RECRUITING": 0.18,
    "UNKNOWN": 0.13,
    "TERMINATED": 0.11,
    "ACTIVE_NOT_RECRUITING": 0.085,
    "NOT_YET_RECRUITING": 0.055,
    "WITHDRAWN": 0.05,
    "SUSPENDED": 0.03,
    "ENROLLING_BY_INVITATION": 0.03,
    "NO_LONGER_AVAILABLE": 0.0035,
    "AVAILABLE": 0.0035,
    "APPROVED_FOR_MARKETING": 0.0035,
    "TEMPORARILY_NOT_AVAILABLE": 0.0025,
}
# Start-date eras used to split statuses whose quota is large enough.
ERAS = [
    ("MIN", "2004-12-31"),
    ("2005-01-01", "2009-12-31"),
    ("2010-01-01", "2014-12-31"),
    ("2015-01-01", "2019-12-31"),
    ("2020-01-01", "MAX"),
]
SPLIT_BY_ERA_MIN_QUOTA = 800


def plan_strata(limit: int) -> list[dict]:
    strata = []
    for status, share in STATUS_SHARE.items():
        quota = max(1, round(limit * share))
        if quota >= SPLIT_BY_ERA_MIN_QUOTA:
            per_era = quota // len(ERAS)
            for lo, hi in ERAS:
                strata.append({"status": status, "era": f"{lo}..{hi}", "quota": per_era,
                               "advanced": f"AREA[StartDate]RANGE[{lo},{hi}]"})
        else:
            strata.append({"status": status, "era": "all", "quota": quota, "advanced": None})
    return strata


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--limit", type=int, default=14000, help="approximate total records (default 14000)")
    ap.add_argument("--out", default="data/raw/trials", help="output path prefix (default data/raw/trials)")
    args = ap.parse_args()
    if not 50 <= args.limit <= 50000:
        ap.error("--limit must be between 50 and 50000")

    out_jsonl = Path(args.out + ".jsonl")
    out_manifest = Path(args.out + ".manifest.json")
    out_jsonl.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_jsonl.with_suffix(".jsonl.tmp")

    seen: set[str] = set()
    results = []
    started = datetime.now(UTC)

    with CTGovClient() as ct, tmp.open("w", encoding="utf-8") as fh:
        api = ct.version()
        print(f"ClinicalTrials.gov API {api.get('apiVersion')} data timestamp {api.get('dataTimestamp')}")
        for s in plan_strata(args.limit):
            got = dup = 0
            error = None
            try:
                kwargs = {"filter_overall_status": [s["status"]], "fields": FIELDS,
                          "max_studies": s["quota"], "raw": True}
                if s["advanced"]:
                    kwargs["filter_advanced"] = s["advanced"]
                for study in ct.iter_studies(**kwargs):
                    nct = study["protocolSection"]["identificationModule"]["nctId"]
                    if nct in seen:
                        dup += 1
                        continue
                    seen.add(nct)
                    fh.write(json.dumps(study, ensure_ascii=False, separators=(",", ":")) + "\n")
                    got += 1
            except Exception as exc:  # noqa: BLE001  (deliberate) one failed stratum must not abort the download; it is recorded in the manifest
                error = f"{type(exc).__name__}: {exc}"
                print(f"  ! {s['status']} {s['era']}: {error}", file=sys.stderr)
            results.append({**{k: s[k] for k in ("status", "era", "quota")}, "fetched": got,
                            "duplicates_skipped": dup, "error": error})
            print(f"  {s['status']:<26} {s['era']:<24} quota={s['quota']:<5} fetched={got}")

    if not seen:
        tmp.unlink(missing_ok=True)
        print("No records fetched; nothing written.", file=sys.stderr)
        return 1
    os.replace(tmp, out_jsonl)  # atomic: never leave a half-written file in place

    manifest = {
        "source": "ClinicalTrials.gov API v2 (https://clinicaltrials.gov/data-api/about-api)",
        "client": f"trialmap {getattr(trialmap, '__version__', 'unknown')} (https://pypi.org/project/trialmap/)",
        "api_version": api.get("apiVersion"),
        "api_data_timestamp": api.get("dataTimestamp"),
        "extraction_started_utc": started.isoformat(timespec="seconds"),
        "extraction_finished_utc": datetime.now(UTC).isoformat(timespec="seconds"),
        "requested_limit": args.limit,
        "records_written": len(seen),
        "requested_fields": FIELDS,
        "sampling": "stratified by overall status (and start-date era for large statuses); "
                    "first N results per stratum in API default order; not a random sample",
        "strata": results,
        "file": out_jsonl.name,
        "file_bytes": out_jsonl.stat().st_size,
        "file_sha256": sha256_of(out_jsonl),
    }
    out_manifest.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nWrote {len(seen)} records to {out_jsonl} ({manifest['file_bytes'] / 1e6:.1f} MB)")
    failed = [r for r in results if r["error"]]
    if failed:
        print(f"WARNING: {len(failed)} stratum(s) failed; see {out_manifest}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
