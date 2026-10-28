import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, loginAs } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Never green
harness: fake
stopRules:
  maxFailedProofs: 1
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: try
    prompt: |
      Try.
      \`\`\`fake-agent
      [{"say":"trying"}]
      \`\`\`
    proof:
      - command: "false"
`;

test("a Stop rule pauses the Run with its meter full, and Give up fails it", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await page.goto("/raise");
  await page.getByLabel("Loop").selectOption({ label: "Never green" });
  await page.getByLabel("Workspace").selectOption({ label: "notes" });
  await page.getByLabel("Request").fill("Try to go green");
  await page.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(page.locator(".run-head")).toContainText("Paused · inbox", { timeout: 180_000 });
  await expect(page.getByLabel("Failed Proofs: 1 of 1")).toBeVisible();
  await expect(page.locator(".run-rail")).toContainText("Its step failed its Proof too many times");
  await page.locator(".run-rail").getByRole("button", { name: "Give up" }).click();
  await expect(page.locator(".run-head")).toContainText("Failed · stop-rule", { timeout: 60_000 });
});
