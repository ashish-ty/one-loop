import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    coverage: { include: ["src/**"], exclude: ["src/main.ts"], thresholds: { lines: 80, functions: 80, branches: 75 } },
  },
});
