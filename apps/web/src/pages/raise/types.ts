export interface LoopInput {
  name: string;
  type: string;
  required: boolean;
  default?: string;
  choices?: string[];
  description?: string;
}

export interface LoopCard {
  id: string;
  name: string;
  home: "starter" | "catalog" | "personal";
  description: string;
  grilling: "off" | "optional" | "required";
  inputs: LoopInput[];
}

export interface BriefCard {
  id: string;
  /** Drafted from a Map: the Ticket numbers its decisions came from. */
  tickets?: number[];
  state: string;
  requestText: string;
  inputs: Record<string, unknown>;
  decisions: string[];
  sharpness: string;
  workspaceId: string | null;
  workspaceName: string | null;
  loop: { id: string; name: string; home: string; version: number; grilling: string; inputs: LoopInput[] };
  run: { id: string; shortId: string; state: string; reason: string | null } | null;
  catalogRequest: { state: string; note: string | null } | null;
}

/** Approve & raise is enabled once the request, a Workspace and the Loop's required inputs are filled. */
export function missingForRaise(b: Pick<BriefCard, "requestText" | "workspaceId" | "inputs" | "loop">): string[] {
  const missing: string[] = [];
  if (!b.requestText.trim()) missing.push("request");
  if (!b.workspaceId) missing.push("Workspace");
  for (const i of b.loop.inputs) {
    if (i.name === "request" || !i.required || i.default !== undefined) continue;
    const v = b.inputs[i.name];
    if (v === undefined || v === null || String(v).trim() === "") missing.push(i.name);
  }
  return missing;
}
