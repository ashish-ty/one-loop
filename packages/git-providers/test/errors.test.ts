import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGitHubProvider, createGitLabProvider, GitProviderError } from "../src/index.js";
import { parseIssueUrl, request } from "../src/http.js";

let base: string;
const server = createServer((req, res) => {
  if (req.url === "/text-error") {
    res.writeHead(500).end("plain failure");
    return;
  }
  if (req.url === "/empty") {
    res.writeHead(200).end("");
    return;
  }
  if (req.url?.startsWith("/github/api/app/installations")) {
    res.writeHead(200, { "content-type": "application/json" }).end("[]");
    return;
  }
  res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ message: "nope" }));
});

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("request", () => {
  it("maps a non-JSON failure to a GitProviderError with its status", async () => {
    const err = await request("github", `${base}/text-error`).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitProviderError);
    expect((err as GitProviderError).status).toBe(500);
    expect((err as Error).message).toContain("plain failure");
  });

  it("maps a JSON failure message", async () => {
    await expect(request("gitlab", `${base}/missing`)).rejects.toThrow(/404 nope/);
  });

  it("returns undefined for an empty body", async () => {
    expect(await request("github", `${base}/empty`)).toBeUndefined();
  });

  it("reports an unreachable host with status 0", async () => {
    const err = (await request("github", "http://127.0.0.1:1/x").catch((e: unknown) => e)) as GitProviderError;
    expect(err.status).toBe(0);
  });
});

describe("parseIssueUrl", () => {
  it("parses nested GitLab group paths", () => {
    expect(parseIssueUrl("gitlab", "https://gl.example/a/b/c/-/issues/7#note_1", "https://gl.example", "-/issues")).toEqual({ fullPath: "a/b/c", number: 7 });
  });

  it.each(["https://gl.example/a/b/-/issues/x", "https://gl.example/-/issues/3", "https://other.example/a/b/-/issues/3"])("refuses %s", (url) => {
    expect(() => parseIssueUrl("gitlab", url, "https://gl.example", "-/issues")).toThrow(GitProviderError);
  });
});

describe("provider guards", () => {
  const gitlab = createGitLabProvider({ baseUrl: "https://gl.example", clientId: "c", clientSecret: "s" });

  it("GitLab needs a user token for user-acting calls", async () => {
    await expect(gitlab.listRepos({ canPush: true })).rejects.toThrow(/user token/);
    await expect(gitlab.mintRunCredential({ repos: [], access: "write", ttlSeconds: 60 })).rejects.toThrow(/user token/);
    await expect(gitlab.mintBuildCredential({ repo: {} as never })).rejects.toThrow(/user token/);
  });

  it("caps a GitLab Run credential at the token's own lifetime and never revokes it", async () => {
    const cred = await gitlab.mintRunCredential({ repos: [], access: "write", ttlSeconds: 10 * 3600, owner: { accessToken: "t" } });
    expect(cred.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(2 * 3600_000);
    await expect(cred.revoke()).resolves.toBeUndefined();
  });

  it("refuses to refresh without a refresh token", async () => {
    await expect(gitlab.refresh({ accessToken: "a", refreshToken: null, expiresAt: null })).rejects.toThrow(/refresh/);
    const github = createGitHubProvider({ appId: "1", appSlug: "s", clientId: "c", clientSecret: "s", privateKey: "k", apiUrl: base, webUrl: base });
    await expect(github.refresh({ accessToken: "a", refreshToken: null, expiresAt: null })).rejects.toThrow(/refresh/);
  });

  it("reports a GitHub App with no installation", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const github = createGitHubProvider({ appId: "1", appSlug: "s", clientId: "c", clientSecret: "s", privateKey: privateKey.export({ type: "pkcs1", format: "pem" }).toString(), apiUrl: `${base}/github/api`, webUrl: base });
    await expect(github.listRepos({ canPush: true })).rejects.toThrow(/not installed/);
  });

  it("asks GitLab for the scopes one-loop needs", () => {
    expect(new URL(gitlab.authorizeUrl("s", "https://x/cb")).searchParams.get("scope")).toBe("openid profile email read_user api write_repository");
  });
});
