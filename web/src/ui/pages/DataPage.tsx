import { DICTIONARY } from "../../domain/dictionary";
import { useEngineState } from "../engine-context";
import { Badge, PageHeader, fmtBytes } from "../components/Bits";

export default function DataPage() {
  const s = useEngineState();
  if (s.phase !== "ready") return null;
  const m = s.manifest;
  const info = s.engine.info();
  const base = import.meta.env.BASE_URL + "data/";
  return (
    <>
      <PageHeader title="Data & Downloads" subtitle="What is in the dataset, where each field comes from, and the files themselves. Nothing here is hidden: the same Parquet files the app queries are downloadable." />

      <section className="mb-4 rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-2 font-semibold text-slate-900">Downloads</h2>
        <table className="w-full text-left text-[13px]">
          <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-1">File</th><th>Rows</th><th>Size</th><th>SHA-256</th></tr></thead>
          <tbody>
            {Object.entries(m.parquet.tables).map(([name, t]) => (
              <tr key={name} className="border-t border-slate-100">
                <td className="py-1.5"><a className="font-mono text-brand-700 hover:underline" href={base + t.file} download>{t.file}</a></td>
                <td className="tabular">{t.rows.toLocaleString()}</td><td className="tabular">{fmtBytes(t.bytes)}</td>
                <td className="font-mono text-xs text-slate-500" title={t.sha256}>{t.sha256.slice(0, 16)}…</td>
              </tr>
            ))}
            <tr className="border-t border-slate-100"><td className="py-1.5"><a className="font-mono text-brand-700 hover:underline" href={base + "manifest.json"} download>manifest.json</a></td><td /><td /><td className="text-xs text-slate-500">dataset description</td></tr>
          </tbody>
        </table>
        <p className="mt-2 text-xs text-slate-500">The app verifies each file against these checksums before using it. Raw JSONL ({fmtBytes(m.raw.bytes)}) is produced by the pipeline and is not served.</p>
      </section>

      <section className="mb-4 rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-2 font-semibold text-slate-900">How this sample was built</h2>
        <ul className="list-disc space-y-1 pl-5 text-slate-700">
          <li>Source: {m.source}. Fetched with {m.client}.</li>
          <li>Registry data timestamp {m.api_data_timestamp}; extracted {m.extraction_utc} (UTC). API version {m.api_version}.</li>
          <li>Sampling: {m.sampling}.</li>
          <li>Left out on purpose (data minimisation): {m.excluded_on_purpose.join("; ")}.</li>
          <li>Missing values stay empty. Month-only dates keep their precision. ACTUAL and ESTIMATED dates are kept separate.</li>
          <li>Engine: DuckDB {info?.duckdbVersion} ({info?.bundle} bundle). The four Parquet files ({info ? fmtBytes(info.datasetBytes) : ""}) are downloaded once at start-up, verified against the checksums above, and queried from memory.</li>
        </ul>
        <p className="mt-3 text-xs text-slate-500">Limitations: not the full registry; not a random sample; registry records are self-reported by sponsors; our flags are analytical rules, not findings about any study. This is not medical, clinical or regulatory advice.</p>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="mb-3 font-semibold text-slate-900">Data dictionary</h2>
        {Object.entries(m.parquet.tables).map(([name, t]) => (
          <details key={name} className="mb-2" open={name === "trials"}>
            <summary className="cursor-pointer font-mono text-[13px] font-medium">{name} <span className="text-slate-400">({t.columns.length} columns, {t.rows.toLocaleString()} rows)</span></summary>
            <div className="mt-2 overflow-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-1">Column</th><th>Type</th><th>Source in API JSON</th><th>Meaning</th></tr></thead>
                <tbody>
                  {t.columns.map((c) => { const d = DICTIONARY[name]?.[c.name]; return (
                    <tr key={c.name} className="border-t border-slate-100 align-top">
                      <td className="py-1 font-mono">{c.name}</td><td className="font-mono text-xs text-slate-500">{c.type.toLowerCase()}</td>
                      <td className="font-mono text-xs text-slate-600">{d?.[0] ?? ""}</td><td>{d?.[1] ?? <Badge>undocumented</Badge>}</td>
                    </tr>); })}
                </tbody>
              </table>
            </div>
          </details>
        ))}
      </section>
    </>
  );
}
