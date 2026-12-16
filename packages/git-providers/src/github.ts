import { createSign } from "node:crypto";
import { parseIssueUrl, request } from "./http.js";
import { GitProviderError, type GitCredential, type GitProvider, type Identity, type IssueSnapshot, type OAuthTokens, type RepoRef } from "./types.js";

export interface GitHubConfig {
  appId: string;
  appSlug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  apiUrl: string;
  webUrl: string;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
}

interface InstallationRepo {
  id: number;
  full_name: string;
  default_branch: string;
  clone_url: string;
}

const RUN_TOKEN_TTL_MS = 3600_000; // GitHub fixes installation tokens at one hour

export function createGitHubProvider(config: GitHubConfig): GitProvider {
  const api = config.apiUrl.replace(/\/$/, "");
  const web = config.webUrl.replace(/\/$/, "");
  let installationId: number | undefined;

  function appJwt(): string {
    const now = Math.floor(Date.now() / 1000);
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iat: now - 60, exp: now + 540, iss: config.appId })}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(config.privateKey).toString("base64url");
    return `${unsigned}.${signature}`;
  }

  async function installation(): Promise<number> {
    if (installationId !== undefined) return installationId;
    const list = await request<Array<{ id: number }>>("github", `${api}/app/installations`, { token: appJwt() });
    const first = list[0];
    if (!first) throw new GitProviderError("the GitHub App is not installed on any account", 404, "github");
    installationId = first.id;
    return first.id;
  }

  /** An installation token has no user role, so its per-repo `permissions` are all false; push rests on the App's grant. */
  async function installationCanPush(): Promise<boolean> {
    const id = await installation();
    const res = await request<{ permissions?: Record<string, string> }>("github", `${api}/app/installations/${id}`, { token: appJwt() });
    return res.permissions?.contents === "write";
  }

  async function installationToken(repos: RepoRef[] | null, permissions: Record<string, string>): Promise<GitCredential> {
    const id = await installation();
    const body: Record<string, unknown> = { permissions };
    if (repos) body.repositories = repos.map((r) => r.fullPath.split("/").pop());
    const res = await request<{ token: string; expires_at: string }>("github", `${api}/app/installations/${id}/access_tokens`, { method: "POST", token: appJwt(), body });
    return {
      gitUsername: "x-access-token",
      token: res.token,
      expiresAt: new Date(res.expires_at ?? Date.now() + RUN_TOKEN_TTL_MS),
      revoke: async () => {
        await request("github", `${api}/installation/token`, { method: "DELETE", token: res.token });
      },
    };
  }

  async function exchange(form: Record<string, string>): Promise<OAuthTokens> {
    const res = await request<TokenResponse>("github", `${web}/login/oauth/access_token`, {
      method: "POST",
      form: { client_id: config.clientId, client_secret: config.clientSecret, ...form },
    });
    if (res.error || !res.access_token) throw new GitProviderError(`GitHub token exchange failed: ${res.error ?? "no token"}`, 401, "github");
    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token ?? null,
      expiresAt: res.expires_in ? new Date(Date.now() + res.expires_in * 1000) : null,
    };
  }

  async function getIdentity(accessToken: string): Promise<Identity> {
    const u = await request<{ id: number; login: string; name: string | null; avatar_url?: string }>("github", `${api}/user`, { token: accessToken });
    return {
      host: "github",
      hostUserId: String(u.id),
      username: u.login,
      name: u.name ?? u.login,
      noreplyEmail: `${u.id}+${u.login}@users.noreply.github.com`,
      avatarUrl: u.avatar_url ?? null,
    };
  }

  function issueParts(issueUrl: string) {
    return parseIssueUrl("github", issueUrl, web, "issues");
  }

  async function issueToken(fullPath: string): Promise<GitCredential> {
    return installationToken([{ fullPath } as RepoRef], { issues: "write" });
  }

  return {
    host: "github",
    authorizeUrl(state, redirectUri) {
      const u = new URL(`${web}/login/oauth/authorize`);
      u.searchParams.set("client_id", config.clientId);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("state", state);
      return u.toString();
    },
    async login(code, redirectUri) {
      const tokens = await exchange({ code, redirect_uri: redirectUri });
      return { identity: await getIdentity(tokens.accessToken), tokens };
    },
    async refresh(tokens) {
      if (!tokens.refreshToken) throw new GitProviderError("no refresh token", 401, "github");
      return exchange({ grant_type: "refresh_token", refresh_token: tokens.refreshToken });
    },
    getIdentity,
    async listRepos({ canPush }) {
      const push = await installationCanPush();
      if (canPush && !push) return [];
      const cred = await installationToken(null, { contents: "read", metadata: "read" });
      const repos: RepoRef[] = [];
      try {
        for (let page = 1; ; page++) {
          const res = await request<{ repositories: InstallationRepo[] }>("github", `${api}/installation/repositories?per_page=100&page=${page}`, { token: cred.token });
          for (const r of res.repositories) {
            repos.push({ host: "github", externalId: String(r.id), fullPath: r.full_name, defaultBranch: r.default_branch, canPush: push, cloneUrl: r.clone_url });
          }
          if (res.repositories.length < 100) break;
        }
      } finally {
        await cred.revoke().catch(() => undefined);
      }
      return repos;
    },
    async mintRunCredential({ repos, access }) {
      const permissions: Record<string, string> = access === "write" ? { contents: "write", pull_requests: "write", issues: "write" } : { contents: "read" };
      return installationToken(repos, permissions);
    },
    async mintBuildCredential({ repo }) {
      return installationToken([repo], { contents: "read" });
    },
    async openChangeRequest({ repo, head, base, title, body }) {
      const cred = await installationToken([repo], { pull_requests: "write", contents: "read" });
      try {
        const res = await request<{ number: number; html_url: string }>("github", `${api}/repos/${repo.fullPath}/pulls`, { method: "POST", token: cred.token, body: { head, base, title, body } });
        return { number: res.number, url: res.html_url };
      } finally {
        await cred.revoke().catch(() => undefined);
      }
    },
    async postIssueComment({ issueUrl, body }) {
      const { fullPath, number } = issueParts(issueUrl);
      const cred = await issueToken(fullPath);
      try {
        const res = await request<{ html_url: string }>("github", `${api}/repos/${fullPath}/issues/${number}/comments`, { method: "POST", token: cred.token, body: { body } });
        return { url: res.html_url };
      } finally {
        await cred.revoke().catch(() => undefined);
      }
    },
    async fetchIssue({ issueUrl }): Promise<IssueSnapshot> {
      const { fullPath, number } = issueParts(issueUrl);
      const cred = await issueToken(fullPath);
      try {
        const issue = await request<{ title: string; body: string | null; html_url: string }>("github", `${api}/repos/${fullPath}/issues/${number}`, { token: cred.token });
        const comments = await request<Array<{ user: { login: string }; body: string; created_at: string }>>("github", `${api}/repos/${fullPath}/issues/${number}/comments?per_page=100`, { token: cred.token });
        return {
          url: issue.html_url,
          title: issue.title,
          body: issue.body ?? "",
          comments: comments.map((c) => ({ author: c.user.login, body: c.body, createdAt: c.created_at })),
        };
      } finally {
        await cred.revoke().catch(() => undefined);
      }
    },
  };
}
