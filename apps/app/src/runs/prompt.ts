import type { Step } from "@one-loop/domain";

export interface PromptContext {
  requestText: string;
  decisions: string[];
  inputs: Record<string, unknown>;
  outputs: Record<string, Record<string, unknown>>;
  /** A failed Proof's output, given to the next Pass. */
  feedback?: string | null;
  setupSummary?: string | null;
  /** issue_url inputs as fetched at the Run's start. */
  issues?: Record<string, { url: string; title: string; body: string; comments: Array<{ author: string; body: string }> }>;
}

const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));

/** Fills {{inputs.x}} and {{outputs.step.field}} references in a step's prompt. */
export function renderTemplate(template: string, ctx: Pick<PromptContext, "inputs" | "outputs">): string {
  return template.replace(/\{\{\s*((?:inputs|outputs)(?:\.[A-Za-z0-9_-]+)+)\s*\}\}/g, (_m, path: string) => {
    let v: unknown = { inputs: ctx.inputs, outputs: ctx.outputs };
    for (const k of path.split(".")) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
    return v === undefined || v === null ? "" : show(v);
  });
}

/** The full turn text: the Brief, then the step's own prompt, then any feedback. */
export function buildPrompt(step: Step, ctx: PromptContext): string {
  const parts = [`# Request\n${ctx.requestText}`];
  if (ctx.decisions.length) parts.push(`# Decisions and assumptions\n${ctx.decisions.map((d) => `- ${d}`).join("\n")}`);
  const inputs = Object.entries(ctx.inputs).filter(([k]) => k !== "request");
  if (inputs.length) parts.push(`# Inputs\n${inputs.map(([k, v]) => `- ${k}: ${show(v)}`).join("\n")}`);
  for (const [name, issue] of Object.entries(ctx.issues ?? {})) {
    const comments = issue.comments.map((c) => `- ${c.author}: ${c.body}`).join("\n");
    parts.push(`# Issue (${name}): ${issue.title}\n${issue.url}\n\n${issue.body}${comments ? `\n\n## Comments\n${comments}` : ""}`);
  }
  if (ctx.setupSummary) parts.push(`# Setup repair\n${ctx.setupSummary}`);
  parts.push(`# This step: ${step.title ?? step.id}\n${renderTemplate(step.prompt, ctx)}`);
  if (Object.keys(step.output).length) parts.push("When you're done, call submit_output with this step's output.");
  if (ctx.feedback) parts.push(`# Feedback from the last try\n${ctx.feedback}`);
  return parts.join("\n\n");
}
