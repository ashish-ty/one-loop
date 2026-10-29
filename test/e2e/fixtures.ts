import { expect, type Page } from "@playwright/test";

export const FAKE = "http://127.0.0.1:18090";

/** The same git-host id for a login every time, so a restarted worker can't hand it to someone else. */
function idFor(host: string, login: string): number {
  let h = 7;
  for (const c of `${host}:${login}`) h = (h * 31 + c.charCodeAt(0)) % 1_000_000;
  return 10_000 + h;
}

export async function control(path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${FAKE}/_control/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`control ${path}: ${res.status}`);
  return res.json();
}

/** Logs a git-host user in through the fake host's OAuth flow. */
export async function loginAs(page: Page, host: "github" | "gitlab", login: string): Promise<void> {
  await control(`${host}/users`, { login, id: idFor(host, login), name: login });
  await control(`${host}/next-login`, { login });
  await page.goto("/login");
  await page.getByRole("button", { name: host === "github" ? "Log in with GitHub" : "Log in with GitLab" }).click();
}

/** Has an Admin invite someone through the API, using the Admin's browser session. */
export async function invite(page: Page, host: "github" | "gitlab", username: string, role: string): Promise<void> {
  const res = await page.evaluate(
    async ({ host, username, role }) => {
      const me = (await (await fetch("/api/me")).json()) as { csrfToken: string };
      const r = await fetch("/api/admin/invites", {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": me.csrfToken },
        body: JSON.stringify({ host, username, role }),
      });
      return r.status;
    },
    { host, username, role },
  );
  expect(res).toBe(201);
}

/** Calls the app's API from the page, as the logged-in Member. */
export async function apiCall<T>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const me = (await (await fetch("/api/me")).json()) as { csrfToken: string };
      const r = await fetch(path, { method, headers: { "content-type": "application/json", "x-csrf-token": me.csrfToken }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      return { status: r.status, data: (text ? JSON.parse(text) : null) as T };
    },
    { method, path, body },
  );
}

/**
 * Makes sure the "notes" Workspace exists on acme/notes with a good Snapshot. Idempotent:
 * specs share one Instance. Needs an Admin page.
 */
export async function ensureNotesWorkspace(page: Page): Promise<string> {
  await control("github/repos", { fullPath: "acme/notes", defaultBranch: "main" });
  const repos = await apiCall<{ repositories: Array<{ id: string; fullPath: string }> }>(page, "GET", "/api/admin/repositories");
  let repoId = repos.data.repositories.find((r) => r.fullPath === "acme/notes")?.id;
  if (!repoId) {
    const avail = await apiCall<{ repositories: Array<{ externalId: string; fullPath: string }> }>(page, "GET", "/api/admin/repositories/available?host=github");
    const ext = avail.data.repositories.find((r) => r.fullPath === "acme/notes")!.externalId;
    repoId = (await apiCall<{ repository: { id: string } }>(page, "POST", "/api/admin/repositories", { host: "github", externalId: ext })).data.repository.id;
  }
  const list = await apiCall<{ workspaces: Array<{ id: string; name: string }> }>(page, "GET", "/api/workspaces");
  let wsId = list.data.workspaces.find((w) => w.name === "notes")?.id;
  if (!wsId) {
    wsId = (await apiCall<{ id: string }>(page, "POST", "/api/workspaces", { name: "notes", repositories: [{ repositoryId: repoId, dir: "notes" }], cpus: 1, memoryMb: 1024, diskGb: 10, checkCommand: "test -f README.md" })).data.id;
  }
  await expect
    .poll(async () => (await apiCall<{ workspace: { snapshot: { lastGood: unknown } } }>(page, "GET", `/api/workspaces/${wsId}`)).data.workspace.snapshot.lastGood !== null, { timeout: 150_000 })
    .toBe(true);
  return wsId;
}

export async function importLoop(page: Page, yaml: string): Promise<string> {
  const res = await apiCall<{ id: string }>(page, "POST", "/api/loops/import", { yaml });
  expect([200, 201]).toContain(res.status);
  return res.data.id;
}

/**
 * Raises through the wizard the way a Member does when they know the Loop: pin it,
 * skip Grilling if the Loop allows, then fill the Brief and Approve & raise. Ends on the Run page.
 */
export async function raiseInWizard(page: Page, loop: string, workspace: string, request: string): Promise<void> {
  await page.goto("/raise");
  await page.getByRole("radio").filter({ has: page.getByText(loop, { exact: true }) }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  const skip = page.getByRole("button", { name: "Skip to review" });
  const card = page.getByRole("article", { name: "Brief" });
  await expect(skip.or(card)).toBeVisible();
  if (await skip.isVisible()) await skip.click();
  await card.getByLabel("Request").fill(request);
  await card.getByLabel("Workspace").selectOption({ label: workspace });
  await card.getByRole("button", { name: "Approve & raise" }).click();
  await card.getByRole("link", { name: /Open Run/ }).click();
  await expect(page).toHaveURL(/\/runs\/[0-9a-f-]{36}/);
}

/**
 * Grilling on the fake agent, with room for every spec's session: containers stay up until
 * they've idled 15 minutes, and the specs share one Instance.
 */
export async function useFakeGrilling(page: Page): Promise<void> {
  expect((await apiCall(page, "PATCH", "/api/admin/harness/settings", { grillingHarness: "fake" })).status).toBe(200);
  expect((await apiCall(page, "PATCH", "/api/admin/capacity", { grillingCpus: 16, grillingMemoryMb: 32768 })).status).toBe(200);
}
