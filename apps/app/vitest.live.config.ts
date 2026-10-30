import { defineConfig } from "vitest/config";

// Live suites (nightly smoke, Starter Loop evals): real providers, CI-only keys, never on PRs.
export default defineConfig({
  test: { include: ["test/live/**/*.live.test.ts"], testTimeout: 600_000, hookTimeout: 1_800_000, fileParallelism: false },
});
