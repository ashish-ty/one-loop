import { z } from "zod";

/** Env-style names; ONE_LOOP_ is one-loop's own. */
export const SECRET_NAME = /^(?!ONE_LOOP_)[A-Z_][A-Z0-9_]{0,63}$/;

const serviceSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/, "lowercase letters, digits and dashes"),
  image: z.string().min(1).max(300).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]*$/),
  env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string().max(10_000)).default({}),
  setupSecrets: z.array(z.string().regex(SECRET_NAME)).default([]),
  healthCheck: z.object({ cmd: z.string().min(1).max(1000), intervalSec: z.number().int().min(1).max(60).default(2), retries: z.number().int().min(1).max(300).default(30) }).nullable().default(null),
  /** Where the Service keeps its data, on a Run volume. Defaults for well-known images. */
  dataPath: z.string().regex(/^\/[^\0]*$/).nullable().default(null),
  /** Non-root uid[:gid]; by default the owner of dataPath in the image. */
  user: z.string().regex(/^[1-9][0-9]{0,9}(:[0-9]{1,10})?$/, "a non-root uid[:gid]").nullable().default(null),
});

const DATA_PATHS: Array<[RegExp, string]> = [
  [/(^|\/)postgres(:|$)/, "/var/lib/postgresql/data"],
  [/(^|\/)(mysql|mariadb)(:|$)/, "/var/lib/mysql"],
  [/(^|\/)redis(:|$)/, "/data"],
  [/(^|\/)mongo(:|$)/, "/data/db"],
];

/** A Service's data path: its own, or the usual one for a well-known image. */
export function serviceDataPath(s: { image: string; dataPath?: string | null }): string | null {
  return s.dataPath ?? DATA_PATHS.find(([re]) => re.test(s.image))?.[1] ?? null;
}

export const workspaceInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  repositories: z.array(z.object({ repositoryId: z.string().uuid(), dir: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/, "a plain directory name") })).max(20),
  setupSteps: z.array(z.string().max(20_000)).max(50).default([]),
  startSteps: z.array(z.string().max(20_000)).max(50).default([]),
  services: z.array(serviceSchema).max(10).default([]),
  ports: z.array(z.object({ name: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/, "lowercase letters, digits and dashes"), port: z.number().int().min(1).max(65535) })).max(10).default([]),
  cpus: z.number().positive().max(256),
  memoryMb: z.number().int().min(256).max(1024 * 1024),
  diskGb: z.number().int().min(1).max(10_000),
  checkCommand: z.string().max(5000).nullable().default(null),
});
export type WorkspaceInput = z.input<typeof workspaceInputSchema>;
export type WorkspaceDef = z.output<typeof workspaceInputSchema>;

export interface Capacity {
  cpus: number;
  memoryMb: number;
}

function duplicates(values: string[]): string[] {
  const seen = new Set<string>();
  return [...new Set(values.filter((v) => (seen.has(v) ? true : (seen.add(v), false))))];
}

/** Save rules for a Workspace. Returns a sentence per problem; empty means it can be saved. */
const DOCKER = /(^|[\s;&|(])(docker(-compose)?|podman)\s+[a-z]/;

export function validateWorkspace(w: WorkspaceInput, capacity: Capacity): string[] {
  const problems: string[] = [];
  if (w.repositories.length === 0) problems.push("A Workspace needs at least one Repository.");
  for (const d of duplicates(w.repositories.map((r) => r.dir))) problems.push(`Two Repositories use the directory "${d}".`);
  (w.setupSteps ?? []).forEach((s, i) => s.trim() === "" && problems.push(`Setup step ${i + 1} is empty.`));
  (w.startSteps ?? []).forEach((s, i) => s.trim() === "" && problems.push(`Start step ${i + 1} is empty.`));
  for (const d of duplicates((w.ports ?? []).map((p) => p.name))) problems.push(`The port name "${d}" is used twice.`);
  for (const d of duplicates((w.services ?? []).map((s) => s.name))) problems.push(`The Service name "${d}" is used twice.`);
  if (w.checkCommand !== null && w.checkCommand !== undefined && w.checkCommand.trim() === "") problems.push("The Check command is empty; remove it or write one.");
  // Run containers have no Docker; databases and the like are Services (ADR 0008).
  const commands = [...(w.setupSteps ?? []), ...(w.startSteps ?? []), w.checkCommand ?? ""];
  if (commands.some((c) => DOCKER.test(c))) problems.push("Docker doesn't run inside a Run: start databases and the like as Services instead.");
  if (w.cpus > capacity.cpus) problems.push(`${w.cpus} CPUs is more than the ${capacity.cpus} allocatable for Runs.`);
  if (w.memoryMb > capacity.memoryMb) problems.push(`${w.memoryMb} MB of memory is more than the ${capacity.memoryMb} MB allocatable for Runs.`);
  return problems;
}
