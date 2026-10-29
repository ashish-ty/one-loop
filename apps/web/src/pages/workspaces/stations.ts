import type { WorkspaceDraft } from "./types.js";

/** The track, in the order a Run meets them. */
export const STATIONS = ["repos", "setup", "services", "start", "check", "limits", "secrets"] as const;
export type Station = (typeof STATIONS)[number];

export const STATION_TITLE: Record<Station, string> = {
  repos: "Repositories",
  setup: "Setup steps",
  services: "Services",
  start: "Start steps",
  check: "Check command",
  limits: "Limits and ports",
  secrets: "Secrets",
};

/** Which station a failed build marks red. */
export function failingStation(failedStation: string | null | undefined): Station | null {
  switch (failedStation) {
    case "clone":
      return "repos";
    case "setup":
    case "image":
      return "setup";
    case "services":
      return "services";
    case "start":
      return "start";
    case "check":
      return "check";
    default:
      return null;
  }
}

const fields: Record<Station, Array<keyof WorkspaceDraft>> = {
  repos: ["repositories"],
  setup: ["setupSteps"],
  services: ["services"],
  start: ["startSteps"],
  check: ["checkCommand"],
  limits: ["cpus", "memoryMb", "diskGb", "ports"],
  secrets: [],
};

/** Stations a Grilling draft changed, for highlighting on the track. */
export function changedStations(before: WorkspaceDraft, after: WorkspaceDraft): Set<Station> {
  return new Set(STATIONS.filter((s) => fields[s].some((f) => JSON.stringify(before[f]) !== JSON.stringify(after[f]))));
}

/** Merges a Grilling draft into the editor's draft; the name stays the Builder's unless they have none. */
export function applyDraft(current: WorkspaceDraft, drafted: Partial<WorkspaceDraft>): WorkspaceDraft {
  const next = { ...current };
  for (const s of STATIONS) for (const f of fields[s]) if (drafted[f] !== undefined) (next as Record<string, unknown>)[f] = drafted[f];
  if (!current.name && drafted.name) next.name = drafted.name;
  return next;
}

export function summary(s: Station, d: WorkspaceDraft): string {
  switch (s) {
    case "repos":
      return d.repositories.map((r) => r.dir).join(", ") || "none yet";
    case "setup":
      return `${d.setupSteps.length} step${d.setupSteps.length === 1 ? "" : "s"}`;
    case "services":
      return (d.services as Array<{ name: string }>).map((x) => x.name).join(", ") || "none";
    case "start":
      return `${d.startSteps.length} step${d.startSteps.length === 1 ? "" : "s"}`;
    case "check":
      return d.checkCommand ?? "none";
    case "limits":
      return `${d.cpus} CPUs · ${d.memoryMb} MB · ${d.diskGb} GB${d.ports.length ? ` · ${d.ports.map((p) => `${p.name}: ${p.port}`).join(", ")}` : ""}`;
    case "secrets":
      return "by name, write-only";
  }
}
