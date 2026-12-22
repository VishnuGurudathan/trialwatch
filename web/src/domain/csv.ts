import type { Cell, Column, Row } from "./types";

/**
 * Spreadsheet apps run cells that start with = + - @ (or tab/CR) as formulas ("CSV injection").
 * Registry text is public but not trusted, so such cells are prefixed with a single quote.
 */
export function csvCell(v: Cell): string {
  let s = v === null ? "" : Array.isArray(v) || typeof v === "object" ? JSON.stringify(v) : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns: Column[], rows: Row[]): string {
  const head = columns.map((c) => csvCell(c.name)).join(",");
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.name] ?? null)).join(","));
  return [head, ...body].join("\r\n") + "\r\n";
}
