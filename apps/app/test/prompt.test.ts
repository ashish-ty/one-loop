import { describe, expect, it } from "vitest";
import { stepSchema } from "@one-loop/domain";
import { buildPrompt, renderTemplate } from "../src/runs/prompt.js";

describe("prompts", () => {
  it("fills inputs and earlier outputs", () => {
    expect(renderTemplate("Fix {{inputs.repo}} using {{ outputs.plan.steps }} {{outputs.none.x}}", { inputs: { repo: "acme/web" }, outputs: { plan: { steps: ["a", "b"] } } })).toBe('Fix acme/web using [\n  "a",\n  "b"\n] ');
  });

  it("puts the Brief first and feedback last", () => {
    const step = stepSchema.parse({ id: "do", prompt: "Do {{inputs.repo}}", output: { summary: "string" } });
    const text = buildPrompt(step, { requestText: "Fix the bug", decisions: ["Keep the API"], inputs: { request: "Fix the bug", repo: "acme/web" }, outputs: {}, feedback: "tests failed" });
    expect(text).toMatch(/^# Request\nFix the bug\n\n# Decisions and assumptions\n- Keep the API\n\n# Inputs\n- repo: acme\/web\n\n# This step: do\nDo acme\/web\n\nWhen you're done, call submit_output/);
    expect(text.endsWith("# Feedback from the last try\ntests failed")).toBe(true);
  });

  it("includes each issue as fetched at the Run's start, with its comments", () => {
    const step = stepSchema.parse({ id: "fix", prompt: "Fix it" });
    const text = buildPrompt(step, {
      requestText: "Fix the issue",
      decisions: [],
      inputs: { request: "Fix the issue", issue: "https://github.com/acme/web/issues/3" },
      outputs: {},
      issues: { issue: { url: "https://github.com/acme/web/issues/3", title: "Login 500s", body: "Steps to reproduce", comments: [{ author: "sam", body: "Me too" }] } },
    });
    expect(text).toContain("# Issue (issue): Login 500s\nhttps://github.com/acme/web/issues/3\n\nSteps to reproduce\n\n## Comments\n- sam: Me too");
  });
});
