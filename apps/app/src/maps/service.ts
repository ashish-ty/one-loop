import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, schema, sql } from "@one-loop/db";
import { allClosed, blockersOf, canClaim, depths, frontier, mapNodeStyle, TICKET_TYPES, type TicketNode } from "@one-loop/domain";
import { z } from "zod";
import { audit } from "../audit.js";
import { briefsView } from "../grilling/briefs.js";
import type { AppDeps } from "../context.js";
import type { Tx } from "../runs/events.js";

type Member = { id: string; role: "contributor" | "builder" | "admin" };
type MapRow = typeof schema.maps.$inferSelect;
type TicketRow = typeof schema.tickets.$inferSelect;

export class MapError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const ticketType = z.enum(TICKET_TYPES);
/** A new Map's first Tickets; blockedBy names earlier Tickets by their 1-based position. */
export const newMapSchema = z.object({
  title: z.string().trim().min(1).max(200),
  destination: z.string().trim().min(1).max(5000),
  tickets: z.array(z.object({ question: z.string().trim().min(1).max(2000), type: ticketType.default("grilling"), blockedBy: z.array(z.number().int().min(1)).max(50).default([]) })).max(100).default([]),
  fog: z.array(z.string().trim().min(1).max(1000)).max(50).default([]),
});
export type NewMap = z.infer<typeof newMapSchema>;

/** A Map change from a resolution: a new Ticket (clearing a fog patch), or an out-of-scope ruling. */
export const mapChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("add_ticket"), question: z.string().trim().min(1).max(2000), type: ticketType.default("grilling"), blockedBy: z.array(z.string().uuid()).max(50).default([]), fogId: z.string().max(100).nullish() }),
  z.object({ kind: z.literal("out_of_scope"), text: z.string().trim().min(1).max(2000), reason: z.string().trim().min(1).max(2000) }),
]);
export type MapChange = z.infer<typeof mapChangeSchema>;

export const resolutionSchema = z.object({
  answer: z.string().trim().min(1).max(50_000),
  gist: z.string().trim().min(1).max(300),
  /** Only the changes the claimer ticked; unticked ones are dropped. */
  changes: z.array(mapChangeSchema).max(50).default([]),
});
export type Resolution = z.infer<typeof resolutionSchema>;

export interface ClaimOptions {
  /** Where a Research Ticket's Run runs. */
  workspaceId?: string | null;
}

/** What a claim starts and a release stops, per Ticket type (Grilling sessions, Research Runs). */
export interface TicketWork {
  start(map: MapRow, ticket: TicketRow, member: Member, opts: ClaimOptions): Promise<Partial<TicketRow>>;
  stop(ticket: TicketRow): Promise<void>;
}

const node = (t: TicketRow, blockers: Array<{ ticketId: string; blockerId: string }>): TicketNode & { row: TicketRow } => ({
  id: t.id,
  state: t.state,
  claimedBy: t.claimedBy,
  blockedBy: blockers.filter((b) => b.ticketId === t.id).map((b) => b.blockerId),
  row: t,
});

/** Maps and their Tickets (ADR 0006): blocking, the frontier, claims, and resolutions. */
export class MapService {
  /** Grilling and Research Tickets plug in here; Task Tickets need nothing started. */
  readonly work = new Map<string, TicketWork>();

  constructor(private readonly deps: AppDeps) {}

  private async load(id: string): Promise<MapRow> {
    const [m] = await this.deps.db.select().from(schema.maps).where(eq(schema.maps.id, id));
    if (!m) throw new MapError(404, "not_found", "No such Map.");
    return m;
  }

  private async nodes(db: AppDeps["db"] | Tx, mapId: string) {
    const rows = await db.select().from(schema.tickets).where(eq(schema.tickets.mapId, mapId)).orderBy(asc(schema.tickets.number));
    const blockers = rows.length ? await db.select().from(schema.ticketBlockers).where(inArray(schema.ticketBlockers.ticketId, rows.map((r) => r.id))) : [];
    return rows.map((r) => node(r, blockers));
  }

