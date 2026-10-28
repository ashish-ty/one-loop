import { expect, test } from "@playwright/test";
import { apiCall, invite, loginAs } from "../fixtures.js";

test("a Contributor builds a Personal Loop by hand; Save waits until nothing is left to fix", async ({ page, browser }) => {
  await loginAs(page, "github", "first-admin");
  await invite(page, "github", "loop-maker", "contributor");
  const maker = await browser.newPage();
  await loginAs(maker, "github", "loop-maker");

  await maker.goto("/loops");
  await maker.getByRole("button", { name: "New Loop" }).click();
  await expect(maker.getByRole("button", { name: "0 to fix" })).toBeVisible();
  await expect(maker.getByRole("button", { name: "Publish to Catalog" })).toHaveCount(0);

  await maker.getByRole("button", { name: "Settings" }).click();
  const settings = maker.getByRole("dialog", { name: "Loop settings" });
  await expect(settings.getByLabel("Grilling")).toBeDisabled();
  await settings.getByLabel("Loop name").fill("Maker's note");
  await settings.getByRole("button", { name: "Done" }).click();

  // A step with no Proof can't be saved.
  await maker.getByLabel("Track").getByRole("button", { name: /Step 1/ }).click();
  const step = maker.getByRole("dialog", { name: /Step:/ });
  await step.getByLabel("Prompt").fill("Write a note about the request.");
  await step.getByRole("button", { name: "Remove Proof" }).click();
  await step.getByRole("button", { name: "Done" }).click();
  await expect(maker.getByRole("button", { name: "1 to fix" })).toBeVisible();
  await expect(maker.getByRole("button", { name: "Save as Personal" })).toBeDisabled();

  await maker.getByLabel("Track").getByRole("button", { name: /Step 1/ }).click();
  await step.getByRole("button", { name: "Add Proof" }).click();
  await step.getByRole("button", { name: "Done" }).click();
  await expect(maker.getByRole("button", { name: "0 to fix" })).toBeVisible();
  await maker.getByLabel("Track").getByRole("button", { name: "Insert a step at 2" }).click();
  await expect(maker.getByLabel("Track").getByRole("button", { name: /Step 2/ })).toBeVisible();
  await maker.getByRole("button", { name: "Save as Personal" }).click();
  await expect(maker).toHaveURL(/\/loops\/[0-9a-f-]{36}\/edit/);
  await expect(maker.getByRole("heading", { name: /Maker's note Personal v1/ })).toBeVisible();

  // Nobody else can save over it as Personal.
  const loopId = maker.url().split("/loops/")[1]!.split("/")[0]!;
  const over = await apiCall(page, "POST", `/api/loops/${loopId}/versions`, { definition: { name: "Maker's note", steps: [] } });
  expect(over.status).toBeGreaterThanOrEqual(400);
});

test("a Builder publishes with a warning for a Gated action that doesn't ask, and History counts versions", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.goto("/loops/new");
  await page.getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Loop settings" });
  await settings.getByLabel("Loop name").fill("Unasked push");
  await settings.getByLabel("Grilling").selectOption("off");
  await settings.getByRole("button", { name: "Done" }).click();
  await page.getByLabel("Track").getByRole("button", { name: /Step 1/ }).click();
  const step = page.getByRole("dialog", { name: /Step:/ });
  await step.getByRole("button", { name: "Add Gated action" }).click();
  await step.getByText("ask first").click();
  await step.getByRole("button", { name: "Done" }).click();
  await expect(page.getByLabel("Warnings")).toContainText("push");
  await page.getByRole("button", { name: "Publish to Catalog" }).click();
  await expect(page.getByRole("heading", { name: /Unasked push Catalog v1/ })).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("row", { name: /v1/ })).toContainText("saved by first-admin");
  await expect(page.getByRole("row", { name: /v1/ })).toContainText("0 Runs pin it");
});

test("a Starter Loop is read-only: Copy to edit makes a noted draft, and an Admin can hide it", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  const loops = await apiCall<{ loops: Array<{ id: string; name: string; home: string }> }>(page, "GET", "/api/loops");
  const develop = loops.data.loops.find((l) => l.name === "Develop" && l.home === "starter")!;
  await page.goto(`/loops/${develop.id}/edit`);
  await expect(page.getByRole("button", { name: "Save as Personal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hide from Catalog" })).toBeVisible();
  await page.getByRole("button", { name: "Copy to edit" }).click();
  await expect(page.getByText(/Copied from Develop v\d+/)).toBeVisible();
  await expect(page.getByRole("heading", { name: /Develop \(copy( \d+)?\) Personal v1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save as Personal" })).toBeVisible();
});
