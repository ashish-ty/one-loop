import { expect, test } from "@playwright/test";
import { ensureNotesWorkspace, importLoop, invite, loginAs, raiseInWizard } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Ask from home
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: write
    prompt: |
      Ask, then write.
      \`\`\`fake-agent
      [{"call":{"tool":"ask_member","args":{"question":"Which colour?","suggestions":["teal","plum"]}}},{"setNext":[{"say":"ok"},{"submit":{"colour":"plum"}}]}]
      \`\`\`
    output:
      colour: string
    proof:
      - schema: true
`;

test("a new Member's home offers Raise your first Run and the Starter Loops", async ({ page, browser }) => {
  await loginAs(page, "github", "first-admin");
  await invite(page, "github", "home-newbie", "contributor");
  const newbie = await browser.newPage();
  await loginAs(newbie, "github", "home-newbie");
  await newbie.goto("/");
  const box = newbie.getByRole("region", { name: "Raise your first Run" });
  await expect(box).toBeVisible();
  await expect(box.getByRole("link", { name: "Develop" })).toBeVisible();
});

test("My work lists a Run paused for the Inbox only under Needs you, answerable in place", async ({ page, browser }) => {
  test.setTimeout(300_000);
  await loginAs(page, "github", "first-admin");
  await ensureNotesWorkspace(page);
  await importLoop(page, LOOP);
  await invite(page, "github", "home-owner", "contributor");
  const owner = await browser.newPage();
  await loginAs(owner, "github", "home-owner");
  await raiseInWizard(owner, "Ask from home", "notes", "Paint it");
  await expect(owner.locator(".run-head")).toContainText("Paused · inbox", { timeout: 180_000 });

  await owner.goto("/");
  const needsYou = owner.getByRole("region", { name: "Needs you" });
  await expect(needsYou).toContainText("Which colour?");
  await expect(owner.getByRole("region", { name: "Running" })).not.toContainText("Paint it");
  await needsYou.getByRole("button", { name: "plum" }).click();
  await expect(needsYou).toContainText("Nothing needs you.");
  await expect(owner.getByRole("region", { name: "Finished lately" })).toContainText("Paint it", { timeout: 180_000 });
  await expect(owner.getByRole("link", { name: "Runs" }).last()).toBeVisible();
  // An Admin's home doesn't show another Member's Run.
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Finished lately" })).not.toContainText("Paint it");
});
