import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeGitHost, type FakeGitHost } from "@one-loop/fake-git-host";
import { createGitHubProvider, createGitLabProvider, GitProviderError, type GitProvider, type OAuthTokens, type RepoRef, type UserAuth } from "../src/index.js";

let fake: FakeGitHost;

beforeAll(async () => {
  fake = await startFakeGitHost();
});
afterAll(async () => {
  await fake.stop();
});

interface Harness {
  provider: () => GitProvider;
  seed: () => { login: string; repo: string; other: string };
}

const REDIRECT = "http://one-loop.test/auth/callback";

const harnesses: Record<"github" | "gitlab", Harness> = {
  github: {
    provider: () => createGitHubProvider({ ...fake.github.config }),
    seed: () => {
      fake.github.addUser({ login: "octo", id: 101, name: "Octo Cat" });
      fake.github.addRepo({ fullPath: "acme/web", defaultBranch: "main" });
      fake.github.addRepo({ fullPath: "acme/api", defaultBranch: "main" });
      return { login: "octo", repo: "acme/web", other: "acme/api" };
    },
  },
  gitlab: {
    provider: () => createGitLabProvider({ ...fake.gitlab.config }),
    seed: () => {
      fake.gitlab.addUser({ login: "tanuki", id: 202, name: "Tanu Ki" });
      fake.gitlab.addRepo({ fullPath: "acme/web", defaultBranch: "main", members: { tanuki: 30 } });
      fake.gitlab.addRepo({ fullPath: "acme/api", defaultBranch: "main", members: { tanuki: 20 } });
      return { login: "tanuki", repo: "acme/web", other: "acme/api" };
    },
  },
};

const execFileP = promisify(execFile);

// Async on purpose: the fake host runs in this process, so blocking git would deadlock it.
async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileP("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "true" } });
  return stdout;
}

function authedUrl(repo: RepoRef, user: string, token: string): string {
  const u = new URL(repo.cloneUrl);
  u.username = user;
  u.password = token;
  return u.toString();
}

