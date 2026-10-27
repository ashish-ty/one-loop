import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/**/*.int.test.ts"],
    coverage: { include: ["src/**"], exclude: ["src/main.ts"], thresholds: { lines: 80, functions: 80, branches: 80 } },
  },
});
