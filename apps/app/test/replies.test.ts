import { describe, expect, it } from "vitest";
import { validateOutput } from "@one-loop/domain";
import { NO_OUTPUT, parseReply, REPLY_FIELDS, retryPrompt } from "../src/grilling/replies.js";
import { GRILLING_SKILL, installSkillsScript } from "../src/grilling/skills.js";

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

  it("parses a batch of up to four questions, each with options and a recommended pick", () => {
    const questions = [
      { header: "Endpoints", question: "Which endpoints?", options: [{ label: "All", description: "Every public one" }, { label: "Auth only" }], recommended: 0 },
      { question: "Per key or per IP?", options: [{ label: "Key" }, { label: "IP" }], recommended: 7 },
    ];
    const r = parseReply({ kind: "question", text: "A few questions.", data: JSON.stringify({ questions }) }, "");
    expect(r.problem).toBeNull();
    expect(r.data).toEqual({
      suggestions: [],
      questions: [
        { header: "Endpoints", question: "Which endpoints?", options: [{ label: "All", description: "Every public one" }, { label: "Auth only" }], recommended: 0 },
        // A pick past the options is dropped; a missing header is blank.
        { header: "", question: "Per key or per IP?", options: [{ label: "Key" }, { label: "IP" }] },
      ],
    });
  });

  it("offers the questions as their own typed field of submit_output, and takes them from there", () => {
    expect(REPLY_FIELDS.questions).toBe("question[]?");
    const questions = [{ header: "Scope", question: "Which tables?", options: [{ label: "All", description: "One cut-over" }, { label: "Orders", description: "Start small" }], recommended: 1 }];
    const r = parseReply({ kind: "question", text: "Two things.", questions }, "");
    expect(r).toMatchObject({ kind: "question", problem: null, data: { questions } });
    // The typed field wins over the same thing written into data.
    const both = parseReply({ kind: "question", text: "Q", questions, data: JSON.stringify({ questions: [{ question: "Old?", options: [{ label: "a" }] }], brief: { requestText: "Move to Postgres" } }) }, "");
    expect(both.data).toMatchObject({ questions, brief: { requestText: "Move to Postgres" } });
    // Questions sent under another kind, with none of that kind's data, are still a question.
    expect(parseReply({ kind: "loop_draft", text: "Some questions.", questions }, "")).toMatchObject({ kind: "question", problem: null });
  });

  it("refuses more than four questions, or a question without options", () => {
    const q = { question: "Which?", options: [{ label: "a" }] };
    expect(parseReply({ kind: "question", text: "Q", data: JSON.stringify({ questions: [q, q, q, q, q] }) }, "").problem).toMatch(/questions/);
    expect(parseReply({ kind: "question", text: "Q", data: JSON.stringify({ questions: [{ question: "Which?", options: [] }] }) }, "").problem).toMatch(/options/);
  });

  it("lets a question carry the Brief so far, needing answers unless it says otherwise", () => {
    const r = parseReply({ kind: "question", text: "Q", data: JSON.stringify({ questions: [{ question: "Which?", options: [{ label: "a" }] }], brief: { requestText: "Add limits", decisions: ["Per key"] } }) }, "");
    expect(r.data?.brief).toEqual({ requestText: "Add limits", inputs: {}, decisions: ["Per key"], sharpness: "needs answers" });
  });

  it("tells Grilling to batch its questions", () => {
    expect(GRILLING_SKILL).toMatch(/up to four/);
    expect(GRILLING_SKILL).toContain('"recommended"');
  });

  it("tells Grilling to answer a request to save a Loop by sending its draft again", () => {
    expect(GRILLING_SKILL).toMatch(/send the latest loop_draft again/);
    expect(GRILLING_SKILL).toMatch(/never write a draft as prose/i);
  });

  it("falls back to text, saying what was wrong", () => {
    expect(parseReply({ kind: "nonsense", text: "x" }, "just words")).toMatchObject({ kind: "text", text: "just words", problem: "unknown reply kind" });
    expect(parseReply({ kind: "map_proposal", text: "Map", data: "{" }, "")).toMatchObject({ kind: "text", text: "Map", problem: "map_proposal data isn't JSON" });
    expect(parseReply({ kind: "brief_update", text: "B", data: JSON.stringify({}) }, "").problem).toMatch(/requestText/);
  });

  it("says a kind that needs data came without any, as weaker models do", () => {
    expect(parseReply({ kind: "brief_update", text: "." }, "").problem).toBe("brief_update came without its data");
    expect(parseReply({ kind: "loop_draft", text: "Questions…" }, "").problem).toBe("loop_draft came without its data");
  });

  it("says a turn that never called submit_output came without one, so it is asked again", () => {
    expect(parseReply(null, "oneLoop: 1\nname: Prose draft")).toEqual({ kind: "text", text: "oneLoop: 1\nname: Prose draft", data: null, problem: NO_OUTPUT });
    expect(retryPrompt(NO_OUTPUT)).toMatch(/Call submit_output/);
  });

  it("takes data given as an object as well as a JSON string", () => {
    const r = parseReply({ kind: "brief_update", text: "B", data: { requestText: "Add limits" } }, "");
    expect(r).toMatchObject({ kind: "brief_update", problem: null, data: { requestText: "Add limits" } });
  });

  it("shows the agent's own words when the reply's text is only punctuation", () => {
    expect(parseReply({ kind: "question", text: "." }, "Which database first?").text).toBe("Which database first?");
    expect(parseReply({ kind: "question", text: "Which?" }, "Other words").text).toBe("Which?");
  });

  it("asks for the reply again, naming what was wrong and the shape of each kind", () => {
    const prompt = retryPrompt("brief_update came without its data");
    expect(prompt).toContain("brief_update came without its data");
    expect(prompt).toMatch(/submit_output/);
    expect(prompt).toContain('"questions"');
    expect(prompt).toContain('"requestText"');
  });

  it("installs the skill for Claude Code, opencode and Pi", () => {
    const script = installSkillsScript("/home/agent");
    expect(script).toContain("/home/agent/.claude/skills/one-loop-grilling/SKILL.md");
    expect(script).toContain("/home/agent/.config/opencode/AGENTS.md");
    expect(script).toContain("/home/agent/.pi/agent/AGENTS.md");
  });
});
