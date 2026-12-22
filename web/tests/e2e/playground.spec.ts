import { test, expect } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { EXAMPLES } from "../../src/domain/examples";
import { openReady, runSql } from "./helpers";

test.describe("SQL Playground", () => {
  test("every example query runs and returns rows", async ({ page }) => {
    await openReady(page, "/sql");
    const summary: Record<string, unknown>[] = [];
    for (const ex of EXAMPLES) {
      await page.getByRole("button", { name: new RegExp("^" + ex.title.slice(0, 30).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click();
      await page.getByRole("button", { name: /Run query/ }).click();
      await expect(page.locator('p[aria-live="polite"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("alert")).toHaveCount(0);
      const line = await page.locator('p[aria-live="polite"]').innerText();
      const m = line.match(/([\d,]+)\s+rows.*?in\s+([\d.]+)\s+ms/s);
      expect(m, `no result line for ${ex.id}: ${line}`).toBeTruthy();
      const rows = Number(m![1]!.replace(/,/g, ""));
      expect(rows, `${ex.id} returned no rows`).toBeGreaterThan(0);
      const firstRow = await page.locator("tbody tr").first().innerText();
      summary.push({ id: ex.id, rows, ms: Number(m![2]), firstRow: firstRow.replace(/\s+/g, " ").slice(0, 160) });
    }
    mkdirSync("../docs", { recursive: true });
    writeFileSync("../docs/example-results.json", JSON.stringify(summary, null, 2));
  });

  test("guard blocks writes, multiple statements and file functions", async ({ page }) => {
    await openReady(page, "/sql");
    for (const bad of ["DROP TABLE trials", "SELECT 1; SELECT 2", "COPY trials TO 'x.csv'", "SELECT * FROM read_csv('x.csv')", "ATTACH 'x.db'", "SET enable_external_access=true"]) {
      await runSql(page, bad);
      await expect(page.getByRole("alert")).toBeVisible();
    }
  });

  test("the ENGINE blocks file and network access even if SQL passes the guard", async ({ page }) => {
    await openReady(page, "/sql");
    for (const sql of ["SELECT * FROM read_parquet('https://example.com/a.parquet')", "SELECT * FROM '/etc/passwd'", "SELECT * FROM 'https://example.com/x.csv'"]) {
      await runSql(page, sql);
      await expect(page.getByRole("alert")).toBeVisible({ timeout: 20_000 });
      const msg = await page.getByRole("alert").innerText();
      console.log("   engine said:", msg.replace(/\s+/g, " ").slice(0, 140));
    }
  });

  test("row cap, cancel and recovery", async ({ page }) => {
    await openReady(page, "/sql");
    await runSql(page, "SELECT * FROM trial_locations");
    await expect(page.locator('p[aria-live="polite"]')).toContainText("showing first", { timeout: 30_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1000);

    await runSql(page, "SELECT count(*) FROM trial_locations a, trial_locations b, trial_locations c WHERE a.city <> b.city");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alert")).toContainText(/cancel/i, { timeout: 15_000 });

    await runSql(page, "SELECT count(*) AS n FROM trials");   // engine recovered after worker restart
    await expect(page.locator("tbody tr").first()).toContainText("13,617", { timeout: 60_000 });
  });

  test("CSV and Parquet downloads are valid", async ({ page }, info) => {
    await openReady(page, "/sql");
    await runSql(page, "SELECT nct_id, brief_title, lead_sponsor FROM trials ORDER BY nct_id LIMIT 25");
    await expect(page.locator('p[aria-live="polite"]')).toContainText("25");

    const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download CSV" }).click()]);
    const csvPath = info.outputPath("q.csv"); await csv.saveAs(csvPath);
    const lines = readFileSync(csvPath, "utf8").trim().split(/\r?\n/);
    expect(lines[0]).toBe("nct_id,brief_title,lead_sponsor");
    expect(lines.length).toBe(26);

    const [pq] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download Parquet" }).click()]);
    const pqPath = info.outputPath("q.parquet"); await pq.saveAs(pqPath);
    const buf = readFileSync(pqPath);
    expect(buf.subarray(0, 4).toString()).toBe("PAR1");
    expect(buf.subarray(buf.length - 4).toString()).toBe("PAR1");
    console.log("   parquet bytes:", buf.length, " saved at", pqPath);
    writeFileSync("/private/tmp/claude-1737661249/s/564554643651/scratchpad/downloaded.parquet", buf);
  });
});
