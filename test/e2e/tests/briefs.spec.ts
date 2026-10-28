import { expect, test } from "@playwright/test";
import { apiCall, ensureNotesWorkspace, importLoop, loginAs } from "../fixtures.js";

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const brief = (index: number, requestText: string) => ({ submit: { kind: "brief_update", text: `Brief ${index + 1}`, data: JSON.stringify({ loop: "Split note", requestText, index }) } });

const LOOP = `oneLoop: 1
name: Split note
harness: fake
steps:
  - id: write
    prompt: |
      Write it.
      \`\`\`fake-agent
      [{"say":"ok"}]
      \`\`\`
    proof:
      - command: "true"
`;

test("Grilling splits a request into Briefs; one is discarded, the rest raise together, and Drafts drops the Conversation", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  const wsId = await ensureNotesWorkspace(page);
  expect((await apiCall(page, "PATCH", "/api/admin/harness/settings", { grillingHarness: "fake" })).status).toBe(200);
  await importLoop(page, LOOP);

  const conv = await apiCall<{ conversation: { id: string } }>(page, "POST", "/api/conversations", { kind: "raise", title: "Three notes", workspaceId: wsId });
  const id = conv.data.conversation.id;
  await page.goto(`/raise/${id}`);
  for (const [i, text] of ["Note one", "Note two", "Note three"].entries()) {
    await page.getByLabel("Message").fill(`${text}\n${script([brief(i, text)])}`);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByLabel("Transcript")).toContainText(`Brief ${i + 1}`, { timeout: 120_000 });
  }

  // Leaving keeps the pending Briefs: Drafts lists it, and reopening returns to its stage.
  await page.getByRole("button", { name: "Skip to review" }).click();
  await expect(page.getByRole("article", { name: "Brief" })).toHaveCount(3);
  await page.goto("/conversations");
  await page.getByLabel("Drafts only").check();
  await page.getByRole("link", { name: "Three notes" }).click();
  await expect(page.getByRole("heading", { name: "Review" })).toBeVisible();

  const cards = page.getByRole("article", { name: "Brief" });
  await cards.filter({ hasText: "Note two" }).getByRole("button", { name: "Discard" }).click();
  await expect(cards).toHaveCount(2);
  await page.getByRole("button", { name: /Raise all pending/ }).click();
  await expect(page.getByRole("link", { name: /Open Run/ })).toHaveCount(2);

  await page.goto("/conversations");
  await page.getByLabel("Drafts only").check();
  await expect(page.getByRole("link", { name: "Three notes" })).toHaveCount(0);
});
