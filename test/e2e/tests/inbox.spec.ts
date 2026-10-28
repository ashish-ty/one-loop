import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, invite, loginAs } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Ask then write
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: write
    prompt: |
      Ask, then write.
      \`\`\`fake-agent
      [{"call":{"tool":"ask_member","args":{"question":"Which greeting?","suggestions":["hello","howdy"]}}},{"setNext":[{"say":"ok"},{"submit":{"greeting":"howdy"}}]}]
      \`\`\`
    output:
      greeting: string
    proof:
      - schema: true
`;

test("a Run pauses for the Owner's answer in the Inbox and resumes to Done", async ({ page, browser }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await invite(page, "github", "answerer", "contributor");

  const owner = await browser.newPage();
  await loginAs(owner, "github", "answerer");
  await owner.goto("/raise");
  await owner.getByLabel("Loop").selectOption({ label: "Ask then write" });
  await owner.getByLabel("Workspace").selectOption({ label: "notes" });
  await owner.getByLabel("Request").fill("Greet someone");
  await owner.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(owner.locator(".run-head")).toContainText("Paused · inbox", { timeout: 180_000 });

  // The Run page rail shows the item to its Owner; the badge counts it.
  await expect(owner.locator(".run-rail")).toContainText("Which greeting?");
  await expect(owner.getByLabel("1 need you")).toBeVisible();

  // An Admin sees the Run but not its item.
  await page.goto(owner.url());
  await expect(page.locator(".run-head")).toContainText("Paused · inbox");
  await expect(page.locator(".run-rail")).not.toContainText("Which greeting?");

  await owner.getByRole("link", { name: /Inbox/ }).click();
  await expect(owner.getByText("Which greeting?")).toBeVisible();
  await owner.getByRole("button", { name: "howdy" }).click();
  await expect(owner.getByText("Nothing needs you.")).toBeVisible();

  await owner.goto(page.url());
  await expect(owner.locator(".run-head")).toContainText("Done", { timeout: 180_000 });
  await expect(owner.locator(".run-rail")).toContainText('"greeting": "howdy"');
});
