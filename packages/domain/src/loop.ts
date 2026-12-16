import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";
import { conditionRefs, parseCondition } from "./conditions.js";

const slug = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "lowercase letters, digits and dashes");
const inputName = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/, "a name like base_branch");
const duration = z.string().regex(/^[0-9]{1,4}[mhd]$/, "like 90m, 4h or 2d");

export const INPUT_TYPES = ["string", "repo", "branch", "issue_url", "choice"] as const;
/**
 * Output field types: string, number, boolean, string[], number[], enum:a|b, and finding[]
 * (claims each with a source, at least one), each optionally ending in "?".
 */
export const outputFieldType = z.string().regex(/^(string|number|boolean|string\[\]|number\[\]|finding\[\]|enum:[a-z0-9_-]+(\|[a-z0-9_-]+)*)\??$/, "string, number, boolean, string[], number[], finding[] or enum:a|b, optionally ending in ?");

export const inputSchema = z
  .object({
    name: inputName,
    type: z.enum(INPUT_TYPES),
    required: z.boolean().default(false),
    default: z.string().max(500).optional(),
    choices: z.array(z.string().min(1).max(100)).max(50).optional(),
    description: z.string().max(500).optional(),
  })
  .strict();

export const proofSchema = z.union([
  /** whenChanged: only when the step changed files; with @check, also skipped when the Workspace has none. */
  z.object({ command: z.string().max(5000), whenChanged: z.boolean().optional() }).strict(),
  z.object({ schema: z.literal(true) }).strict(),
  z.object({ approval: z.literal(true) }).strict(),
  z.object({ judge: z.object({ criteria: z.string().min(1).max(5000), model: z.string().max(200).nullable().default(null) }).strict() }).strict(),
]);
export type Proof = z.infer<typeof proofSchema>;

export const GATED_ACTIONS = ["push", "open_change_request", "deploy", "post_reply", "hand_off"] as const;
export type GatedActionKind = (typeof GATED_ACTIONS)[number];

export const gatedSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("push"), ask: z.boolean().default(true) }).strict(),
  z.object({ action: z.literal("open_change_request"), ask: z.boolean().default(true) }).strict(),
  z.object({ action: z.literal("post_reply"), ask: z.boolean().default(true) }).strict(),
  z.object({ action: z.literal("deploy"), environment: z.string().max(80), ask: z.boolean().default(true) }).strict(),
  z
    .object({
      action: z.literal("hand_off"),
      loop: z.string().min(1).max(120),
      /** Target input name → `inputs.x` or `outputs.step.field` of this Run. */
      mapping: z.record(z.string(), z.string().max(300)).default({}),
      continueOnBranch: z.boolean().default(true),
      ask: z.boolean().default(true),
    })
    .strict(),
]);
export type GatedAction = z.infer<typeof gatedSchema>;

export const toolsSchema = z.object({ allow: z.array(z.string().min(1).max(300)).max(100).default([]), deny: z.array(z.string().min(1).max(300)).max(100).default([]) }).strict();

export const stepSchema = z
  .object({
    id: slug,
    title: z.string().max(120).optional(),
    prompt: z.string().min(1).max(50_000),
    harness: z.string().max(40).nullable().optional(),
    model: z.string().max(200).nullable().optional(),
    tools: toolsSchema.default({}),
    /** On, off, or following a yes/no input ("inputs.web_access"); the Instance switch still applies. */
    webAccess: z.union([z.boolean(), z.string().regex(/^inputs\.[a-z][a-zA-Z0-9_]{0,39}$/, "true, false or inputs.<name>")]).default(false),
    askMember: z.boolean().optional(),
    output: z.record(z.string().regex(/^[a-z][a-zA-Z0-9_]{0,39}$/), outputFieldType).default({}),
    proof: z.array(proofSchema).max(6).default([]),
    gated: z.array(gatedSchema).max(6).default([]),
    skipIf: z.string().max(1000).nullable().default(null),
  })
  .strict();
export type Step = z.infer<typeof stepSchema>;

export const repeatSchema = z
  .object({
    repeat: z
      .object({
        until: slug,
        maxPasses: z.number().int().min(1).max(100).default(10),
        harness: z.string().max(40).nullable().optional(),
        model: z.string().max(200).nullable().optional(),
        steps: z.array(stepSchema).min(1).max(20),
      })
      .strict(),
  })
  .strict();
export type RepeatBlock = z.infer<typeof repeatSchema>;

export const stopRulesSchema = z
  .object({
    maxPasses: z.number().int().min(1).max(1000).default(10),
    maxCostUsd: z.number().positive().max(100_000).default(25),
    maxFailedProofs: z.number().int().min(1).max(100).default(2),
    /** Null follows the Admin's default. Paused time doesn't count. */
    maxRunningTime: duration.nullable().default(null),
  })
  .strict();

