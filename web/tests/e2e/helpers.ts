import { expect, type Page } from "@playwright/test";

export async function openReady(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByText(/DuckDB-Wasm .* ready/).first()).toBeVisible({ timeout: 60_000 });
}

/** Set the SQL editor text (CodeMirror) and run it. */
export async function runSql(page: Page, sql: string) {
  const editor = page.locator(".cm-content");
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(sql);
  await page.getByRole("button", { name: /Run query/ }).click();
}
