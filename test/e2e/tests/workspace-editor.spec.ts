import { expect, test } from "@playwright/test";
import { apiCall, ensureNotesWorkspace, loginAs } from "../fixtures.js";

const script = (actions: unknown[]) => "```fake-agent\n" + JSON.stringify(actions) + "\n```";
const draft = (repositoryId: string, setupSteps: string[]) => ({ submit: { kind: "workspace_draft", text: "Here's a draft.", data: JSON.stringify({ definition: { name: "grilled", repositories: [{ repositoryId, dir: "notes" }], setupSteps, cpus: 1, memoryMb: 1024, diskGb: 10, checkCommand: "test -f README.md", secrets: [{ name: "NPM_TOKEN", scope: "setup" }] } }) } });

test("Grilling drafts a Workspace; a failing build marks its station, and Grilling's fix builds good", async ({ page }) => {
  test.setTimeout(400_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  expect((await apiCall(page, "PATCH", "/api/admin/harness/settings", { grillingHarness: "fake" })).status).toBe(200);
  const repos = await apiCall<{ repositories: Array<{ id: string; fullPath: string }> }>(page, "GET", "/api/admin/repositories");
  const repoId = repos.data.repositories.find((r) => r.fullPath === "acme/notes")!.id;

  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("grilled");
  const grilling = page.getByRole("complementary", { name: "Grilling" });
  await grilling.getByLabel("Message").fill(`It's for acme/notes.\n${script([draft(repoId, ["exit 1"])])}`);
  await grilling.getByRole("button", { name: "Send" }).click();
  const track = page.getByLabel("Track");
  await expect(track.getByRole("button", { name: /Setup steps/ })).toHaveClass(/changed/, { timeout: 120_000 });
  await track.getByRole("button", { name: /Secrets/ }).click();
  await expect(page.getByRole("dialog")).toContainText("NPM_TOKEN (Setup secret)");
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]{36}/);
  await expect(page.getByText(/Snapshot: failed/)).toBeVisible({ timeout: 150_000 });
  await expect(track.getByRole("button", { name: /Setup steps/ })).toHaveClass(/bad/);

  // The next message carries the failed build's log; Grilling proposes a fix to the definition.
  await grilling.getByLabel("Message").fill(`Why did it fail?\n${script([draft(repoId, ["echo fixed"])])}`);
  await grilling.getByRole("button", { name: "Send" }).click();
  await expect(track.getByRole("button", { name: /Setup steps/ })).toHaveClass(/changed/, { timeout: 120_000 });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Snapshot: good/)).toBeVisible({ timeout: 150_000 });
  await expect(track.getByRole("button", { name: /Setup steps/ })).not.toHaveClass(/bad/);
});
