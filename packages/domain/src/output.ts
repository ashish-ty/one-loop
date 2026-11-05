import { z } from "zod";

type FieldType = string;

function parse(t: FieldType): { base: string; optional: boolean; values?: string[] } {
  const optional = t.endsWith("?");
  const base = optional ? t.slice(0, -1) : t;
  if (base.startsWith("enum:")) return { base: "enum", optional, values: base.slice(5).split("|") };
  return { base, optional };
}

/** A claim and where it comes from: a URL or file:line. */
const FINDINGS_JSON = {
  type: "array",
  minItems: 1,
  items: { type: "object", properties: { claim: { type: "string" }, source: { type: "string", description: "A URL or file:line" } }, required: ["claim", "source"], additionalProperties: false },
};
/**
 * Grilling's questions for the Member: up to four, each with a short header, the question,
 * two to six options and the one Grilling would pick. Spelled out in full in the tool's schema,
 * as an ask-the-user tool's is, so a model fills it in rather than writing the questions as prose.
 * Grilling's own field type: a Loop's output can't use it.
 */
export const MAX_QUESTIONS = 4;
const QUESTIONS_JSON = {
  type: "array",
  maxItems: MAX_QUESTIONS,
  description: "Everything you can ask the Member now, at most four. They're shown together in one card and answered in one message.",
  items: {
    type: "object",
    properties: {
      header: { type: "string", description: "One or two words naming the decision, e.g. Scope or Cut-over" },
      question: { type: "string", description: "The full question, ending in ?" },
      options: {
        type: "array",
        minItems: 2,
        maxItems: 6,
        description: "Two to four likely answers; the Member can always write their own",
        items: {
          type: "object",
          properties: { label: { type: "string", description: "A short answer" }, description: { type: "string", description: "What choosing it implies or costs" } },
          required: ["label", "description"],
          additionalProperties: false,
        },
      },
      recommended: { type: "integer", minimum: 0, description: "0-based index of the option you'd pick" },
    },
    required: ["header", "question", "options"],
    additionalProperties: false,
  },
};
const questions = z
  .array(
    z.object({
      header: z.string().max(40).default(""),
      question: z.string().min(1, "every question needs its question"),
      options: z.array(z.object({ label: z.string().min(1), description: z.string().optional() })).min(2, "every question needs two to six options").max(6, "every question needs two to six options"),
      recommended: z.number().int().min(0).optional(),
    }),
  )
  .max(MAX_QUESTIONS, `at most ${MAX_QUESTIONS} questions at a time`);

const findings = z.array(z.object({ claim: z.string().min(1), source: z.string().trim().min(1, "every finding needs a source") }).strict()).min(1, "at least one finding");

/** The JSON Schema of a step's submit_output tool, from its output fields. */
export function outputJsonSchema(fields: Record<string, FieldType>): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [name, t] of Object.entries(fields)) {
    const f = parse(t);
    properties[name] =
      f.base === "enum"
        ? { type: "string", enum: f.values }
        : f.base === "finding[]"
          ? FINDINGS_JSON
          : f.base === "question[]"
          ? QUESTIONS_JSON
          : f.base.endsWith("[]")
          ? { type: "array", items: { type: f.base.slice(0, -2) } }
          : { type: f.base };
    if (!f.optional) required.push(name);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

function zodFor(t: FieldType): z.ZodTypeAny {
  const f = parse(t);
  const base =
    f.base === "enum"
      ? z.enum(f.values as [string, ...string[]])
      : f.base === "string"
        ? z.string()
        : f.base === "number"
          ? z.number()
          : f.base === "boolean"
            ? z.boolean()
            : f.base === "string[]"
              ? z.array(z.string())
              : f.base === "finding[]"
                ? findings
                : f.base === "question[]"
                  ? questions
                  : z.array(z.number());
  return f.optional ? base.optional() : base;
}

export type OutputCheck = { ok: true; value: Record<string, unknown> } | { ok: false; error: string };

/** Checks a submit_output call against the step's output fields. */
export function validateOutput(fields: Record<string, FieldType>, value: unknown): OutputCheck {
  const schema = z.object(Object.fromEntries(Object.entries(fields).map(([k, t]) => [k, zodFor(t)]))).strict();
  const res = schema.safeParse(value);
  if (res.success) return { ok: true, value: res.data };
  return { ok: false, error: res.error.issues.map((i) => `${i.path.join(".") || "output"}: ${i.message}`).join("; ") };
}

/** A value that passes the schema; the fake agent uses it when its script says nothing. */
export function sampleOutput(fields: Record<string, FieldType>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).map(([k, t]) => {
      const f = parse(t);
      const v = f.base === "enum" ? f.values![0] : f.base === "number" ? 0 : f.base === "boolean" ? true : f.base === "finding[]" ? [{ claim: `fake ${k}`, source: "README.md:1" }] : f.base.endsWith("[]") ? [] : `fake ${k}`;
      return [k, v];
    }),
  );
}
