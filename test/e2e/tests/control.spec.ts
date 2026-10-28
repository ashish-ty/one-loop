import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, loginAs } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Hang for cancel
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: hang
    prompt: |
      Wait.
      \`\`\`fake-agent
      [{"hang":true}]
      \`\`\`
    proof:
      - command: "true"
`;

test("the Owner cancels a running Run from its page", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await page.goto("/raise");
  await page.getByLabel("Loop").selectOption({ label: "Hang for cancel" });
  await page.getByLabel("Workspace").selectOption({ label: "notes" });
  await page.getByLabel("Request").fill("Cancel me");
  await page.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(page.locator(".run-head")).toContainText("Running", { timeout: 180_000 });
  await page.getByRole("button", { name: "Cancel Run" }).click();
  await page.getByRole("button", { name: "Yes, cancel" }).click();
  await expect(page.locator(".run-head")).toContainText("Cancelled", { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Cancel Run" })).toHaveCount(0);
});

test("an Admin pauses and resumes all Runs, with a banner while paused", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.goto("/admin/runs");
  await page.getByRole("button", { name: /^Pause all/ }).click();
  await expect(page.getByRole("alert")).toContainText("All Runs are paused");
  await page.goto("/inbox");
  await expect(page.getByRole("alert")).toContainText("All Runs are paused");
  await page.getByRole("alert").getByRole("link", { name: "Runs control" }).click();
  await page.getByRole("button", { name: /^Resume all/ }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
