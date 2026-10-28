import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPRO_FAILS_ON_BASE } from "../src/triage.js";

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "triage-"));
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir });
  git("init", "-q");
  writeFileSync(join(dir, "app.txt"), "buggy\n");
  git("add", ".");
  git("commit", "-qm", "base");
  return dir;
}

const run = (dir: string, repro: string | null) =>
  spawnSync("bash", ["-uo", "pipefail", "-c", REPRO_FAILS_ON_BASE], { cwd: dir, encoding: "utf8", env: { ...process.env, ...(repro === null ? {} : { ONE_LOOP_OUTPUT_repro_command: repro }) } });

describe("Triage's repro Proof", () => {
  it("passes with no repro command", () => {
    expect(run(repo(), null).status).toBe(0);
  });

  it("passes when the repro command fails on the base code", () => {
    expect(run(repo(), "grep -q fixed app.txt").status).toBe(0);
  });

  it("fails when the repro command passes on the base code", () => {
    const r = run(repo(), "grep -q buggy app.txt");
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("must fail there");
  });

  it("runs on the base code, with the agent's tracked edits set aside and restored", () => {
    const dir = repo();
    writeFileSync(join(dir, "app.txt"), "fixed\n");
    expect(run(dir, "grep -q fixed app.txt").status).toBe(0);
    expect(execFileSync("cat", ["app.txt"], { cwd: dir, encoding: "utf8" })).toBe("fixed\n");
  });
});
