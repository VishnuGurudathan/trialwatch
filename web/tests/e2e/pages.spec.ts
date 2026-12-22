import { test, expect } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { openReady } from "./helpers";

// Independent reference numbers computed with desktop DuckDB (Python) straight from the Parquet files.
const ref = JSON.parse(readFileSync("/private/tmp/claude-1737661249/s/564554643651/scratchpad/ref.json", "utf8"));
const SHOTS = "../docs/screenshots";
mkdirSync(SHOTS, { recursive: true });
test.use({ viewport: { width: 1360, height: 900 } });

const resultLine = (page: import("@playwright/test").Page) => page.locator("main");

test("Overview: metrics equal reference numbers, six charts render, SQL is shown on demand", async ({ page }) => {
  await openReady(page, "/");
  const card = (title: string) => page.locator(`p:text-is("${title}") + p.tabular`);
  await expect(card("Total trials")).toHaveText(ref.total.toLocaleString("en-US"));
  await expect(card("Recruiting")).toHaveText(ref.recruiting.toLocaleString("en-US"));
  await expect(card("Completed")).toHaveText(ref.completed.toLocaleString("en-US"));
  await expect(card("Results posted")).toHaveText(ref.with_results.toLocaleString("en-US"));
  await expect(page.locator("[role=img]:has(canvas)")).toHaveCount(6, { timeout: 30_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Show SQL" }).first().click();
  await expect(page.locator("pre").first()).toContainText("GROUP BY");
  await page.getByRole("button", { name: "Hide SQL" }).first().click();
  await page.screenshot({ path: `${SHOTS}/overview.png`, fullPage: true });
});

test("Explorer: search, filters, paging, detail, injection-safe", async ({ page }) => {
  await openReady(page, "/explorer");
  await expect(page.locator("tbody tr")).toHaveCount(25);
  // NCT ID search
  await page.getByLabel("Search").fill(ref.sample_nct[0]);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody")).toContainText(ref.sample_nct[1]);
  // title search
  await page.getByLabel("Search").fill("cancer");
  await expect(page.getByText(new RegExp(`of ${ref.title_cancer.toLocaleString("en-US")}$`))).toBeVisible();
  // SQL injection attempts are treated as plain text
  for (const evil of ["'; DROP TABLE trials; --", "% OR 1=1 --", "\" OR \"\"=\""]) {
    await page.getByLabel("Search").fill(evil);
    await expect(page.getByText(/No trials match/)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  await page.getByLabel("Search").fill("");
  // status + phase + country filters
  await page.goto("/explorer?status=RECRUITING&phase=Phase%203&country=United%20States");
  await expect(page.getByText(new RegExp(`of ${ref.recruiting_phase3_us}$`))).toBeVisible({ timeout: 30_000 });
  // paging + detail drawer
  await page.goto("/explorer?status=RECRUITING");
  await expect(page.getByText(new RegExp(`of ${ref.recruiting.toLocaleString("en-US")}$`))).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText(/Page 2 \//)).toBeVisible();
  await page.locator("tbody button.font-mono").first().click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  const href = await dlg.getByRole("link", { name: /ClinicalTrials.gov/ }).getAttribute("href");
  expect(href).toMatch(/^https:\/\/clinicaltrials\.gov\/study\/NCT\d{8}$/);
  expect(await dlg.getByRole("link", { name: /ClinicalTrials.gov/ }).getAttribute("rel")).toContain("noopener");
  await page.screenshot({ path: `${SHOTS}/trial-detail.png` });
  await dlg.getByRole("button", { name: "Close" }).click();
  await page.goto("/explorer?status=RECRUITING&phase=Phase%203");
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/explorer.png`, fullPage: true });
});

test("Data Quality: counts equal reference, reasons shown, downloads work", async ({ page }, info) => {
  await openReady(page, "/quality");
  const countFor = (label: string) => page.locator("label", { hasText: label }).locator("span.tabular").first();
  await expect(countFor("status UNKNOWN")).toHaveText(ref.unknown_status.toLocaleString("en-US"));
  await expect(countFor("Not verified in the last 12 months")).toHaveText(ref.stale_verif.toLocaleString("en-US"));
  await expect(page.locator("tbody tr").first()).toBeVisible();
  await expect(page.locator("tbody").getByText("Why it was flagged")).toHaveCount(0);
  await expect(page.locator("th", { hasText: "Why it was flagged" })).toBeVisible();
  // single rule filter
  await page.goto("/quality?rules=unknown_status");
  await expect(page.getByText(new RegExp(`\\(${ref.unknown_status.toLocaleString("en-US")}\\)`)).first()).toBeVisible();
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download CSV" }).click()]);
  const p = info.outputPath("flags.csv"); await csv.saveAs(p);
  const lines = readFileSync(p, "utf8").trim().split(/\r?\n/);
  expect(lines[0]).toBe("nct_id,brief_title,overall_status,lead_sponsor,status_verified_date,reasons");
  expect(lines.length).toBe(ref.unknown_status + 1);
  const [pq] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download Parquet" }).click()]);
  const pp = info.outputPath("flags.parquet"); await pq.saveAs(pp);
  expect(readFileSync(pp).subarray(0, 4).toString()).toBe("PAR1");
  // empty state
  await page.goto("/quality?rules=");
  await expect(page.getByText("No category selected")).toBeVisible();
  await page.goto("/quality");
  await expect(page.locator("[role=img]:has(canvas)")).toHaveCount(1, { timeout: 30_000 });
  await page.screenshot({ path: `${SHOTS}/data-quality.png`, fullPage: true });
});

test("Insights and Data pages render without errors", async ({ page }) => {
  await openReady(page, "/insights");
  await expect(page.locator("[role=img]:has(canvas)")).toHaveCount(4, { timeout: 30_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator("[role=img][aria-label*='median']").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/insights.png`, fullPage: true });
  await page.getByRole("link", { name: "Data & Downloads" }).click();
  await expect(page.getByRole("link", { name: "trials.parquet" })).toBeVisible();
  await expect(page.getByText("undocumented")).toHaveCount(0);   // every column has a dictionary entry
  await page.screenshot({ path: `${SHOTS}/data.png`, fullPage: true });
});

test("SQL Playground screenshot with results", async ({ page }) => {
  await openReady(page, "/sql?q=" + encodeURIComponent("SELECT phase, count(*) AS trials, quantile_cont(enrollment_count, 0.5) AS median_enrollment\nFROM trials\nWHERE phase IS NOT NULL\nGROUP BY phase\nORDER BY trials DESC;"));
  await page.getByRole("button", { name: /Run query/ }).click();
  await expect(page.locator('p[aria-live="polite"]')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/sql-playground.png`, fullPage: true });
  void resultLine;
});
