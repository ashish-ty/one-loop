import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, makeLocalRepo, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let path: string;

beforeAll(async () => {
  w = await startRunWorld({ host: "local" });
  path = (await w.h.pool.query("select clone_url from repositories where host = 'local'")).rows[0].clone_url.replace("file://", "");
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

const connect = (body: Record<string, unknown>, who = w.admin) => w.h.app.inject({ method: "POST", url: "/api/admin/repositories/local", ...as(who), payload: body });
const git = (...args: string[]) => execFileSync("git", ["-C", path, ...args], { encoding: "utf8" }).trim();

describe("Connecting a local repo", () => {
  it("lists it as a Local repository on its default branch", async () => {
    const list = (await w.h.app.inject({ method: "GET", url: "/api/admin/repositories", ...as(w.admin) })).json().repositories;
    expect(list).toEqual([expect.objectContaining({ host: "local", fullPath: path, defaultBranch: "main", state: "ok" })]);
  });

  it("explains a path that isn't a repo, is missing, or is a system directory, and refuses a second connect", async () => {
    const plain = realpathSync(mkdtempSync(join(tmpdir(), "not-a-repo-")));
    let res = await connect({ path: plain });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: "not_a_repo", message: expect.stringMatching(/not a git repository/) });
    res = await connect({ path: `${plain}/missing` });
    expect(res.json().message).toMatch(/doesn't exist/);
    expect((await connect({ path: "/etc/one-loop" })).statusCode).toBe(400);
    expect((await connect({ path: "relative/path" })).statusCode).toBe(400);
    res = await connect({ path });
    expect(res.statusCode).toBe(409);
  });

  it("is for Admins only", async () => {
    expect((await connect({ path: makeLocalRepo() }, w.owner)).statusCode).toBe(403);
  });
});

describe("A Run on a local repo", () => {
  it("pushes its branch into the repo and marks it ready instead of opening a PR", async () => {
    const loopId = await w.createLoop("Ship locally", {
      steps: [
        {
          id: "ship",
          prompt: fakeScript([
            { run: "echo hello > hello.txt" },
            { call: { tool: "propose_push", args: { message: "Add hello" } } },
            { call: { tool: "propose_open_change_request", args: { title: "Say hello", body: "Adds hello.txt" } } },
            { say: "done" },
          ]),
          proof: [{ command: "test -f hello.txt" }],
          gated: [
            { action: "push", ask: false },
            { action: "open_change_request", ask: false },
          ],
        },
      ],
    });
    const runId = await w.raise(loopId, "Ship hello");
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    const { branch } = (await w.h.pool.query("select branch from runs where id = $1", [runId])).rows[0];
    expect(git("log", "-1", "--format=%s", branch)).toBe("Add hello");
    expect(git("rev-parse", "--abbrev-ref", "HEAD")).toBe("main");
    const page = (await w.h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(w.owner) })).json();
    const ready = page.proposals.find((p: { action: string }) => p.action === "open_change_request");
    expect(ready.summary).toMatch(/mark the Run's branch ready in your local repo/);
    expect(ready.result.changeRequests).toEqual([{ repo: path, host: "local", branch, base: "main", number: null, url: null }]);
  });
});
