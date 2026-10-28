import { expect, test } from "@playwright/test";
import { control, invite, loginAs } from "../fixtures.js";

const LOOP = `oneLoop: 1
name: Write a note
harness: fake
inputs:
  - name: request
    type: string
    required: true
steps:
  - id: write
    prompt: |
      Write the note.
      \`\`\`fake-agent
      [{"say":"writing"},{"writeFile":{"path":"note.txt","content":"hello"}},{"submit":{"summary":"wrote note.txt"}}]
      \`\`\`
    output:
      summary: string
    proof:
      - schema: true
      - command: test -f note.txt
`;

test("a Contributor raises a one-step Loop through the form and it runs to Done", async ({ page, browser }) => {
  test.setTimeout(300_000);
  await control("github/repos", { fullPath: "acme/notes", defaultBranch: "main" });
  await loginAs(page, "github", "first-admin");
  await page.goto("/admin/repositories");
  await page.getByRole("button", { name: "Connect from GitHub" }).click();
  await page.getByRole("row", { name: /acme\/notes/ }).getByRole("button", { name: "Connect" }).click();
  await expect(page.getByRole("row", { name: /acme\/notes.*GitHub/ })).toContainText("ok");

  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("notes");
  await page.getByRole("row").or(page.locator("label")).filter({ hasText: "acme/notes" }).getByRole("checkbox").check();
  await page.getByLabel("CPUs").fill("1");
  await page.getByLabel("Memory").fill("1024");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Snapshot: good/)).toBeVisible({ timeout: 150_000 });

  await page.goto("/loops");
  await page.getByRole("button", { name: "Import YAML" }).click();
  await page.getByLabel("Loop YAML").fill(LOOP);
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Write a note/ })).toBeVisible();
  await invite(page, "github", "raiser", "contributor");

  const contributor = await browser.newPage();
  await loginAs(contributor, "github", "raiser");
  await contributor.getByRole("link", { name: "＋ Raise" }).click();
  await contributor.getByLabel("Loop").selectOption({ label: "Write a note" });
  await contributor.getByLabel("Workspace").selectOption({ label: "notes" });
  await contributor.getByLabel("Request").fill("Write a hello note");
  await contributor.getByRole("button", { name: "Raise", exact: true }).click();
  await expect(contributor).toHaveURL(/\/runs\/[0-9a-f-]{36}/);
  await expect(contributor.locator(".run-head").getByText("Done", { exact: true })).toBeVisible({ timeout: 180_000 });
  await expect(contributor.locator(".run-rail").getByText(/wrote note.txt/)).toBeVisible();

  // The live activity log renders ACP updates directly, and a reload replays it with no gaps or duplicates.
  const activity = contributor.getByLabel("Activity");
  await expect(activity.getByText("writing", { exact: true })).toHaveCount(1);
  await expect(activity.getByText(/State: done/)).toBeVisible();
  await contributor.reload();
  await expect(activity.getByText(/State: done/)).toBeVisible();
  await expect(activity.getByText("writing", { exact: true })).toHaveCount(1);
  await expect(activity.getByText(/State: running/)).toHaveCount(1);

  // Pin the log to the Pass, then follow live again.
  await contributor.getByRole("button", { name: /Pass 1/ }).click();
  await expect(activity.getByText(/State: done/)).toHaveCount(0);
  await contributor.getByRole("button", { name: "Follow live" }).click();
  await expect(activity.getByText(/State: done/)).toBeVisible();

  // Every Member sees every Run; the list filters by mine and state.
  await page.goto("/runs");
  await expect(page.getByRole("link", { name: /Write a hello note/ })).toBeVisible();
  await page.getByLabel("Mine").check();
  await expect(page.getByRole("link", { name: /Write a hello note/ })).toHaveCount(0);
  await page.getByLabel("Mine").uncheck();
  await page.getByLabel("State").selectOption("failed");
  await expect(page.getByRole("link", { name: /Write a hello note/ })).toHaveCount(0);
});
