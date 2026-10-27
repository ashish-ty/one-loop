import { parseIssueUrl, request } from "./http.js";
import { GitProviderError, type GitCredential, type GitProvider, type Identity, type OAuthTokens, type RepoRef, type UserAuth } from "./types.js";

export interface GitLabConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
}

export const GITLAB_SCOPES = "openid profile email read_user api write_repository";
const GITLAB_TOKEN_TTL_MS = 2 * 3600_000; // GitLab access tokens live about two hours

interface Project {
  id: number;
  path_with_namespace: string;
  default_branch: string | null;
  http_url_to_repo: string;
  permissions?: { project_access?: { access_level: number } | null; group_access?: { access_level: number } | null };
}

function requireUser(user: UserAuth | undefined, what: string): UserAuth {
  if (!user) throw new GitProviderError(`GitLab needs a user token to ${what}`, 401, "gitlab");
  return user;
}

export function createGitLabProvider(config: GitLabConfig): GitProvider {
  const base = config.baseUrl.replace(/\/$/, "");
  const api = `${base}/api/v4`;

  async function exchange(form: Record<string, string>): Promise<OAuthTokens> {
    const res = await request<{ access_token: string; refresh_token?: string; expires_in?: number }>("gitlab", `${base}/oauth/token`, {
      method: "POST",
      form: { client_id: config.clientId, client_secret: config.clientSecret, ...form },
    }).catch((error: unknown) => {
      if (error instanceof GitProviderError) throw new GitProviderError(`GitLab token exchange failed: ${error.status}`, 401, "gitlab");
      throw error;
    });
    return {
      accessToken: res.access_token,
      refreshToken: res.refresh_token ?? null,
      expiresAt: res.expires_in ? new Date(Date.now() + res.expires_in * 1000) : null,
    };
  }

  async function getIdentity(accessToken: string): Promise<Identity> {
    const u = await request<{ id: number; username: string; name: string; avatar_url?: string }>("gitlab", `${api}/user`, { token: accessToken });
    return {
      host: "gitlab",
      hostUserId: String(u.id),
      username: u.username,
      name: u.name || u.username,
      noreplyEmail: `${u.id}-${u.username}@users.noreply.${new URL(base).hostname}`,
      avatarUrl: u.avatar_url ?? null,
    };
  }

  function userCredential(user: UserAuth, ttlSeconds: number): GitCredential {
    return {
      gitUsername: "oauth2",
      token: user.accessToken,
      expiresAt: new Date(Date.now() + Math.min(ttlSeconds * 1000, GITLAB_TOKEN_TTL_MS)),
      revoke: async () => {
        // The Owner's own OAuth token: it expires on its own and other sessions still use it.
      },
    };
  }

  const project = (fullPath: string) => encodeURIComponent(fullPath);

  return {
    host: "gitlab",
    authorizeUrl(state, redirectUri) {
      const u = new URL(`${base}/oauth/authorize`);
      u.searchParams.set("client_id", config.clientId);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("state", state);
      u.searchParams.set("scope", GITLAB_SCOPES);
      return u.toString();
    },
    async login(code, redirectUri) {
      const tokens = await exchange({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
      return { identity: await getIdentity(tokens.accessToken), tokens };
    },
    async refresh(tokens) {
      if (!tokens.refreshToken) throw new GitProviderError("no refresh token", 401, "gitlab");
      return exchange({ grant_type: "refresh_token", refresh_token: tokens.refreshToken });
    },
    getIdentity,
    async listRepos({ canPush, user }) {
      const auth = requireUser(user, "list projects");
      const repos: RepoRef[] = [];
      for (let page = 1; ; page++) {
        const list = await request<Project[]>("gitlab", `${api}/projects?membership=true&min_access_level=${canPush ? 30 : 10}&per_page=100&page=${page}`, { token: auth.accessToken });
        for (const p of list) {
          const level = Math.max(p.permissions?.project_access?.access_level ?? 0, p.permissions?.group_access?.access_level ?? 0);
          repos.push({ host: "gitlab", externalId: String(p.id), fullPath: p.path_with_namespace, defaultBranch: p.default_branch ?? "main", canPush: level >= 30, cloneUrl: p.http_url_to_repo });
        }
        if (list.length < 100) break;
      }
      return repos;
    },
    async mintRunCredential({ owner, ttlSeconds }) {
      return userCredential(requireUser(owner, "mint a Run credential"), ttlSeconds);
    },
    async mintBuildCredential({ repoCredential }) {
      return userCredential(requireUser(repoCredential, "build a Snapshot"), 3600);
    },
    async openChangeRequest({ repo, head, base: target, title, body, owner }) {
      const auth = requireUser(owner, "open a merge request");
      const res = await request<{ iid: number; web_url: string }>("gitlab", `${api}/projects/${project(repo.fullPath)}/merge_requests`, {
        method: "POST",
        token: auth.accessToken,
        body: { source_branch: head, target_branch: target, title, description: body },
      });
      return { number: res.iid, url: res.web_url };
    },
    async postIssueComment({ issueUrl, body, owner }) {
      const auth = requireUser(owner, "comment");
      const { fullPath, number } = parseIssueUrl("gitlab", issueUrl, base, "-/issues");
      const res = await request<{ id: number }>("gitlab", `${api}/projects/${project(fullPath)}/issues/${number}/notes`, { method: "POST", token: auth.accessToken, body: { body } });
      return { url: `${base}/${fullPath}/-/issues/${number}#note_${res.id}` };
    },
    async fetchIssue({ issueUrl, owner }) {
      const auth = requireUser(owner, "read an issue");
      const { fullPath, number } = parseIssueUrl("gitlab", issueUrl, base, "-/issues");
      const issue = await request<{ title: string; description: string | null; web_url: string }>("gitlab", `${api}/projects/${project(fullPath)}/issues/${number}`, { token: auth.accessToken });
      const notes = await request<Array<{ author: { username: string }; body: string; created_at: string; system: boolean }>>("gitlab", `${api}/projects/${project(fullPath)}/issues/${number}/notes?sort=asc&per_page=100`, { token: auth.accessToken });
      return {
        url: issue.web_url,
        title: issue.title,
        body: issue.description ?? "",
        comments: notes.filter((n) => !n.system).map((n) => ({ author: n.author.username, body: n.body, createdAt: n.created_at })),
      };
    },
  };
}
