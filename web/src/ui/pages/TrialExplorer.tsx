import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FILTER_OPTIONS, explorerQuery, isSortKey, trialDetailQueries, type SortKey } from "../../application/queries";
import { EMPTY_FILTER, registryUrl, type Row, type TrialFilter } from "../../domain/types";
import { useQuery } from "../hooks/useQuery";
import { Badge, Empty, ErrorBox, PageHeader, Pager, Spinner, btnGhost, fmt, inputCls, label } from "../components/Bits";
import { Combobox } from "../components/Combobox";
import { DataTable, type Col } from "../components/DataTable";

const PAGE_SIZE = 25;
const csv = (s: string | null) => (s ? s.split("|").filter(Boolean) : []);

function MultiSelect({ title, options, value, onChange }: { title: string; options: { v: string; n: number }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <details className="relative">
      <summary className={`${inputCls} cursor-pointer list-none`}>{title}{value.length ? ` (${value.length})` : ""}</summary>
      <div className="absolute z-20 mt-1 max-h-64 w-64 overflow-auto rounded-md border border-slate-200 bg-white p-1 shadow-sm">
        {options.map((o) => (
          <label key={o.v} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-brand-50">
            <input type="checkbox" checked={value.includes(o.v)} onChange={(e) => onChange(e.target.checked ? [...value, o.v] : value.filter((x) => x !== o.v))} />
            <span className="flex-1 truncate">{label(o.v) || o.v}</span><span className="tabular text-xs text-slate-500">{fmt(o.n)}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

function Field({ k, v }: { k: string; v: unknown }) {
  if (v == null || v === "") return null;
  return <div><dt className="text-xs uppercase tracking-wide text-slate-500">{k}</dt><dd className="break-words">{Array.isArray(v) ? v.join(", ") : String(v)}</dd></div>;
}

function TrialDetail({ nct, onClose }: { nct: string; onClose: () => void }) {
  const q = useMemo(() => trialDetailQueries(nct), [nct]);
  const t = useQuery(q.trial.sql, q.trial.params);
  const c = useQuery(q.conditions.sql, q.conditions.params);
  const iv = useQuery(q.interventions.sql, q.interventions.params);
  const loc = useQuery(q.locations.sql, q.locations.params);
  const sites = useQuery(q.siteCount.sql, q.siteCount.params);
  const r = t.data?.rows[0];
  const url = registryUrl(nct);
  const date = (d: string, p: string, ty: string) => r?.[d] ? `${String(r[d]).slice(0, p === "month" ? 7 : 10)}${r[ty] ? ` (${String(r[ty]).toLowerCase()})` : " (type not specified)"}` : null;
  return (
    <div className="fixed inset-0 z-30 flex justify-end bg-slate-900/30" onClick={onClose}>
      <aside role="dialog" aria-label={`Trial ${nct}`} className="h-full w-full max-w-xl overflow-auto bg-white p-5 shadow-lg" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div><p className="font-mono text-sm text-slate-500">{nct}</p><h2 className="text-lg font-semibold text-slate-900">{String(r?.brief_title ?? "")}</h2></div>
          <button className={btnGhost} onClick={onClose}>Close</button>
        </div>
        {t.loading && <Spinner />}
        {t.error && <ErrorBox message={t.error} />}
        {t.data && !r && <Empty title="Trial not found in this dataset" />}
        {r && (
          <>
            {url && <a className="mb-3 inline-block text-brand-700 underline" href={url} target="_blank" rel="noopener noreferrer">Open the original record on ClinicalTrials.gov ↗</a>}
            <dl className="grid gap-3 sm:grid-cols-2">
              <Field k="Official title" v={r.official_title} />
              <Field k="Status" v={label(r.overall_status)} />
              <Field k="Last known status (registry field)" v={label(r.last_known_status)} />
              <Field k="Why stopped" v={r.why_stopped} />
              <Field k="Study type" v={label(r.study_type)} />
              <Field k="Phase" v={r.phase} />
              <Field k="Lead sponsor" v={r.lead_sponsor} />
              <Field k="Sponsor class" v={r.lead_sponsor_class} />
              <Field k="Collaborators" v={r.collaborators} />
              <Field k="Enrollment" v={r.enrollment_count != null ? `${fmt(r.enrollment_count)}${r.enrollment_type ? ` (${String(r.enrollment_type).toLowerCase()})` : ""}` : null} />
              <Field k="Start" v={date("start_date", String(r.start_date_precision), "start_date_type")} />
              <Field k="Primary completion" v={date("primary_completion_date", String(r.primary_completion_date_precision), "primary_completion_date_type")} />
              <Field k="Completion" v={date("completion_date", String(r.completion_date_precision), "completion_date_type")} />
              <Field k="Status verified" v={r.status_verified_date ? String(r.status_verified_date).slice(0, 7) : null} />
              <Field k="Last update posted" v={r.last_update_post_date} />
              <Field k="Results posted" v={r.has_results ? `Yes${r.results_first_post_date ? `, first posted ${r.results_first_post_date}` : ""}` : "No"} />
            </dl>
            <h3 className="mt-4 font-semibold">Conditions</h3>
            <p className="flex flex-wrap gap-1 pt-1">{c.data?.rows.length ? c.data.rows.map((x, i) => <Badge key={i}>{String(x.condition)}</Badge>) : <span className="text-slate-500">None listed</span>}</p>
            <h3 className="mt-4 font-semibold">Interventions</h3>
            {iv.data?.rows.length ? <ul className="list-disc pl-5">{iv.data.rows.map((x, i) => <li key={i}>{label(x.intervention_type)}: {String(x.intervention_name)}</li>)}</ul> : <p className="text-slate-500">None listed</p>}
            <h3 className="mt-4 font-semibold">Locations ({fmt(sites.data?.rows[0]?.n ?? 0)})</h3>
            {loc.data?.rows.length ? (
              <DataTable rows={loc.data.rows} cols={[{ key: "facility", header: "Facility" }, { key: "city", header: "City" }, { key: "state", header: "State" }, { key: "country", header: "Country" }]} />
            ) : <p className="text-slate-500">No sites listed</p>}
            {Number(sites.data?.rows[0]?.n ?? 0) > 100 && <p className="mt-1 text-xs text-slate-500">Showing the first 100 sites.</p>}
          </>
        )}
      </aside>
    </div>
  );
}

export default function TrialExplorer() {
  const [sp, setSp] = useSearchParams();
  const filter: TrialFilter = useMemo(() => ({
    q: sp.get("q") ?? "", statuses: csv(sp.get("status")), studyTypes: csv(sp.get("type")), phases: csv(sp.get("phase")),
    condition: sp.get("cond") ?? "", sponsor: sp.get("sponsor") ?? "", country: sp.get("country") ?? "",
  }), [sp]);
  const sortParam = sp.get("sort") ?? "nct_id";
  const sort: SortKey = isSortKey(sortParam) ? sortParam : "nct_id";
  const desc = sp.get("desc") === "1";
  const page = Math.max(0, Number(sp.get("page") ?? 0) || 0);
  const trial = sp.get("trial");

  const [qText, setQText] = useState(filter.q);
  useEffect(() => setQText(filter.q), [filter.q]);

  const update = useCallback((patch: Record<string, string | null>) => {
    setSp((old) => {
      const n = new URLSearchParams(old);
      for (const [k, v] of Object.entries(patch)) v ? n.set(k, v) : n.delete(k);
      if (!("page" in patch)) n.delete("page");
      return n;
    }, { replace: true });
  }, [setSp]);

  useEffect(() => { const t = setTimeout(() => qText !== filter.q && update({ q: qText.trim() || null }), 300); return () => clearTimeout(t); }, [qText, filter.q, update]);

  const statuses = useQuery(FILTER_OPTIONS.statuses);
  const types = useQuery(FILTER_OPTIONS.studyTypes);
  const phases = useQuery(FILTER_OPTIONS.phases);
  const opt = (d: typeof statuses.data) => (d?.rows ?? []).map((r) => ({ v: String(r.v), n: Number(r.n) }));

  const built = useMemo(() => explorerQuery(filter, sort, desc, page, PAGE_SIZE), [filter, sort, desc, page]);
  const res = useQuery(built.sql, built.params);
  const total = Number(res.data?.rows[0]?.total_count ?? 0);
  const active = JSON.stringify(filter) !== JSON.stringify(EMPTY_FILTER);

  const cols: Col[] = [
    { key: "nct_id", header: "NCT ID", sortKey: "nct_id", render: (r) => <button className="font-mono text-brand-700 hover:underline" onClick={() => update({ trial: String(r.nct_id) })}>{String(r.nct_id)}</button> },
    { key: "brief_title", header: "Trial title", sortKey: "title", render: (r) => <span className="line-clamp-2">{String(r.brief_title ?? "")}</span> },
    { key: "study_type", header: "Study type", sortKey: "study_type", render: (r) => label(r.study_type) },
    { key: "phase", header: "Phase", sortKey: "phase", render: (r) => String(r.phase ?? "") },
    { key: "overall_status", header: "Status", sortKey: "status", render: (r) => <Badge tone={r.overall_status === "RECRUITING" ? "green" : "slate"}>{label(r.overall_status)}</Badge> },
    { key: "lead_sponsor", header: "Lead sponsor", sortKey: "sponsor", render: (r) => <span className="line-clamp-2">{String(r.lead_sponsor ?? "")}</span> },
    { key: "completion_date", header: "Study completion", sortKey: "completion", render: (r: Row) => (r.completion_date ? String(r.completion_date).slice(0, r.completion_date_precision === "month" ? 7 : 10) : "") },
  ];

  return (
    <>
      <PageHeader title="Trial Explorer" subtitle="Search and filter the records. Every search runs as a parameterised DuckDB SQL query in your browser." />
      <div className="mb-3 grid gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2 lg:col-span-4"><input className={inputCls} type="search" placeholder="Search by NCT ID (NCT01234567) or words in the title" aria-label="Search" value={qText} onChange={(e) => setQText(e.target.value)} maxLength={200} /></div>
        <MultiSelect title="Status" options={opt(statuses.data)} value={filter.statuses} onChange={(v) => update({ status: v.join("|") || null })} />
        <MultiSelect title="Study type" options={opt(types.data)} value={filter.studyTypes} onChange={(v) => update({ type: v.join("|") || null })} />
        <MultiSelect title="Phase" options={opt(phases.data)} value={filter.phases} onChange={(v) => update({ phase: v.join("|") || null })} />
        <Combobox kind="country" value={filter.country} onChange={(v) => update({ country: v || null })} placeholder="Country" />
        <div className="sm:col-span-1 lg:col-span-2"><Combobox kind="condition" value={filter.condition} onChange={(v) => update({ cond: v || null })} placeholder="Condition" /></div>
        <div className="sm:col-span-1 lg:col-span-2"><Combobox kind="sponsor" value={filter.sponsor} onChange={(v) => update({ sponsor: v || null })} placeholder="Lead sponsor" /></div>
        {active && <div className="sm:col-span-2 lg:col-span-4"><Link className="text-brand-700 underline" to="/explorer">Clear all filters</Link></div>}
      </div>

      {res.error && <ErrorBox message={res.error} />}
      {res.loading && !res.data && <Spinner text="Searching" />}
      {res.data && res.data.rows.length === 0 && <Empty title="No trials match these filters" hint="Try removing a filter or searching different words." />}
      {res.data && res.data.rows.length > 0 && (
        <>
          <DataTable rows={res.data.rows} cols={cols} sort={{ key: sort, desc }} onSort={(k) => update({ sort: k, desc: sort === k && !desc ? "1" : null })} />
          <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={(p) => update({ page: p ? String(p) : null })} />
        </>
      )}
      {trial && <TrialDetail nct={trial} onClose={() => update({ trial: null, page: sp.get("page") })} />}
    </>
  );
}
