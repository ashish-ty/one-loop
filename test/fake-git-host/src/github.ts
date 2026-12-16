import { createVerify, generateKeyPairSync } from "node:crypto";
import { join } from "node:path";
import type { ServerResponse } from "node:http";
import { commitFiles, initBareRepo, serveGit } from "./git.js";
import { basic, bearer, json, match, randomToken, redirect, type Req } from "./http.js";

interface InstallToken {
  repos: Set<string> | null;
  expiresAt: Date;
  revoked: boolean;
}

export interface ChangeRequestRecord {
  number: number;
  title: string;
  body: string;
  head: string;
  base: string;
  author: string;
}

interface Issue {
  number: number;
  title: string;
  body: string;
  comments: Array<{ author: string; body: string; createdAt: string }>;
}

export class FakeGitHub {
  readonly users = new Map<string, { id: number; name: string }>();
  readonly repos = new Map<string, { id: number; defaultBranch: string; pulls: ChangeRequestRecord[]; issues: Issue[] }>();
  private readonly codes = new Map<string, string>();
  private readonly userTokens = new Map<string, string>();
  private readonly refreshTokens = new Map<string, string>();
  private readonly installTokens = new Map<string, InstallToken>();
  private nextLogin: string | null = null;
  private seq = 1;
  readonly privateKeyPem: string;
  private readonly publicKeyPem: string;
  readonly clientSecret = "gh-client-secret";
  /** What the App was granted when installed; tests narrow it to model a read-only install. */
  installationPermissions: Record<string, string> = { contents: "write", metadata: "read", pull_requests: "write", issues: "write" };

  constructor(
    private readonly base: string,
    private readonly root: string,
    /** Where containers reach git (e.g. host.docker.internal); APIs stay on `base`. */
    private readonly cloneBase: string = base,
  ) {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    this.privateKeyPem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
    this.publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  }

  get config() {
    return {
      appId: "4242",
      appSlug: "one-loop-test",
      clientId: "gh-client-id",
      clientSecret: this.clientSecret,
      privateKey: this.privateKeyPem,
      apiUrl: `${this.base}/github/api`,
      webUrl: `${this.base}/github`,
    };
  }

  addUser(u: { login: string; id: number; name: string }): void {
    this.users.set(u.login, { id: u.id, name: u.name });
  }

  addRepo(r: { fullPath: string; defaultBranch: string }): void {
    if (this.repos.has(r.fullPath)) return;
    initBareRepo(this.gitRoot, r.fullPath, r.defaultBranch);
    this.repos.set(r.fullPath, { id: 1000 + this.repos.size, defaultBranch: r.defaultBranch, pulls: [], issues: [] });
  }

  /** Commits files to a repo's branch, as a push would. */
  commitFiles(fullPath: string, files: Record<string, string>, branch?: string): void {
    const repo = this.mustRepo(fullPath);
    commitFiles(join(this.gitRoot, `${fullPath}.git`), branch ?? repo.defaultBranch, files);
  }

  addIssue(fullPath: string, i: { title: string; body: string; comments?: string[] }): string {
    const repo = this.mustRepo(fullPath);
    const number = repo.issues.length + repo.pulls.length + 1;
    repo.issues.push({
      number,
      title: i.title,
      body: i.body,
      comments: (i.comments ?? []).map((body) => ({ author: "someone", body, createdAt: new Date().toISOString() })),
    });
    return `${this.base}/github/${fullPath}/issues/${number}`;
  }

  setNextLogin(login: string): void {
    this.nextLogin = login;
  }

  get gitRoot(): string {
    return join(this.root, "github");
  }

  private mustRepo(fullPath: string) {
    const repo = this.repos.get(fullPath);
    if (!repo) throw new Error(`no repo ${fullPath}`);
    return repo;
  }

  private verifyJwt(token: string | null): boolean {
    if (!token) return false;
    const [h, p, s] = token.split(".");
    if (!h || !p || !s) return false;
    const v = createVerify("RSA-SHA256");
    v.update(`${h}.${p}`);
    if (!v.verify(this.publicKeyPem, Buffer.from(s, "base64url"))) return false;
    const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as { iss?: string; exp?: number };
    return String(claims.iss) === this.config.appId && (claims.exp ?? 0) * 1000 > Date.now();
  }

  private installToken(token: string | null): InstallToken | null {
    const t = token ? this.installTokens.get(token) : undefined;
    if (!t || t.revoked || t.expiresAt.getTime() < Date.now()) return null;
    return t;
  }

  private issueUserTokens(login: string) {
    const access = randomToken("ghu_");
    const refresh = randomToken("ghr_");
    this.userTokens.set(access, login);
    this.refreshTokens.set(refresh, login);
    return { access_token: access, refresh_token: refresh, expires_in: 28800, refresh_token_expires_in: 15897600, token_type: "bearer" };
  }

