import { expect, test, type Page } from "@playwright/test";
import { apiCall, control, ensureNotesWorkspace, importLoop, invite, loginAs } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Ship hello
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: ship
    prompt: |
      Ship it.
      \`\`\`fake-agent
      [{"run":"echo hello > hello.txt"},{"call":{"tool":"propose_push","args":{"message":"Add hello"}}},{"call":{"tool":"propose_open_change_request","args":{"title":"Say hello","body":"Adds hello.txt"}}},{"say":"shipped"}]
      \`\`\`
    proof:
      - command: test -f hello.txt
    gated:
      - { action: push, ask: false }
      - { action: open_change_request, ask: false }
`;

async function raiseShip(page: Page, workspace: string, request: string): Promise<void> {
  await page.goto("/raise");
  await page.getByLabel("Loop").selectOption({ label: "Ship hello" });
  await page.getByLabel("Workspace").selectOption({ label: workspace });
  await page.getByLabel("Request").fill(request);
  await page.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(page.locator(".run-head")).toContainText("Done", { timeout: 180_000 });
}

test("a Run pushes its branch and opens a GitHub pull request, shown on the Run page", async ({ page }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await raiseShip(page, "notes", "Ship hello on GitHub");
  const card = page.locator(".cr-card");
  await expect(card).toContainText("Pull request");
  await expect(card.getByRole("link", { name: /acme\/notes #\d+/ })).toBeVisible();
  const prs = (await control("github/change-requests?repo=acme/notes")) as Array<{ title: string; author: string }>;
  expect(prs.some((p) => p.title === "Say hello" && p.author.endsWith("[bot]"))).toBe(true);
});

test("a GitLab Run opens its merge request as the Owner", async ({ page, browser }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await importLoop(page, LOOP);
  await invite(page, "gitlab", "gl-shipper", "admin");
  await control("gitlab/repos", { fullPath: "grp/ship", defaultBranch: "main", members: { "gl-shipper": 40 } });

  const gl = await browser.newPage();
  await loginAs(gl, "gitlab", "gl-shipper");
  const repos = await apiCall<{ repositories: Array<{ id: string; fullPath: string }> }>(gl, "GET", "/api/admin/repositories");
  let repoId = repos.data.repositories.find((r) => r.fullPath === "grp/ship")?.id;
  if (!repoId) {
    const avail = await apiCall<{ repositories: Array<{ externalId: string; fullPath: string }> }>(gl, "GET", "/api/admin/repositories/available?host=gitlab");
    const ext = avail.data.repositories.find((r) => r.fullPath === "grp/ship")!.externalId;
    repoId = (await apiCall<{ repository: { id: string } }>(gl, "POST", "/api/admin/repositories", { host: "gitlab", externalId: ext })).data.repository.id;
  }
  const ws = await apiCall<{ id: string }>(gl, "POST", "/api/workspaces", { name: "ship-gl", repositories: [{ repositoryId: repoId, dir: "ship" }], cpus: 1, memoryMb: 1024, diskGb: 10, checkCommand: "test -f README.md" });
  expect(ws.status).toBe(201);
  await expect
    .poll(async () => (await apiCall<{ workspace: { snapshot: { lastGood: unknown } } }>(gl, "GET", `/api/workspaces/${ws.data.id}`)).data.workspace.snapshot.lastGood !== null, { timeout: 150_000 })
    .toBe(true);

  await raiseShip(gl, "ship-gl", "Ship hello on GitLab");
  await expect(gl.locator(".cr-card")).toContainText("Merge request");
  await expect(gl.locator(".cr-card").getByRole("link", { name: /grp\/ship #1/ })).toBeVisible();
  const mrs = (await control("gitlab/change-requests?repo=grp/ship")) as Array<{ title: string; author: string }>;
  expect(mrs).toEqual([expect.objectContaining({ title: "Say hello", author: "gl-shipper" })]);
});
