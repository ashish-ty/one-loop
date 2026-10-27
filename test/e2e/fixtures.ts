import { expect, type Page } from "@playwright/test";

export const FAKE = "http://127.0.0.1:18090";
let seq = 7000;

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
  await control(`${host}/users`, { login, id: seq++, name: login });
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
