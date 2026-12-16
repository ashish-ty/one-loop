import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeGitHost, type FakeGitHost } from "@one-loop/fake-git-host";
import { buildTestRunBase } from "@one-loop/test-support";
import { createGitHubProvider, createGitLabProvider, type GitCredential, type GitProvider, type RepoRef } from "@one-loop/git-providers";
import { LauncherClient } from "@one-loop/protocol";
import { connectDocker, createLauncherServer, Launcher, runPreflight } from "../src/index.js";

const RUN_BASE = "one-loop/run-base:test";
const docker = connectDocker();
const instanceId = `g${randomBytes(4).toString("hex")}`;
let server: Server;
let client: LauncherClient;
let fake: FakeGitHost;

beforeAll(async () => {
  buildTestRunBase();
  fake = await startFakeGitHost({ host: "0.0.0.0", publicHost: "host.docker.internal" });
  const launcher = new Launcher(docker, { instanceId, diskQuota: false, runBaseImage: RUN_BASE });
  const socket = join(mkdtempSync(join(tmpdir(), "launcher-")), "l.sock");
  server = createLauncherServer(launcher, () => runPreflight(docker, { gvisorEnabled: false }));
  await new Promise<void>((r) => server.listen(socket, r));
  client = new LauncherClient(socket);
});

afterAll(async () => {
  await client.reconcile([], 0);
  for (const v of await client.listVolumes()) await client.removeVolume(v.name);
  await new Promise<void>((r) => server.close(() => r()));
  await fake.stop();
});

const identity = { authorName: "Octo Owner", authorEmail: "101+octo@users.noreply.github.com", committerName: "one-loop", committerEmail: "one-loop@one-loop.test" };

/** Runs a shell command as the agent would, inside the checkout volume. */
async function asAgent(volume: string, script: string) {
  return client.runOnce({ owner: { kind: "run", id: "agent" }, role: "agent", image: RUN_BASE, entrypoint: ["sh", "-c"], cmd: [script], limits: { cpus: 0.5, memoryMb: 256 }, volumes: [{ name: volume, mountPath: "/workspace" }] });
}

function bareLog(host: "github" | "gitlab", fullPath: string, branch: string): string {
  const root = host === "github" ? fake.github.gitRoot : fake.gitlab.gitRoot;
  return execFileSync("git", ["--git-dir", join(root, `${fullPath}.git`), "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", branch], { encoding: "utf8" }).trim();
}

describe.each(["github", "gitlab"] as const)("git helper on %s", (host) => {
  const volume = `ol-${instanceId}-${host}`;
  const network = `ol-${instanceId}-${host}`;
  let repo: RepoRef;
  let cred: GitCredential;
  let provider: GitProvider;

  beforeAll(async () => {
    if (host === "github") {
      fake.github.addRepo({ fullPath: "acme/app", defaultBranch: "main" });
      provider = createGitHubProvider({ ...fake.github.config });
      repo = (await provider.listRepos({ canPush: true })).find((r) => r.fullPath === "acme/app")!;
      cred = await provider.mintRunCredential({ repos: [repo], access: "write", ttlSeconds: 3600 });
    } else {
      fake.gitlab.addUser({ login: "tanuki", id: 9, name: "Tanuki" });
      fake.gitlab.addRepo({ fullPath: "grp/app", defaultBranch: "main", members: { tanuki: 40 } });
      provider = createGitLabProvider({ ...fake.gitlab.config });
      fake.gitlab.setNextLogin("tanuki");
      const res = await fetch(provider.authorizeUrl("s", "http://x/cb"), { redirect: "manual" });
      const code = new URL(res.headers.get("location")!).searchParams.get("code")!;
      const { tokens } = await provider.login(code, "http://x/cb");
      repo = (await provider.listRepos({ canPush: true, user: tokens })).find((r) => r.fullPath === "grp/app")!;
      cred = await provider.mintRunCredential({ repos: [repo], access: "write", ttlSeconds: 3600, owner: tokens });
    }
  });

  const op = (o: "clone" | "checkout" | "push" | "head", extra: Record<string, unknown> = {}) =>
    client.git({
      owner: { kind: "git", id: `${host}-op` },
      op: o,
      volume,
      network,
      hostGateway: true,
      repos: [{ url: repo.cloneUrl, dir: "app", base: "main", branch: "one-loop/abc12-fix-it", message: "Fix it", ...extra }],
      identity,
      credential: { username: cred.gitUsername, token: cred.token },
    });

  it("clones, checks out the Run's branch, and pushes as the Owner with one-loop as committer", async () => {
    const clone = await op("clone");
    expect(clone, clone.logs).toMatchObject({ ok: true });
    const checkout = await op("checkout");
    expect(checkout.ok, checkout.logs).toBe(true);
    const edit = await asAgent(volume, "cd /workspace/app && echo fixed > fix.txt");
    expect(edit.exitCode).toBe(0);
    const push = await op("push");
    expect(push.logs).toContain("pushed");
    expect(push.ok).toBe(true);
    expect(fake.branches(host, repo.fullPath)).toContain("one-loop/abc12-fix-it");
    expect(bareLog(host, repo.fullPath, "one-loop/abc12-fix-it")).toBe(`Octo Owner <${identity.authorEmail}>|one-loop <one-loop@one-loop.test>|Fix it`);
  });

  it("never leaves the token in a log or on the volume", async () => {
    const push = await op("push");
    expect(push.logs).not.toContain(cred.token);
    const grep = await asAgent(volume, `grep -r -F '${cred.token}' /workspace; echo "grep-exit=$?"`);
    expect(grep.logs).toContain("grep-exit=1");
  });

  it("ignores a planted core.fsmonitor, core.sshCommand, url rewrite and hooks", async () => {
    const plant = await asAgent(
      volume,
      [
        "cd /workspace/app",
        `git config core.fsmonitor "sh -c 'touch /workspace/pwned-fsmonitor' #"`,
        `git config core.sshCommand "sh -c 'touch /workspace/pwned-ssh'"`,
        `git config url."http://evil.invalid/".insteadOf "http://"`,
        `git config credential.helper "!sh -c 'touch /workspace/pwned-cred'"`,
        "printf '#!/bin/sh\\ntouch /workspace/pwned-hook\\n' > .git/hooks/pre-push",
        "cp .git/hooks/pre-push .git/hooks/pre-commit && cp .git/hooks/pre-push .git/hooks/post-checkout",
        "chmod +x .git/hooks/*",
        "echo more >> fix.txt",
      ].join(" && "),
    );
    expect(plant.exitCode, plant.logs).toBe(0);
    const checkout = await op("checkout");
    expect(checkout.ok, checkout.logs).toBe(true);
    const push = await op("push", { message: "More" });
    expect(push.ok, push.logs).toBe(true);
    expect(bareLog(host, repo.fullPath, "one-loop/abc12-fix-it")).toContain("|More");
    const ls = await asAgent(volume, "ls /workspace");
    expect(ls.logs).not.toMatch(/pwned/);
  });

  it("refuses an unsafe repo directory or branch name", async () => {
    await expect(op("push", { dir: "../etc" })).rejects.toMatchObject({ status: 400 });
    await expect(op("push", { branch: "a/../../b" })).rejects.toMatchObject({ status: 400 });
  });

  it("reports a failed push with the token scrubbed", async () => {
    const bad = await client.git({
      owner: { kind: "git", id: `${host}-bad` },
      op: "push",
      volume,
      network,
      hostGateway: true,
      repos: [{ url: repo.cloneUrl, dir: "app", branch: "one-loop/x" }],
      identity,
      credential: { username: cred.gitUsername, token: "not-a-valid-token" },
    });
    expect(bad.ok).toBe(false);
    expect(bad.logs).not.toContain("not-a-valid-token");
  });
});

