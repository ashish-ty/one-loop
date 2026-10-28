export type RunState = "queued" | "starting" | "running" | "paused" | "done" | "failed" | "cancelled";

export interface RunSummary {
  id: string;
  shortId: string;
  title: string;
  state: RunState;
  reason: string | null;
  waitReason: string | null;
  loopId: string;
  loopName: string;
  loopVersion: number;
  workspaceId: string;
  workspaceName: string;
  ownerId: string;
  ownerName: string;
  costUsd: number;
  branch: string;
  stepIndex: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

const STATE_LABEL: Record<RunState, string> = { queued: "Queued", starting: "Starting", running: "Running", paused: "Paused", done: "Done", failed: "Failed", cancelled: "Cancelled" };

/** "Failed · proof", "Paused · inbox", "Queued · host disk low". */
export function stateLabel(r: Pick<RunSummary, "state" | "reason" | "waitReason">): string {
  const extra = r.reason ?? r.waitReason;
  return extra ? `${STATE_LABEL[r.state]} · ${extra}` : STATE_LABEL[r.state];
}

export const pillClass = (state: RunState) => STATE_LABEL[state];
