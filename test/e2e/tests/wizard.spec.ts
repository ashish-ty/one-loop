import { expect, test } from "@playwright/test";
import { apiCall, ensureNotesWorkspace, importLoop, loginAs } from "../fixtures.js";

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";

const CHOSEN = `oneLoop: 1
name: Wizard note
harness: fake
inputs:
  - name: request
    type: string
    required: true
  - name: tone
    type: string
    required: true
steps:
  - id: write
    prompt: |
      Write it.
      \`\`\`fake-agent
      [{"say":"written"}]
      \`\`\`
    proof:
      - command: "true"
`;

const OFF = `oneLoop: 1
name: No questions asked
harness: fake
grilling: "off"
steps:
  - id: go
    prompt: Go.
    proof:
      - command: "true"
`;

test.beforeEach(async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  expect((await apiCall(page, "PATCH", "/api/admin/harness/settings", { grillingHarness: "fake" })).status).toBe(200);
});

test("Let Grilling choose: a question with chips, a Brief on the Loop it picks, then Approve & raise", async ({ page }) => {
  test.setTimeout(300_000);
  await importLoop(page, CHOSEN);
  await page.getByRole("link", { name: "＋ Raise" }).click();
  await expect(page.getByRole("radio", { name: /Let Grilling choose/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Continue" }).click();

  await page.getByLabel("Message").fill(`Write a friendly note.\n${script([{ submit: { kind: "question", text: "Which tone?", suggestions: ["warm", "dry"] } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  const transcript = page.getByLabel("Transcript");
  await expect(transcript.getByRole("button", { name: "warm" })).toBeVisible({ timeout: 120_000 });
  // No Brief yet, so nothing to review.
  await expect(page.getByRole("button", { name: "Skip to review" })).toHaveCount(0);

  await page.getByLabel("Message").fill(`warm\n${script([{ submit: { kind: "brief_update", text: "Here's the Brief.", data: JSON.stringify({ loop: "Wizard note", requestText: "Write a warm note", inputs: { tone: "warm" }, decisions: ["Keep it short"] }) } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("button", { name: "Skip to review" }).click();

  const card = page.getByRole("article", { name: "Brief" });
  await expect(card).toContainText("Wizard note v1");
  await expect(card).toContainText("Write a warm note");
  await expect(card).toContainText("Keep it short");
  await expect(card.getByLabel("tone")).toHaveValue("warm");
  await card.getByLabel("Workspace").selectOption({ label: "notes" });
  await card.getByRole("button", { name: "Approve & raise" }).click();
  await card.getByRole("link", { name: /Open Run/ }).click();
  await expect(page.locator(".run-head")).toContainText("Done", { timeout: 180_000 });
});

test("a Loop's Raise button pins it; with Grilling off it goes straight to Review", async ({ page }) => {
  test.setTimeout(300_000);
  const id = await importLoop(page, OFF);
  await page.goto(`/loops/${id}`);
  await page.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(page.getByRole("radio", { name: /No questions asked/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: "Continue" }).click();
  const card = page.getByRole("article", { name: "Brief" });
  await expect(card).toBeVisible();
  await expect(page.getByLabel("Message")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Approve & raise" })).toBeDisabled();
  await card.getByLabel("Request").fill("Just go");
  await card.getByLabel("Workspace").selectOption({ label: "notes" });
  await expect(card.getByRole("button", { name: "Approve & raise" })).toBeEnabled();
});

test("raising is refused, with the reason, on a Workspace with no good Snapshot", async ({ page }) => {
  test.setTimeout(300_000);
  await importLoop(page, OFF);
  const repos = await apiCall<{ repositories: Array<{ id: string; fullPath: string }> }>(page, "GET", "/api/admin/repositories");
  const repoId = repos.data.repositories.find((r) => r.fullPath === "acme/notes")!.id;
  const list = await apiCall<{ workspaces: Array<{ name: string }> }>(page, "GET", "/api/workspaces");
  if (!list.data.workspaces.some((w) => w.name === "broken-build")) {
    await apiCall(page, "POST", "/api/workspaces", { name: "broken-build", repositories: [{ repositoryId: repoId, dir: "notes" }], setupSteps: ["exit 1"], cpus: 1, memoryMb: 512, diskGb: 5, checkCommand: "true" });
  }
  await page.goto("/raise");
  await page.getByRole("radio").filter({ has: page.getByText("No questions asked", { exact: true }) }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  const card = page.getByRole("article", { name: "Brief" });
  await card.getByLabel("Request").fill("Go there");
  await card.getByLabel("Workspace").selectOption({ label: "broken-build (no good Snapshot yet)" });
  await card.getByRole("button", { name: "Approve & raise" }).click();
  await expect(card.getByRole("alert")).toContainText("broken-build has no good Snapshot yet");
});
