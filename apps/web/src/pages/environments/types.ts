export type EnvState = "baseline" | "deploying" | "leased" | "being repaired" | "maintenance" | "failed";

export interface EnvDefinition {
  name: string;
  composeRepositoryId: string;
  composePath: string;
  composeRef: string;
  repositories: Array<{ repositoryId: string; dir: string; baseline: string }>;
  portCount: number;
  healthCheck: { cmd: string; timeoutSec: number };
  maxHoldMinutes: number;
  needsYes: boolean;
}

export interface EnvView {
  id: string;
  name: string;
  state: EnvState;
  pendingChange: boolean;
  lastError: string | null;
  deployedAt: string | null;
  ports: Array<{ name: string; hostPort: number }>;
  allowList: Array<{ id: string; name: string }>;
  holder: null;
  queue: unknown[];
  lastLog: string | null;
  definition: EnvDefinition | null;
}

export const STATE_LABEL: Record<EnvState, string> = {
  baseline: "Baseline",
  deploying: "Deploying",
  leased: "Leased",
  "being repaired": "Being repaired",
  maintenance: "Maintenance",
  failed: "Baseline deploy failed",
};

export const blankDefinition = (): EnvDefinition => ({ name: "", composeRepositoryId: "", composePath: "compose.yaml", composeRef: "main", repositories: [], portCount: 1, healthCheck: { cmd: "curl -fsS http://web:8080/", timeoutSec: 120 }, maxHoldMinutes: 120, needsYes: true });
