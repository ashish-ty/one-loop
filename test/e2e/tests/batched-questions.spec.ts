import { expect, test } from "@playwright/test";
import { apiCall, ensureNotesWorkspace, importLoop, loginAs, useFakeGrilling } from "../fixtures.js";

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";

const LOOP = `oneLoop: 1
name: Batch note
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

const questions = [
  { header: "Tone", question: "Which tone should the note take?", options: [{ label: "Warm", description: "Friendly, first names" }, { label: "Formal" }], recommended: 0 },
  { header: "Length", question: "How long should it be?", options: [{ label: "One line" }, { label: "A paragraph" }] },
];
const asking = { submit: { kind: "question", text: "Two things first.", data: JSON.stringify({ questions, brief: { loop: "Batch note", requestText: "Write a note", decisions: ["In English"] } }) } };
const sharp = { submit: { kind: "brief_update", text: "Here's the Brief.", data: JSON.stringify({ loop: "Batch note", requestText: "Write a warm one-line note", decisions: ["In English", "Warm", "One line"] }) } };

test("Grilling asks a batch of questions in a card, the Brief sharpens in its drawer, and the answers go back in one reply", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  const wsId = await ensureNotesWorkspace(page);
  await useFakeGrilling(page);
  await importLoop(page, LOOP);

  const conv = await apiCall<{ conversation: { id: string } }>(page, "POST", "/api/conversations", { kind: "raise", title: "Batch", workspaceId: wsId });
  await page.goto(`/raise/${conv.data.conversation.id}`);
  // The chat fills the screen; the Brief opens in a drawer from the header, and closes again.
  const brief = page.getByRole("complementary", { name: "Brief" });
  const openBrief = () => page.getByRole("button", { name: /^Brief · / }).click();
  const closeBrief = () => brief.getByRole("button", { name: "Close" }).click();
  await expect(brief).toBeHidden();
  await openBrief();
  await expect(brief).toContainText("Grilling is sharpening your request");
  await closeBrief();
  await expect(brief).toBeHidden();

  await page.getByLabel("Message").fill(`A note.\n${script([asking])}`);
  await page.getByRole("button", { name: "Send" }).click();

  // The batch replaces the message box; the Brief so far shows beside it, still needing answers.
  const card = page.getByRole("region", { name: "Grilling's questions" });
  await expect(card).toContainText("Which tone should the note take?", { timeout: 120_000 });
  await expect(card).toContainText("1 of 2");
  await expect(page.getByLabel("Message")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Brief · 1 decision" })).toBeVisible();
  await openBrief();
  await expect(brief).toContainText("Write a note");
  await expect(brief).toContainText("needs answers");
  await closeBrief();

  await card.getByRole("radio", { name: /Warm/ }).click();
  await card.getByRole("button", { name: "Next" }).click();
  await card.getByLabel("Other answer").fill(`One line\n${script([sharp])}`);
  await card.getByRole("button", { name: "Submit answers" }).click();

  const transcript = page.getByLabel("Transcript");
  await expect(transcript).toContainText("Tone: Warm");
  // The answers carry the next script, so wait on Grilling's Brief itself, not on text the reply repeats.
  await expect(page.getByRole("button", { name: "Brief · 3 decisions" })).toBeVisible({ timeout: 120_000 });
  await expect(transcript.getByText("Here's the Brief.", { exact: true })).toBeVisible();
  await openBrief();
  await expect(brief).toContainText("Write a warm one-line note");
  await expect(brief).toContainText("sharp");
  await closeBrief();
  await expect(page.getByLabel("Message")).toBeVisible();
  await page.getByRole("button", { name: "Skip to review" }).click();
  await expect(page.getByRole("article", { name: "Brief" })).toHaveCount(1);
});

test("the Member can close the card and type a reply instead", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  const wsId = await ensureNotesWorkspace(page);
  await useFakeGrilling(page);

  const conv = await apiCall<{ conversation: { id: string } }>(page, "POST", "/api/conversations", { kind: "raise", title: "Typed", workspaceId: wsId });
  await page.goto(`/conversations/${conv.data.conversation.id}`);
  await page.getByLabel("Message").fill(`A note.\n${script([{ submit: { ...asking.submit, data: JSON.stringify({ questions }) } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  const card = page.getByRole("region", { name: "Grilling's questions" });
  await expect(card).toBeVisible({ timeout: 120_000 });
  await card.getByRole("button", { name: "Type a reply instead" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByLabel("Message")).toBeVisible();
});