  /** Adds Tickets in order, numbering them on; positional blockers resolve to the new ids. */
  private async addTickets(tx: Tx, map: MapRow, tickets: Array<{ question: string; type: string; blockedBy: string[] }>): Promise<string[]> {
    const ids: string[] = [];
    let number = map.nextNumber;
    for (const t of tickets) {
      const [row] = await tx.insert(schema.tickets).values({ mapId: map.id, number: number++, question: t.question, type: t.type }).returning();
      ids.push(row!.id);
      if (t.blockedBy.length) await tx.insert(schema.ticketBlockers).values([...new Set(t.blockedBy)].map((blockerId) => ({ ticketId: row!.id, blockerId })));
    }
    await tx.update(schema.maps).set({ nextNumber: number }).where(eq(schema.maps.id, map.id));
    return ids;
  }

  async create(member: Member, input: unknown, conversationId: string | null = null): Promise<string> {
    const parsed = newMapSchema.safeParse(input);
    if (!parsed.success) throw new MapError(400, "invalid", parsed.error.issues.map((i) => `${i.path.join(".") || "map"}: ${i.message}`).join("; "));
    const m = parsed.data;
    for (const [i, t] of m.tickets.entries()) {
      if (t.blockedBy.some((b) => b > m.tickets.length || b === i + 1)) throw new MapError(400, "invalid", `Ticket ${i + 1} is blocked by a Ticket that isn't on the Map.`);
    }
    return this.deps.db.transaction(async (tx) => {
      const [map] = await tx
        .insert(schema.maps)
        .values({ title: m.title, destination: m.destination, ownerId: member.id, conversationId, fog: m.fog.map((text) => ({ id: randomUUID(), text, clearedBy: null })) })
        .returning();
      // Positions become ids as the Tickets are inserted, so blockers must come earlier in the list.
      const ids: string[] = [];
      for (const t of m.tickets) {
        if (t.blockedBy.some((b) => b > ids.length)) throw new MapError(400, "invalid", "List each Ticket after the Tickets that block it.");
        const [id] = await this.addTickets(tx, { ...map!, nextNumber: ids.length + 1 }, [{ question: t.question, type: t.type, blockedBy: t.blockedBy.map((b) => ids[b - 1]!) }]);
        ids.push(id!);
      }
      await audit(tx, { actorId: member.id, action: "map.created", recordType: "map", recordId: map!.id, details: { tickets: ids.length, conversationId } });
      return map!.id;
    });
  }

  /** Create Map from the wizard's Proposed Map stage: the latest proposal, as the Member edited it. */
  async createFromConversation(conversationId: string, member: Member, edited: unknown): Promise<string> {
    const [c] = await this.deps.db.select().from(schema.conversations).where(eq(schema.conversations.id, conversationId));
    if (!c || c.memberId !== member.id) throw new MapError(404, "not_found", "No such Conversation.");
    let proposal = edited;
    if (proposal === undefined || proposal === null) {
      const [msg] = await this.deps.db
        .select()
        .from(schema.conversationMessages)
        .where(and(eq(schema.conversationMessages.conversationId, conversationId), eq(schema.conversationMessages.kind, "map_proposal")))
        .orderBy(desc(schema.conversationMessages.at))
        .limit(1);
      if (!msg?.data) throw new MapError(409, "no_proposal", "Grilling hasn't proposed a Map here.");
      proposal = msg.data;
    }
    const id = await this.create(member, proposal, conversationId);
    await this.deps.db.update(schema.conversations).set({ stage: "done", mapId: id, lastActivityAt: new Date() }).where(eq(schema.conversations.id, conversationId));
    return id;
  }

  async list(member: Member, mine: boolean) {
    const maps = await this.deps.db
      .select({ map: schema.maps, owner: schema.members.username })
      .from(schema.maps)
      .innerJoin(schema.members, eq(schema.members.id, schema.maps.ownerId))
      .where(mine ? eq(schema.maps.ownerId, member.id) : undefined)
      .orderBy(desc(schema.maps.createdAt));
    const out = [];
    for (const { map, owner } of maps) {
      const nodes = await this.nodes(this.deps.db, map.id);
      out.push({ id: map.id, title: map.title, destination: map.destination, state: map.state, owner, mine: map.ownerId === member.id, open: nodes.filter((n) => n.state === "open").length, ready: frontier(nodes).length, createdAt: map.createdAt });
    }
    return out;
  }

