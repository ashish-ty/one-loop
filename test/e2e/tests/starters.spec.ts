import { expect, test, type Page } from "@playwright/test";
import { apiCall, control, ensureNotesWorkspace, loginAs } from "../fixtures.js";

async function loopId(page: Page, name: string): Promise<string> {
  const res = await apiCall<{ loops: Array<{ id: string; name: string; home: string }> }>(page, "GET", "/api/loops");
  return res.data.loops.find((l) => l.name === name && l.home === "starter")!.id;
}

async function raise(page: Page, name: string, requestText: string, inputs: Record<string, unknown> = {}): Promise<void> {
  const workspaceId = await ensureNotesWorkspace(page);
  const res = await apiCall<{ id: string }>(page, "POST", "/api/runs", { loopId: await loopId(page, name), workspaceId, requestText, inputs });
  expect(res.status, JSON.stringify(res.data)).toBe(201);
  await page.goto(`/runs/${res.data.id}`);
}

async function done(page: Page): Promise<void> {
  const id = page.url().split("/runs/")[1]!;
  await expect
    .poll(async () => (await apiCall<{ run: { state: string } }>(page, "GET", `/api/runs/${id}`)).data.run.state, { timeout: 180_000, intervals: [1000] })
    .toMatch(/done|failed|paused|cancelled/);
  const detail = (await apiCall<{ run: { state: string }; openItem: unknown; passes: unknown }>(page, "GET", `/api/runs/${id}`)).data;
  expect(detail.run.state, JSON.stringify({ item: detail.openItem, passes: detail.passes })).toBe("done");
  await expect(page.locator(".run-head")).toContainText("Done");
}

test.describe("Starter Loops with the fake agent", () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page, "github", "first-admin");
    // Starter Loops name no Harness: they run on the Instance's default (ADR 0026).
    expect((await apiCall(page, "PATCH", "/api/admin/harness/settings", { defaultHarness: "fake" })).status).toBe(200);
  });

  test("Do a task", async ({ page }) => {
    test.setTimeout(300_000);
    await raise(page, "Do a task", "Tidy the README");
    await done(page);
  });

  test("Research", async ({ page }) => {
    test.setTimeout(300_000);
    await raise(page, "Research", "How are notes stored?", { web_access: "no" });
    await done(page);
    await expect(page.getByText("Judge passed")).toBeVisible();
  });

  test("Develop", async ({ page }) => {
    test.setTimeout(300_000);
    await raise(page, "Develop", "Add a contributing guide");
    await expect(page.locator(".run-head")).toContainText("Paused · inbox", { timeout: 180_000 });
    const rail = page.locator(".run-rail");
    await rail.getByRole("button", { name: /^Approve: Approve the output/ }).click();
    await rail.getByRole("button", { name: "Send", exact: true }).click();
    // The answer resumes the Run; wait for that before waiting for it to finish.
    await expect(page.locator(".run-head")).not.toContainText("Paused", { timeout: 60_000 });
    await done(page);
    const tree = page.getByRole("navigation", { name: "Steps" });
    for (const step of ["Plan", "Implement", "Verify", "Open PR"]) await expect(tree).toContainText(step);
  });

  test("Triage", async ({ page }) => {
    test.setTimeout(300_000);
    await ensureNotesWorkspace(page);
    const { url } = (await control("github/issues", { repo: "acme/notes", title: "Notes vanish", body: "Saving loses the note." })) as { url: string };
    await raise(page, "Triage", "Triage the issue", { issue: url });
    await done(page);
    await expect(page.getByText("Issues fetched").or(page.getByText("issues fetched"))).toBeVisible();
  });
});
