import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { REPO_ROOT } from "@one-loop/test-support";

type Job = { if?: string; environment?: string; needs?: string | string[]; uses?: string; steps?: Array<{ env?: Record<string, string>; run?: string }> };
type Workflow = { on: Record<string, unknown>; jobs: Record<string, Job> };

const dir = join(REPO_ROOT, ".github/workflows");
const workflows = Object.fromEntries(readdirSync(dir).map((f) => [f, { raw: readFileSync(join(dir, f), "utf8"), wf: parse(readFileSync(join(dir, f), "utf8")) as Workflow }]));

describe("CI workflows", () => {
  it("never hand live keys to PR or fork jobs: only main, behind an environment", () => {
    for (const [file, { raw, wf }] of Object.entries(workflows)) {
      if (!/secrets\.LIVE_/.test(raw)) continue;
      expect(Object.keys(wf.on), file).not.toContain("pull_request");
      expect(Object.keys(wf.on), file).not.toContain("pull_request_target");
      for (const [name, job] of Object.entries(wf.jobs)) {
        if (!JSON.stringify(job).includes("secrets.LIVE_")) continue;
        expect(job.if, `${file} ${name}`).toBe("github.ref == 'refs/heads/main'");
        expect(job.environment, `${file} ${name}`).toMatch(/^live-/);
      }
    }
  });

  it("run the nightly smoke and weekly evals on a schedule", () => {
    expect(workflows["live-smoke.yml"]!.wf.on.schedule).toBeDefined();
    expect(workflows["evals.yml"]!.wf.on.schedule).toBeDefined();
    expect(Object.keys(workflows["evals.yml"]!.wf.on)).toContain("workflow_call");
  });

  it("block a release on the evals", () => {
    const release = workflows["release.yml"]!.wf;
    expect(release.jobs.evals!.uses).toBe("./.github/workflows/evals.yml");
    expect(release.jobs.publish!.needs).toBe("evals");
  });

  it("gate Harness bump PRs on the live checks with a job that reads statuses only", () => {
    const gate = workflows["harness-bump-gate.yml"]!;
    expect(Object.keys(gate.wf.on)).toContain("pull_request");
    expect(gate.raw).not.toMatch(/secrets\./);
    expect(gate.raw).toMatch(/live-smoke/);
    expect(gate.raw).toMatch(/starter-loop-evals\/\$harness/);
  });

  it("keep PR suites free of retries", () => {
    expect(workflows["ci.yml"]!.raw).not.toMatch(/^\s*(retries|retry|max-attempts):/m);
  });
});
