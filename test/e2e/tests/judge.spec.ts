import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, loginAs, raiseInWizard } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Judged note
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: write
    title: Write the note
    prompt: |
      Write it.
      \`\`\`fake-agent
      [{"run":"echo hello > judged.txt"},{"submit":{"note":"hello"}}]
      \`\`\`
    output:
      note: string
    proof:
      - command: test -f judged.txt
      - judge:
          criteria: |
            The note must greet someone.
            \`\`\`fake-agent
            [{"submit":{"verdict":"pass","reasons":["It greets."]}}]
            \`\`\`
`;

test("a Judge grades a step after its command Proof, shown in the activity log", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await raiseInWizard(page, "Judged note", "notes", "Write a judged note");
  await expect(page.locator(".run-head")).toContainText("Done", { timeout: 180_000 });
  await expect(page.getByText("Judge passed: It greets.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Steps" })).toContainText("✓ command ✓ judge");
});