  async handle(req: Req, res: ServerResponse): Promise<boolean> {
    const p = req.path;
    let m: string[] | null;

    if (req.method === "GET" && p === "/github/login/oauth/authorize") {
      const login = this.nextLogin;
      if (!login) return json(res, 400, { error: "no next login set" });
      const code = randomToken("code_");
      this.codes.set(code, login);
      const target = new URL(req.query.get("redirect_uri") ?? "");
      target.searchParams.set("code", code);
      target.searchParams.set("state", req.query.get("state") ?? "");
      return redirect(res, target.toString());
    }

    if (req.method === "POST" && p === "/github/login/oauth/access_token") {
      const b = await req.body();
      if (b.client_id !== this.config.clientId || b.client_secret !== this.clientSecret) return json(res, 200, { error: "incorrect_client_credentials" });
      if (b.grant_type === "refresh_token") {
        const login = this.refreshTokens.get(String(b.refresh_token));
        if (!login) return json(res, 200, { error: "bad_refresh_token" });
        this.refreshTokens.delete(String(b.refresh_token));
        return json(res, 200, this.issueUserTokens(login));
      }
      const login = this.codes.get(String(b.code));
      if (!login) return json(res, 200, { error: "bad_verification_code" });
      this.codes.delete(String(b.code));
      return json(res, 200, this.issueUserTokens(login));
    }

    if (req.method === "GET" && p === "/github/api/user") {
      const login = this.userTokens.get(bearer(req) ?? "");
      const u = login ? this.users.get(login) : undefined;
      if (!login || !u) return json(res, 401, { message: "Bad credentials" });
      return json(res, 200, { id: u.id, login, name: u.name, avatar_url: `${this.base}/avatars/${login}` });
    }

    if (req.method === "GET" && p === "/github/api/app/installations") {
      if (!this.verifyJwt(bearer(req))) return json(res, 401, { message: "bad jwt" });
      return json(res, 200, [{ id: 1, account: { login: "acme" }, permissions: this.installationPermissions }]);
    }

    if (req.method === "GET" && p === "/github/api/app/installations/1") {
      if (!this.verifyJwt(bearer(req))) return json(res, 401, { message: "bad jwt" });
      return json(res, 200, { id: 1, account: { login: "acme" }, permissions: this.installationPermissions });
    }

    if (req.method === "POST" && (m = match("/github/api/app/installations/*/access_tokens", p))) {
      if (!this.verifyJwt(bearer(req))) return json(res, 401, { message: "bad jwt" });
      const b = await req.body();
      const names = Array.isArray(b.repositories) ? (b.repositories as string[]) : null;
      const repos = names ? new Set([...this.repos.keys()].filter((fp) => names.includes(fp.split("/")[1] ?? ""))) : null;
      const token = randomToken("ghs_");
      const expiresAt = new Date(Date.now() + 3600_000);
      this.installTokens.set(token, { repos, expiresAt, revoked: false });
      return json(res, 201, { token, expires_at: expiresAt.toISOString() });
    }

    if (req.method === "DELETE" && p === "/github/api/installation/token") {
      const t = this.installToken(bearer(req));
      if (!t) return json(res, 401, { message: "Bad credentials" });
      t.revoked = true;
      res.writeHead(204).end();
      return true;
    }

    if (req.method === "GET" && p === "/github/api/installation/repositories") {
      const t = this.installToken(bearer(req));
      if (!t) return json(res, 401, { message: "Bad credentials" });
      const repositories = [...this.repos.entries()]
        .filter(([fp]) => !t.repos || t.repos.has(fp))
        .map(([fp, r]) => ({ id: r.id, full_name: fp, default_branch: r.defaultBranch, permissions: { admin: false, maintain: false, push: false, triage: false, pull: false }, clone_url: `${this.cloneBase}/github/${fp}.git` }));
      return json(res, 200, { total_count: repositories.length, repositories });
    }

    if ((m = match("/github/api/repos/*/*/pulls", p)) && req.method === "POST") {
      const fp = `${m[0]}/${m[1]}`;
      const t = this.installToken(bearer(req));
      if (!t || (t.repos && !t.repos.has(fp))) return json(res, 401, { message: "Bad credentials" });
      const repo = this.mustRepo(fp);
      const b = await req.body();
      const number = repo.issues.length + repo.pulls.length + 1;
      repo.pulls.push({ number, title: String(b.title), body: String(b.body ?? ""), head: String(b.head), base: String(b.base), author: `${this.config.appSlug}[bot]` });
      return json(res, 201, { number, html_url: `${this.base}/github/${fp}/pull/${number}` });
    }

    if ((m = match("/github/api/repos/*/*/issues/*", p)) && req.method === "GET") {
      if (!this.installToken(bearer(req))) return json(res, 401, { message: "Bad credentials" });
      const fp = `${m[0]}/${m[1]}`;
      const issue = this.repos.get(fp)?.issues.find((i) => i.number === Number(m![2]));
      if (!issue) return json(res, 404, { message: "Not Found" });
      return json(res, 200, { number: issue.number, title: issue.title, body: issue.body, html_url: `${this.base}/github/${fp}/issues/${issue.number}` });
    }

    if ((m = match("/github/api/repos/*/*/issues/*/comments", p))) {
      if (!this.installToken(bearer(req))) return json(res, 401, { message: "Bad credentials" });
      const fp = `${m[0]}/${m[1]}`;
      const issue = this.repos.get(fp)?.issues.find((i) => i.number === Number(m![2]));
      if (!issue) return json(res, 404, { message: "Not Found" });
      if (req.method === "POST") {
        const b = await req.body();
        issue.comments.push({ author: `${this.config.appSlug}[bot]`, body: String(b.body), createdAt: new Date().toISOString() });
        return json(res, 201, { html_url: `${this.base}/github/${fp}/issues/${issue.number}#issuecomment-${this.seq++}` });
      }
      return json(res, 200, issue.comments.map((c) => ({ user: { login: c.author }, body: c.body, created_at: c.createdAt })));
    }

    if ((m = match("/github/*/*.git/**", p))) {
      const fp = `${m[0]}/${m[1]}`;
      const creds = basic(req.raw);
      const t = creds?.user === "x-access-token" ? this.installToken(creds.pass) : null;
      if (!t || (t.repos && !t.repos.has(fp)) || !this.repos.has(fp)) {
        res.writeHead(401, { "www-authenticate": 'Basic realm="fake-github"' }).end();
        return true;
      }
      serveGit(this.gitRoot, `/${fp}.git/${m[2]}`, req.raw, res, "x-access-token");
      return true;
    }

    return false;
  }
}
