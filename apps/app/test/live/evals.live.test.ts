import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createGitHubProvider } from "@one-loop/git-providers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSession } from "../../src/auth/sessions.js";
import { as, startHarness, type Harness, type Session } from "../harness.js";
import { EVAL_FIXTURES, EVAL_HARNESSES, outputPasses, type EvalFixture } from "./eval-fixtures.js";
import { capFor, EVAL_MODEL, pairPasses, PASSES_NEEDED, releaseVerdict, TRIES, tryOutcome, type EvalPair, type EvalTry } from "./eval-score.js";

/**
 * Starter Loop evals: each Starter Loop × each Harness, on fixture repos pushed fresh to the
 * test org, 3 tries a pair at $0.50 a try, through the model proxy. Weekly and before each
 * release; a failing pair fails this suite, which blocks the release. CI-only keys; skipped without them.
 */
const env = process.env;
const LIVE = Boolean(env.LIVE_OPENROUTER_KEY && env.LIVE_GITHUB_APP_ID && env.LIVE_GITHUB_PRIVATE_KEY && env.LIVE_GITHUB_ORG && env.LIVE_GITHUB_FIXTURES_TOKEN);
const ORG = env.LIVE_GITHUB_ORG ?? "";
const GH_TOKEN = env.LIVE_GITHUB_FIXTURES_TOKEN ?? "";
const STAMP = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");

let h: Harness;
let admin: Session;
const made: string[] = [];
const results: EvalPair[] = [];

async function gh<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, { method, headers: { authorization: `Bearer ${GH_TOKEN}`, accept: "application/vnd.github+json", "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok && res.status !== 404) throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`);
  return (res.status === 204 ? null : await res.json()) as T;
}

/** A fresh repo in the test org with the fixture's files, and its issue if it has one. */
async function pushFixture(f: EvalFixture, harness: string): Promise<{ fullPath: string; issueUrl: string | null }> {
  const name = `eval-${f.loop.toLowerCase().replace(/\W+/g, "-")}-${harness}-${STAMP}`;
  await gh("POST", `/orgs/${ORG}/repos`, { name, private: true, auto_init: false });
  made.push(`${ORG}/${name}`);
  const dir = mkdtempSync(join(tmpdir(), "eval-fixture-"));
  for (const [path, content] of Object.entries(f.files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content, { mode: path.endsWith(".sh") ? 0o755 : 0o644 });
  }
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=one-loop evals", "-c", "user.email=evals@one-loop.invalid", ...args], { stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  git("push", "-q", `https://x-access-token:${GH_TOKEN}@github.com/${ORG}/${name}.git`, "main");
  const issue = f.issue ? await gh<{ html_url: string }>("POST", `/repos/${ORG}/${name}/issues`, f.issue) : null;
  return { fullPath: `${ORG}/${name}`, issueUrl: issue?.html_url ?? null };
}

async function workspaceFor(fullPath: string, checkCommand: string): Promise<string> {
  const avail = (await h.app.inject({ method: "GET", url: "/api/admin/repositories/available?host=github", ...as(admin) })).json().repositories as Array<{ externalId: string; fullPath: string }>;
  const ext = avail.find((r) => r.fullPath === fullPath);
  if (!ext) throw new Error(`the GitHub App can't see ${fullPath}: install it on the whole test org`);
  const repoId = (await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(admin), payload: { host: "github", externalId: ext.externalId } })).json().repository.id;
  const ws = (await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(admin), payload: { name: fullPath.split("/")[1], repositories: [{ repositoryId: repoId, dir: "app" }], cpus: 1, memoryMb: 2048, diskGb: 10, checkCommand } })).json();
  const snap = (await h.app.inject({ method: "GET", url: `/api/workspaces/${ws.id}`, ...as(admin) })).json().workspace.snapshot.latest.id;
  if ((await h.deps.snapshots.build(snap)) !== "good") throw new Error(`${fullPath}'s Snapshot didn't build`);
  return ws.id;
}

