import { describe, expect, it } from "vitest";
import { dqExportQuery, dqRecordsQuery, escapeLike, explorerQuery, suggestQuery } from "../../src/application/queries";
import { EMPTY_FILTER } from "../../src/domain/types";
import { RULES } from "../../src/domain/dataQuality";

const EVIL = "x'; DROP TABLE trials; --";

describe("explorerQuery", () => {
  it("never puts user text in the SQL string, only in params", () => {
    const f = { ...EMPTY_FILTER, q: EVIL, sponsor: EVIL, condition: EVIL, country: EVIL, statuses: [EVIL], studyTypes: [EVIL], phases: [EVIL] };
    const { sql, params } = explorerQuery(f, "nct_id", false, 0, 25);
    expect(sql).not.toContain("DROP");
    expect(sql).not.toContain("x'");
    expect(params.filter((p) => typeof p === "string" && p.includes("DROP")).length).toBeGreaterThanOrEqual(6);
    expect((sql.match(/\?/g) ?? []).length).toBe(params.length);
  });
  it("uses an exact match for full NCT IDs and a prefix match for partial ones", () => {
    expect(explorerQuery({ ...EMPTY_FILTER, q: "nct01234567" }, "nct_id", false, 0, 25).params[0]).toBe("NCT01234567");
    expect(explorerQuery({ ...EMPTY_FILTER, q: "NCT0123" }, "nct_id", false, 0, 25).sql).toContain("LIKE");
  });
  it("sort comes from an allowlist", () => {
    const { sql } = explorerQuery(EMPTY_FILTER, "sponsor", true, 2, 25);
    expect(sql).toContain("ORDER BY t.lead_sponsor DESC");
  });
  it("paging params", () => {
    expect(explorerQuery(EMPTY_FILTER, "nct_id", false, 3, 25).params.slice(-2)).toEqual([25, 75]);
    expect(explorerQuery(EMPTY_FILTER, "nct_id", false, -5, 25).params.slice(-1)).toEqual([0]);
  });
  it("escapes LIKE wildcards", () => {
    expect(escapeLike("100%_\\")).toBe("100\\%\\_\\\\");
    expect(suggestQuery("sponsor", "50%").params[0]).toBe("%50\\%%");
  });
});

describe("data quality queries", () => {
  it("drops unknown rule ids (allowlist) so nothing arbitrary reaches SQL", () => {
    const { sql } = dqRecordsQuery(["unknown_status", "'; DROP TABLE trials; --"], 0, 25);
    expect(sql).not.toContain("DROP");
    expect(dqExportQuery(["nope"])).toContain("WHERE false");
  });
  it("every rule has a unique id and a non-empty predicate", () => {
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
    RULES.forEach((r) => expect(r.predicate.length).toBeGreaterThan(5));
  });
});
