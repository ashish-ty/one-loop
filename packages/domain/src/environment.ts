import { z } from "zod";

const dir = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "lowercase letters, digits, dots and dashes");
const ref = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9._/-]+$/, "a branch, tag or commit");

/** An Environment's definition, as an Admin saves it (ADR 0011). */
export const environmentInputSchema = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "lowercase letters, digits and dashes, like qa"),
    composeRepositoryId: z.string().uuid(),
    composePath: z.string().trim().min(1).max(300).regex(/^[A-Za-z0-9._/-]+$/).refine((p) => !p.split("/").includes(".."), "no .. in the path"),
    composeRef: ref,
    repositories: z.array(z.object({ repositoryId: z.string().uuid(), dir, baseline: ref }).strict()).max(20).default([]),
    portCount: z.number().int().min(0).max(10).default(1),
    healthCheck: z.object({ cmd: z.string().trim().min(1).max(2000), timeoutSec: z.number().int().min(10).max(1800).default(120) }).strict(),
    maxHoldMinutes: z.number().int().min(5).max(24 * 60).default(120),
    needsYes: z.boolean().default(true),
  })
  .strict();
export type EnvironmentInput = z.input<typeof environmentInputSchema>;
export type EnvironmentDef = z.output<typeof environmentInputSchema>;

export function validateEnvironment(e: EnvironmentDef): string[] {
  const problems: string[] = [];
  const dirs = e.repositories.map((r) => r.dir);
  for (const d of new Set(dirs.filter((x, i) => dirs.indexOf(x) !== i))) problems.push(`Two Repositories use the directory "${d}".`);
  const ids = e.repositories.map((r) => r.repositoryId);
  if (new Set(ids).size !== ids.length) problems.push("A Repository is listed twice.");
  if (dirs.includes("one-loop-compose")) problems.push('"one-loop-compose" is where the compose file is read from; pick another directory.');
  return problems;
}

/** Env names the compose file can use for each built Repository's source: ONE_LOOP_SRC_WEB for "web". */
export const sourceEnvName = (d: string) => `ONE_LOOP_SRC_${d.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
