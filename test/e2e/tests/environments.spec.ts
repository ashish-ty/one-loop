import { expect, test } from "@playwright/test";
import { apiCall, control, ensureNotesWorkspace, importLoop, invite, loginAs, raiseInWizard } from "../fixtures.js";

test("an Admin defines an Environment from a compose file; it deploys its Baseline, and every Member can see it", async ({ page, browser }) => {
  test.setTimeout(400_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await control("github/commit", {
    repo: "acme/notes",
    files: {
      "deploy/compose.yaml": 'services:\n  web:\n    build: ${ONE_LOOP_SRC_NOTES}\n    ports:\n      - "127.0.0.1:${ONE_LOOP_PORT_1}:8080"\n',
      Dockerfile: 'FROM busybox:1.36\nCMD ["sh", "-c", "mkdir -p /www && echo notes-qa > /www/index.html && httpd -f -p 8080 -h /www"]\n',
    },
  });

  await page.goto("/environments");
  await page.getByRole("button", { name: "New Environment" }).click();
  await page.getByLabel("Environment name").fill("qa");
  await page.getByLabel("Compose Repository").selectOption({ label: "acme/notes" });
  await page.getByLabel("Compose path").fill("deploy/compose.yaml");
  await page.getByRole("button", { name: "Add Repository" }).click();
  await page.getByLabel("Built Repository 1").selectOption({ label: "acme/notes" });
  await page.getByLabel("Directory 1").fill("notes");
  await page.getByLabel("Health check").fill("curl -fsS http://web:8080/");
  await page.getByRole("button", { name: "Create and deploy Baseline" }).click();
  await expect(page.getByRole("heading", { name: /^qa/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^qa/ })).toContainText("Baseline", { timeout: 300_000 });
  await expect(page.getByText("must be qa-grade", { exact: false }).or(page.getByText("qa-grade values only"))).toBeVisible();
  const ports = await apiCall<{ environment: { ports: Array<{ hostPort: number }> } }>(page, "GET", page.url().replace(/.*\/environments\//, "/api/environments/"));
  expect(ports.data.environment.ports).toHaveLength(1);

  await invite(page, "github", "env-viewer", "contributor");
  const viewer = await browser.newPage();
  await loginAs(viewer, "github", "env-viewer");
  await viewer.goto("/environments");
  await viewer.getByRole("link", { name: "qa" }).click();
  await expect(viewer.getByRole("heading", { name: /^qa/ })).toContainText("Baseline");
  await expect(viewer.getByRole("heading", { name: "Definition" })).toHaveCount(0);
});

const DEPLOY_LOOP = `oneLoop: 1
name: Ship notes to qa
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
      [{"run":"echo shipped >> shipped.txt && git add shipped.txt && git commit -qm ship"},{"call":{"tool":"propose_deploy","args":{"note":"try it on qa"}}},{"setNext":[{"run":"curl -fsS http://web:8080/ > got.txt"},{"say":"checked qa"}]}]
      \`\`\`
    proof:
      - command: test -s got.txt
    gated:
      - { action: deploy, environment: qa, ask: true }
`;

test("a Run's deploy is approved, served from its checkout, and released when its step ends", async ({ page }) => {
  test.setTimeout(500_000);
  await loginAs(page, "github", "first-admin");
  const loopId = await importLoop(page, DEPLOY_LOOP);
  const envs = await apiCall<{ environments: Array<{ id: string; name: string }> }>(page, "GET", "/api/environments");
  const qa = envs.data.environments.find((e) => e.name === "qa")!;
  expect((await apiCall(page, "PUT", `/api/environments/${qa.id}/loops`, { loopIds: [loopId] })).status).toBe(200);

  await raiseInWizard(page, "Ship notes to qa", "notes", "Try the notes on qa");
  const rail = page.locator(".run-rail");
  await expect(rail.getByRole("button", { name: "Approve deploy" })).toBeVisible({ timeout: 180_000 });
  await rail.getByRole("button", { name: "Approve deploy" }).click();
  const live = page.getByLabel("Activity").getByText(/qa is live/);
  const failed = page.getByLabel("Activity").getByText(/Deploy to qa failed/);
  await expect(live.or(failed)).toBeVisible({ timeout: 300_000 });
  if (await failed.isVisible()) {
    const env = await apiCall<{ environment: { lastLog: string } }>(page, "GET", `/api/environments/${qa.id}`);
    throw new Error(`deploy failed:\n${env.data.environment.lastLog.slice(-3000)}`);
  }
  await expect(page.locator(".run-head")).toContainText("Done", { timeout: 180_000 });

  await page.goto(`/environments/${qa.id}`);
  await expect(page.getByRole("heading", { name: /^qa/ })).toContainText("Baseline", { timeout: 300_000 });
  await expect(page.getByRole("row").filter({ hasText: "Ship notes to qa v1" })).toContainText("span end");

  // Maintenance holds the queue until an Admin ends it.
  await page.getByRole("button", { name: "Start maintenance" }).click();
  await expect(page.getByRole("status")).toContainText("In maintenance");
  await page.getByRole("button", { name: "End maintenance" }).click();
  await expect(page.getByRole("status")).toHaveCount(0);
});
