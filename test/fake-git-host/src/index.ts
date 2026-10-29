import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listBranches } from "./git.js";
import { FakeGitHub, type ChangeRequestRecord } from "./github.js";
import { FakeGitLab } from "./gitlab.js";
import { json, parseBody, type Req } from "./http.js";

export type { ChangeRequestRecord };
export { FakeGitHub, FakeGitLab };

export interface FakeGitHost {
  readonly url: string;
  readonly github: FakeGitHub;
  readonly gitlab: FakeGitLab;
  branches(host: "github" | "gitlab", fullPath: string): string[];
  changeRequests(host: "github" | "gitlab", fullPath: string): ChangeRequestRecord[];
  stop(): Promise<void>;
}

/**
 * A test-only git host: real git over HTTP plus fakes of the GitHub and GitLab
 * APIs one-loop calls. Never part of a production image.
 */
export async function startFakeGitHost(opts: { port?: number; host?: string; publicUrl?: string; publicHost?: string } = {}): Promise<FakeGitHost> {
  const root = mkdtempSync(join(tmpdir(), "fake-git-host-"));
  // Assigned once the server has a port, before any request can arrive.
  // eslint-disable-next-line prefer-const
  let github!: FakeGitHub;
  // eslint-disable-next-line prefer-const
  let gitlab!: FakeGitLab;

  const server: Server = createServer((raw, res) => {
    const url = new URL(raw.url ?? "/", "http://fake");
    let cached: Promise<Record<string, unknown>> | undefined;
    const req: Req = {
      method: raw.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      headers: raw.headers,
      raw,
      body: () => (cached ??= parseBody(raw)),
    };
    void (async () => {
      try {
        if (await control(req, res)) return;
        if (req.path.startsWith("/github/") && (await github.handle(req, res))) return;
        if (req.path.startsWith("/gitlab/") && (await gitlab.handle(req, res))) return;
        json(res, 404, { message: "Not Found" });
      } catch (error) {
        if (!res.headersSent) json(res, 500, { message: String(error) });
        else res.end();
      }
    })();
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, opts.host ?? "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const url = opts.publicUrl ?? `http://127.0.0.1:${port}`;
  const cloneBase = opts.publicHost ? `http://${opts.publicHost}:${port}` : url;
  github = new FakeGitHub(url, root, cloneBase);
  gitlab = new FakeGitLab(url, root, cloneBase);

  const branches = (host: "github" | "gitlab", fullPath: string) =>
    listBranches(join(host === "github" ? github.gitRoot : gitlab.gitRoot, `${fullPath}.git`));
  const changeRequests = (host: "github" | "gitlab", fullPath: string) =>
    (host === "github" ? github.repos.get(fullPath)?.pulls : gitlab.repos.get(fullPath)?.mrs) ?? [];

  /** Control API so an out-of-process app and Playwright can seed the fake. */
  async function control(req: Req, res: import("node:http").ServerResponse): Promise<boolean> {
    if (!req.path.startsWith("/_control/")) return false;
    const [, , host, what] = req.path.split("/");
    const target = host === "github" ? github : host === "gitlab" ? gitlab : null;
    if (!target) return json(res, 404, { message: "unknown host" });
    const b = await req.body();
    switch (`${req.method} ${what}`) {
      case "GET config":
        return json(res, 200, target.config);
      case "POST users":
        target.addUser(b as { login: string; id: number; name: string });
        return json(res, 201, {});
      case "POST repos":
        if (target instanceof FakeGitLab) target.addRepo(b as { fullPath: string; defaultBranch: string; members: Record<string, number> });
        else target.addRepo(b as { fullPath: string; defaultBranch: string });
        return json(res, 201, {});
      case "POST commit":
        if (!(target instanceof FakeGitHub)) return json(res, 404, { message: "commit is GitHub-only in the fake" });
        target.commitFiles(String(b.repo), b.files as Record<string, string>, b.branch ? String(b.branch) : undefined);
        return json(res, 201, {});
      case "POST next-login":
        target.setNextLogin(String(b.login));
        return json(res, 200, {});
      case "POST issues":
        return json(res, 201, { url: target.addIssue(String(b.repo), b as { title: string; body: string; comments?: string[] }) });
      case "GET branches":
        return json(res, 200, branches(host as "github", req.query.get("repo") ?? ""));
      case "GET change-requests":
        return json(res, 200, changeRequests(host as "github", req.query.get("repo") ?? ""));
      default:
        return json(res, 404, { message: "unknown control route" });
    }
  }

  return {
    url,
    github,
    gitlab,
    branches,
    changeRequests,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    },
  };
}
