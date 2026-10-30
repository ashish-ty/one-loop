/** Maps (ADR 0006): which Tickets can be worked on now, and where each sits in the graph. */

export type TicketState = "open" | "closed" | "out_of_scope";
export const TICKET_TYPES = ["grilling", "research", "task"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

export interface TicketNode {
  id: string;
  state: TicketState | string;
  claimedBy: string | null;
  blockedBy: string[];
}

/** The open Tickets a Ticket still waits on; closed or out-of-scope blockers no longer block. */
export function blockersOf(ticket: TicketNode, all: TicketNode[]): string[] {
  const open = new Set(all.filter((x) => x.state === "open").map((x) => x.id));
  return ticket.blockedBy.filter((id) => open.has(id));
}

export const isBlocked = (ticket: TicketNode, all: TicketNode[]) => blockersOf(ticket, all).length > 0;

/** The frontier: open, unblocked, unclaimed Tickets. */
export function frontier<T extends TicketNode>(all: T[]): T[] {
  return all.filter((x) => x.state === "open" && !x.claimedBy && !isBlocked(x, all));
}

export const canClaim = (ticket: TicketNode, all: TicketNode[]) => frontier(all).some((x) => x.id === ticket.id);

/** Each Ticket's column: one past its deepest blocker. A cycle is cut where it closes. */
export function depths(all: TicketNode[]): Record<string, number> {
  const byId = new Map(all.map((x) => [x.id, x]));
  const memo: Record<string, number> = {};
  const visit = (id: string, path: Set<string>): number => {
    if (memo[id] !== undefined) return memo[id]!;
    const node = byId.get(id);
    if (!node || path.has(id)) return -1;
    path.add(id);
    const d = Math.max(-1, ...node.blockedBy.map((b) => visit(b, path))) + 1;
    path.delete(id);
    memo[id] = d;
    return d;
  };
  for (const x of all) visit(x.id, new Set());
  return memo;
}

export type MapNodeStyle = "frontier" | "blocked" | "claimed" | "resolved" | "out_of_scope";

export function mapNodeStyle(ticket: TicketNode, all: TicketNode[]): MapNodeStyle {
  if (ticket.state === "closed") return "resolved";
  if (ticket.state === "out_of_scope") return "out_of_scope";
  if (ticket.claimedBy) return "claimed";
  return isBlocked(ticket, all) ? "blocked" : "frontier";
}

/** Draft Briefs is offered once every Ticket is closed (resolved or ruled out of scope). */
export const allClosed = (all: TicketNode[]) => all.length > 0 && all.every((x) => x.state !== "open");
