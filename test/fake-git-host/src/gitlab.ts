import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { initBareRepo, serveGit } from "./git.js";
import { basic, bearer, json, match, randomToken, redirect, type Req } from "./http.js";
import type { ChangeRequestRecord } from "./github.js";

interface Issue {
  iid: number;
  title: string;
  description: string;
  notes: Array<{ author: string; body: string; createdAt: string }>;
}

export class FakeGitLab {
  readonly users = new Map<string, { id: number; name: string }>();
  readonly repos = new Map<string, { id: number; defaultBranch: string; members: Record<string, number>; mrs: ChangeRequestRecord[]; issues: Issue[] }>();
  private readonly codes = new Map<string, string>();
  private readonly tokens = new Map<string, string>();
  private readonly refreshTokens = new Map<string, string>();
  private nextLogin: string | null = null;
  readonly clientSecret = "gl-client-secret";

  constructor(
    private readonly base: string,
    private readonly root: string,
    /** Where containers reach git (e.g. host.docker.internal); APIs stay on `base`. */
    private readonly cloneBase: string = base,
  ) {}

  get config() {
    return { baseUrl: `${this.base}/gitlab`, clientId: "gl-client-id", clientSecret: this.clientSecret };
  }

  get gitRoot(): string {
    return join(this.root, "gitlab");
  }

  addUser(u: { login: string; id: number; name: string }): void {
    this.users.set(u.login, { id: u.id, name: u.name });
  }

  addRepo(r: { fullPath: string; defaultBranch: string; members: Record<string, number> }): void {
    const existing = this.repos.get(r.fullPath);
    if (existing) {
      Object.assign(existing.members, r.members);
      return;
    }
    initBareRepo(this.gitRoot, r.fullPath, r.defaultBranch);
    this.repos.set(r.fullPath, { id: 500 + this.repos.size, defaultBranch: r.defaultBranch, members: { ...r.members }, mrs: [], issues: [] });
  }

  addIssue(fullPath: string, i: { title: string; body: string; comments?: string[] }): string {
    const repo = this.repos.get(fullPath);
    if (!repo) throw new Error(`no repo ${fullPath}`);
    const iid = repo.issues.length + 1;
    repo.issues.push({ iid, title: i.title, description: i.body, notes: (i.comments ?? []).map((body) => ({ author: "someone", body, createdAt: new Date().toISOString() })) });
    return `${this.base}/gitlab/${fullPath}/-/issues/${iid}`;
  }

  setNextLogin(login: string): void {
    this.nextLogin = login;
  }

  /** Revokes every token a user holds, as when their GitLab access is lost. */
  revokeUser(login: string): void {
    for (const [t, l] of [...this.tokens]) if (l === login) this.tokens.delete(t);
    for (const [t, l] of [...this.refreshTokens]) if (l === login) this.refreshTokens.delete(t);
  }

