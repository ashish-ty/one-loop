import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, invite, loginAs } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Plan for approval
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: plan
    prompt: |
      Plan it.
      \`\`\`fake-agent
      [{"call":{"tool":"propose_push","args":{"message":"Plan"}}},{"submit":{"plan":"step one"}}]
      \`\`\`
    output:
      plan: string
    proof:
      - schema: true
      - approval: true
    gated:
      - action: push
        ask: true
`;

test("the Owner approves a step's output and Proposal from the Run page", async ({ page, browser }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await invite(page, "github", "approver", "contributor");

  const owner = await browser.newPage();
  await loginAs(owner, "github", "approver");
  await owner.goto("/raise");
  await owner.getByLabel("Loop").selectOption({ label: "Plan for approval" });
  await owner.getByLabel("Workspace").selectOption({ label: "notes" });
  await owner.getByLabel("Request").fill("Plan the work");
  await owner.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(owner.locator(".run-head")).toContainText("Paused · inbox", { timeout: 180_000 });
  const rail = owner.locator(".run-rail");
  await expect(rail.getByText("If you approve, one-loop will push the Run's branch").first()).toBeVisible();
  await rail.getByRole("button", { name: /^Approve: Approve the output/ }).click();
  await rail.getByRole("button", { name: /^Approve: If you approve/ }).click();
  await rail.getByRole("button", { name: "Send", exact: true }).click();
  await expect(owner.locator(".run-head")).toContainText("Done", { timeout: 180_000 });
});
