import { fmt } from "./Bits";

export interface RangeRow { label: string; trials: number; p10: number; median: number; p90: number }

/** Range bar per group: the bar spans the 10th to 90th percentile, the dark marker is the median. */
export function RangeBars({ rows, unit }: { rows: RangeRow[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.p90));
  const pct = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[9.5rem_1fr_9.5rem] items-center gap-3">
          <span className="truncate text-slate-700" title={r.label}>{r.label} <span className="text-xs text-slate-400">n={fmt(r.trials)}</span></span>
          <div className="relative h-4 rounded bg-slate-100" role="img" aria-label={`${r.label}: 10th percentile ${fmt(r.p10)}, median ${fmt(r.median)}, 90th percentile ${fmt(r.p90)} ${unit}`}>
            <div className="absolute inset-y-0 rounded bg-brand-100" style={{ left: pct(r.p10), width: `calc(${pct(r.p90)} - ${pct(r.p10)})` }} />
            <div className="absolute inset-y-[-2px] w-1 rounded bg-brand-600" style={{ left: pct(r.median) }} />
          </div>
          <span className="tabular text-right text-xs text-slate-600">{fmt(r.p10)} · <b className="text-slate-900">{fmt(r.median)}</b> · {fmt(r.p90)}</span>
        </li>
      ))}
    </ul>
  );
}
