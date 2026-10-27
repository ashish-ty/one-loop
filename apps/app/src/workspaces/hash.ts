import { createHash } from "node:crypto";
import type { WorkspaceDef } from "@one-loop/domain";

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value as object).sort().map((k) => [k, canonical((value as Record<string, unknown>)[k])]));
  }
  return value;
}

/** What makes a Snapshot: its repositories, steps, Services and Check command. Name, limits and ports don't. */
export function definitionHash(def: Pick<WorkspaceDef, "repositories" | "setupSteps" | "startSteps" | "services" | "checkCommand">): string {
  const material = {
    repositories: def.repositories.map((r) => ({ repositoryId: r.repositoryId, dir: r.dir })),
    setupSteps: def.setupSteps,
    startSteps: def.startSteps,
    services: def.services,
    checkCommand: def.checkCommand?.trim() || null,
  };
  return createHash("sha256").update(JSON.stringify(canonical(material))).digest("hex");
}
