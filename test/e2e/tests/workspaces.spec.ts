import { expect, test } from "@playwright/test";
import { control, loginAs } from "../fixtures.js";

test("a Builder makes a Workspace and its first Snapshot builds good", async ({ page }) => {
  test.setTimeout(180_000);
  await control("github/repos", { fullPath: "acme/site", defaultBranch: "main" });
  await loginAs(page, "github", "first-admin");
  await page.goto("/admin/repositories");
  await page.getByRole("button", { name: "Connect from GitHub" }).click();
  await page.getByRole("row", { name: /acme\/site/ }).getByRole("button", { name: "Connect" }).click();
  await expect(page.getByRole("row", { name: /acme\/site.*GitHub/ })).toContainText("ok");

  await page.goto("/workspaces");
  await page.getByRole("button", { name: "New Workspace" }).click();
  await page.getByLabel("Workspace name").fill("site");
  const track = page.getByLabel("Track");
  const done = () => page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await track.getByRole("button", { name: /Repositories/ }).click();
  await page.getByRole("dialog").getByRole("checkbox").first().check();
  await done();
  await track.getByRole("button", { name: /Setup steps/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Add step" }).click();
  await page.getByLabel("Setup step 1", { exact: true }).fill("echo built > built.txt");
  await done();
  await track.getByRole("button", { name: /Check command/ }).click();
  await page.getByRole("dialog").getByLabel("Check command").fill("test -f built.txt && test -f README.md");
  await done();
  await track.getByRole("button", { name: /Limits and ports/ }).click();
  await page.getByLabel("CPUs").fill("1");
  await page.getByLabel("Memory").fill("1024");
  await done();
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}/);
  await expect(page.getByText(/Snapshot: good/)).toBeVisible({ timeout: 150_000 });
  await expect(page.locator("pre.log").first()).toContainText("[setup 1/1] echo built > built.txt");
  await expect(page.getByText("[check] all steps passed")).toBeVisible();
});

test("the Secrets panel warns that the agent can read Run secrets", async ({ page }) => {
  test.setTimeout(180_000);
  await loginAs(page, "github", "first-admin");
  await page.goto("/workspaces");
  await page.getByRole("link", { name: "site" }).first().click();
  await page.getByLabel("Track").getByRole("button", { name: /Secrets/ }).click();
  const warning = page.getByRole("note").filter({ hasText: "The agent can read a Run secret" });
  await expect(warning).toHaveCount(0);
  await page.getByLabel("Secret scope").selectOption("run");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("model provider");
});
