import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunView, type RunWorld } from "./run-setup.js";

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

const issueInput = [
  { name: "request", type: "string", required: true },
  { name: "issue", type: "issue_url", required: true },
];
const detail = async (runId: string, who = w.owner) => (await w.h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(who) })).json() as RunView & { links: Record<string, unknown> };
const retry = (runId: string, who: typeof w.owner, version: "pinned" | "latest" = "pinned") => w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/retry`, ...as(who), payload: { version } });

describe("post_reply and issue snapshots", () => {
  it("snapshots the issue at start and posts the reply after the Proof passes", async () => {
    const url = w.h.fake.github.addIssue("acme/world", { title: "Login is broken", body: "It 500s.", comments: ["Seen it too"] });
    const loopId = await w.createLoop("Reply", {
      inputs: issueInput,
      steps: [
        {
          id: "reply",
          prompt: fakeScript([{ call: { tool: "propose_post_reply", args: { body: "Fixed in the next release." } } }, { say: "replied" }]),
          proof: [{ command: "true" }],
          gated: [{ action: "post_reply", ask: false }],
        },
      ],
    });
    const res = await w.h.app.inject({ method: "POST", url: "/api/runs", ...as(w.owner), payload: { loopId, workspaceId: w.wsId, requestText: "Reply to it", inputs: { issue: url } } });
    const runId = res.json().id as string;
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    const [row] = (await w.h.pool.query("select issues from runs where id = $1", [runId])).rows;
    expect(row.issues.issue).toMatchObject({ url, title: "Login is broken", body: "It 500s.", comments: [expect.objectContaining({ body: "Seen it too" })] });
    const issue = w.h.fake.github.repos.get("acme/world")!.issues.at(-1)!;
    expect(issue.comments.at(-1)!.body).toContain("Fixed in the next release.");
    expect(issue.comments.at(-1)!.body).toContain(`Posted by one-loop for world-owner (@world-owner): https://one-loop.test/runs/${runId}`);
  });

  it("fails the Run at setup when the issue can't be read", async () => {
    const loopId = await w.createLoop("Reply to nothing", { inputs: issueInput, steps: [{ id: "s", prompt: fakeScript([{ say: "never" }]), proof: [{ command: "true" }] }] });
    const missing = `${w.h.fake.github.config.webUrl}/acme/world/issues/999`;
    const res = await w.h.app.inject({ method: "POST", url: "/api/runs", ...as(w.owner), payload: { loopId, workspaceId: w.wsId, requestText: "Reply", inputs: { issue: missing } } });
    const failed = await w.waitFor(res.json().id, ["failed", "done"]);
    expect(failed.run).toMatchObject({ state: "failed", reason: "setup" });
    expect(failed.run.errorMessage).toContain(`Couldn't read the issue ${missing}`);
  });
});

describe("hand_off", () => {
  it("raises a linked Run of the target Loop for the same Owner, on the parent's branch, in its own container", async () => {
    await w.createLoop("Child", { steps: [{ id: "c", prompt: fakeScript([{ say: "child done" }]), proof: [{ command: "true" }] }] });
    const parentLoop = await w.createLoop("Parent", {
      steps: [
        {
          id: "plan",
          prompt: fakeScript([{ call: { tool: "propose_hand_off", args: { note: "carry on" } } }, { submit: { summary: "Build the child part" } }]),
          output: { summary: "string" },
          proof: [{ schema: true }],
          gated: [{ action: "hand_off", loop: "Child", mapping: { request: "outputs.plan.summary" }, ask: false }],
        },
      ],
    });
    const parentId = await w.raise(parentLoop, "Plan and hand off");
    const parent = await w.waitFor(parentId, ["done", "failed"]);
    expect(parent.run.state, parent.run.errorMessage ?? "").toBe("done");
    const links = (await detail(parentId)).links as { handOffs: Array<{ id: string }> };
    expect(links.handOffs).toHaveLength(1);
    const childId = links.handOffs[0]!.id;
    const child = await w.waitFor(childId, ["done", "failed"]);
    expect(child.run.state, child.run.errorMessage ?? "").toBe("done");
    const rows = (await w.h.pool.query("select id, owner_id, branch, handed_off_from from runs where id = any($1)", [[parentId, childId]])).rows;
    const p = rows.find((r) => r.id === parentId)!;
    const c = rows.find((r) => r.id === childId)!;
    expect(c).toMatchObject({ owner_id: p.owner_id, branch: p.branch, handed_off_from: parentId });
    expect((await detail(childId)).links).toMatchObject({ handedOffFrom: { id: parentId } });
    expect((await w.h.pool.query("select request_text from briefs b join runs r on r.brief_id = b.id where r.id = $1", [childId])).rows[0].request_text).toBe("Build the child part");
    const containers = (await w.h.pool.query("select count(distinct run_id)::int as n from run_events where kind = 'runner_started' and run_id = any($1)", [[parentId, childId]])).rows[0].n;
    expect(containers).toBe(2);
  });
});

describe("Retry", () => {
  it("raises a linked Run from the same Brief; any Member may retry a Cancelled Run and owns the new one", async () => {
    const loopId = await w.createLoop("Hang for retry", { steps: [{ id: "h", prompt: fakeScript([{ hang: true }]), proof: [{ command: "true" }] }] });
    const runId = await w.raise(loopId, "Retry me");
    await w.waitFor(runId, ["running"]);
    await w.h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(w.owner) });
    await w.waitFor(runId, ["cancelled"]);
    const res = await retry(runId, w.builder, "latest");
    expect(res.statusCode, res.body).toBe(201);
    const newId = res.json().id as string;
    const rows = (await w.h.pool.query("select id, owner_id, brief_id, retry_of from runs where id = any($1)", [[runId, newId]])).rows;
    const old = rows.find((r) => r.id === runId)!;
    const fresh = rows.find((r) => r.id === newId)!;
    expect(fresh).toMatchObject({ owner_id: w.builder.memberId, brief_id: old.brief_id, retry_of: runId });
    expect((await detail(runId)).links).toMatchObject({ retries: [{ id: newId }] });
    expect((await detail(newId)).links).toMatchObject({ retryOf: { id: runId, state: "cancelled" } });
    await w.h.app.inject({ method: "POST", url: `/api/runs/${newId}/cancel`, ...as(w.builder) });
    await w.waitFor(newId, ["cancelled"]);
  });

  it("lets only the Owner retry a Failed Run, and never a live or Done one", async () => {
    const loopId = await w.createLoop("Fail fast", { inputs: issueInput, steps: [{ id: "s", prompt: fakeScript([{ say: "x" }]), proof: [{ command: "true" }] }] });
    const res = await w.h.app.inject({ method: "POST", url: "/api/runs", ...as(w.owner), payload: { loopId, workspaceId: w.wsId, requestText: "Fail", inputs: { issue: `${w.h.fake.github.config.webUrl}/acme/world/issues/998` } } });
    const failedId = res.json().id as string;
    await w.waitFor(failedId, ["failed"]);
    expect((await retry(failedId, w.builder)).statusCode).toBe(403);
    const mine = await retry(failedId, w.owner);
    expect(mine.statusCode).toBe(201);
    await w.waitFor(mine.json().id, ["failed"]);
    const doneLoop = await w.createLoop("Quick", { steps: [{ id: "q", prompt: fakeScript([{ say: "ok" }]), proof: [{ command: "true" }] }] });
    const doneId = await w.raise(doneLoop, "Done quickly");
    await w.waitFor(doneId, ["done"]);
    expect((await retry(doneId, w.owner)).statusCode).toBe(409);
  });
});
