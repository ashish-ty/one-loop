import { expect, test } from "@playwright/test";
import { loginAs } from "../fixtures.js";

test("an Admin sets a Harness credential write-only and changes the defaults", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.goto("/admin/harnesses");
  const row = page.getByRole("row", { name: /Anthropic/ });
  await row.getByRole("button", { name: "Add" }).click();
  await row.getByLabel("Anthropic key").fill("sk-ant-e2e-secret-4321");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("••••4321");
  await expect(page.locator("body")).not.toContainText("sk-ant-e2e-secret");

  await page.getByLabel("Default Harness").selectOption("opencode");
  await page.getByRole("button", { name: "Save defaults" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Default Harness")).toHaveValue("opencode");
});