  async view(id: string) {
    const map = await this.load(id);
    const nodes = await this.nodes(this.deps.db, id);
    const depth = depths(nodes);
    const memberIds = [...new Set(nodes.flatMap((n) => [n.row.claimedBy, n.row.resolvedBy]).filter((x): x is string => Boolean(x)).concat(map.ownerId))];
    const members = await this.deps.db.select({ id: schema.members.id, username: schema.members.username }).from(schema.members).where(inArray(schema.members.id, memberIds));
    const name = (mid: string | null) => (mid ? (members.find((m) => m.id === mid)?.username ?? null) : null);
    const runIds = nodes.map((n) => n.row.runId).filter((x): x is string => Boolean(x));
    const runs = runIds.length ? await this.deps.db.select({ id: schema.runs.id, shortId: schema.runs.shortId, state: schema.runs.state }).from(schema.runs).where(inArray(schema.runs.id, runIds)) : [];
    const raised = await this.deps.db.select({ id: schema.runs.id, shortId: schema.runs.shortId, title: schema.runs.title, state: schema.runs.state }).from(schema.runs).where(eq(schema.runs.mapId, id)).orderBy(asc(schema.runs.createdAt));
    const tickets = nodes.map((n) => ({
      id: n.id,
      number: n.row.number,
      question: n.row.question,
      type: n.row.type,
      state: n.row.state,
      style: mapNodeStyle(n, nodes),
      depth: depth[n.id] ?? 0,
      blockedBy: n.blockedBy,
      waitingOn: blockersOf(n, nodes),
      claimedBy: n.row.claimedBy ? { id: n.row.claimedBy, username: name(n.row.claimedBy) } : null,
      canClaim: canClaim(n, nodes),
      conversationId: n.row.conversationId,
      run: runs.find((r) => r.id === n.row.runId) ?? null,
      checklist: n.row.checklist,
      facts: n.row.facts,
      answer: n.row.answer,
      gist: n.row.gist,
      outOfScopeReason: n.row.outOfScopeReason,
      resolvedBy: name(n.row.resolvedBy),
      resolvedAt: n.row.resolvedAt,
    }));
    return {
      map: {
        id: map.id,
        title: map.title,
        destination: map.destination,
        state: map.state,
        owner: { id: map.ownerId, username: name(map.ownerId) },
        conversationId: map.conversationId,
        briefsConversationId: map.briefsConversationId,
        fog: map.fog.filter((f) => !f.clearedBy),
        outOfScope: map.outOfScope,
        decisions: tickets.filter((t) => t.state === "closed" && t.gist).map((t) => ({ ticketId: t.id, number: t.number, gist: t.gist! })),
        allClosed: allClosed(nodes),
      },
      tickets,
      runs: raised,
      briefs: map.briefsConversationId ? (await briefsView(this.deps, map.briefsConversationId)).map((b) => ({ ...b, tickets: b.ticketIds.map((tid) => tickets.find((t) => t.id === tid)?.number).filter((n): n is number => n !== undefined) })) : [],
    };
  }

