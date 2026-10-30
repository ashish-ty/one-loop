import { and, desc, eq, gt, inArray, isNotNull, lt, or, schema, sql, type Db } from "@one-loop/db";
import type { Tx } from "../runs/events.js";

export type NeedsYouKind = "approve" | "answer" | "raise_budget" | "stop_rule" | "catalog_request" | "approve_deploy" | "resume_after_restore";
export type FyiKind = "run_done" | "run_failed" | "run_cancelled" | "expiry_warning" | "env_force_released" | "env_repaired" | "catalog_outcome";
export type InboxRow = typeof schema.inboxItems.$inferSelect;

export class InboxError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Acts on a Needs-you answer; throws InboxError to refuse it. */
export type AnswerHandler = (item: InboxRow, answer: Record<string, unknown>, by: { id: string; role: string }) => Promise<void>;

const DAY = 86_400_000;

export class InboxService {
  private readonly handlers = new Map<string, AnswerHandler>();

  constructor(private readonly db: Db) {}

  onAnswer(kind: NeedsYouKind, handler: AnswerHandler): void {
    this.handlers.set(kind, handler);
  }

  /** Opens a Run's one Needs-you item; the unique index refuses a second. */
  async openForRun(tx: Tx, run: { id: string; ownerId: string }, kind: NeedsYouKind, payload: Record<string, unknown>, expiryDays: number): Promise<InboxRow> {
    const [row] = await tx
      .insert(schema.inboxItems)
      .values({ recipientId: run.ownerId, tier: "needs_you", kind, runId: run.id, state: "open", payload, expiresAt: new Date(Date.now() + expiryDays * DAY) })
      .returning();
    return row!;
  }

  async fyi(tx: Tx | Db, recipientId: string, kind: FyiKind, payload: Record<string, unknown>, runId: string | null = null): Promise<void> {
    await tx.insert(schema.inboxItems).values({ recipientId, tier: "fyi", kind, runId, state: "unread", payload });
  }

  async list(memberId: string) {
    const rows = await this.db
      .select({ item: schema.inboxItems, runTitle: schema.runs.title, runShortId: schema.runs.shortId })
      .from(schema.inboxItems)
      .leftJoin(schema.runs, eq(schema.runs.id, schema.inboxItems.runId))
      .where(
        and(
          eq(schema.inboxItems.recipientId, memberId),
          or(and(eq(schema.inboxItems.tier, "needs_you"), eq(schema.inboxItems.state, "open")), and(eq(schema.inboxItems.tier, "fyi"), gt(schema.inboxItems.createdAt, new Date(Date.now() - 90 * DAY)))),
        ),
      )
      .orderBy(desc(schema.inboxItems.createdAt))
      .limit(500);
    return rows.map(({ item, runTitle, runShortId }) => ({ ...item, runTitle, runShortId }));
  }

  /** The badge: open Needs-you items only. */
  async needsYouCount(memberId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.inboxItems)
      .where(and(eq(schema.inboxItems.recipientId, memberId), eq(schema.inboxItems.tier, "needs_you"), eq(schema.inboxItems.state, "open")));
    return r?.n ?? 0;
  }

  async openForRunId(runId: string): Promise<InboxRow | null> {
    const [row] = await this.db.select().from(schema.inboxItems).where(and(eq(schema.inboxItems.runId, runId), eq(schema.inboxItems.tier, "needs_you"), eq(schema.inboxItems.state, "open")));
    return row ?? null;
  }

  /** Answers an item wherever it's shown. Only its recipient answers; Admins can't answer for a Run. */
  async answer(itemId: string, by: { id: string; role: string }, answer: Record<string, unknown>): Promise<void> {
    const [item] = await this.db.select().from(schema.inboxItems).where(eq(schema.inboxItems.id, itemId));
    if (!item) throw new InboxError(404, "not_found", "No such Inbox item.");
    if (item.tier !== "needs_you") throw new InboxError(400, "not_answerable", "FYI items are only read.");
    if (item.state !== "open") throw new InboxError(409, "already_resolved", "That item has already been answered.");
    if (item.kind !== "catalog_request" && item.recipientId !== by.id) throw new InboxError(403, "not_owner", "Only the Run's Owner answers for it.");
    const handler = this.handlers.get(item.kind);
    if (!handler) throw new InboxError(400, "unsupported", `Items of kind ${item.kind} can't be answered yet.`);
    await handler(item, answer, by);
  }

  /** Marks an item resolved, inside the transaction that acts on its answer. */
  async resolve(tx: Tx, itemId: string, state: "answered" | "expired" | "cancelled", answer: Record<string, unknown> | null): Promise<boolean> {
    const res = await tx
      .update(schema.inboxItems)
      .set({ state, answer, resolvedAt: new Date() })
      .where(and(eq(schema.inboxItems.id, itemId), eq(schema.inboxItems.state, "open")))
      .returning({ id: schema.inboxItems.id });
    return res.length > 0;
  }

  async markRead(itemId: string, memberId: string): Promise<void> {
    await this.db.update(schema.inboxItems).set({ state: "read" }).where(and(eq(schema.inboxItems.id, itemId), eq(schema.inboxItems.recipientId, memberId), eq(schema.inboxItems.tier, "fyi")));
  }

  /** Open Needs-you items a day from expiry that haven't been warned yet. */
  async dueForWarning(now = new Date()): Promise<InboxRow[]> {
    return this.db
      .select()
      .from(schema.inboxItems)
      .where(and(eq(schema.inboxItems.tier, "needs_you"), eq(schema.inboxItems.state, "open"), isNotNull(schema.inboxItems.expiresAt), lt(schema.inboxItems.expiresAt, new Date(now.getTime() + DAY)), sql`${schema.inboxItems.warnedAt} is null`));
  }

  async markWarned(ids: string[]): Promise<void> {
    if (ids.length) await this.db.update(schema.inboxItems).set({ warnedAt: new Date() }).where(inArray(schema.inboxItems.id, ids));
  }

  async expired(now = new Date()): Promise<InboxRow[]> {
    return this.db
      .select()
      .from(schema.inboxItems)
      .where(and(eq(schema.inboxItems.tier, "needs_you"), eq(schema.inboxItems.state, "open"), isNotNull(schema.inboxItems.expiresAt), lt(schema.inboxItems.expiresAt, now)));
  }
}
