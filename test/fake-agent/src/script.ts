export type Action =
  | { say: string }
  | { think: string }
  /** A tool call that asks the client for permission first; `command` makes it a shell call. */
  | { tool: { title: string; kind?: string; command?: string; input?: unknown } }
  /** Cumulative session cost, as a real Harness reports it. */
  | { usage: { costUsd: number; used?: number } }
  /** A call to one of one-loop's MCP tools. */
  | { call: { tool: string; args: unknown } }
  /** submit_output with these values, or a sample that fits the schema. */
  | { submit: Record<string, unknown> | "sample" }
  | { run: string }
  | { writeFile: { path: string; content: string } }
  | { sleep: number }
  | { fail: string }
  | { hang: true }
  | { exit: number }
  /** The actions to play for the next prompt that carries no script of its own (e.g. a nudge). */
  | { setNext: Action[] };

export interface Turn {
  /** Regex on the prompt text; the first unused turn that matches is played. */
  when?: string;
  actions: Action[];
}

const BLOCK = /```fake-agent\s*\n([\s\S]*?)```/;

/** A prompt may carry its own script in a ```fake-agent block. */
export function scriptFromPrompt(text: string): Action[] | null {
  const m = BLOCK.exec(text);
  if (!m?.[1]) return null;
  return JSON.parse(m[1]) as Action[];
}

export function pickTurn(turns: Turn[], used: Set<number>, prompt: string): { index: number; turn: Turn } | null {
  for (let i = 0; i < turns.length; i++) {
    if (used.has(i)) continue;
    const t = turns[i]!;
    if (!t.when || new RegExp(t.when).test(prompt)) return { index: i, turn: t };
  }
  return null;
}

/** A value that fits a JSON Schema, for the default submit_output. */
export function sampleFor(schema: { type?: string; enum?: unknown[]; items?: unknown; minItems?: number; properties?: Record<string, unknown>; required?: string[] }): unknown {
  if (schema.enum?.length) return schema.enum[0];
  switch (schema.type) {
    case "string":
      return "fake";
    case "number":
      return 0;
    case "boolean":
      return true;
    case "array":
      // As few items as the schema allows.
      return Array.from({ length: schema.minItems ?? 0 }, () => sampleFor((schema.items ?? {}) as never));
    case "object": {
      const out: Record<string, unknown> = {};
      for (const k of schema.required ?? Object.keys(schema.properties ?? {})) out[k] = sampleFor((schema.properties?.[k] ?? {}) as never);
      return out;
    }
    default:
      return null;
  }
}
