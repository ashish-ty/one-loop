import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { secretEnv, stepsScript } from "../src/workspaces/scripts.js";

function run(script: string, env: Record<string, string> = {}): { code: number; out: string } {
  try {
    const out = execFileSync("bash", ["-c", script.replaceAll("/run/one-loop/secrets", dir)], { encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status: number; stdout: string };
    return { code: err.status, out: err.stdout };
  }
}
const dir = mkdtempSync(join(tmpdir(), "secrets-"));

describe("stepsScript", () => {
  it("runs steps in order and marks each", () => {
    const r = run(stepsScript("setup", ["echo one", "echo two"], tmpdir(), []));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/==> \[setup 1\/2\] echo one\none\n==> \[setup 2\/2\] echo two\ntwo/);
  });

  it("stops at the first failing step with its exit code", () => {
    const r = run(stepsScript("start", ["false", "echo never"], tmpdir(), []));
    expect(r.code).toBe(1);
    expect(r.out).toContain("[start 1/2] failed with exit 1");
    expect(r.out).not.toContain("never");
  });

  it("gives steps their secrets as files and env, then removes the files", () => {
    const r = run(stepsScript("setup", ['test "$(cat /run/one-loop/secrets/NPM_TOKEN)" = "$NPM_TOKEN" && echo match', 'echo "${ONE_LOOP_SECRET_NPM_TOKEN:-unset}"'], tmpdir(), ["NPM_TOKEN"]), secretEnv([{ name: "NPM_TOKEN", value: "tok-12345678" }]));
    expect(r.out).toContain("match");
    expect(r.out).toContain("unset");
    expect(execFileSync("ls", [dir], { encoding: "utf8" })).toBe("");
  });

  it("quotes a step title with single quotes safely", () => {
    const r = run(stepsScript("setup", ["echo 'it''s fine'"], tmpdir(), []));
    expect(r.code).toBe(0);
  });
});
