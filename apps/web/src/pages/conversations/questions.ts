import type { Message } from "./types.js";

/** One of a batch of Grilling's questions, as its question reply stores it. */
export interface AskedQuestion {
  header: string;
  question: string;
  options: Array<{ label: string; description?: string }>;
  /** The option Grilling would pick, from 0. */
  recommended?: number;
}

/** The Member's answer to one question: an option picked, or their own words, which win. */
export interface Answer {
  choice: number | null;
  other: string;
}

export const NO_ANSWER: Answer = { choice: null, other: "" };

/** Grilling's latest batch of questions, while the Member hasn't replied to it yet. */
export function openQuestions(messages: Message[]): { id: string; questions: AskedQuestion[] } | null {
  const last = messages.filter((m) => m.role !== "system").at(-1);
  if (!last || last.role !== "grilling" || last.kind !== "question") return null;
  const questions = last.data?.questions;
  return Array.isArray(questions) && questions.length > 0 ? { id: last.id, questions: questions as AskedQuestion[] } : null;
}

export function answerText(q: AskedQuestion, a: Answer): string | null {
  const own = a.other.trim();
  if (own) return own;
  return a.choice === null ? null : (q.options[a.choice]?.label ?? null);
}

/** The reply Grilling reads: a line per question, "<header>: <answer>", or "skipped". */
export function formatAnswers(questions: AskedQuestion[], answers: Answer[]): string {
  return questions.map((q, i) => `${q.header.trim() || `Question ${i + 1}`}: ${answerText(q, answers[i] ?? NO_ANSWER) ?? "skipped"}`).join("\n");
}
