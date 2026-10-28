import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, loginAs } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Hang for retry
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

test("a Cancelled Run is retried into a new Run, linked both ways", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await page.goto("/raise");
  await page.getByLabel("Loop").selectOption({ label: "Hang for retry" });
  await page.getByLabel("Workspace").selectOption({ label: "notes" });
  await page.getByLabel("Request").fill("Retry me later");
  await page.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(page.locator(".run-head")).toContainText("Running", { timeout: 180_000 });
  const firstUrl = page.url();
  await page.getByRole("button", { name: "Cancel Run" }).click();
  await page.getByRole("button", { name: "Yes, cancel" }).click();
  await expect(page.locator(".run-head")).toContainText("Cancelled", { timeout: 60_000 });

  await page.getByLabel("Retry on").selectOption("latest");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page).not.toHaveURL(firstUrl);
  await expect(page.locator(".run-links")).toContainText("Retried from");
  await expect(page.locator(".run-head")).toContainText("Running", { timeout: 180_000 });
  await page.getByRole("button", { name: "Cancel Run" }).click();
  await page.getByRole("button", { name: "Yes, cancel" }).click();
  await expect(page.locator(".run-head")).toContainText("Cancelled", { timeout: 60_000 });

  await page.locator(".run-links").getByRole("link").click();
  await expect(page).toHaveURL(firstUrl);
  await expect(page.locator(".run-links")).toContainText("Retried as");
});
