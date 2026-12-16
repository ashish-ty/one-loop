export type SnapshotState = "never built" | "building" | "good" | "failed";

export interface SnapshotInfo {
  id: string;
  state: "building" | "good" | "failed";
  trigger: string;
  failedStation: string | null;
  createdAt: string;
  finishedAt: string | null;
  pruned: boolean;
}

export interface Workspace {
  id: string;
  name: string;
  repositories: Array<{ repositoryId: string; dir: string; fullPath: string; host: "github" | "gitlab" | "local"; state: string; defaultBranch: string }>;
  setupSteps: string[];
  startSteps: string[];
  services: unknown[];
  ports: Array<{ name: string; port: number }>;
  cpus: number;
  memoryMb: number;
  diskGb: number;
  checkCommand: string | null;
  updatedAt: string;
  snapshot: { state: SnapshotState; latest: SnapshotInfo | null; lastGood: SnapshotInfo | null };
  runsUsing: number;
}

export interface WorkspaceDraft {
  name: string;
  repositories: Array<{ repositoryId: string; dir: string }>;
  setupSteps: string[];
  startSteps: string[];
  services: unknown[];
  ports: Array<{ name: string; port: number }>;
  cpus: number;
  memoryMb: number;
  diskGb: number;
  checkCommand: string | null;
}

export function toDraft(w: Workspace): WorkspaceDraft {
  return {
    name: w.name,
    repositories: w.repositories.map((r) => ({ repositoryId: r.repositoryId, dir: r.dir })),
    setupSteps: w.setupSteps,
    startSteps: w.startSteps,
    services: w.services,
    ports: w.ports,
    cpus: w.cpus,
    memoryMb: w.memoryMb,
    diskGb: w.diskGb,
    checkCommand: w.checkCommand,
  };
}

export const EMPTY_DRAFT: WorkspaceDraft = { name: "", repositories: [], setupSteps: [], startSteps: [], services: [], ports: [], cpus: 2, memoryMb: 4096, diskGb: 20, checkCommand: null };

/** "good · 3 h ago", "building", "failed", "never built". */
export function snapshotLabel(s: Workspace["snapshot"], ago: (iso: string) => string): string {
  if (s.state === "good" && s.latest?.finishedAt) return `good · ${ago(s.latest.finishedAt)}`;
  return s.state;
}
