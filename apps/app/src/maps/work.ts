import { and, desc, eq, schema, sql } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { stopGrillingContainer } from "../grilling/container.js";
import { getSettings } from "../instance/settings.js";
import { RaiseError, raiseRun } from "../runs/raise.js";
import { mapChangeSchema, MapError, type MapChange } from "./service.js";

type TicketRow = typeof schema.tickets.$inferSelect;

/** What a Ticket's worker suggests for its Resolution card. */
export interface Proposed {
  answer: string | null;
  gist: string | null;
  changes: MapChange[];
  /** A Research Run's findings, each with its source. */
  findings: Array<{ claim: string; source: string }>;
  openQuestions: string[];
}

const NONE: Proposed = { answer: null, gist: null, changes: [], findings: [], openQuestions: [] };
const LIVE = ["queued", "starting", "running", "paused"];

/**
 * Grilling Tickets start a session given the Map; Research Tickets raise a Research Run.
 * Releasing a claim ends the session or drops the Run.
 */
export function registerTicketWork(deps: AppDeps) {
  const { db, maps } = deps;

  maps.work.set("grilling", {
    async start(map, ticket, member) {
      const s = await getSettings(db);
      const [c] = await db
        .insert(schema.conversations)
        .values({ memberId: member.id, kind: "ticket", title: `${map.title} #${ticket.number}: ${ticket.question}`.slice(0, 200), mapId: map.id, harness: s.grillingHarness, model: s.grillingModel, stage: "questions" })
        .returning();
      return { conversationId: c!.id };
    },
    async stop(ticket) {
      if (!ticket.conversationId) return;
      await stopGrillingContainer(deps, ticket.conversationId).catch(() => undefined);
      // The session is over: the transcript stays, Grilling won't answer again.
      await db.update(schema.conversations).set({ cap: "ended", status: "idle", stage: "done" }).where(eq(schema.conversations.id, ticket.conversationId));
    },
  });

  maps.work.set("research", {
    async start(map, ticket, member, opts) {
      if (!opts.workspaceId) throw new MapError(400, "no_workspace", "Choose a Workspace for the Research Run.");
      const [loop] = await db.select().from(schema.loops).where(and(eq(schema.loops.home, "starter"), sql`lower(${schema.loops.name}) = 'research'`));
      if (!loop) throw new MapError(409, "no_research_loop", "The Research Starter Loop isn't installed.");
      const request = `${ticket.question}\n\nThis question is Ticket #${ticket.number} on a Map.\n\n${await maps.briefing(map.id)}`;
      try {
        const res = await raiseRun(deps, member, { loopId: loop.id, workspaceId: opts.workspaceId, requestText: request, inputs: { request }, title: `Research #${ticket.number}: ${ticket.question}`.slice(0, 120) });
        return { runId: res.runId };
      } catch (error) {
        if (error instanceof RaiseError) throw new MapError(error.status, error.code, error.message);
        throw error;
      }
    },
    async stop(ticket) {
      if (!ticket.runId || ticket.state === "closed") return;
      const [run] = await db.select({ state: schema.runs.state }).from(schema.runs).where(eq(schema.runs.id, ticket.runId));
      if (run && LIVE.includes(run.state)) await deps.runControl.cancel(ticket.runId, { memberId: ticket.claimedBy!, isAdmin: false }, "ticket_released").catch((e: unknown) => console.error(`dropping research run ${ticket.runId} failed`, e));
    },
  });

  /** Grilling's latest map_change, with Ticket numbers and fog text turned into ids. */
  async function fromGrilling(ticket: TicketRow): Promise<Proposed> {
    const [msg] = await db
      .select()
      .from(schema.conversationMessages)
      .where(and(eq(schema.conversationMessages.conversationId, ticket.conversationId!), eq(schema.conversationMessages.kind, "map_change")))
      .orderBy(desc(schema.conversationMessages.at))
      .limit(1);
    if (!msg?.data) return NONE;
    const [map] = await db.select().from(schema.maps).where(eq(schema.maps.id, ticket.mapId));
    const tickets = await db.select({ id: schema.tickets.id, number: schema.tickets.number }).from(schema.tickets).where(eq(schema.tickets.mapId, ticket.mapId));
    const data = msg.data as { answer?: unknown; gist?: unknown; changes?: unknown[] };
    const changes = (data.changes ?? []).flatMap((raw): MapChange[] => {
      const c = raw as Record<string, unknown>;
      const fogText = typeof c.fog === "string" ? c.fog.trim().toLowerCase() : null;
      const shaped = c.kind === "add_ticket" ? { ...c, blockedBy: (Array.isArray(c.blockedBy) ? c.blockedBy : []).map((n) => tickets.find((t) => t.number === Number(n))?.id).filter(Boolean), fogId: map!.fog.find((f) => !f.clearedBy && f.text.trim().toLowerCase() === fogText)?.id ?? null } : c;
      const parsed = mapChangeSchema.safeParse(shaped);
      return parsed.success ? [parsed.data] : [];
    });
    return { ...NONE, answer: typeof data.answer === "string" ? data.answer : null, gist: typeof data.gist === "string" ? data.gist.slice(0, 300) : null, changes };
  }

  /** A finished Research Run's output: its answer and findings. */
  async function fromResearch(ticket: TicketRow): Promise<Proposed & { runState: string | null }> {
    const [run] = await db.select({ state: schema.runs.state, outputs: schema.runs.outputs }).from(schema.runs).where(eq(schema.runs.id, ticket.runId!));
    const out = (run?.outputs.investigate ?? {}) as { answer?: string; findings?: Array<{ claim: string; source: string }>; open_questions?: string[] };
    return { ...NONE, runState: run?.state ?? null, answer: run?.state === "done" ? (out.answer ?? null) : null, findings: run?.state === "done" ? (out.findings ?? []) : [], openQuestions: out.open_questions ?? [] };
  }

  async function proposed(ticketId: string) {
    const { ticket } = await maps.get(ticketId);
    if (ticket.type === "grilling" && ticket.conversationId) return fromGrilling(ticket);
    if (ticket.type === "research" && ticket.runId) return fromResearch(ticket);
    return NONE;
  }

  // A Research Run that ends unfinished leaves the claim held: the claimer resolves by hand or releases.
  return { proposed };
}

export type TicketWorkApi = ReturnType<typeof registerTicketWork>;
