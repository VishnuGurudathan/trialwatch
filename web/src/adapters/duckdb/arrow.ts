import * as arrow from "apache-arrow";
import type { Cell } from "../../domain/types";

/** Convert one Arrow value into a plain JSON-friendly value (BigInt, dates, decimals, lists, structs). */
export function toCell(v: unknown, type: arrow.DataType): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (arrow.DataType.isDate(type)) {
    const ms = typeof v === "number" ? v : (v as Date).getTime();
    return new Date(ms).toISOString().slice(0, 10);
  }
  if (arrow.DataType.isTimestamp(type)) {
    const ms = typeof v === "number" ? v : (v as Date).getTime();
    return new Date(ms).toISOString().replace("T", " ").slice(0, 19);
  }
  if (arrow.DataType.isDecimal(type)) {
    return arrow.util.bigNumToNumber(v as never, (type as arrow.Decimal).scale);
  }
  if (arrow.DataType.isList(type) || arrow.DataType.isFixedSizeList(type)) {
    const child = (type as arrow.List).children[0]!.type;
    return Array.from(v as Iterable<unknown>, (x) => toCell(x, child));
  }
  if (arrow.DataType.isStruct(type)) {
    const out: Record<string, Cell> = {};
    for (const f of (type as arrow.Struct).children) out[f.name] = toCell((v as Record<string, unknown>)[f.name], f.type);
    return out;
  }
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  return String(v);
}
