import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    coverage: { include: ["src/**"], exclude: ["src/index.ts"], thresholds: { lines: 80, functions: 80, branches: 75 } },
  },
});
