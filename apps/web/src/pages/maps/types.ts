import type { BriefCard } from "../raise/types.js";

export type TicketType = "grilling" | "research" | "task";
export type NodeStyle = "frontier" | "blocked" | "claimed" | "resolved" | "out_of_scope";

export interface TicketView {
  id: string;
  number: number;
  question: string;
  type: TicketType;
  state: "open" | "closed" | "out_of_scope";
  style: NodeStyle;
  depth: number;
  blockedBy: string[];
  waitingOn: string[];
  claimedBy: { id: string; username: string | null } | null;
  canClaim: boolean;
  conversationId: string | null;
  run: { id: string; shortId: string; state: string } | null;
  checklist: Array<{ text: string; done: boolean }>;
  facts: string;
  answer: string | null;
  gist: string | null;
  outOfScopeReason: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

export interface MapView {
  map: {
    id: string;
    title: string;
    destination: string;
    state: "open" | "closed";
    owner: { id: string; username: string | null };
    conversationId: string | null;
    briefsConversationId: string | null;
    fog: Array<{ id: string; text: string }>;
    outOfScope: Array<{ text: string; reason: string; ticketId?: string | null }>;
    decisions: Array<{ ticketId: string; number: number; gist: string }>;
    allClosed: boolean;
  };
  tickets: TicketView[];
  runs: Array<{ id: string; shortId: string; title: string; state: string }>;
  briefs: BriefCard[];
}

export type MapChange = { kind: "add_ticket"; question: string; type: TicketType; blockedBy: string[]; fogId?: string | null } | { kind: "out_of_scope"; text: string; reason: string };

export const TYPE_LABEL: Record<TicketType, string> = { grilling: "Grilling", research: "Research", task: "Task" };

/** Tickets that later Tickets would be freed by resolving this one. */
export const unblocks = (t: TicketView, all: TicketView[]) => all.filter((x) => x.state === "open" && x.waitingOn.length === 1 && x.waitingOn[0] === t.id);
