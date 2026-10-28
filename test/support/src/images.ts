import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const RUN_BASE_TEST_IMAGE = "one-loop/run-base:test";

let built = false;

/** Docker Hub is flaky from some networks; retry a build a few times before giving up. */
function buildWithRetry(args: string[]): void {
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync("docker", ["build", "-q", ...args], { cwd: REPO_ROOT, stdio: "ignore" });
      return;
    } catch (error) {
      if (attempt >= 3) throw error;
      execFileSync("sleep", [String(5 * attempt)]);
    }
  }
}

/** Builds run-base, then the test-only image with the fake agent on top, tagged as the test run-base. */
export function buildTestRunBase(): string {
  if (built) return RUN_BASE_TEST_IMAGE;
  buildWithRetry(["-t", "one-loop/run-base:test-base", "-f", "deploy/images/run-base/Dockerfile", "."]);
  buildWithRetry(["-t", RUN_BASE_TEST_IMAGE, "-f", "deploy/images/run-base-test/Dockerfile", "."]);
  built = true;
  return RUN_BASE_TEST_IMAGE;
}
