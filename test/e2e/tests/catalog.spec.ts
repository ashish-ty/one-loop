import { expect, test } from "@playwright/test";
import { apiCall, invite, loginAs } from "../fixtures.js";

const DEPLOYS = {
  name: "Deploy my notes",
  steps: [{ id: "ship", prompt: "Ship the notes", output: { summary: "string" }, proof: [{ schema: true }], gated: [{ action: "deploy", environment: "qa", ask: true }] }],
};

test("a Personal Loop that deploys goes to Builders as a Catalog request; publishing tells the Member", async ({ page, browser }) => {
  await loginAs(page, "github", "first-admin");
  await invite(page, "github", "deploy-maker", "contributor");
  const maker = await browser.newPage();
  await loginAs(maker, "github", "deploy-maker");
  const saved = await apiCall<{ id: string; catalogRequestId: string }>(maker, "POST", "/api/loops", { home: "personal", definition: DEPLOYS });
  expect(saved.data.catalogRequestId).toBeTruthy();
  await maker.goto(`/loops/${saved.data.id}/edit`);
  await expect(maker.getByText("waits for a Builder or Admin to publish it")).toBeVisible();

  // Every Builder and Admin sees it in their Inbox, and can open it in the builder.
  await page.goto("/inbox");
  const card = page.locator(".item-card").filter({ hasText: "Catalog request" }).filter({ hasText: "Deploy my notes" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Open in builder" }).click();
  const banner = page.getByRole("region", { name: "Catalog request" });
  await expect(banner).toBeVisible();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Loop settings" }).getByLabel("Loop name").fill("Deploy notes (published)");
  await page.getByRole("dialog", { name: "Loop settings" }).getByRole("button", { name: "Done" }).click();
  await banner.getByRole("button", { name: "Publish (with my edits)" }).click();
  await expect(page).toHaveURL(/\/loops$/, { timeout: 30_000 });
  await expect(page.getByRole("link", { name: /Deploy notes \(published\)/ })).toBeVisible();

  await maker.goto("/inbox");
  await maker.getByRole("button", { name: /Catalog request outcome/ }).first().click();
  await expect(maker.getByText("Your request for Deploy my notes was published to the Catalog.")).toBeVisible();
});