  /** The Map's owner adds a Ticket by hand (a New Map starts empty). */
  async addTicket(mapId: string, member: Member, input: unknown): Promise<string> {
    const map = await this.load(mapId);
    if (map.ownerId !== member.id) throw new MapError(403, "forbidden", "Only the Map's owner adds Tickets by hand; others add them by resolving one.");
    if (map.state !== "open") throw new MapError(409, "closed", "This Map is closed.");
    const parsed = z.object({ question: z.string().trim().min(1).max(2000), type: ticketType.default("grilling"), blockedBy: z.array(z.string().uuid()).max(50).default([]) }).safeParse(input);
    if (!parsed.success) throw new MapError(400, "invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    return this.deps.db.transaction(async (tx) => {
      const [locked] = await tx.select().from(schema.maps).where(eq(schema.maps.id, mapId)).for("update");
      await this.checkBlockers(tx, mapId, parsed.data.blockedBy);
      const [id] = await this.addTickets(tx, locked!, [parsed.data]);
      return id!;
    });
  }

  private async checkBlockers(tx: Tx, mapId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const found = await tx.select({ id: schema.tickets.id }).from(schema.tickets).where(and(eq(schema.tickets.mapId, mapId), inArray(schema.tickets.id, ids)));
    if (found.length !== new Set(ids).size) throw new MapError(400, "invalid", "A blocker isn't a Ticket on this Map.");
  }

  /** Locks the Map, then returns the Ticket and every node: claims and resolutions are serial per Map. */
  private async locked(tx: Tx, ticketId: string) {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
    if (!t) throw new MapError(404, "not_found", "No such Ticket.");
    const [map] = await tx.select().from(schema.maps).where(eq(schema.maps.id, t.mapId)).for("update");
    const nodes = await this.nodes(tx, t.mapId);
    const ticket = nodes.find((n) => n.id === ticketId)!;
    return { map: map!, ticket, nodes };
  }

  private claimer(ticket: TicketRow, member: Member, verb: string): void {
    if (ticket.state !== "open") throw new MapError(409, "closed", "This Ticket is already closed.");
    if (ticket.claimedBy !== member.id) throw new MapError(403, "not_claimer", `Only the Member who claimed this Ticket can ${verb} it.`);
  }

  /** Any Member claims a frontier Ticket; claiming starts its work (a Grilling session, a Research Run). */
  async claim(ticketId: string, member: Member, opts: ClaimOptions = {}): Promise<void> {
    const { map, row } = await this.deps.db.transaction(async (tx) => {
      const { map, ticket, nodes } = await this.locked(tx, ticketId);
      if (map.state !== "open") throw new MapError(409, "closed", "This Map is closed.");
      if (ticket.claimedBy) throw new MapError(409, "claimed", "Someone else has already claimed this Ticket.");
      if (ticket.state !== "open") throw new MapError(409, "closed", "This Ticket is already closed.");
      if (!canClaim(ticket, nodes)) throw new MapError(409, "blocked", `This Ticket waits on ${blockersOf(ticket, nodes).map((b) => `#${nodes.find((n) => n.id === b)!.row.number}`).join(", ")}.`);
      await tx.update(schema.tickets).set({ claimedBy: member.id, claimedAt: new Date() }).where(eq(schema.tickets.id, ticketId));
      await audit(tx, { actorId: member.id, action: "ticket.claimed", recordType: "ticket", recordId: ticketId, details: { mapId: map.id } });
      return { map, row: ticket.row };
    });
    // The work starts once the claim is held; if it can't, the claim is let go.
    const work = this.work.get(row.type);
    if (!work) return;
    try {
      const started = await work.start(map, row, member, opts);
      await this.deps.db.update(schema.tickets).set(started).where(eq(schema.tickets.id, ticketId));
    } catch (error) {
      await this.deps.db.update(schema.tickets).set({ claimedBy: null, claimedAt: null }).where(and(eq(schema.tickets.id, ticketId), eq(schema.tickets.claimedBy, member.id)));
      throw error;
    }
  }

  /** The Ticket a Grilling session or a Research Run works on. */
  async ticketFor(by: { conversationId?: string; runId?: string }): Promise<TicketRow | null> {
    const where = by.conversationId ? eq(schema.tickets.conversationId, by.conversationId) : by.runId ? eq(schema.tickets.runId, by.runId) : undefined;
    if (!where) return null;
    const [t] = await this.deps.db.select().from(schema.tickets).where(where);
    return t ?? null;
  }

  async get(ticketId: string): Promise<{ ticket: TicketRow; map: MapRow }> {
    const [t] = await this.deps.db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
    if (!t) throw new MapError(404, "not_found", "No such Ticket.");
    return { ticket: t, map: await this.load(t.mapId) };
  }

  /** The Map as a Ticket's worker sees it: the Destination and Decisions so far. */
  async briefing(mapId: string): Promise<string> {
    const { map, tickets } = await this.view(mapId);
    const decisions = map.decisions.map((d) => `- #${d.number}: ${d.gist}`).join("\n");
    const out = map.outOfScope.map((o) => `- ${o.text} (${o.reason})`).join("\n");
    const open = tickets.filter((t) => t.state === "open").map((t) => `- #${t.number} (${t.type}): ${t.question}`).join("\n");
    const fog = map.fog.map((f) => `- ${f.text}`).join("\n");
    return [`# The Map: ${map.title}`, `Destination: ${map.destination}`, `Decisions so far:\n${decisions || "- (none yet)"}`, out ? `Out of scope:\n${out}` : "", `Open Tickets:\n${open || "- (none)"}`, fog ? `Not yet specified:\n${fog}` : ""].filter(Boolean).join("\n\n");
  }

  /** The claimer lets go: the session ends or the Run is dropped, and the Ticket is back on the frontier. */
  async release(ticketId: string, member: Member): Promise<void> {
    const row = await this.deps.db.transaction(async (tx) => {
      const { ticket } = await this.locked(tx, ticketId);
      this.claimer(ticket.row, member, "release");
      await tx.update(schema.tickets).set({ claimedBy: null, claimedAt: null, conversationId: null, runId: null }).where(eq(schema.tickets.id, ticketId));
      await audit(tx, { actorId: member.id, action: "ticket.released", recordType: "ticket", recordId: ticketId });
      return ticket.row;
    });
    await this.work.get(row.type)?.stop(row);
  }

  /** Any open, unclaimed Ticket can be ruled out of scope, with a reason. */
  async ruleOutOfScope(ticketId: string, member: Member, reason: string): Promise<void> {
    const why = reason.trim();
    if (!why) throw new MapError(400, "reason_required", "Say why it's out of scope.");
    await this.deps.db.transaction(async (tx) => {
      const { map, ticket } = await this.locked(tx, ticketId);
      if (ticket.row.state !== "open") throw new MapError(409, "closed", "This Ticket is already closed.");
      if (ticket.row.claimedBy) throw new MapError(409, "claimed", "A claimed Ticket can't be ruled out of scope; its claimer resolves it or lets it go.");
      await tx.update(schema.tickets).set({ state: "out_of_scope", outOfScopeReason: why, resolvedBy: member.id, resolvedAt: new Date() }).where(eq(schema.tickets.id, ticketId));
      await tx.update(schema.maps).set({ outOfScope: [...map.outOfScope, { text: ticket.row.question, reason: why, ticketId }] }).where(eq(schema.maps.id, map.id));
      await audit(tx, { actorId: member.id, action: "ticket.out_of_scope", recordType: "ticket", recordId: ticketId, details: { reason: why } });
    });
  }

  /** A Task Ticket's checklist and facts box; only its claimer edits them. */
  async updateTask(ticketId: string, member: Member, input: unknown): Promise<void> {
    const parsed = z.object({ checklist: z.array(z.object({ text: z.string().max(500), done: z.boolean() })).max(100).optional(), facts: z.string().max(20_000).optional() }).safeParse(input);
    if (!parsed.success) throw new MapError(400, "invalid", "That checklist isn't valid.");
    const [t] = await this.deps.db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
    if (!t) throw new MapError(404, "not_found", "No such Ticket.");
    this.claimer(t, member, "edit");
    await this.deps.db.update(schema.tickets).set(parsed.data).where(eq(schema.tickets.id, ticketId));
  }

  /** Resolve & close: the answer, its gist, and the ticked Map changes, in one transaction. */
  async resolve(ticketId: string, member: Member, input: unknown): Promise<void> {
    const parsed = resolutionSchema.safeParse(input);
    if (!parsed.success) throw new MapError(400, "invalid", parsed.error.issues.map((i) => `${i.path.join(".") || "resolution"}: ${i.message}`).join("; "));
    const r = parsed.data;
    const row = await this.deps.db.transaction(async (tx) => {
      const { map, ticket } = await this.locked(tx, ticketId);
      this.claimer(ticket.row, member, "resolve");
      await tx.update(schema.tickets).set({ state: "closed", answer: r.answer, gist: r.gist, resolvedBy: member.id, resolvedAt: new Date() }).where(eq(schema.tickets.id, ticketId));
      await this.applyChanges(tx, map, r.changes);
      await audit(tx, { actorId: member.id, action: "ticket.resolved", recordType: "ticket", recordId: ticketId, details: { changes: r.changes.length } });
      return ticket.row;
    });
    await this.work.get(row.type)?.stop({ ...row, state: "closed" });
  }

  private async applyChanges(tx: Tx, map: MapRow, changes: MapChange[]): Promise<void> {
    let fog = map.fog;
    let outOfScope = map.outOfScope;
    let current = map;
    for (const c of changes) {
      if (c.kind === "out_of_scope") {
        outOfScope = [...outOfScope, { text: c.text, reason: c.reason, ticketId: null }];
        continue;
      }
      await this.checkBlockers(tx, map.id, c.blockedBy);
      const [id] = await this.addTickets(tx, current, [c]);
      current = { ...current, nextNumber: current.nextNumber + 1 };
      if (c.fogId) fog = fog.map((f) => (f.id === c.fogId ? { ...f, clearedBy: id! } : f));
    }
    await tx.update(schema.maps).set({ fog, outOfScope }).where(eq(schema.maps.id, map.id));
  }

  /** Once every Ticket is closed, the owner asks Grilling for one Brief per piece of work. */
  async draftBriefs(mapId: string, member: Member): Promise<string> {
    const map = await this.load(mapId);
    if (map.ownerId !== member.id) throw new MapError(403, "forbidden", "Only the Map's owner drafts its Briefs.");
    if (map.state !== "open") throw new MapError(409, "closed", "This Map is closed.");
    if (map.briefsConversationId) throw new MapError(409, "drafted", "This Map's Briefs are already drafted.");
    if (!allClosed(await this.nodes(this.deps.db, mapId))) throw new MapError(409, "tickets_open", "Draft Briefs once every Ticket is closed.");
    const conv = await this.deps.grilling.create(member, { kind: "raise", title: `Briefs: ${map.title}`.slice(0, 200) });
    await this.deps.db.update(schema.conversations).set({ mapId, stage: "review" }).where(eq(schema.conversations.id, conv.id));
    await this.deps.db.update(schema.maps).set({ briefsConversationId: conv.id }).where(eq(schema.maps.id, mapId));
    const answers = await this.deps.db.select({ number: schema.tickets.number, question: schema.tickets.question, answer: schema.tickets.answer }).from(schema.tickets).where(and(eq(schema.tickets.mapId, mapId), eq(schema.tickets.state, "closed"))).orderBy(asc(schema.tickets.number));
    const text = [
      "Every Ticket on this Map is closed. Draft one Brief per piece of work (brief_update, each with an index and the Ticket numbers its decisions came from). Choose each Brief's Loop.",
      await this.briefing(mapId),
      `# The answers\n${answers.map((a) => `## #${a.number}: ${a.question}\n${a.answer ?? ""}`).join("\n\n")}`,
    ].join("\n\n");
    await this.deps.grilling.send(conv.id, member, text);
    await audit(this.deps.db, { actorId: member.id, action: "map.briefs_drafted", recordType: "map", recordId: mapId });
    return conv.id;
  }

  /** A fog patch the owner adds by hand. */
  async addFog(mapId: string, member: Member, text: string): Promise<void> {
    const map = await this.load(mapId);
    if (map.ownerId !== member.id) throw new MapError(403, "forbidden", "Only the Map's owner edits it by hand.");
    if (!text.trim()) throw new MapError(400, "invalid", "Describe what isn't specified yet.");
    await this.deps.db.update(schema.maps).set({ fog: sql`${schema.maps.fog} || ${JSON.stringify([{ id: randomUUID(), text: text.trim(), clearedBy: null }])}::jsonb` }).where(eq(schema.maps.id, mapId));
  }

  /** Open Tickets with a live claim, for those that need watching. */
  async claimed(type: string): Promise<TicketRow[]> {
    return this.deps.db.select().from(schema.tickets).where(and(eq(schema.tickets.type, type), eq(schema.tickets.state, "open"), sql`${schema.tickets.claimedBy} is not null`, isNull(schema.tickets.resolvedAt)));
  }
}
