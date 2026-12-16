import { z } from "zod";

export const REPLY_KINDS = ["question", "brief_update", "loop_draft", "workspace_draft", "map_proposal", "map_change"] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];

/** Grilling's submit_output: one structured reply per turn. `data` is JSON, its shape set by the kind. */
export const REPLY_FIELDS: Record<string, string> = {
  kind: `enum:${REPLY_KINDS.join("|")}`,
  text: "string",
  suggestions: "string[]?",
  /** A question's batch, typed in the tool's schema the way an ask-the-user tool's is. */
  questions: "question[]?",
  data: "string?",
};

const SHARPNESS = z.enum(["sharp", "needs answers"]);

const BRIEF_UPDATE = z.object({
  loop: z.string().max(120).optional(),
  requestText: z.string().min(1).max(50_000),
  inputs: z.record(z.unknown()).default({}),
  decisions: z.array(z.string().max(2000)).max(100).default([]),
  sharpness: SHARPNESS.default("sharp"),
  /** Which of the Conversation's pending Briefs, from 0; past the end starts another. */
  index: z.number().int().min(0).max(20).optional(),
  /** Drafting a Map's Briefs: the Ticket numbers its decisions came from. */
  tickets: z.array(z.number().int().min(1)).max(100).optional(),
});

export const MAX_QUESTIONS = 4;

/** One of a batch of questions: a short header, the question, its options and the one Grilling would pick. */
const ASKED_QUESTION = z
  .object({
    header: z.string().max(40).default(""),
    question: z.string().min(1).max(2000),
    options: z.array(z.object({ label: z.string().min(1).max(300), description: z.string().max(1000).optional() })).min(1).max(6),
    recommended: z.number().int().min(0).optional(),
  })
  .transform(({ recommended, ...q }) => (recommended !== undefined && recommended < q.options.length ? { ...q, recommended } : q));

const DATA: Record<ReplyKind, z.ZodTypeAny> = {
  /**
   * noFit: no Loop fits; the wizard offers Draft a Loop or Do a task.
   * questions: everything Grilling can ask now, answered together in one message.
   * brief: the Brief so far, so the Member watches it sharpen while answering.
   */
  question: z
    .object({
      noFit: z.boolean().optional(),
      questions: z.array(ASKED_QUESTION).max(MAX_QUESTIONS).optional(),
      brief: BRIEF_UPDATE.extend({ sharpness: SHARPNESS.default("needs answers") }).optional(),
    })
    .passthrough()
    .optional(),
  brief_update: BRIEF_UPDATE,
  loop_draft: z.object({ yaml: z.string().min(1).max(200_000) }),
  workspace_draft: z.object({ definition: z.record(z.unknown()) }),
  map_proposal: z.object({
    title: z.string().min(1).max(200),
    destination: z.string().min(1).max(5000),
    tickets: z
      .array(z.object({ question: z.string().min(1).max(2000), type: z.enum(["grilling", "research", "task"]).default("grilling"), blockedBy: z.array(z.number().int().min(1)).max(50).default([]) }))
      .max(100)
      .default([]),
    fog: z.array(z.string().min(1).max(1000)).max(50).default([]),
  }),
  /** Settling a Map Ticket: the answer, its gist, and the Map changes for the claimer to tick. */
  map_change: z.object({ answer: z.string().max(50_000).optional(), gist: z.string().max(300).optional(), changes: z.array(z.record(z.unknown())).max(100).default([]) }),
};

export interface Reply {
  kind: ReplyKind | "text";
  text: string;
  data: Record<string, unknown> | null;
  /** Why a structured reply came back as plain text, if it did. */
  problem: string | null;
}

type QuestionData = { noFit?: boolean; questions?: unknown[]; brief?: Record<string, unknown> };

/** A question's stored data: its suggestions, plus noFit, the batch and the Brief so far when given. */
function questionData(suggestions: string[], d: QuestionData | undefined): Record<string, unknown> {
  return {
    suggestions,
    ...(d?.noFit ? { noFit: true } : {}),
    ...(d?.questions?.length ? { questions: d.questions } : {}),
    ...(d?.brief ? { brief: d.brief } : {}),
  };
}

