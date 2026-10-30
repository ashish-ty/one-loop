import { z } from "zod";

export const REPLY_KINDS = ["question", "brief_update", "loop_draft", "workspace_draft", "map_proposal", "map_change"] as const;
export type ReplyKind = (typeof REPLY_KINDS)[number];

/** Grilling's submit_output: one structured reply per turn. `data` is JSON, its shape set by the kind. */
export const REPLY_FIELDS: Record<string, string> = {
  kind: `enum:${REPLY_KINDS.join("|")}`,
  text: "string",
  suggestions: "string[]?",
  data: "string?",
};

const DATA: Record<ReplyKind, z.ZodTypeAny> = {
  /** noFit: no Loop fits; the wizard offers Draft a Loop or Do a task. */
  question: z.object({ noFit: z.boolean().optional() }).passthrough().optional(),
  brief_update: z.object({
    loop: z.string().max(120).optional(),
    requestText: z.string().min(1).max(50_000),
    inputs: z.record(z.unknown()).default({}),
    decisions: z.array(z.string().max(2000)).max(100).default([]),
    sharpness: z.enum(["sharp", "needs answers"]).default("sharp"),
    /** Which of the Conversation's pending Briefs, from 0; past the end starts another. */
    index: z.number().int().min(0).max(20).optional(),
    /** Drafting a Map's Briefs: the Ticket numbers its decisions came from. */
    tickets: z.array(z.number().int().min(1)).max(100).optional(),
  }),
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

/** Turns a Grilling turn's output into a stored reply; bad data keeps the text and says what was wrong. */
export function parseReply(output: Record<string, unknown> | null, fallbackText: string): Reply {
  if (!output || typeof output.kind !== "string" || !(REPLY_KINDS as readonly string[]).includes(output.kind)) {
    return { kind: "text", text: fallbackText.trim() || "(Grilling didn't reply.)", data: null, problem: output ? "unknown reply kind" : null };
  }
  const kind = output.kind as ReplyKind;
  const text = typeof output.text === "string" ? output.text : fallbackText;
  const suggestions = Array.isArray(output.suggestions) ? output.suggestions.filter((s): s is string => typeof s === "string").slice(0, 8) : [];
  let raw: unknown = undefined;
  if (typeof output.data === "string" && output.data.trim()) {
    try {
      raw = JSON.parse(output.data);
    } catch {
      return { kind: "text", text, data: null, problem: `${kind} data isn't JSON` };
    }
  }
  const parsed = DATA[kind].safeParse(raw);
  if (!parsed.success) return { kind: "text", text, data: null, problem: `${kind} data: ${parsed.error.issues.map((i) => `${i.path.join(".") || "data"} ${i.message}`).join("; ")}` };
  const data = kind === "question" ? { suggestions, ...((parsed.data as { noFit?: boolean } | undefined)?.noFit ? { noFit: true } : {}) } : (parsed.data as Record<string, unknown>);
  return { kind, text, data, problem: null };
}
