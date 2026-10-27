import { expect, test } from "@playwright/test";
import { loginAs } from "../fixtures.js";

test("the first Admin logs in through GitHub and sees the whole rail", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  const rail = page.getByRole("navigation", { name: "Main" });
  await expect(rail.getByRole("link", { name: "My work" })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Workspaces" })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Admin" })).toBeVisible();
  await expect(rail.getByText("＋ Raise")).toBeVisible();
});

test("a GitLab user with no Invite is refused", async ({ page }) => {
  await loginAs(page, "gitlab", "uninvited");
  await expect(page.getByRole("alert")).toContainText("no Invite");
});

test("logging out returns to the login page", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
});
