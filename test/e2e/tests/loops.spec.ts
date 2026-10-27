import { expect, test } from "@playwright/test";
import { loginAs } from "../fixtures.js";

const YAML = `oneLoop: 1
name: Tidy imports
description: Sort and prune imports
inputs:
  - name: repo
    type: repo
    required: true
steps:
  - id: tidy
    prompt: Sort and prune the imports
    output:
      summary: string
    proof:
      - schema: true
      - command: "@check"
`;

test("an Admin imports a Loop from YAML and exports it again", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.goto("/loops");
  await page.getByRole("button", { name: "Import YAML" }).click();
  await page.getByLabel("Loop YAML").fill(YAML);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Tidy imports/ })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export YAML" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("tidy-imports-v1.yaml");
});

test("a broken import names each problem", async ({ page }) => {
  await loginAs(page, "github", "first-admin");
  await page.goto("/loops");
  await page.getByRole("button", { name: "Import YAML" }).click();
  await page.getByLabel("Loop YAML").fill("oneLoop: 1\nname: Nope\nsteps:\n  - id: a\n    prompt: x\n");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByText(/Step "a" has no Proof/)).toBeVisible();
});
