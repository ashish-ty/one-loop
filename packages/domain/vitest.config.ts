import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    coverage: { include: ["src/**"], exclude: ["src/index.ts"], thresholds: { lines: 90, functions: 90, branches: 85 } },
  },
});
