import { NavLink, Outlet } from "react-router-dom";
import { useEngineState } from "../engine-context";
import { Spinner } from "./Bits";

const NAV = [
  { to: "/", label: "Overview", end: true },
  { to: "/explorer", label: "Trial Explorer" },
  { to: "/insights", label: "Insights" },
  { to: "/quality", label: "Data Quality" },
  { to: "/sql", label: "SQL Playground" },
  { to: "/data", label: "Data & Downloads" },
];

function Status() {
  const s = useEngineState();
  if (s.phase === "loading") return <Spinner text={s.detail} />;
  if (s.phase === "error") return <p className="text-red-700">DuckDB-Wasm failed to start</p>;
  const info = s.engine.info();
  return (
    <div className="space-y-1 text-xs text-slate-600">
      <p className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-500" />DuckDB-Wasm {info?.duckdbVersion} ready</p>
      <p>{s.manifest.parquet.tables["trials"]?.rows.toLocaleString()} trials, snapshot {(s.manifest.api_data_timestamp ?? "").slice(0, 10)}</p>
      <p>Extracted {(s.manifest.extraction_utc ?? "").slice(0, 10)}</p>
    </div>
  );
}

export function Layout() {
  const s = useEngineState();
  return (
    <div className="flex min-h-full flex-col md:flex-row">
      <aside className="shrink-0 border-b border-slate-200 bg-white md:w-56 md:border-b-0 md:border-r">
        <div className="px-4 py-4">
          <p className="text-lg font-semibold text-slate-900">TrialWatch</p>
          <p className="text-xs text-slate-500">ClinicalTrials.gov explorer powered by DuckDB-Wasm</p>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:pb-0" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end}
              className={({ isActive }) => `whitespace-nowrap rounded-md px-3 py-1.5 font-medium ${isActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100"}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="hidden border-t border-slate-200 px-4 py-3 md:block"><Status /></div>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        <div className="mx-auto max-w-6xl">
          {s.phase === "error" ? (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">
              <p className="font-semibold">TrialWatch could not start.</p>
              <p className="mt-1 whitespace-pre-wrap font-mono text-xs">{s.error}</p>
              <p className="mt-2 text-sm">Check that the dataset exists in <code>web/public/data</code> (run the pipeline) and that your browser supports WebAssembly.</p>
            </div>
          ) : s.phase === "loading" ? (
            <div className="py-24 text-center"><Spinner text={s.detail + "…"} /></div>
          ) : <Outlet />}
        </div>
      </main>
    </div>
  );
}