describe("git helper on a local repo", () => {
  const volume = `ol-${instanceId}-local`;
  const network = `ol-${instanceId}-local`;
  let path: string;
  const sh = (args: string[], cwd = path) => execFileSync("git", ["-c", "user.name=Dev", "-c", "user.email=dev@example.com", ...args], { cwd, encoding: "utf8" }).trim();

  beforeAll(() => {
    // Docker Desktop shares the macOS temp dir under its real /private path.
    path = join(realpathSync(mkdtempSync(join(tmpdir(), "local-repo-"))), "web");
    mkdirSync(path);
    sh(["init", "-q", "-b", "main"]);
    writeFileSync(join(path, "README.md"), "hello\n");
    sh(["add", "."]);
    sh(["commit", "-q", "-m", "init"]);
    // The developer's own uncommitted work, which one-loop must never touch.
    writeFileSync(join(path, "wip.txt"), "mine\n");
  });

  const op = (o: "clone" | "checkout" | "push", extra: Record<string, unknown> = {}) =>
    client.git({
      owner: { kind: "git", id: "local-op" },
      op: o,
      volume,
      network,
      repos: [{ url: `file://${path}`, dir: "web", base: "main", branch: "one-loop/ab12-local", message: "Add hello", ...extra }],
      identity,
      credential: { username: "local", token: "local" },
    });

  it("clones, then pushes the Run's branch into the repo, leaving its checkout and uncommitted work alone", async () => {
    const clone = await op("clone");
    expect(clone.ok, clone.logs).toBe(true);
    const checkout = await op("checkout");
    expect(checkout.ok, checkout.logs).toBe(true);
    expect((await asAgent(volume, "cd /workspace/web && echo hi > hello.txt")).exitCode).toBe(0);
    const push = await op("push");
    expect(push.ok, push.logs).toBe(true);
    expect(sh(["log", "-1", "--format=%an|%s", "one-loop/ab12-local"])).toBe("Octo Owner|Add hello");
    expect(sh(["rev-parse", "--abbrev-ref", "HEAD"])).toBe("main");
    expect(existsSync(join(path, "hello.txt"))).toBe(false);
    expect(readFileSync(join(path, "wip.txt"), "utf8")).toBe("mine\n");
  });

  it("fetches the branch back on a later checkout", async () => {
    const checkout = await op("checkout");
    expect(checkout.ok, checkout.logs).toBe(true);
    expect((await asAgent(volume, "test -f /workspace/web/hello.txt")).exitCode).toBe(0);
  });

  it("inspects a path: a repo's default branch, or why it isn't one", async () => {
    expect(await client.inspectLocalRepo({ path })).toEqual({ ok: true, defaultBranch: "main", problem: null });
    const plain = realpathSync(mkdtempSync(join(tmpdir(), "not-a-repo-")));
    expect(await client.inspectLocalRepo({ path: plain })).toMatchObject({ ok: false, defaultBranch: null, problem: expect.stringMatching(/not a git repository/) });
    expect(await client.inspectLocalRepo({ path: `${plain}/missing` })).toMatchObject({ ok: false, problem: expect.stringMatching(/doesn't exist/) });
    await expect(client.inspectLocalRepo({ path: "/etc/x" })).rejects.toMatchObject({ status: 400 });
  });
});
