import { expect, test } from "@playwright/test";
import { control, loginAs } from "../fixtures.js";

test("an Admin connects a GitHub repository from the App installation", async ({ page }) => {
  await control("github/repos", { fullPath: "acme/shop", defaultBranch: "main" });
  await loginAs(page, "github", "first-admin");
  await page.goto("/admin/repositories");
  await page.getByRole("button", { name: "Connect from GitHub" }).click();
  await page.getByRole("row", { name: /acme\/shop/ }).getByRole("button", { name: "Connect" }).click();
  await expect(page.getByRole("row", { name: /acme\/shop.*GitHub/ })).toContainText("ok");
});
