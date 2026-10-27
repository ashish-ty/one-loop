import { expect, test } from "@playwright/test";

test("the Instance serves the SPA and answers /healthz", async ({ page, request }) => {
  const health = await request.get("/healthz");
  expect(health.status()).toBe(200);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "one-loop" })).toBeVisible();
});