export const loopDefinitionSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000).default(""),
    grilling: z.enum(["required", "optional", "off"]).default("optional"),
    harness: z.string().max(40).nullable().default(null),
    model: z.string().max(200).nullable().default(null),
    askMember: z.boolean().default(true),
    /** Refuse to Raise on a Workspace with no Check command, before any spend. */
    requiresCheckCommand: z.boolean().default(false),
    inboxExpiryDays: z.number().int().min(1).max(90).nullable().default(null),
    inputs: z.array(inputSchema).max(30).default([]),
    stopRules: stopRulesSchema.default({}),
    steps: z.array(z.union([stepSchema, repeatSchema])).max(30),
  })
  .strict();
export type LoopDefinition = z.output<typeof loopDefinitionSchema>;
export type LoopDefinitionInput = z.input<typeof loopDefinitionSchema>;

export const HARNESS_CAPABILITIES: Record<string, string[]> = {
  "claude-code": ["resume", "web_tools", "schema_output", "cancel", "usage"],
  opencode: ["resume", "web_tools", "schema_output", "cancel", "usage"],
  // Pi has no web tools of its own.
  pi: ["resume", "schema_output", "cancel", "usage"],
  fake: ["resume", "web_tools", "schema_output", "cancel", "usage"],
};

const CAPABILITY_LABEL: Record<string, string> = { resume: "session resume", web_tools: "web tools" };

export interface LoopResolver {
  /** A Catalog or Starter Loop's inputs by name, for checking hand-offs; null if no such Loop. */
  loopInputs(name: string): Array<z.output<typeof inputSchema>> | null;
  /** What a Harness can do; things it can't must be emulated or refused. */
  capabilities(harness: string): Set<string>;
}

export const defaultResolver: LoopResolver = {
  loopInputs: () => null,
  capabilities: (h) => new Set(HARNESS_CAPABILITIES[h] ?? []),
};

export const isRepeat = (s: Step | RepeatBlock): s is RepeatBlock => "repeat" in s;

export interface FlatStep {
  step: Step;
  /** Index of the repeating run it belongs to, if any. */
  repeat: RepeatBlock["repeat"] | null;
  lastInRepeat: boolean;
}

/** Every step in order, with the repeating run each sits in. */
export function flattenSteps(def: Pick<LoopDefinition, "steps">): FlatStep[] {
  return def.steps.flatMap((s): FlatStep[] =>
    isRepeat(s) ? s.repeat.steps.map((step, i, all) => ({ step, repeat: s.repeat, lastInRepeat: i === all.length - 1 })) : [{ step: s, repeat: null, lastInRepeat: false }],
  );
}

const TEMPLATE_REF = /\{\{\s*((?:inputs|outputs)(?:\.[A-Za-z0-9_-]+)+)\s*\}\}/g;

/** References a prompt reads, like {{outputs.plan.steps}} or {{inputs.repo}}. */
export function promptRefs(prompt: string): string[] {
  return [...prompt.matchAll(TEMPLATE_REF)].map((m) => m[1]!);
}