/** Text with no letter or digit in it, such as "." or "…", says nothing to the Member. */
const SAYS_SOMETHING = /[\p{L}\p{N}]/u;

/** The reply's own text, or the agent's streamed words when the reply's text says nothing. */
function replyText(output: Record<string, unknown>, fallbackText: string): string {
  const own = typeof output.text === "string" ? output.text : "";
  return SAYS_SOMETHING.test(own) ? own : fallbackText.trim() || own;
}

/** The problem with a turn that ended without calling submit_output: weaker models write their reply as prose. */
export const NO_OUTPUT = "it never called submit_output";

/** Turns a Grilling turn's output into a stored reply; bad data keeps the text and says what was wrong. */
export function parseReply(output: Record<string, unknown> | null, fallbackText: string): Reply {
  if (!output || typeof output.kind !== "string" || !(REPLY_KINDS as readonly string[]).includes(output.kind)) {
    return { kind: "text", text: fallbackText.trim() || "(Grilling didn't reply.)", data: null, problem: output ? "unknown reply kind" : NO_OUTPUT };
  }
  const typed = Array.isArray(output.questions) && output.questions.length > 0 ? output.questions : null;
  // Questions with no data for the kind they came with are a question all the same.
  const kind = typed && output.data === undefined ? "question" : (output.kind as ReplyKind);
  const text = replyText(output, fallbackText);
  const suggestions = Array.isArray(output.suggestions) ? output.suggestions.filter((s): s is string => typeof s === "string").slice(0, 8) : [];
  let raw: unknown = undefined;
  if (typeof output.data === "string" && output.data.trim()) {
    try {
      raw = JSON.parse(output.data);
    } catch {
      return { kind: "text", text, data: null, problem: `${kind} data isn't JSON` };
    }
  } else if (output.data && typeof output.data === "object") {
    // Some models send the JSON itself rather than a string of it.
    raw = output.data;
  }
  if (typed && kind === "question") raw = { ...(raw && typeof raw === "object" ? raw : {}), questions: typed };
  if (raw === undefined && kind !== "question") return { kind: "text", text, data: null, problem: `${kind} came without its data` };
  const parsed = DATA[kind].safeParse(raw);
  if (!parsed.success) return { kind: "text", text, data: null, problem: `${kind} data: ${parsed.error.issues.map((i) => `${i.path.join(".") || "data"} ${i.message}`).join("; ")}` };
  const data = kind === "question" ? questionData(suggestions, parsed.data as QuestionData | undefined) : (parsed.data as Record<string, unknown>);
  return { kind, text, data, problem: null };
}

/** What each kind's data holds, for asking a reply again. */
const DATA_SHAPES = [
  'question: no data needed; its questions go in submit_output\'s own "questions" field, each with "header", "question", "options" [{"label", "description"}] and "recommended"',
  'brief_update: {"loop": "<Loop name>", "requestText": "...", "inputs": {}, "decisions": ["..."], "sharpness": "sharp" | "needs answers"}',
  'loop_draft: {"yaml": "oneLoop: 1 ..."}',
  'workspace_draft: {"definition": {...}}',
  'map_proposal: {"title": "...", "destination": "...", "tickets": [{"question": "...", "type": "grilling"}], "fog": ["..."]}',
  'map_change: {"answer": "...", "gist": "...", "changes": [...]}',
];

/** Asks Grilling, once, to send a rejected reply again; the Member never sees this prompt. */
export function retryPrompt(problem: string): string {
  return [
    `one-loop couldn't use your last reply: ${problem}.`,
    "Call submit_output again with the reply you meant, fixed. Its \"data\" is a string of JSON in the shape of its kind:",
    ...DATA_SHAPES.map((s) => `- ${s}`),
    'To ask the Member something, use kind "question" with the "questions" field. Don\'t explain the fix; just call submit_output.',
  ].join("\n");
}
