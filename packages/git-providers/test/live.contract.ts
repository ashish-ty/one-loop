/**
 * Contract checks against a real GitHub test org and gitlab.com test group.
 * Run only by the scheduled workflow on main, with CI-only credentials:
 *   pnpm --filter @one-loop/git-providers test:live
 */
import { describe, expect, it } from "vitest";
import { createGitHubProvider, createGitLabProvider } from "../src/index.js";

const env = process.env;
const github = env.LIVE_GITHUB_APP_ID
  ? createGitHubProvider({
      appId: env.LIVE_GITHUB_APP_ID,
      appSlug: env.LIVE_GITHUB_APP_SLUG ?? "",
      clientId: env.LIVE_GITHUB_CLIENT_ID ?? "",
      clientSecret: env.LIVE_GITHUB_CLIENT_SECRET ?? "",
      privateKey: env.LIVE_GITHUB_PRIVATE_KEY ?? "",
      apiUrl: "https://api.github.com",
      webUrl: "https://github.com",
    })
  : null;
const gitlab = env.LIVE_GITLAB_TOKEN ? createGitLabProvider({ baseUrl: "https://gitlab.com", clientId: "", clientSecret: "" }) : null;

describe.skipIf(!github)("live GitHub", () => {
  it("lists the installation's repositories and mints a narrowed token", async () => {
    const repos = await github!.listRepos({ canPush: true });
    expect(repos.length).toBeGreaterThan(0);
    const cred = await github!.mintRunCredential({ repos: repos.slice(0, 1), access: "read", ttlSeconds: 3600 });
    expect(cred.gitUsername).toBe("x-access-token");
    await cred.revoke();
  });
});

describe.skipIf(!gitlab)("live GitLab", () => {
  it("identifies the user and lists pushable projects", async () => {
    const user = { accessToken: env.LIVE_GITLAB_TOKEN ?? "" };
    expect((await gitlab!.getIdentity(user.accessToken)).username).toBeTruthy();
    await gitlab!.listRepos({ canPush: true, user });
  });
});
