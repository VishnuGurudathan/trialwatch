/**
 * Guard for SQL typed into the playground.
 *
 * This is defence in depth, NOT the security boundary. The boundary is the engine
 * configuration (external access disabled, configuration locked, memory limit) and the
 * fact that the data is public and read-only. The guard gives users a clear error early
 * and blocks statements that would only waste resources or try to escape.
 */

const ALLOWED_FIRST = new Set([
  "SELECT", "WITH", "FROM", "VALUES", "TABLE", "DESCRIBE", "SUMMARIZE", "EXPLAIN", "SHOW", "PIVOT", "UNPIVOT",
]);

const DENIED = new Set([
  "ATTACH", "DETACH", "COPY", "EXPORT", "IMPORT", "INSTALL", "LOAD", "PRAGMA", "SET", "RESET", "CALL",
  "CREATE", "DROP", "ALTER", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "VACUUM", "CHECKPOINT", "USE", "FORCE",
  "READ_CSV", "READ_CSV_AUTO", "READ_JSON", "READ_JSON_AUTO", "READ_NDJSON", "READ_TEXT", "READ_BLOB",
  "GLOB", "SNIFF_CSV", "SQLITE_SCAN", "HTTP_GET", "HTTP_POST",
]);

export const MAX_SQL_LENGTH = 20_000;

export type GuardResult = { ok: true; sql: string } | { ok: false; error: string };

/** Remove comments and blank out string literals so keyword scanning cannot be fooled by them. */
function scrub(sql: string): { code: string; error?: string } {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i]!;
    const n = sql[i + 1];
    if (c === "-" && n === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      out += " ";
    } else if (c === "/" && n === "*") {
      const end = sql.indexOf("*/", i + 2);
      if (end === -1) return { code: "", error: "Unterminated /* comment" };
      i = end + 2;
      out += " ";
    } else if (c === "'" || c === '"') {
      const q = c;
      i++;
      while (i < sql.length) {
        if (sql[i] === q) {
          if (sql[i + 1] === q) { i += 2; continue; } // doubled quote = escaped quote
          break;
        }
        i++;
      }
      if (i >= sql.length) return { code: "", error: "Unterminated string or quoted identifier" };
      i++;
      out += q === "'" ? " '' " : " \"\" "; // keep a placeholder, drop the contents
    } else if (c === "$" && n === "$") {
      const end = sql.indexOf("$$", i + 2);
      if (end === -1) return { code: "", error: "Unterminated $$ string" };
      i = end + 2;
      out += " '' ";
    } else {
      out += c;
      i++;
    }
  }
  return { code: out };
}

export function guardSql(input: string): GuardResult {
  const text = input.trim();
  if (!text) return { ok: false, error: "Enter a SQL query first." };
  if (text.length > MAX_SQL_LENGTH) return { ok: false, error: `Query is too long (max ${MAX_SQL_LENGTH} characters).` };

  const { code, error } = scrub(text);
  if (error) return { ok: false, error };

  const statements = code.split(";").map((s) => s.trim()).filter(Boolean);
  if (statements.length === 0) return { ok: false, error: "Enter a SQL query first." };
  if (statements.length > 1) return { ok: false, error: "Run one statement at a time." };

  const words = (statements[0]!.toUpperCase().match(/[A-Z_][A-Z0-9_]*/g) ?? []);
  const first = words[0];
  if (!first || !ALLOWED_FIRST.has(first)) {
    return { ok: false, error: `Only read-only queries are allowed (SELECT, WITH, DESCRIBE, SUMMARIZE, EXPLAIN, PIVOT). Got: ${first ?? "?"}.` };
  }
  const bad = words.find((w) => DENIED.has(w));
  if (bad) return { ok: false, error: `${bad} is not allowed in the playground (read-only, no file or network access).` };

  // Return the original text minus a trailing semicolon (needed when wrapping in COPY ... for export).
  return { ok: true, sql: text.replace(/;\s*$/, "") };
}
