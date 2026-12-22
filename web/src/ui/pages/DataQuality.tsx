import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CATEGORIES, RULES, reviewRules, ruleById } from "../../domain/dataQuality";
import { toCsv } from "../../domain/csv";
import { dqCountsQuery, dqExportQuery, dqRateBySponsorClass, dqRecordsQuery } from "../../application/queries";
import { downloadBlob } from "../download";
import { useEngineState } from "../engine-context";
import { useQuery } from "../hooks/useQuery";
import { Badge, Empty, ErrorBox, PageHeader, Pager, Spinner, btnGhost, fmt, label } from "../components/Bits";
import { DataTable } from "../components/DataTable";
import { QueryPanel } from "../components/QueryPanel";
import { Chart, hbarOption } from "../components/Chart";

const PAGE_SIZE = 25;
const DEFAULT_RULES = reviewRules.map((r) => r.id);

export default function DataQuality() {
  const eng = useEngineState();
  const [sp, setSp] = useSearchParams();
  const selected = useMemo(() => (sp.has("rules") ? sp.get("rules")!.split("|").filter((id) => ruleById(id)) : DEFAULT_RULES), [sp]);
  const page = Math.max(0, Number(sp.get("page") ?? 0) || 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const setRules = (ids: string[]) => setSp((o) => { const n = new URLSearchParams(o); n.set("rules", ids.join("|")); n.delete("page"); return n; }, { replace: true });
  const toggle = (id: string) => setRules(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  const counts = dqCountsQuery();
  const c = useQuery(counts.sql);
  const row = c.data?.rows[0];
  const built = useMemo(() => dqRecordsQuery(selected, page, PAGE_SIZE), [selected, page]);
  const recs = useQuery(built.sql, built.params);
  const total = Number(recs.data?.rows[0]?.total_count ?? 0);

  const download = async (kind: "csv" | "parquet") => {
    if (eng.phase !== "ready") return;
    setBusy(kind); setExportError(null);
    try {
      const sql = dqExportQuery(selected);
      if (kind === "csv") { const r = await eng.engine.query(sql, [], { maxRows: 100_000, timeoutMs: 60_000 }); downloadBlob(toCsv(r.columns, r.rows), "trialwatch-review-flags.csv", "text/csv;charset=utf-8"); }
      else downloadBlob(await eng.engine.exportParquet(sql), "trialwatch-review-flags.parquet", "application/octet-stream");
    } catch (e) { setExportError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  return (
    <>
      <PageHeader title="Data Quality" subtitle="Records that may deserve a manual look. A flag is a prompt to check the registry record, never proof that anything is wrong." />
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 text-slate-700">
        <Badge tone="blue">Registry</Badge> uses a field or status the registry itself publishes.
        <Badge tone="amber">TrialWatch rule</Badge> is our own analytical rule, defined in plain SQL (see <em>Show SQL</em> below).
        <span className="text-slate-500">Counts are measured against the dataset snapshot date, so they do not change from day to day.</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <section className="rounded-lg border border-slate-200 bg-white p-3">
          <h2 className="mb-2 font-semibold text-slate-900">Review categories</h2>
          {c.error && <ErrorBox message={c.error} />}
          {c.loading && !row && <Spinner />}
          {row && CATEGORIES.map((cat) => {
            const rules = RULES.filter((r) => r.category === cat.id);
            return (
              <div key={cat.id} className="mb-3">
                <p className="font-medium text-slate-900">{cat.label}</p>
                <p className="mb-1 text-xs text-slate-500">{cat.blurb}</p>
                {rules.map((r) => (
                  <label key={r.id} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-slate-50" title={r.explain}>
                    <input className="mt-1" type="checkbox" checked={selected.includes(r.id)} onChange={() => toggle(r.id)} />
                    <span className="flex-1">
                      <span className="block leading-tight">{r.label}</span>
                      <Badge tone={r.kind === "registry" ? "blue" : "amber"}>{r.kind === "registry" ? "Registry" : "TrialWatch rule"}</Badge>
                      {r.informational && <span className="ml-1 text-xs text-slate-500">informational</span>}
                    </span>
                    <span className="tabular font-medium">{fmt(row[r.id])}</span>
                  </label>
                ))}
              </div>
            );
          })}
          <div className="flex gap-2 text-xs"><button className="text-brand-700 underline" onClick={() => setRules(DEFAULT_RULES)}>Select all flags</button><button className="text-brand-700 underline" onClick={() => setRules([])}>Clear</button></div>
        </section>

        <div className="min-w-0 space-y-4">
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900">Matching records {recs.data && <span className="font-normal text-slate-500">({fmt(total)})</span>}</h2>
              <div className="flex gap-2">
                <button className={btnGhost} disabled={busy !== null || !selected.length} onClick={() => void download("csv")}>{busy === "csv" ? "Preparing…" : "Download CSV"}</button>
                <button className={btnGhost} disabled={busy !== null || !selected.length} onClick={() => void download("parquet")}>{busy === "parquet" ? "Preparing…" : "Download Parquet"}</button>
              </div>
            </div>
            {exportError && <ErrorBox message={exportError} />}
            {recs.error && <ErrorBox message={recs.error} />}
            {!selected.length && <Empty title="No category selected" hint="Choose at least one check on the left." />}
            {selected.length > 0 && recs.data && recs.data.rows.length === 0 && <Empty title="No records match the selected checks" hint="That is a valid result: none of the selected rules found a record." />}
            {recs.data && recs.data.rows.length > 0 && (
              <>
                <DataTable rows={recs.data.rows} cols={[
                  { key: "nct_id", header: "NCT ID", render: (r) => <Link className="font-mono text-brand-700 hover:underline" to={`/explorer?trial=${String(r.nct_id)}`}>{String(r.nct_id)}</Link> },
                  { key: "brief_title", header: "Title", render: (r) => <span className="line-clamp-2">{String(r.brief_title ?? "")}</span> },
                  { key: "overall_status", header: "Status", render: (r) => label(r.overall_status) },
                  { key: "reasons", header: "Why it was flagged", render: (r) => (
                    <ul className="space-y-1">{(r.reasons as string[]).map((id) => { const rule = ruleById(id); return <li key={id}><Badge tone={rule?.kind === "registry" ? "blue" : "amber"}>{rule?.kind === "registry" ? "Registry" : "Rule"}</Badge> <span title={rule?.explain}>{rule?.label ?? id}</span></li>; })}</ul>) },
                ]} />
                <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => setSp((o) => { const n = new URLSearchParams(o); p ? n.set("page", String(p)) : n.delete("page"); return n; }, { replace: true })} />
              </>
            )}
          </section>

          <QueryPanel q={dqRateBySponsorClass()}>
            {(r) => <Chart ariaLabel="Review-flag rate by sponsor class" height={Math.max(160, r.rows.length * 28 + 16)} option={hbarOption(r.rows.map((x) => ({ label: `${String(x.label)} (${fmt(x.trials)})`, value: Number(x.flagged_pct) })))} />}
          </QueryPanel>
          <QueryPanel q={counts}>{(r) => <p className="text-xs text-slate-500">One pass over {fmt(r.rows[0]?.total)} records computes all {RULES.length} counts using <code>count(*) FILTER (WHERE …)</code>.</p>}</QueryPanel>
        </div>
      </div>
    </>
  );
}
