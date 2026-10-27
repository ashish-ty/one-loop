import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/**/*.int.test.ts"],
    testTimeout: 30_000,
    coverage: { include: ["src/**"], thresholds: { lines: 80, functions: 80, branches: 75 } },
  },
});
