import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { NamedQuery } from "../../application/queries";
import type { QueryResult } from "../../domain/types";
import { useQuery } from "../hooks/useQuery";
import { ErrorBox, Spinner, btnGhost } from "./Bits";

/** A titled card that runs one named query, shows its SQL on demand, and links to the playground. */
export function QueryPanel({ q, children, className = "" }: { q: NamedQuery; children: (r: QueryResult) => ReactNode; className?: string }) {
  const { data, error, loading } = useQuery(q.sql);
  const [open, setOpen] = useState(false);
  return (
    <section className={`rounded-lg border border-slate-200 bg-white p-4 ${className}`}>
      <header className="mb-2 flex items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">{q.title}</h2>
          {q.note && <p className="mt-0.5 text-xs text-slate-500">{q.note}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
          {data && <span className="tabular" title="Query time inside DuckDB-Wasm">{data.elapsedMs.toFixed(0)} ms</span>}
          <button className="rounded px-1.5 py-0.5 text-brand-700 hover:bg-brand-50" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? "Hide SQL" : "Show SQL"}
          </button>
        </div>
      </header>
      {open && (
        <div className="mb-3">
          <pre className="max-h-56 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100">{q.sql}</pre>
          <Link className={`${btnGhost} mt-2 px-2 py-1 text-xs`} to={`/sql?q=${encodeURIComponent(q.sql)}`}>Open in SQL Playground</Link>
        </div>
      )}
      {loading && !data && <Spinner text="Running query" />}
      {error && <ErrorBox message={error} />}
      {data && children(data)}
    </section>
  );
}
