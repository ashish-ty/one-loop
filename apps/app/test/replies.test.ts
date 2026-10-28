import { describe, expect, it } from "vitest";
import { validateOutput } from "@one-loop/domain";
import { parseReply, REPLY_FIELDS } from "../src/grilling/replies.js";
import { installSkillsScript } from "../src/grilling/skills.js";

describe("Grilling replies", () => {
  it("is a valid submit_output schema", () => {
    expect(validateOutput(REPLY_FIELDS, { kind: "question", text: "Which?", suggestions: ["a"] }).ok).toBe(true);
    expect(validateOutput(REPLY_FIELDS, { kind: "shout", text: "x" }).ok).toBe(false);
  });

  it("parses each kind's data", () => {
    expect(parseReply({ kind: "question", text: "Which?", suggestions: ["a", "b", 3] }, "")).toEqual({ kind: "question", text: "Which?", data: { suggestions: ["a", "b"] }, problem: null });
    expect(parseReply({ kind: "brief_update", text: "Brief", data: JSON.stringify({ requestText: "Do it" }) }, "").data).toEqual({ requestText: "Do it", inputs: {}, decisions: [], sharpness: "sharp" });
    expect(parseReply({ kind: "loop_draft", text: "Loop", data: JSON.stringify({ yaml: "oneLoop: 1" }) }, "").kind).toBe("loop_draft");
  });

  it("falls back to text, saying what was wrong", () => {
    expect(parseReply(null, "just words")).toEqual({ kind: "text", text: "just words", data: null, problem: null });
    expect(parseReply({ kind: "map_proposal", text: "Map", data: "{" }, "")).toMatchObject({ kind: "text", text: "Map", problem: "map_proposal data isn't JSON" });
    expect(parseReply({ kind: "brief_update", text: "B", data: JSON.stringify({}) }, "").problem).toMatch(/requestText/);
  });

  it("installs the skill for Claude Code and opencode", () => {
    const script = installSkillsScript("/home/agent");
    expect(script).toContain("/home/agent/.claude/skills/one-loop-grilling/SKILL.md");
    expect(script).toContain("/home/agent/.config/opencode/AGENTS.md");
  });
});