describe.each(["github", "gitlab"] as const)("%s provider contract", (hostName) => {
  const h = harnesses[hostName];
  let provider: GitProvider;
  let seed: { login: string; repo: string; other: string };
  let tokens: OAuthTokens;
  let user: UserAuth;

  beforeAll(async () => {
    seed = h.seed();
    provider = h.provider();
    fake[hostName].setNextLogin(seed.login);
    const res = await fetch(provider.authorizeUrl("state-1", REDIRECT), { redirect: "manual" });
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.searchParams.get("state")).toBe("state-1");
    const result = await provider.login(location.searchParams.get("code") ?? "", REDIRECT);
    tokens = result.tokens;
    user = { accessToken: tokens.accessToken };
    expect(result.identity).toMatchObject({ host: hostName, username: seed.login });
    expect(result.identity.noreplyEmail).toMatch(/noreply/);
  });

  it("refreshes tokens, rotating the access token", async () => {
    const next = await provider.refresh(tokens);
    expect(next.accessToken).not.toBe(tokens.accessToken);
    expect((await provider.getIdentity(next.accessToken)).username).toBe(seed.login);
    tokens = next;
    user = { accessToken: next.accessToken };
  });

  it("refuses a bad authorization code", async () => {
    await expect(provider.login("nope", REDIRECT)).rejects.toBeInstanceOf(GitProviderError);
  });

  it("lists repositories one-loop can push to", async () => {
    const repos = await provider.listRepos({ canPush: true, user });
    const paths = repos.map((r) => r.fullPath);
    expect(paths).toContain(seed.repo);
    if (hostName === "gitlab") expect(paths).not.toContain(seed.other);
    expect(repos.find((r) => r.fullPath === seed.repo)?.defaultBranch).toBe("main");
  });

  if (hostName === "github") {
    it("lists nothing to push to when the App was installed read-only", async () => {
      const granted = fake.github.installationPermissions;
      fake.github.installationPermissions = { contents: "read", metadata: "read" };
      try {
        expect(await provider.listRepos({ canPush: true, user })).toEqual([]);
        expect((await provider.listRepos({ canPush: false, user })).every((r) => !r.canPush)).toBe(true);
      } finally {
        fake.github.installationPermissions = granted;
      }
    });
  }

  it("mints a Run credential that clones and pushes, narrowed to the requested repos", async () => {
    const repos = await provider.listRepos({ canPush: false, user });
    const web = repos.find((r) => r.fullPath === seed.repo)!;
    const cred = await provider.mintRunCredential({ repos: [web], access: "write", ttlSeconds: 3600, owner: user });
    expect(cred.gitUsername).toBe(hostName === "github" ? "x-access-token" : "oauth2");
    expect(cred.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(3600_000 + 5000);

    const dir = mkdtempSync(join(tmpdir(), "contract-"));
    await git(dir, "clone", authedUrl(web, cred.gitUsername, cred.token), "co");
    const co = join(dir, "co");
    writeFileSync(join(co, "hello.txt"), "hi");
    await git(co, "-c", "user.name=t", "-c", "user.email=t@e", "add", ".");
    await git(co, "-c", "user.name=t", "-c", "user.email=t@e", "commit", "-m", "hi");
    await git(co, "push", "origin", "HEAD:refs/heads/one-loop/abc-hello");
    expect(fake.branches(hostName, seed.repo)).toContain("one-loop/abc-hello");

    if (hostName === "github") {
      const api = repos.find((r) => r.fullPath === seed.other)!;
      await expect(git(dir, "clone", authedUrl(api, cred.gitUsername, cred.token), "other")).rejects.toThrow();
      await cred.revoke();
      await expect(git(dir, "clone", authedUrl(web, cred.gitUsername, cred.token), "again")).rejects.toThrow();
    }
  });

  it("mints a build credential that clones", async () => {
    const repos = await provider.listRepos({ canPush: false, user });
    const web = repos.find((r) => r.fullPath === seed.repo)!;
    const cred = await provider.mintBuildCredential({ repo: web, repoCredential: user });
    const dir = mkdtempSync(join(tmpdir(), "build-"));
    await git(dir, "clone", authedUrl(web, cred.gitUsername, cred.token), "co");
  });

  it("opens a change request", async () => {
    const repos = await provider.listRepos({ canPush: false, user });
    const web = repos.find((r) => r.fullPath === seed.repo)!;
    const cr = await provider.openChangeRequest({ repo: web, head: "one-loop/abc-hello", base: "main", title: "Hello", body: "Owner: @x", owner: user });
    expect(cr.number).toBeGreaterThan(0);
    expect(cr.url).toContain(seed.repo);
    expect(fake.changeRequests(hostName, seed.repo)).toEqual([expect.objectContaining({ title: "Hello", head: "one-loop/abc-hello", base: "main" })]);
  });

  it("fetches an issue and posts a comment on it", async () => {
    const issueUrl = fake[hostName].addIssue(seed.repo, { title: "Broken", body: "It fails", comments: ["+1"] });
    const issue = await provider.fetchIssue({ issueUrl, owner: user });
    expect(issue).toMatchObject({ title: "Broken", body: "It fails" });
    expect(issue.comments.map((c) => c.body)).toEqual(["+1"]);
    const posted = await provider.postIssueComment({ issueUrl, body: "Looking", owner: user });
    expect(posted.url).toContain(seed.repo);
    expect((await provider.fetchIssue({ issueUrl, owner: user })).comments.map((c) => c.body)).toEqual(["+1", "Looking"]);
  });

  it("rejects an issue URL from another host", async () => {
    await expect(provider.fetchIssue({ issueUrl: "https://example.org/x/y/issues/1", owner: user })).rejects.toThrow();
  });
});
