import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const RUN_BASE_TEST_IMAGE = "one-loop/run-base:test";

let built = false;

/** Builds run-base, then the test-only image with the fake agent on top, tagged as the test run-base. */
export function buildTestRunBase(): string {
  if (built) return RUN_BASE_TEST_IMAGE;
  execFileSync("docker", ["build", "-q", "-t", "one-loop/run-base:test-base", "-f", "deploy/images/run-base/Dockerfile", "."], { cwd: REPO_ROOT, stdio: "ignore" });
  execFileSync("docker", ["build", "-q", "-t", RUN_BASE_TEST_IMAGE, "-f", "deploy/images/run-base-test/Dockerfile", "."], { cwd: REPO_ROOT, stdio: "ignore" });
  built = true;
  return RUN_BASE_TEST_IMAGE;
}
