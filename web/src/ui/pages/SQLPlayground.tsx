import { useCallback, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import CodeMirror from "@uiw/react-codemirror";
import { sql as sqlLang } from "@codemirror/lang-sql";
import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { EXAMPLES } from "../../domain/examples";
import { guardSql } from "../../domain/sqlGuard";
import { toCsv } from "../../domain/csv";
import type { QueryResult } from "../../domain/types";
import { SCHEMA_QUERY } from "../../application/queries";
import { downloadBlob } from "../download";
import { useEngineState } from "../engine-context";
import { useQuery } from "../hooks/useQuery";
import { Badge, ErrorBox, PageHeader, Spinner, btnGhost, btnPrimary, fmt } from "../components/Bits";
import { DataTable } from "../components/DataTable";

const EXPORT_MAX_ROWS = 100_000;

export default function SQLPlayground() {
  const eng = useEngineState();
  const [params, setParams] = useSearchParams();
  const [sql, setSql] = useState(params.get("q") ?? EXAMPLES[0]!.sql);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runId, setRunId] = useState(0); // increments when a run finishes (lets tests wait for a specific run)
  const [busyExport, setBusyExport] = useState<string | null>(null);
  const runRef = useRef<() => void>(() => {});

  const schema = useQuery(SCHEMA_QUERY);
  const tables = useMemo(() => {
    const m = new Map<string, { name: string; type: string }[]>();
    schema.data?.rows.forEach((r) => {
      const t = String(r.table_name);
      if (t === "dataset_meta") return;
      (m.get(t) ?? m.set(t, []).get(t)!).push({ name: String(r.column_name), type: String(r.data_type) });
    });
    return m;
  }, [schema.data]);
  const cmSchema = useMemo(() => Object.fromEntries([...tables].map(([t, c]) => [t, c.map((x) => x.name)])), [tables]);

  const run = useCallback(async () => {
    if (eng.phase !== "ready") return;
    const g = guardSql(sql);
    if (!g.ok) { setError(g.error); setResult(null); return; }
    setRunning(true); setError(null);
    // Let React paint the "running" state BEFORE starting the query. Otherwise the main thread is busy
    // re-rendering while DuckDB's answer is waiting, and the displayed query time includes UI work.
    await new Promise<void>((r) => setTimeout(r, 0));
    try { setResult(await eng.engine.query(g.sql, [], { maxRows: 1000, timeoutMs: 30_000 })); }
    catch (e) { setResult(null); setError(e instanceof Error ? e.message : String(e)); }
    finally { setRunning(false); setRunId((n) => n + 1); setParams({ q: sql }, { replace: true }); }
  }, [eng, sql, setParams]);
  runRef.current = () => { void run(); };

  const exportAs = async (kind: "csv" | "parquet") => {
    if (eng.phase !== "ready") return;
    const g = guardSql(sql);
    if (!g.ok) { setError(g.error); return; }
    setBusyExport(kind); setError(null);
    try {
      if (kind === "csv") {
        const r = await eng.engine.query(g.sql, [], { maxRows: EXPORT_MAX_ROWS, timeoutMs: 60_000 });
        downloadBlob(toCsv(r.columns, r.rows), "trialwatch-query.csv", "text/csv;charset=utf-8");
      } else {
        downloadBlob(await eng.engine.exportParquet(g.sql), "trialwatch-query.parquet", "application/octet-stream");
      }
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusyExport(null); }
  };

  const extensions = useMemo(() => [
    sqlLang({ schema: cmSchema, upperCaseKeywords: true }),
    Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => { runRef.current(); return true; } }])),
  ], [cmSchema]);

  return (
    <>
      <PageHeader title="SQL Playground" subtitle="Run read-only SQL against the Parquet files. Everything executes inside your browser with DuckDB-Wasm; nothing is sent to a server." />
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <aside className="space-y-4">
          <section className="rounded-lg border border-slate-200 bg-white p-3">
            <h2 className="mb-2 font-semibold text-slate-900">Schema</h2>
            {[...tables].map(([t, cols]) => (
              <details key={t} className="mb-1">
                <summary className="cursor-pointer select-none font-mono text-[13px] text-slate-800">{t} <span className="text-slate-400">({cols.length})</span></summary>
                <ul className="ml-3 mt-1 space-y-0.5 border-l border-slate-200 pl-2">
                  {cols.map((c) => <li key={c.name} className="flex justify-between gap-2 font-mono text-xs"><span className="truncate text-slate-700">{c.name}</span><span className="shrink-0 text-slate-400">{c.type.toLowerCase()}</span></li>)}
                </ul>
              </details>
            ))}
            <p className="mt-2 text-xs text-slate-500">Also: <code>dataset_meta</code> and <code>parquet_metadata('trials.parquet')</code>.</p>
          </section>
          <section className="rounded-lg border border-slate-200 bg-white p-3">
            <h2 className="mb-2 font-semibold text-slate-900">Example queries</h2>
            <ul className="max-h-[32rem] space-y-1 overflow-auto pr-1">
              {EXAMPLES.map((ex) => (
                <li key={ex.id}>
                  <button className="w-full rounded-md px-2 py-1.5 text-left hover:bg-brand-50" onClick={() => { setSql(ex.sql); setResult(null); setError(null); }}>
                    <span className="block font-medium text-slate-800">{ex.title}</span>
                    <span className="mt-1 flex flex-wrap gap-1">{ex.capabilities.map((c) => <Badge key={c} tone="blue">{c}</Badge>)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>

        <div className="min-w-0 space-y-3">
          {(() => {
            const ex = EXAMPLES.find((e) => e.sql === sql);
            return ex ? <p className="rounded-md border border-brand-100 bg-brand-50 px-3 py-2 text-slate-700"><span className="font-medium">{ex.title}.</span> {ex.explanation}</p> : null;
          })()}
          <div className="overflow-hidden rounded-lg border border-slate-300 bg-white">
            <CodeMirror value={sql} height="220px" extensions={extensions} onChange={setSql} basicSetup={{ lineNumbers: true, foldGutter: false }} aria-label="SQL editor" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button className={btnPrimary} onClick={() => void run()} disabled={running || eng.phase !== "ready"}>{running ? "Running…" : "Run query"} <kbd className="rounded bg-white/20 px-1 text-xs">Ctrl/⌘ Enter</kbd></button>
            {running && <button className={btnGhost} onClick={() => eng.phase === "ready" && void eng.engine.cancel()}>Cancel</button>}
            <span className="flex-1" />
            <button className={btnGhost} disabled={busyExport !== null} onClick={() => void exportAs("csv")}>{busyExport === "csv" ? "Exporting…" : "Download CSV"}</button>
            <button className={btnGhost} disabled={busyExport !== null} onClick={() => void exportAs("parquet")}>{busyExport === "parquet" ? "Exporting…" : "Download Parquet"}</button>
          </div>

          {running && <Spinner text="Running in DuckDB-Wasm" />}
          {error && <ErrorBox message={error} />}
          {result && (
            <>
              <p className="text-slate-600" aria-live="polite" data-run={runId}>
                <span className="tabular font-medium text-slate-900">{fmt(result.rowCount)}</span> rows
                {result.truncated && <Badge tone="amber">showing first {fmt(result.rowCount)} only</Badge>}
                {" "}in <span className="tabular font-medium text-slate-900">{result.elapsedMs.toFixed(1)} ms</span>
              </p>
              <DataTable rows={result.rows} columns={result.columns} />
              {result.rowCount === 0 && <p className="text-slate-500">The query returned no rows.</p>}
            </>
          )}
          {!result && !error && !running && <p className="text-slate-500">Press Run query to see results.</p>}
        </div>
      </div>
    </>
  );
}
