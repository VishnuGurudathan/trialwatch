import { Link } from "react-router-dom";
import { OVERVIEW_CHARTS, OVERVIEW_METRICS, dqFlagTotal } from "../../application/queries";
import { reviewRules } from "../../domain/dataQuality";
import { useEngineState } from "../engine-context";
import { useQuery } from "../hooks/useQuery";
import { Chart, hbarOption } from "../components/Chart";
import { QueryPanel } from "../components/QueryPanel";
import { PageHeader, fmt, fmtBytes, label } from "../components/Bits";

function Metric({ title, value, hint, to }: { title: string; value: unknown; hint: string; to?: string }) {
  const body = (
    <div className="h-full rounded-lg border border-slate-200 bg-white p-4 hover:border-brand-600">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</p>
      <p className="tabular mt-1 text-2xl font-semibold text-slate-900">{value == null ? "…" : fmt(value)}</p>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

function Metrics() {
  const m = useQuery(OVERVIEW_METRICS.sql);
  const f = useQuery(dqFlagTotal().sql);
  const r = m.data?.rows[0];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <Metric title="Total trials" value={r?.total} hint="Records in this sample" />
      <Metric title="Recruiting" value={r?.recruiting} hint="overallStatus = RECRUITING" to="/explorer?status=RECRUITING" />
      <Metric title="Completed" value={r?.completed} hint="overallStatus = COMPLETED" to="/explorer?status=COMPLETED" />
      <Metric title="Results posted" value={r?.with_results} hint="hasResults = true" />
      <Metric title="Review flags" value={f.data?.rows[0]?.flagged} hint={`Matched 1+ of ${reviewRules.length} review rules. A prompt to look, not an error count.`} to="/quality" />
    </div>
  );
}

export default function Overview() {
  const s = useEngineState();
  const manifest = s.phase === "ready" ? s.manifest : null;
  const info = s.phase === "ready" ? s.engine.info() : null;
  const total = manifest ? Object.values(manifest.parquet.tables).reduce((a, t) => a + t.bytes, 0) : 0;

  return (
    <>
      <PageHeader title="Overview" subtitle="A sample of ClinicalTrials.gov registry records, analysed with SQL that runs entirely in your browser. Every number and chart below comes from a live DuckDB-Wasm query. Use Show SQL on any card to see it." />
      <Metrics />

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {[
          ["1. Fetch", "Python + the TrialMap client download raw trial records from the ClinicalTrials.gov API into JSONL."],
          ["2. Transform", "DuckDB reads the nested JSON, flattens it with SQL and writes compressed Parquet files."],
          ["3. Query", "Your browser loads the Parquet files and DuckDB-Wasm answers SQL locally. No query server."],
        ].map(([t, d]) => (
          <div key={t} className="rounded-lg border border-slate-200 bg-white p-3"><p className="font-semibold text-slate-900">{t}</p><p className="mt-0.5 text-slate-600">{d}</p></div>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {OVERVIEW_CHARTS.map((q) => (
          <QueryPanel key={q.id} q={q}>
            {(r) => <Chart ariaLabel={q.title} height={Math.max(180, r.rows.length * 24 + 16)}
              option={hbarOption(r.rows.map((x) => ({ label: q.id === "by-status" || q.id === "by-type" ? label(x.label) : String(x.label), value: Number(x.value) })))} />}
          </QueryPanel>
        ))}
      </div>

      <section className="mt-4 rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-2 font-semibold text-slate-900">Dataset information</h2>
        {manifest ? (
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            {([
              ["Source", manifest.source ?? "n/a"],
              ["Client", manifest.client ?? "n/a"],
              ["Extraction date (UTC)", manifest.extraction_utc ?? "n/a"],
              ["Registry data timestamp", manifest.api_data_timestamp ?? "n/a"],
              ["Records", `${manifest.raw.records.toLocaleString()} trials, ${Object.values(manifest.parquet.tables).reduce((a, t) => a + t.rows, 0).toLocaleString()} rows in 4 tables`],
              ["Dataset size", `${fmtBytes(total)} Parquet (${manifest.parquet.compression.toUpperCase()}) from ${fmtBytes(manifest.raw.bytes)} raw JSONL`],
              ["Formats", "JSONL (raw) → Parquet (analytical) → DuckDB-Wasm"],
              ["Engine", info ? `DuckDB ${info.duckdbVersion} (${info.bundle} bundle), Parquet downloaded once and checksum-verified` : "n/a"],
            ] as [string, string][]).map(([k, v]) => (
              <div key={k}><dt className="text-xs uppercase tracking-wide text-slate-500">{k}</dt><dd className="break-words text-slate-800">{v}</dd></div>
            ))}
          </dl>
        ) : null}
        <p className="mt-3 text-xs text-slate-500">This is a stratified sample, not the full registry and not a random sample. Flags and statistics are analytical aids, not statements about any trial's quality. Not medical, clinical or regulatory advice. See <Link className="text-brand-700 underline" to="/data">Data &amp; Downloads</Link>.</p>
      </section>
    </>
  );
}
