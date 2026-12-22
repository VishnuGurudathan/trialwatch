import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "../../src/domain/csv";

describe("csv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    expect(csvCell(null)).toBe("");
    expect(csvCell(42)).toBe("42");
  });
  it("neutralises spreadsheet formulas", () => {
    for (const f of ["=SUM(A1)", "+1+1", "-2+3", "@cmd", "\t=1"]) expect(csvCell(f).replace(/^"/, "")).toMatch(/^'/);
  });
  it("does not alter normal negative numbers", () => {
    expect(csvCell(-5)).toBe("-5");
  });
  it("builds a table", () => {
    expect(toCsv([{ name: "a", type: "x" }, { name: "b", type: "x" }], [{ a: 1, b: "x,y" }])).toBe('a,b\r\n1,"x,y"\r\n');
  });
});
