import { z } from "zod";

/** One prompt turn the app asks a runner to play. The result comes back as a turn_ended event. */
export const turnSpecSchema = z.object({
  turnId: z.string().min(1).max(100),
  /** Steps of a repeating run share one session key, and so one Harness session (ADR 0005). */
  sessionKey: z.string().min(1).max(200),
  resumeSessionId: z.string().max(300).nullable().default(null),
  harness: z.string().min(1).max(40),
  model: z.string().max(200).nullable().default(null),
  cwd: z.string().min(1).max(1000),
  text: z.string().min(1).max(500_000),
  outputFields: z.record(z.string()).default({}),
  gated: z.array(z.record(z.unknown())).default([]),
  askMember: z.boolean().default(false),
  tools: z.object({ allow: z.array(z.string()).default([]), deny: z.array(z.string()).default([]), readOnly: z.boolean().default(false) }).default({}),
  webAccess: z.boolean().default(false),
  maxBudgetUsd: z.number().positive().optional(),
});
export type TurnSpec = z.input<typeof turnSpecSchema>;
export type TurnSpecParsed = z.output<typeof turnSpecSchema>;

export interface TurnEnded {
  turnId: string;
  sessionKey: string;
  sessionId: string | null;
  stopReason: string;
  error: string | null;
  output: Record<string, unknown> | null;
  outputError: string | null;
  nudged: boolean;
  proposals: Array<{ action: string; args: Record<string, unknown> }>;
  question: { question: string; suggestions: string[] } | null;
  /** The Harness's cumulative session cost at the end of the turn, when it reported one. */
  costUsd: number | null;
}
