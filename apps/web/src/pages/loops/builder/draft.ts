/** A Loop draft as the builder edits it: the YAML's shape, loosely typed; the server validates. */
export interface StepDraft {
  id: string;
  title?: string;
  prompt: string;
  harness?: string | null;
  model?: string | null;
  output?: Record<string, string>;
  proof?: Array<Record<string, unknown>>;
  gated?: Array<Record<string, unknown>>;
  skipIf?: string | null;
  tools?: { allow?: string[]; deny?: string[] };
  webAccess?: boolean | string;
  askMember?: boolean;
}

export interface RepeatDraft {
  repeat: { until: string; maxPasses?: number; harness?: string | null; model?: string | null; steps: StepDraft[] };
}

export type Entry = StepDraft | RepeatDraft;

export interface LoopDraft {
  name: string;
  description?: string;
  grilling?: "required" | "optional" | "off";
  harness?: string | null;
  model?: string | null;
  askMember?: boolean;
  requiresCheckCommand?: boolean;
  inboxExpiryDays?: number | null;
  inputs?: Array<{ name: string; type: string; required?: boolean; default?: string; choices?: string[]; description?: string }>;
  stopRules?: { maxPasses?: number; maxCostUsd?: number; maxFailedProofs?: number; maxRunningTime?: string | null };
  steps: Entry[];
}

/** Where a step sits: [entry] for a top-level step, [entry, i] inside a repeating run. */
export type StepPath = [number] | [number, number];

export const isRepeat = (e: Entry): e is RepeatDraft => "repeat" in e;

export function blankLoop(): LoopDraft {
  return { name: "New Loop", grilling: "optional", inputs: [{ name: "request", type: "string", required: true }], steps: [blankStep(1)] };
}

export function blankStep(n: number): StepDraft {
  return { id: `step-${n}`, title: `Step ${n}`, prompt: "Describe what this step does.", proof: [{ schema: true }], output: { summary: "string" } };
}

/** Every station on the track, numbered in order, with the repeating run it sits in. */
export function stations(d: LoopDraft): Array<{ path: StepPath; step: StepDraft; number: number; repeat: RepeatDraft["repeat"] | null }> {
  const out: Array<{ path: StepPath; step: StepDraft; number: number; repeat: RepeatDraft["repeat"] | null }> = [];
  d.steps.forEach((e, i) => {
    if (isRepeat(e)) e.repeat.steps.forEach((s, j) => out.push({ path: [i, j], step: s, number: out.length + 1, repeat: e.repeat }));
    else out.push({ path: [i], step: e, number: out.length + 1, repeat: null });
  });
  return out;
}

const nextId = (d: LoopDraft) => {
  const ids = new Set(stations(d).map((s) => s.step.id));
  let n = ids.size + 1;
  while (ids.has(`step-${n}`)) n++;
  return n;
};

/** + between stations: a new top-level step before entry `at`. */
export function insertStep(d: LoopDraft, at: number): LoopDraft {
  const steps = [...d.steps];
  steps.splice(at, 0, blankStep(nextId(d)));
  return { ...d, steps };
}

export function getStep(d: LoopDraft, path: StepPath): StepDraft {
  const e = d.steps[path[0]]!;
  return path.length === 2 && isRepeat(e) ? e.repeat.steps[path[1]]! : (e as StepDraft);
}

export function updateStep(d: LoopDraft, path: StepPath, step: StepDraft): LoopDraft {
  return {
    ...d,
    steps: d.steps.map((e, i) => {
      if (i !== path[0]) return e;
      if (path.length === 2 && isRepeat(e)) return { repeat: { ...e.repeat, steps: e.repeat.steps.map((s, j) => (j === path[1] ? step : s)) } };
      return step;
    }),
  };
}

export function removeStep(d: LoopDraft, path: StepPath): LoopDraft {
  if (path.length === 1) return { ...d, steps: d.steps.filter((_, i) => i !== path[0]) };
  const steps = d.steps.flatMap((e, i) => {
    if (i !== path[0] || !isRepeat(e)) return [e];
    const left = e.repeat.steps.filter((_, j) => j !== path[1]);
    return left.length ? [{ repeat: { ...e.repeat, steps: left } }] : [];
  });
  return { ...d, steps };
}

export function updateRepeat(d: LoopDraft, at: number, patch: Partial<RepeatDraft["repeat"]>): LoopDraft {
  return { ...d, steps: d.steps.map((e, i) => (i === at && isRepeat(e) ? { repeat: { ...e.repeat, ...patch } } : e)) };
}

/** "name: type" lines to an output record, and back. */
export function parseFields(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split("\n")
      .map((l) => l.split(":").map((x) => x.trim()))
      .filter((p) => p[0])
      .map((p) => [p[0]!, p.slice(1).join(":") || "string"]),
  );
}

export const formatFields = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n");

/** One line per glob, for a tools rule. */
export const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

/** Steps a new draft adds or changes, by id: what Grilling's answer wrote, for highlighting. */
export function changedStations(before: LoopDraft | null, after: LoopDraft): Set<string> {
  const old = new Map((before ? stations(before) : []).map((s) => [s.step.id, JSON.stringify(s.step)]));
  return new Set(stations(after).filter((s) => old.get(s.step.id) !== JSON.stringify(s.step)).map((s) => s.step.id));
}
