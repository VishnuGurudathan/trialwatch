import type { ReactNode } from "react";
import type { Column, Row } from "../../domain/types";

export interface Col { key: string; header: string; render?: (row: Row) => ReactNode; sortKey?: string; className?: string }

function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v) || typeof v === "object") return JSON.stringify(v);
  return typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 4 }) : String(v);
}

/** Compact table. `cols` gives custom rendering; without it, columns come from the result. */
export function DataTable({ rows, cols, columns, sort, onSort }: {
  rows: Row[]; cols?: Col[]; columns?: Column[];
  sort?: { key: string; desc: boolean }; onSort?: (sortKey: string) => void;
}) {
  const defs: Col[] = cols ?? (columns ?? []).map((c) => ({ key: c.name, header: c.name }));
  return (
    <div className="overflow-auto rounded-md border border-slate-200 bg-white">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            {defs.map((c) => {
              const active = sort && c.sortKey === sort.key;
              return (
                <th key={c.key} className={`whitespace-nowrap border-b border-slate-200 px-3 py-2 font-medium ${c.className ?? ""}`} aria-sort={active ? (sort!.desc ? "descending" : "ascending") : undefined}>
                  {c.sortKey && onSort ? (
                    <button className="uppercase tracking-wide hover:text-slate-900" onClick={() => onSort(c.sortKey!)}>
                      {c.header}{active ? (sort!.desc ? " ↓" : " ↑") : ""}
                    </button>
                  ) : c.header}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
              {defs.map((c) => (
                <td key={c.key} className={`max-w-md px-3 py-1.5 align-top ${c.className ?? ""}`}>
                  {c.render ? c.render(r) : <span className="line-clamp-2 break-words">{cellText(r[c.key])}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
