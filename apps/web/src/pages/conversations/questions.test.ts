import { describe, expect, it } from "vitest";
import { answerText, formatAnswers, openQuestions, type AskedQuestion } from "./questions.js";
import type { Message } from "./types.js";

const q = (header: string, labels: string[], recommended?: number): AskedQuestion => ({ header, question: `${header}?`, options: labels.map((label) => ({ label })), recommended });
const msg = (id: string, role: Message["role"], kind: string, data: Record<string, unknown> | null = null): Message => ({ id, role, kind, text: id, data, at: "2026-11-04T00:00:00Z" });

describe("openQuestions", () => {
  const batch = [q("Tone", ["Warm", "Formal"], 0)];

  it("is Grilling's latest batch while the Member hasn't answered it", () => {
    const messages = [msg("m1", "member", "text"), msg("g1", "grilling", "question", { suggestions: [], questions: batch }), msg("s1", "system", "text")];
    expect(openQuestions(messages)).toEqual({ id: "g1", questions: batch });
  });

  it("is nothing once the Member replies, for a plain question, or for an empty batch", () => {
    expect(openQuestions([msg("g1", "grilling", "question", { questions: batch }), msg("m2", "member", "text")])).toBeNull();
    expect(openQuestions([msg("g1", "grilling", "question", { suggestions: ["a", "b"] })])).toBeNull();
    expect(openQuestions([msg("g1", "grilling", "question", { questions: [] })])).toBeNull();
    expect(openQuestions([])).toBeNull();
  });
});

describe("answers", () => {
  const qs = [q("Tone", ["Warm", "Formal"]), q("", ["One line", "A page"]), q("Audience", ["Team"])];

  it("prefers the written answer over the picked option", () => {
    expect(answerText(qs[0]!, { choice: 1, other: "" })).toBe("Formal");
    expect(answerText(qs[0]!, { choice: 1, other: "  Playful  " })).toBe("Playful");
    expect(answerText(qs[0]!, { choice: null, other: " " })).toBeNull();
  });

  it("writes one line per question, naming headerless ones by number and saying which were skipped", () => {
    const text = formatAnswers(qs, [{ choice: 0, other: "" }, { choice: 1, other: "" }, { choice: null, other: "" }]);
    expect(text).toBe("Tone: Warm\nQuestion 2: A page\nAudience: skipped");
  });
});
