import { expect, test } from "@playwright/test";
import { apiCall, ensureNotesWorkspace, importLoop, loginAs } from "../fixtures.js";

// Passes when proving on main; on a Run's branch it fails until the repair turn creates fixed.txt.
const START_STEP = [
  'if [ "$(git rev-parse --abbrev-ref HEAD)" = main ]; then exit 0; fi',
  'test -f fixed.txt || { printf "\\`\\`\\`fake-agent\\n%s\\n\\`\\`\\`\\n" \'[{"run":"touch fixed.txt"},{"submit":{"summary":"Created fixed.txt"}}]\'; exit 1; }',
].join("\n");

const LOOP = `oneLoop: 1
name: Work after setup
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: work
    title: Do the work
    prompt: |
      Work.
      \`\`\`fake-agent
      [{"say":"working"}]
      \`\`\`
    proof:
      - command: test -f fixed.txt
`;

test("failed start steps get one Setup repair turn, shown as its own row before step one", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  const repos = await apiCall<{ repositories: Array<{ id: string; fullPath: string }> }>(page, "GET", "/api/admin/repositories");
  const repoId = repos.data.repositories.find((r) => r.fullPath === "acme/notes")!.id;
  const list = await apiCall<{ workspaces: Array<{ id: string; name: string }> }>(page, "GET", "/api/workspaces");
  let wsId = list.data.workspaces.find((w) => w.name === "drifted")?.id;
  if (!wsId) {
    wsId = (await apiCall<{ id: string }>(page, "POST", "/api/workspaces", { name: "drifted", repositories: [{ repositoryId: repoId, dir: "notes" }], startSteps: [START_STEP], cpus: 1, memoryMb: 1024, diskGb: 10, checkCommand: "test -f README.md" })).data.id;
  }
  await expect
    .poll(async () => (await apiCall<{ workspace: { snapshot: { lastGood: unknown } } }>(page, "GET", `/api/workspaces/${wsId}`)).data.workspace.snapshot.lastGood !== null, { timeout: 150_000 })
    .toBe(true);
  await importLoop(page, LOOP);

  await page.goto("/raise");
  await page.getByLabel("Loop").selectOption({ label: "Work after setup" });
  await page.getByLabel("Workspace").selectOption({ label: "drifted" });
  await page.getByLabel("Request").fill("Work despite drift");
  await page.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(page.locator(".run-head")).toContainText("Done", { timeout: 180_000 });
  const tree = page.getByRole("navigation", { name: "Steps" });
  const rows = tree.locator(".step");
  await expect(rows.nth(0)).toContainText("Setup repair");
  await expect(rows.nth(0)).toContainText("passed");
  await expect(rows.nth(1)).toContainText("Do the work");
});
