import { defineConfig } from "vitest/config";

// Unit and integration together, so the coverage gate sees everything the app's tests reach.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 180_000,
    fileParallelism: false,
    coverage: {
      include: ["src/**"],
      exclude: ["src/main.ts"],
      thresholds: { lines: 80, functions: 80, branches: 75 },
    },
  },
});
