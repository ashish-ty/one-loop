import { expect, test } from "@playwright/test";
import { apiCall, control, ensureNotesWorkspace, invite, loginAs } from "../fixtures.js";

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
