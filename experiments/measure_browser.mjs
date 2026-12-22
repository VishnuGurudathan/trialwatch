// Measures start-up time, bytes downloaded and query latency of the production build, in real Chrome.
// Usage: node experiments/range_server.mjs web/dist 4180 &   then   node experiments/measure_browser.mjs http://127.0.0.1:4180
// (range_server.mjs serves without compression, so byte counts are the raw file sizes.)
import { chromium } from "../web/node_modules/@playwright/test/index.mjs";
import { writeFileSync } from "node:fs";
const base = process.argv[2] ?? "http://127.0.0.1:4180";
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

const QUERIES = [
  ["count(*) over trials", "SELECT count(*) FROM trials"],
  ["filtered count (status + phase)", "SELECT count(*) FROM trials WHERE overall_status='RECRUITING' AND phase='Phase 3'"],
  ["GROUP BY on one column", "SELECT overall_status, count(*) FROM trials GROUP BY 1 ORDER BY 2 DESC"],
  ["join + GROUP BY (conditions x trials)", "SELECT c.condition, count(*) n FROM trial_conditions c JOIN trials t USING (nct_id) GROUP BY 1 ORDER BY 2 DESC LIMIT 20"],
  ["105k-row table GROUP BY (locations)", "SELECT country, count(DISTINCT nct_id) FROM trial_locations GROUP BY 1 ORDER BY 2 DESC LIMIT 20"],
  ["window functions (per-year running total)", "WITH y AS (SELECT year(start_date) yr, count(*) n FROM trials WHERE start_date IS NOT NULL GROUP BY 1) SELECT yr, n, sum(n) OVER (ORDER BY yr) FROM y"],
  ["quantile_cont by phase", "SELECT phase, quantile_cont(enrollment_count, 0.5) FROM trials GROUP BY 1"],
  ["all 7 data-quality counts (FILTER)", "SELECT count(*) FILTER (WHERE lead_sponsor IS NULL), count(*) FILTER (WHERE start_date IS NULL), count(*) FILTER (WHERE has_results), count(*) FILTER (WHERE overall_status='UNKNOWN'), count(*) FILTER (WHERE completion_date IS NULL), count(*) FILTER (WHERE last_known_status IS NOT NULL), count(*) FILTER (WHERE status_verified_date < DATE '2025-12-18') FROM trials"],
];

const browser = await chromium.launch({ channel: "chrome", headless: true });
const startups = [], bytes = [];
for (let i = 0; i < 5; i++) {                                  // 5 cold starts, fresh context each time
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  let b = 0;
  page.on("requestfinished", async (r) => { if (r.url().includes("/data/") && !r.url().endsWith("manifest.json")) b += (await r.sizes()).responseBodySize; });
  const t0 = Date.now();
  await page.goto(`${base}/sql`);
  await page.getByText(/DuckDB-Wasm .* ready/).first().waitFor({ timeout: 60000 });
  startups.push(Date.now() - t0); bytes.push(b);
  await ctx.close();
}
const ctx = await browser.newContext(); const page = await ctx.newPage();
await page.goto(`${base}/sql`); await page.getByText(/DuckDB-Wasm .* ready/).first().waitFor({ timeout: 60000 });
const queryResults = [];
for (const [name, sql] of QUERIES) {
  const ms = [];
  for (let i = 0; i < 7; i++) {
    const prev = Number((await page.locator('p[aria-live="polite"]').getAttribute("data-run").catch(() => "0")) ?? 0);
    await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(sql);
    await page.getByRole("button", { name: /Run query/ }).click();
    await page.waitForFunction((p) => { const e = document.querySelector('p[aria-live="polite"]'); return e && Number(e.getAttribute("data-run")) > p; }, prev, { timeout: 30000 });
    const m = (await page.locator('p[aria-live="polite"]').innerText()).match(/in\s+([\d.]+)\s*ms/s);
    ms.push(Number(m[1]));
  }
  queryResults.push({ name, runs: ms.length, medianMs: median(ms), minMs: Math.min(...ms), maxMs: Math.max(...ms) });
}
await browser.close();
const out = { chrome: "system Chrome (headless)", coldStartMsRuns: startups, coldStartMedianMs: median(startups), parquetBytesDownloaded: bytes[0], queries: queryResults };
console.log(JSON.stringify(out, null, 2));
writeFileSync(new URL("../docs/browser-measurements.json", import.meta.url), JSON.stringify(out, null, 2));
