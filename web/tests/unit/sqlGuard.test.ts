import { describe, expect, it } from "vitest";
import { guardSql } from "../../src/domain/sqlGuard";

const ok = (s: string) => expect(guardSql(s).ok, s).toBe(true);
const bad = (s: string) => expect(guardSql(s).ok, s).toBe(false);

describe("guardSql", () => {
  it("allows read-only analytical statements", () => {
    ok("SELECT 1");
    ok("select * from trials limit 5;");
    ok("WITH a AS (SELECT 1) SELECT * FROM a");
    ok("FROM trials SELECT count(*)");
    ok("DESCRIBE trials");
    ok("SUMMARIZE trials");
    ok("EXPLAIN ANALYZE SELECT count(*) FROM trials");
    ok("PIVOT (SELECT overall_status, study_type FROM trials) ON study_type USING count(*)");
    ok("SELECT * FROM parquet_metadata('trials.parquet')");
  });
  it("blocks writes, config changes and file/extension access", () => {
    for (const s of ["DROP TABLE trials", "CREATE TABLE x AS SELECT 1", "INSERT INTO x VALUES (1)", "UPDATE trials SET a=1", "DELETE FROM trials",
      "COPY trials TO 'x.csv'", "ATTACH 'a.db'", "INSTALL httpfs", "LOAD httpfs", "SET enable_external_access=true", "PRAGMA version",
      "EXPORT DATABASE 'd'", "CALL pragma_version()", "SELECT * FROM read_csv('x.csv')", "SELECT * FROM glob('*')", "SELECT * FROM read_text('/etc/passwd')"]) bad(s);
  });
  it("allows only one statement", () => {
    bad("SELECT 1; SELECT 2");
    bad("SELECT 1; DROP TABLE trials");
    ok("SELECT 1;");
    ok("SELECT 1;  ");
  });
  it("is not fooled by comments or strings", () => {
    ok("SELECT 'DROP TABLE x; SELECT 2' AS s");
    ok("SELECT 1 -- ; DROP TABLE trials");
    ok("SELECT /* DROP */ 1");
    bad("/* hi */ DROP TABLE trials");
    bad("SELECT 1 /* x */; /* y */ DROP TABLE trials");
    bad("-- comment\nDROP TABLE trials");
  });
  it("rejects unterminated strings/comments and oversized input", () => {
    bad("SELECT 'abc");
    bad("SELECT /* never closed");
    bad("");
    bad("   ");
    bad("SELECT " + "1,".repeat(11000) + "1");
  });
  it("treats identifiers that merely contain a denied word as safe", () => {
    ok("SELECT last_update_post_date, dataset_meta.as_of FROM trials, dataset_meta");
  });
});
