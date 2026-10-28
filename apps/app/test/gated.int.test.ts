import { execFileSync } from "node:child_process";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

const shipLoop = (w: RunWorld, name: string, proof: string, extra: unknown[] = []) =>
  w.createLoop(name, {
    steps: [
      {
        id: "ship",
        prompt: fakeScript([
          { run: "echo hello > hello.txt" },
          ...extra,
          { call: { tool: "propose_push", args: { message: "Add hello" } } },
          { call: { tool: "propose_open_change_request", args: { title: "Say hello", body: "Adds hello.txt" } } },
          { say: "done" },
        ]),
        proof: [{ command: proof }],
        gated: [
          { action: "push", ask: false },
          { action: "open_change_request", ask: false },
        ],
      },
    ],
    stopRules: { maxFailedProofs: 1 },
  });

const proposals = async (w: RunWorld, runId: string) => (await w.h.pool.query("select action, state, result from proposals where run_id = $1 order by created_at", [runId])).rows;
const runRow = async (w: RunWorld, runId: string) => (await w.h.pool.query("select branch, short_id from runs where id = $1", [runId])).rows[0] as { branch: string; short_id: string };
const lastCommit = (gitDir: string, branch: string) => execFileSync("git", ["--git-dir", gitDir, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", branch], { encoding: "utf8" }).trim();

describe("Gated actions on GitHub", () => {
  let w: RunWorld;
  beforeAll(async () => {
    w = await startRunWorld({ repo: "acme/gated" });
  }, 900_000);
  afterAll(async () => {
    await w?.stop();
  });

  it("push and open the PR only after the Proof passes, authored as the Owner with one-loop committing", async () => {
    const runId = await w.raise(await shipLoop(w, "Ship", "test -f hello.txt"), "Ship hello");
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    const { branch } = await runRow(w, runId);
    expect(w.h.fake.branches("github", "acme/gated")).toContain(branch);
    expect(lastCommit(join(w.h.fake.github.gitRoot, "acme/gated.git"), branch)).toMatch(/^world-owner <\d+\+world-owner@users\.noreply\.github\.com>\|one-loop <one-loop@one-loop\.test>\|Add hello$/);
    const [pr] = w.h.fake.changeRequests("github", "acme/gated");
    expect(pr).toMatchObject({ title: "Say hello", head: branch, base: "main", author: expect.stringMatching(/\[bot\]$/) });
    expect(pr!.body).toContain("Adds hello.txt");
    expect(pr!.body).toContain(`Raised by world-owner (@world-owner) in one-loop: https://one-loop.test/runs/${runId}`);
    const rows = await proposals(w, runId);
    expect(rows.map((r) => [r.action, r.state])).toEqual([
      ["push", "performed"],
      ["open_change_request", "performed"],
    ]);
    expect(rows[1].result.changeRequests[0]).toMatchObject({ host: "github", number: pr!.number });
  });

  it("perform nothing when the Proof fails", async () => {
    const runId = await w.raise(await shipLoop(w, "Never ships", "test -f never.txt"), "Fail the Proof");
    await w.waitFor(runId, ["paused", "failed"]);
    const { branch } = await runRow(w, runId);
    expect(w.h.fake.branches("github", "acme/gated")).not.toContain(branch);
    expect((await proposals(w, runId)).every((r) => r.state === "dropped")).toBe(true);
  });

  it("fail the Proposal and the Run when the push fails, with the error in the log", async () => {
    const bare = join(w.h.fake.github.gitRoot, "acme/gated.git");
    const hide = { run: "while [ ! -f /tmp/go ]; do sleep 0.3; done" };
    const runId = await w.raise(await shipLoop(w, "Push fails", "test -f hello.txt", [hide]), "Lose the repo");
    await w.waitFor(runId, ["running"]);
    await expect.poll(async () => (await w.h.deps.launcher.list({ kind: "run", id: runId })).length, { timeout: 60_000 }).toBe(1);
    renameSync(bare, `${bare}.gone`);
    try {
      const [c] = await w.h.deps.launcher.list({ kind: "run", id: runId });
      execFileSync("docker", ["exec", c!.id, "touch", "/tmp/go"]);
      const failed = await w.waitFor(runId, ["failed", "done"]);
      expect(failed.run.state).toBe("failed");
      expect(failed.run.reason).toBe("gated_action");
      expect(failed.run.errorMessage).toContain("Pushing");
    } finally {
      renameSync(`${bare}.gone`, bare);
    }
    const rows = await proposals(w, runId);
    expect(rows[0]).toMatchObject({ action: "push", state: "failed" });
    const ev = (await w.h.pool.query("select payload from run_events where run_id = $1 and kind = 'proposal_failed'", [runId])).rows[0].payload;
    expect(ev.logs.length).toBeGreaterThan(0);
  });
});

describe("Gated actions on GitLab", () => {
  let w: RunWorld;
  beforeAll(async () => {
    w = await startRunWorld({ host: "gitlab", repo: "grp/gated", ownerAccess: 30 });
  }, 900_000);
  afterAll(async () => {
    await w?.stop();
  });

  it("open the MR as the Owner", async () => {
    const runId = await w.raise(await shipLoop(w, "Ship MR", "test -f hello.txt"), "Ship hello");
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    const { branch } = await runRow(w, runId);
    const [mr] = w.h.fake.changeRequests("gitlab", "grp/gated");
    expect(mr).toMatchObject({ title: "Say hello", head: branch, base: "main", author: "world-owner" });
    expect(lastCommit(join(w.h.fake.gitlab.gitRoot, "grp/gated.git"), branch)).toMatch(/^world-owner <.+>\|one-loop <one-loop@one-loop.test>\|Add hello$/);
  });

  it("fail with a clear reason when the Owner can't push", async () => {
    w.h.fake.gitlab.addRepo({ fullPath: "grp/gated", defaultBranch: "main", members: { "world-owner": 20 } });
    const runId = await w.raise(await shipLoop(w, "Reporter ships", "test -f hello.txt"), "Try to ship");
    const failed = await w.waitFor(runId, ["failed", "done"]);
    expect(failed.run.state).toBe("failed");
    expect(failed.run.errorMessage).toBe("The Run's Owner, @world-owner, can't push to grp/gated on GitLab. A maintainer must give them Developer access, then Retry.");
    expect((await proposals(w, runId))[0]).toMatchObject({ action: "push", state: "failed" });
  });
});
