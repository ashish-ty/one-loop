import { expect, test } from "@playwright/test";
import { loginAs } from "../fixtures.js";

test("an Admin invites a GitLab Contributor, changes their Role, removes them, and sees it all in Audit", async ({ page, browser }) => {
  await loginAs(page, "github", "first-admin");
  await page.getByRole("link", { name: "Admin" }).click();
  await expect(page).toHaveURL(/\/admin\/members/);

  await page.getByLabel("Git host").selectOption("gitlab");
  await page.getByLabel("Git-host username").fill("gl-contrib");
  await page.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByRole("row", { name: /gl-contrib/ })).toContainText("pending");

  const other = await browser.newPage();
  await loginAs(other, "gitlab", "gl-contrib");
  const rail = other.getByRole("navigation", { name: "Main" });
  await expect(rail.getByRole("link", { name: "Inbox" })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Workspaces" })).toHaveCount(0);
  await expect(rail.getByRole("link", { name: "Admin" })).toHaveCount(0);

  await page.reload();
  await page.getByLabel("Role for gl-contrib").selectOption("builder");
  // The Role change saves in the background; the other page sees it on its next load.
  await expect(async () => {
    await other.reload();
    await expect(rail.getByRole("link", { name: "Workspaces" })).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("row", { name: /gl-contrib/ }).getByRole("button", { name: "Remove" }).click();
  await expect(page.getByLabel("Role for gl-contrib")).toHaveCount(0);
  await other.reload();
  await expect(other).toHaveURL(/\/login/);

  await page.getByRole("link", { name: "Audit" }).click();
  await expect(page.getByText("member.removed").first()).toBeVisible();
  await expect(page.getByText("member.role_changed").first()).toBeVisible();
  await expect(page.getByText("invite.created").first()).toBeVisible();
});
