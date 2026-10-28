import { expect, test } from "@playwright/test";
import { apiCall, ensureNotesWorkspace, loginAs } from "../fixtures.js";

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";

test("a Member grills a request: a question with suggestions, then a Brief", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  expect((await apiCall(page, "PATCH", "/api/admin/harness/settings", { grillingHarness: "fake" })).status).toBe(200);

  await page.goto("/conversations");
  await page.getByRole("button", { name: "New conversation" }).click();
  await expect(page).toHaveURL(/\/conversations\/[0-9a-f-]{36}/);
  await page.getByLabel("Workspace").selectOption({ label: "notes" });

  await page.getByLabel("Message").fill(`Add a greeting.\n${script([{ submit: { kind: "question", text: "Which greeting?", suggestions: ["hello", "howdy"] } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  const transcript = page.getByLabel("Transcript");
  await expect(transcript).toContainText("Which greeting?", { timeout: 120_000 });
  await expect(transcript.getByRole("button", { name: "howdy" })).toBeVisible();

  await page.getByLabel("Message").fill(`howdy\n${script([{ submit: { kind: "brief_update", text: "Here's the Brief.", data: JSON.stringify({ requestText: "Add a howdy greeting", decisions: ["Use howdy"] }) } }])}`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(transcript).toContainText("Add a howdy greeting", { timeout: 60_000 });
  await expect(transcript).toContainText("Use howdy");

  await page.goto("/conversations");
  await expect(page.getByRole("row").first()).toBeVisible();
});
