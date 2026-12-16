import { describe, expect, it } from "vitest";
import { createLocalProvider, GitProviderError, type RepoRef } from "../src/index.js";

const repo: RepoRef = { host: "local", externalId: "/Users/dev/web", fullPath: "/Users/dev/web", defaultBranch: "main", canPush: true, cloneUrl: "file:///Users/dev/web" };

describe("local provider", () => {
  const local = createLocalProvider();

  it("needs no token: git reaches the repo through the launcher's mount", async () => {
    const run = await local.mintRunCredential({ repos: [repo], access: "write", ttlSeconds: 3600 });
    const build = await local.mintBuildCredential({ repo });
    for (const cred of [run, build]) {
      expect(cred.gitUsername).toBe("local");
      await expect(cred.revoke()).resolves.toBeUndefined();
    }
    expect(run.expiresAt.getTime()).toBeGreaterThan(Date.now() + 3500_000);
  });

  it("lists nothing: an Admin connects a local repo by its path", async () => {
    expect(await local.listRepos({ canPush: true })).toEqual([]);
  });

  it("has no login, pull requests or issues", async () => {
    expect(() => local.authorizeUrl("s", "http://x")).toThrow(GitProviderError);
    await expect(local.login("c", "http://x")).rejects.toMatchObject({ host: "local", status: 400 });
    await expect(local.openChangeRequest({ repo, head: "b", base: "main", title: "t", body: "b" })).rejects.toThrow(/no pull requests/);
    await expect(local.fetchIssue({ issueUrl: "https://x/1" })).rejects.toThrow(/no issues/);
  });
});
