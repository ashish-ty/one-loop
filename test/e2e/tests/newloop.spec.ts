import { expect, test } from "@playwright/test";
import { apiCall, ensureNotesWorkspace, loginAs, useFakeGrilling } from "../fixtures.js";

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const draft = (name: string) => `oneLoop: 1
name: ${name}
steps:
  - id: tidy
    title: Tidy
    prompt: Tidy the attic.
    output:
      summary: string
    proof:
      - schema: true
`;
const loopDraft = (name: string) => ({ submit: { kind: "loop_draft", text: "Drafted.", data: JSON.stringify({ yaml: draft(name) }) } });

test.beforeEach(async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await useFakeGrilling(page);
});

test("Grilling writes a draft into the builder and highlights what changed", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/loops/new");
  const grilling = page.getByRole("complementary", { name: "Grilling" });
  await grilling.getByLabel("Message").fill(`A Loop that tidies.\n${script([loopDraft("Tidy up")])}`);
  await grilling.getByRole("button", { name: "Send" }).click();
  const station = page.getByLabel("Track").getByRole("button", { name: /Tidy/ });
  await expect(station).toBeVisible({ timeout: 120_000 });
  await expect(station).toHaveClass(/changed/);
  await expect(page.getByRole("heading", { name: /Tidy up/ })).toContainText("unsaved");
  await expect(page.getByRole("button", { name: "0 to fix" })).toBeVisible();
});

test("Grilling on a Starter Loop says to copy it first", async ({ page }) => {
  const loops = await apiCall<{ loops: Array<{ id: string; name: string; home: string }> }>(page, "GET", "/api/loops");
  const research = loops.data.loops.find((l) => l.name === "Research" && l.home === "starter")!;
  await page.goto(`/loops/${research.id}/edit`);
  await expect(page.getByText("Starter Loops are read-only. Copy to edit, and Grilling can change your copy.")).toBeVisible();
});

test("drafting a Loop from the wizard: Open in builder and back keeps one Conversation, with the Brief on the saved version", async ({ page }) => {
  test.setTimeout(300_000);
  await ensureNotesWorkspace(page);
  await page.getByRole("link", { name: "＋ Raise" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/raise\/[0-9a-f-]{36}$/);
  const conversation = page.url().split("/raise/")[1]!;
  await page.getByLabel("Message").fill(`Tidy the attic.\n${script([{ submit: { kind: "question", text: "No Loop fits this.", data: JSON.stringify({ noFit: true }) } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("button", { name: "Draft a Loop for this" })).toBeVisible({ timeout: 120_000 });
  await page.getByLabel("Message").fill(script([loopDraft("Attic tidy")]));
  await page.getByRole("button", { name: "Draft a Loop for this" }).click();

  const card = page.getByRole("article", { name: "Loop draft" });
  await expect(card).toContainText("Attic tidy", { timeout: 120_000 });
  await card.getByRole("button", { name: "Open in builder" }).click();
  await expect(page).toHaveURL(new RegExp(`/loops/new\\?conversation=.*${conversation}`));
  await expect(page.getByLabel("Track").getByRole("button", { name: /Tidy/ })).toBeVisible();
  await page.getByRole("button", { name: "Save as Personal" }).click();

  await expect(page).toHaveURL(new RegExp(`/raise/${conversation}$`));
  await page.getByRole("button", { name: "Skip to review" }).click();
  await expect(page.getByRole("article", { name: "Brief" })).toContainText("Attic tidy v1");
});

test("a Loop drafted in a Conversation is saved from the chat with a Draft action and shows in Loops", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/conversations");
  await page.getByRole("button", { name: "New conversation" }).click();
  await expect(page).toHaveURL(/\/conversations\/[0-9a-f-]{36}/);
  await page.getByLabel("Message").fill(`A Loop that sweeps the porch.\n${script([loopDraft("Porch sweep")])}`);
  await page.getByRole("button", { name: "Send" }).click();

  const transcript = page.getByLabel("Transcript");
  await expect(transcript.getByRole("button", { name: "Save as personal Loop" })).toBeVisible({ timeout: 120_000 });
  await expect(transcript.getByRole("button", { name: "Open in builder" })).toBeVisible();
  await transcript.getByRole("button", { name: "Save as personal Loop" }).click();
  await expect(transcript).toContainText("Saved as Porch sweep v1");
  await expect(transcript).toContainText("Saved Loop Porch sweep v1 as a personal Loop.");

  await page.goto("/loops");
  await expect(page.getByRole("main")).toContainText("Porch sweep");
});
