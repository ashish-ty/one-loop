import { defineConfig } from "@playwright/test";

export const BASE_URL = "http://127.0.0.1:18080";

export default defineConfig({
  testDir: "tests",
  retries: 0, // a flaky test is a bug
  workers: 1,
  globalSetup: "./global-setup.ts",
  use: { baseURL: BASE_URL, trace: "retain-on-failure" },
});
