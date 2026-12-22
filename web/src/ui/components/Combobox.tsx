import { useEffect, useState } from "react";
import type { SuggestKind } from "../../application/queries";
import { suggestQuery } from "../../application/queries";
import { useEngineState } from "../engine-context";
import { fmt, inputCls } from "./Bits";

/** Type-ahead over a column with thousands of values. Suggestions come from a parameterised SQL query. */
export function Combobox({ kind, value, onChange, placeholder }: { kind: SuggestKind; value: string; onChange: (v: string) => void; placeholder: string }) {
  const eng = useEngineState();
  const [text, setText] = useState(value);
  const [opts, setOpts] = useState<{ v: string; n: number }[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (eng.phase !== "ready" || !open) return;
    let live = true;
    const t = setTimeout(() => {
      const { sql, params } = suggestQuery(kind, text);
      eng.engine.query(sql, params, { maxRows: 12 }).then((r) => live && setOpts(r.rows.map((x) => ({ v: String(x.v), n: Number(x.n) })))).catch(() => {});
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [eng, kind, text, open]);

  return (
    <div className="relative">
      <input className={inputCls} placeholder={placeholder} value={text} aria-label={placeholder}
        onChange={(e) => { setText(e.target.value); if (!e.target.value) onChange(""); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)} />
      {value && <button className="absolute right-2 top-1.5 text-slate-400 hover:text-slate-700" aria-label="Clear" onClick={() => { onChange(""); setText(""); }}>×</button>}
      {open && opts.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 shadow-sm">
          {opts.map((o) => (
            <li key={o.v}>
              <button className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-brand-50" onMouseDown={(e) => { e.preventDefault(); onChange(o.v); setText(o.v); setOpen(false); }}>
                <span className="truncate">{o.v}</span><span className="tabular text-xs text-slate-500">{fmt(o.n)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