  private issue(login: string) {
    const access = randomToken("glo_");
    const refresh = randomToken("glr_");
    this.tokens.set(access, login);
    this.refreshTokens.set(refresh, login);
    return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 7200, created_at: Math.floor(Date.now() / 1000) };
  }

  private projectByIdOrPath(idOrPath: string) {
    for (const [fp, r] of this.repos) if (String(r.id) === idOrPath || fp === idOrPath) return { fp, r };
    return null;
  }

  private level(login: string, fp: string): number {
    return this.repos.get(fp)?.members[login] ?? 0;
  }

  async handle(req: Req, res: ServerResponse): Promise<boolean> {
    const p = req.path;
    let m: string[] | null;

    if (req.method === "GET" && p === "/gitlab/oauth/authorize") {
      if (!this.nextLogin) return json(res, 400, { error: "no next login set" });
      const code = randomToken("code_");
      this.codes.set(code, this.nextLogin);
      const target = new URL(req.query.get("redirect_uri") ?? "");
      target.searchParams.set("code", code);
      target.searchParams.set("state", req.query.get("state") ?? "");
      return redirect(res, target.toString());
    }

    if (req.method === "POST" && p === "/gitlab/oauth/token") {
      const b = await req.body();
      if (b.client_id !== this.config.clientId || b.client_secret !== this.clientSecret) return json(res, 401, { error: "invalid_client" });
      if (b.grant_type === "refresh_token") {
        const login = this.refreshTokens.get(String(b.refresh_token));
        if (!login) return json(res, 400, { error: "invalid_grant" });
        this.refreshTokens.delete(String(b.refresh_token));
        return json(res, 200, this.issue(login));
      }
      const login = this.codes.get(String(b.code));
      if (!login) return json(res, 400, { error: "invalid_grant" });
      this.codes.delete(String(b.code));
      return json(res, 200, this.issue(login));
    }

    const login = this.tokens.get(bearer(req) ?? "");

    if (p.startsWith("/gitlab/api/v4/") && !login) return json(res, 401, { message: "401 Unauthorized" });

    if (req.method === "GET" && p === "/gitlab/api/v4/user") {
      const u = this.users.get(login!);
      if (!u) return json(res, 401, { message: "401 Unauthorized" });
      return json(res, 200, { id: u.id, username: login, name: u.name, avatar_url: `${this.base}/avatars/${login}` });
    }

    if (req.method === "GET" && p === "/gitlab/api/v4/projects") {
      const min = Number(req.query.get("min_access_level") ?? 10);
      const list = [...this.repos.entries()]
        .filter(([fp]) => this.level(login!, fp) >= min)
        .map(([fp, r]) => ({ id: r.id, path_with_namespace: fp, default_branch: r.defaultBranch, http_url_to_repo: `${this.cloneBase}/gitlab/${fp}.git`, permissions: { project_access: { access_level: this.level(login!, fp) } } }));
      return json(res, 200, list);
    }

    if ((m = match("/gitlab/api/v4/projects/*/merge_requests", p)) && req.method === "POST") {
      const found = this.projectByIdOrPath(m[0]!);
      if (!found || this.level(login!, found.fp) < 30) return json(res, 403, { message: "403 Forbidden" });
      const b = await req.body();
      const iid = found.r.mrs.length + 1;
      found.r.mrs.push({ number: iid, title: String(b.title), body: String(b.description ?? ""), head: String(b.source_branch), base: String(b.target_branch), author: login! });
      return json(res, 201, { iid, web_url: `${this.base}/gitlab/${found.fp}/-/merge_requests/${iid}` });
    }

    if ((m = match("/gitlab/api/v4/projects/*/issues/*", p)) && req.method === "GET") {
      const found = this.projectByIdOrPath(m[0]!);
      const issue = found?.r.issues.find((i) => i.iid === Number(m![1]));
      if (!found || !issue || this.level(login!, found.fp) < 10) return json(res, 404, { message: "404 Not found" });
      return json(res, 200, { iid: issue.iid, title: issue.title, description: issue.description, web_url: `${this.base}/gitlab/${found.fp}/-/issues/${issue.iid}` });
    }

    if ((m = match("/gitlab/api/v4/projects/*/issues/*/notes", p))) {
      const found = this.projectByIdOrPath(m[0]!);
      const issue = found?.r.issues.find((i) => i.iid === Number(m![1]));
      if (!found || !issue) return json(res, 404, { message: "404 Not found" });
      if (req.method === "POST") {
        const b = await req.body();
        issue.notes.push({ author: login!, body: String(b.body), createdAt: new Date().toISOString() });
        return json(res, 201, { id: issue.notes.length, body: b.body });
      }
      return json(res, 200, issue.notes.map((n, i) => ({ id: i + 1, author: { username: n.author }, body: n.body, created_at: n.createdAt, system: false })));
    }

    if ((m = match("/gitlab/*/*.git/**", p))) {
      const fp = `${m[0]}/${m[1]}`;
      const creds = basic(req.raw);
      const user = creds?.user === "oauth2" ? this.tokens.get(creds.pass) : undefined;
      const pushing = (m[2] ?? "").includes("receive-pack") || req.query.get("service") === "git-receive-pack";
      if (!user || !this.repos.has(fp) || this.level(user, fp) < (pushing ? 30 : 20)) {
        res.writeHead(401, { "www-authenticate": 'Basic realm="fake-gitlab"' }).end();
        return true;
      }
      serveGit(this.gitRoot, `/${fp}.git/${m[2]}`, req.raw, res, user);
      return true;
    }

    return false;
  }
}