/** Answers what a Run asks along the way: approve its Gated actions, answer its questions; a tripped cap ends the try. */
async function drive(runId: string, deadline: number): Promise<EvalTry> {
  for (;;) {
    const view = (await h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(admin) })).json();
    const run = view.run as { state: string; costUsd: number; outputs: Record<string, unknown>; branch: string };
    if (["done", "failed", "cancelled"].includes(run.state)) return { runState: run.state, stopReason: null, costUsd: run.costUsd, checkPassed: false };
    const item = view.openItem as { id: string; kind: string; payload: Record<string, unknown> } | null;
    if (item?.kind === "stop_rule" || item?.kind === "raise_budget") {
      const tripped = String(item.payload.rule ?? item.payload.kind ?? "max_cost");
      await h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(admin) });
      return { runState: "paused", stopReason: tripped.includes("cost") ? "max_cost" : tripped, costUsd: run.costUsd, checkPassed: false };
    }
    if (item) {
      const answer = item.kind === "answer" ? { text: "Use your best judgment." } : { approve: true };
      await h.app.inject({ method: "POST", url: `/api/inbox/${item.id}/answer`, ...as(admin), payload: answer });
    }
    if (Date.now() > deadline) {
      await h.app.inject({ method: "POST", url: `/api/runs/${runId}/cancel`, ...as(admin) });
      return { runState: "timed_out", stopReason: null, costUsd: run.costUsd, checkPassed: false };
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

function branchPasses(fullPath: string, branch: string, command: string): boolean {
  const dir = mkdtempSync(join(tmpdir(), "eval-check-"));
  try {
    execFileSync("git", ["clone", "-q", "--depth", "1", "--branch", branch, `https://x-access-token:${GH_TOKEN}@github.com/${fullPath}.git`, dir], { stdio: "pipe" });
    execFileSync("sh", ["-c", command], { cwd: dir, stdio: "pipe", timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

beforeAll(async () => {
  if (!LIVE) return;
  h = await startHarness(
    {},
    {
      launcher: true,
      listen: true,
      providers: { github: createGitHubProvider({ appId: env.LIVE_GITHUB_APP_ID!, appSlug: env.LIVE_GITHUB_APP_SLUG ?? "", clientId: "", clientSecret: "", privateKey: env.LIVE_GITHUB_PRIVATE_KEY!, apiUrl: "https://api.github.com", webUrl: "https://github.com" }) },
    },
  );
  // No OAuth in CI: the eval Admin is seeded with a session.
  const { rows } = await h.pool.query("insert into members (host, host_user_id, username, display_name, role) values ('github', 'evals', 'one-loop-evals', 'Evals', 'admin') returning id");
  const s = await createSession(h.deps.db, rows[0].id);
  admin = { cookie: s.token, csrf: s.csrfToken, memberId: rows[0].id };
  await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/anthropic", ...as(admin), payload: { key: env.LIVE_OPENROUTER_KEY, baseUrl: "https://openrouter.ai/api" } });
  await h.app.inject({ method: "PUT", url: "/api/admin/harness/credentials/openrouter", ...as(admin), payload: { key: env.LIVE_OPENROUTER_KEY } });
  const { seedStarterLoops } = await import("../../src/loops/starters.js");
  await seedStarterLoops(h.deps.db);
  // Each try's cost Stop rule: $0.50 unless the Loop states why it needs more.
  for (const f of EVAL_FIXTURES) {
    await h.pool.query("update loop_versions v set definition = jsonb_set(v.definition, '{stopRules,maxCostUsd}', to_jsonb($2::float)) from loops l where l.id = v.loop_id and l.home = 'starter' and l.name = $1", [f.loop, capFor(f.loop)]);
  }
  await h.deps.engine.startWorkers();
  h.deps.queue.start(1000);
}, 1_800_000);

afterAll(async () => {
  if (!LIVE) return;
  const verdict = releaseVerdict(results);
  const out = env.EVAL_RESULTS ?? join(tmpdir(), "eval-results.json");
  writeFileSync(out, JSON.stringify({ model: EVAL_MODEL, verdict, results }, null, 2));
  console.log(`evals: ${verdict.ok ? "all pairs passed" : `failing pairs: ${verdict.failed.join(", ")}`} (${out})`);
  for (const repo of made) await gh("DELETE", `/repos/${repo}`).catch(() => undefined);
  h?.deps.queue.stop();
  await h?.stop();
});

describe.skipIf(!LIVE)("Starter Loop evals", () => {
  for (const harness of EVAL_HARNESSES) {
    for (const f of EVAL_FIXTURES) {
      it(`${f.loop} × ${harness} passes at least ${PASSES_NEEDED} of ${TRIES} tries`, async () => {
        await h.pool.query("update instance_settings set default_harness = $1, default_model = $2", [harness, EVAL_MODEL]);
        const loopId = (await h.pool.query("select id from loops where home = 'starter' and name = $1", [f.loop])).rows[0].id as string;
        const tries: EvalTry[] = [];
        for (let i = 0; i < TRIES && !pairPasses(tries); i++) {
          const { fullPath, issueUrl } = await pushFixture(f, harness);
          const wsId = await workspaceFor(fullPath, f.checkCommand);
          const res = await h.app.inject({ method: "POST", url: "/api/runs", ...as(admin), payload: { loopId, workspaceId: wsId, requestText: f.request, inputs: f.inputs({ issueUrl }) } });
          const runId = res.json().id as string;
          const t = await drive(runId, Date.now() + 25 * 60_000);
          const view = (await h.app.inject({ method: "GET", url: `/api/runs/${runId}`, ...as(admin) })).json();
          const checkPassed = t.runState === "done" && (f.check.kind === "output" ? outputPasses(f.check, view.run.outputs) : branchPasses(fullPath, view.run.branch, f.check.command));
          tries.push({ ...t, checkPassed });
          console.log(`${f.loop} × ${harness} try ${i + 1}: ${tryOutcome({ ...t, checkPassed })} ($${t.costUsd.toFixed(3)}, ${t.runState}${t.stopReason ? `, ${t.stopReason}` : ""})`);
        }
        results.push({ loop: f.loop, harness, tries });
        expect(pairPasses(tries), JSON.stringify(tries)).toBe(true);
      }, 3 * 30 * 60_000);
    }
  }
});
