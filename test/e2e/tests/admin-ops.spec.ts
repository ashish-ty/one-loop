import { expect, test } from "@playwright/test";
import { loginAs } from "../fixtures.js";

test("an Admin reads the status page: components, disk, the queue and backups", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.goto("/admin/status");
  // Sizing Docker's volumes can take a while.
  await expect(page.getByRole("table", { name: "Components" })).toContainText("Database", { timeout: 60_000 });
  await expect(page.getByRole("table", { name: "Components" })).toContainText("Launcher");
  await expect(page.getByLabel("Disk use")).toContainText("% of");
  await expect(page.getByText("Backups never include the master key")).toBeVisible();
});

test("an Admin sets retention limits and makes a backup", async ({ page }) => {
  test.setTimeout(180_000);
  await loginAs(page, "github", "first-admin");
  await page.goto("/admin/retention");
  const logs = page.getByLabel("Full logs on the data volume (days)");
  await logs.fill("21");
  await page.getByRole("button", { name: "Save retention" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Full logs on the data volume (days)")).toHaveValue("21");
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByRole("row").filter({ hasText: "manual" }).first()).toContainText("done", { timeout: 120_000 });
});