/** The save rules: errors refuse the save, warnings are shown before it. */
export function validateLoop(def: LoopDefinition, resolver: LoopResolver = defaultResolver): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const flat = flattenSteps(def);
  if (flat.length === 0) errors.push("A Loop needs at least one step.");

  const inputNames = new Set(def.inputs.map((i) => i.name));
  const seen = new Set<string>();
  const outputsSoFar = new Map<string, Set<string>>();
  const checkRef = (ref: string, where: string) => {
    const [root, a, b] = ref.split(".");
    if (root === "inputs" && !inputNames.has(a ?? "") && a !== "request") errors.push(`${where} reads ${ref}, but the Loop has no input "${a}".`);
    if (root === "outputs" && !(outputsSoFar.get(a ?? "")?.has(b ?? ""))) errors.push(`${where} reads ${ref}, which no earlier step outputs.`);
  };

  for (const s of def.steps) {
    if (isRepeat(s) && !s.repeat.steps.some((x) => x.id === s.repeat.until)) errors.push(`A repeating run repeats until "${s.repeat.until}", which isn't one of its steps.`);
    // A deploy's span is its step, or the repeating run around it: one Environment per span.
    const steps = isRepeat(s) ? s.repeat.steps : [s];
    const envs = new Set(steps.flatMap((x) => x.gated.flatMap((g) => (g.action === "deploy" ? [g.environment] : []))));
    if (envs.size > 1) errors.push(`${isRepeat(s) ? `The repeating run until "${s.repeat.until}"` : `Step "${(s as Step).id}"`} deploys to ${[...envs].join(" and ")}; a span names one Environment.`);
  }

  const resumeChecked = new Set<RepeatBlock["repeat"]>();
  for (const { step, repeat, lastInRepeat } of flat) {
    const name = `Step "${step.id}"`;
    if (seen.has(step.id)) errors.push(`The step id "${step.id}" is used twice.`);
    seen.add(step.id);

    if (step.proof.length === 0 && !(repeat && !lastInRepeat)) errors.push(`${name} has no Proof.`);
    step.proof.forEach((p, i) => {
      if ("command" in p && p.command.trim() === "") errors.push(`${name} has an empty command Proof.`);
      if ("schema" in p && Object.keys(step.output).length === 0) errors.push(`${name} has a schema Proof but no output fields.`);
      if ("judge" in p && !step.proof.slice(0, i).some((q) => "command" in q || "schema" in q)) errors.push(`${name}'s Judge needs a command or schema Proof before it: a Judge never stands alone.`);
    });

    if (repeat && (step.harness !== undefined || step.model !== undefined)) errors.push(`${name} inside a repeating run can't override the Harness or model; set it on the repeating run.`);

    const harness = (repeat?.harness ?? step.harness ?? def.harness) || null;
    if (harness) {
      const caps = resolver.capabilities(harness);
      if (repeat && !caps.has("resume") && !resumeChecked.has(repeat)) errors.push(`The repeating run until "${repeat.until}" needs ${CAPABILITY_LABEL.resume}, which ${harness} can't provide.`);
      if (repeat) resumeChecked.add(repeat);
      if (step.webAccess && !caps.has("web_tools")) errors.push(`${name} needs ${CAPABILITY_LABEL.web_tools}, which ${harness} can't provide.`);
    }

    if (typeof step.webAccess === "string" && !def.inputs.some((i) => `inputs.${i.name}` === step.webAccess)) errors.push(`${name}'s web access follows ${step.webAccess}, which isn't one of the Loop's inputs.`);

    if (step.skipIf) {
      try {
        for (const ref of conditionRefs(parseCondition(step.skipIf))) checkRef(ref, `${name}'s skip condition`);
      } catch (error) {
        errors.push(`${name}'s skip condition doesn't parse: ${(error as Error).message}.`);
      }
    }
    for (const ref of promptRefs(step.prompt)) checkRef(ref, `${name}'s prompt`);
    // Gated actions run after the step's Proof, so they may read its own outputs.
    outputsSoFar.set(step.id, new Set(Object.keys(step.output)));

    for (const g of step.gated) {
      if (!g.ask) warnings.push(`${name} will ${g.action.replace(/_/g, " ")} without asking the Owner first.`);
      if (g.action === "deploy" && g.environment.trim() === "") errors.push(`${name}'s deploy names no Environment.`);
      if (g.action === "hand_off") {
        const target = resolver.loopInputs(g.loop);
        if (!target) {
          errors.push(`${name} hands off to an unknown Loop "${g.loop}".`);
          continue;
        }
        for (const req of target.filter((i) => i.required && i.default === undefined)) {
          if (!(req.name in g.mapping)) errors.push(`${name}'s hand-off to ${g.loop} doesn't fill its required input "${req.name}".`);
        }
        for (const [targetInput, source] of Object.entries(g.mapping)) {
          if (!target.some((i) => i.name === targetInput)) errors.push(`${name}'s hand-off maps to ${g.loop}, which has no input "${targetInput}".`);
          checkRef(source, `${name}'s hand-off`);
        }
      }
    }
  }
  return { errors: [...new Set(errors)], warnings };
}

export function exportLoopYaml(def: LoopDefinition): string {
  return stringifyYaml({ oneLoop: 1, ...def }, { lineWidth: 0 });
}

export type ImportResult = { ok: true; definition: LoopDefinition; warnings: string[] } | { ok: false; errors: string[] };

/** Reads a Loop's YAML against the schema alone, without cross-Loop checks; throws if it doesn't parse. */
export function readLoopYaml(text: string): LoopDefinition {
  const { oneLoop: _version, ...rest } = parseYaml(text) as Record<string, unknown>;
  return loopDefinitionSchema.parse(rest);
}

export function importLoopYaml(text: string, resolver: LoopResolver = defaultResolver): ImportResult {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    return { ok: false, errors: [`The file isn't valid YAML: ${(error as Error).message}`] };
  }
  if (!raw || typeof raw !== "object" || (raw as Record<string, unknown>).oneLoop !== 1) return { ok: false, errors: ["The file must start with oneLoop: 1."] };
  const { oneLoop: _version, ...rest } = raw as Record<string, unknown>;
  const parsed = loopDefinitionSchema.safeParse(rest);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  const { errors, warnings } = validateLoop(parsed.data, resolver);
  if (errors.length) return { ok: false, errors };
  return { ok: true, definition: parsed.data, warnings };
}
