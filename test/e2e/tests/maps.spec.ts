import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, loginAs, useFakeGrilling } from "../fixtures.js";

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";

const NOTE_LOOP = `oneLoop: 1
name: Map note
harness: fake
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

test("a Member charts a Map from Grilling's proposal, resolves its Task, then drafts and raises its Briefs", async ({ page }) => {
  test.setTimeout(400_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await useFakeGrilling(page);
  await importLoop(page, NOTE_LOOP);

  await page.goto("/raise");
  await page.getByRole("button", { name: "Continue" }).click();
  const proposal = { title: "Greetings", destination: "Every page greets its reader", tickets: [{ question: "Pick the greeting", type: "task" }], fog: ["Sign-off"] };
  await page.getByLabel("Message").fill(`Greet everyone everywhere.\n${script([{ submit: { kind: "map_proposal", text: "This is a Map.", data: JSON.stringify(proposal) } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  const proposed = page.getByRole("region", { name: "Proposed Map" });
  await expect(proposed).toContainText("Every page greets its reader", { timeout: 120_000 });
  await proposed.getByRole("button", { name: "Create Map" }).click();
  await expect(page).toHaveURL(/\/maps\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: /Greetings/ })).toContainText("open");
  await expect(page.getByLabel("Map graph")).toContainText("Sign-off");

  await page.getByRole("button", { name: "Ticket 1: Pick the greeting" }).click();
  const panel = page.getByLabel("Details");
  await panel.getByRole("button", { name: "Claim" }).click();
  await panel.getByLabel("Checklist item").fill("Ask the team");
  await panel.getByRole("button", { name: "Add", exact: true }).click();
  await expect(panel.getByRole("checkbox", { name: "Ask the team" })).toBeVisible();
  const brief = { kind: "brief_update", text: "One Brief.", data: JSON.stringify({ loop: "Map note", requestText: "Greet with howdy", decisions: ["howdy"], index: 0, tickets: [1] }) };
  await panel.getByLabel("Answer").fill(`Use howdy.\n${script([{ submit: brief }])}`);
  await panel.getByLabel("Gist").fill("Greet with howdy");
  await panel.getByRole("button", { name: "Resolve & close" }).click();

  await page.getByRole("button", { name: "Destination" }).click();
  await expect(panel).toContainText("#1: Greet with howdy");
  await panel.getByRole("button", { name: "Draft Briefs" }).click();
  const card = panel.getByRole("article", { name: "Brief" });
  await expect(card).toContainText("From Tickets #1", { timeout: 120_000 });
  await card.getByLabel("Workspace").selectOption({ label: "notes" });
  await card.getByRole("button", { name: "Approve & raise" }).click();
  await expect(page.getByRole("heading", { name: /Greetings/ })).toContainText("closed", { timeout: 30_000 });
  await card.getByRole("link", { name: /Open Run/ }).click();
  await expect(page.locator(".run-links")).toContainText("From Map Greetings");
});

test("Not a Map, keep grilling sends the proposal back to Questions", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await useFakeGrilling(page);
  await page.goto("/raise");
  await page.getByRole("button", { name: "Continue" }).click();
  const proposal = { title: "Too big", destination: "Everything", tickets: [{ question: "Where to start?" }] };
  await page.getByLabel("Message").fill(`Do everything.\n${script([{ submit: { kind: "map_proposal", text: "A Map?", data: JSON.stringify(proposal) } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  const proposed = page.getByRole("region", { name: "Proposed Map" });
  await expect(proposed).toBeVisible({ timeout: 120_000 });
  await proposed.getByRole("button", { name: "Not a Map, keep grilling" }).click();
  await expect(proposed).toHaveCount(0);
  await expect(page.getByLabel("Message")).toBeVisible();
});

test("New Map from the Maps list starts an empty Map its owner fills by hand", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.goto("/maps");
  await page.getByRole("button", { name: "New Map" }).click();
  await page.getByLabel("Map title").fill("Hand-made");
  await page.getByLabel("Destination").fill("Docs are complete");
  await page.getByRole("button", { name: "Create Map" }).click();
  await expect(page).toHaveURL(/\/maps\/[0-9a-f-]{36}/);
  const panel = page.getByLabel("Details");
  await panel.getByText("Add a Ticket").click();
  await panel.getByLabel("Ticket question").fill("List the missing pages");
  await panel.getByLabel("Ticket type").selectOption("task");
  await panel.getByRole("button", { name: "Add Ticket" }).click();
  await expect(page.getByRole("button", { name: "Ticket 1: List the missing pages" })).toBeVisible();
  await page.goto("/maps");
  await expect(page.getByRole("row").filter({ hasText: "Hand-made" })).toContainText("1 open · 1 ready");
});
