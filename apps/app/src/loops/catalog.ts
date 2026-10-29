import { and, eq, inArray, isNull, lt, schema, sql, type Db } from "@one-loop/db";
import { can, flattenSteps, type LoopDefinition } from "@one-loop/domain";
import { audit } from "../audit.js";
import type { AppDeps } from "../context.js";
import { InboxError, type InboxRow } from "../inbox/service.js";
import { QUEUES } from "../jobs.js";
import type { Tx } from "../runs/events.js";
import { checkDefinition, createLoop, nameTaken } from "./service.js";

const DAY = 86_400_000;
export const CATALOG_REQUEST_DAYS = 7;
export const WAITING = "waiting for catalog";

type RequestRow = typeof schema.catalogRequests.$inferSelect;

/** A deploy step is what a Personal Loop can't have on an Environment's allow list. */
export function deploys(def: LoopDefinition): boolean {
  return flattenSteps(def).some(({ step }) => step.gated.some((g) => g.action === "deploy"));
}

/**
 * Saving a Personal Loop with a deploy step raises a Catalog request: a Needs-you item for
 * every Builder and Admin (ADR 0025). Saving again while it's open points it at the new version.
 */
export async function raiseCatalogRequest(db: Db | Tx, loop: { id: string; name: string; home: string }, versionId: string, requester: { id: string; displayName?: string }): Promise<string | null> {
  if (loop.home !== "personal") return null;
  const [open] = await db.select().from(schema.catalogRequests).where(and(eq(schema.catalogRequests.loopId, loop.id), eq(schema.catalogRequests.state, "open")));
  if (open) {
    await db.update(schema.catalogRequests).set({ loopVersionId: versionId }).where(eq(schema.catalogRequests.id, open.id));
    return open.id;
  }
  const expiresAt = new Date(Date.now() + CATALOG_REQUEST_DAYS * DAY);
  const [req] = await db.insert(schema.catalogRequests).values({ loopId: loop.id, loopVersionId: versionId, requesterId: requester.id, expiresAt }).returning();
  const [who] = await db.select({ name: schema.members.displayName }).from(schema.members).where(eq(schema.members.id, requester.id));
  const deciders = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(and(inArray(schema.members.role, ["builder", "admin"]), isNull(schema.members.removedAt), sql`${schema.members.id} <> ${requester.id}`));
  for (const d of deciders) {
    await db.insert(schema.inboxItems).values({
      recipientId: d.id,
      tier: "needs_you",
      kind: "catalog_request",
      catalogRequestId: req!.id,
      state: "open",
      payload: { requestId: req!.id, loopId: loop.id, loopName: loop.name, requester: who?.name ?? "A Member" },
      expiresAt,
    });
  }
  return req!.id;
}

/** Briefs on any version of this Personal Loop wait for the Catalog. */
export async function holdBriefs(db: Db | Tx, loopId: string): Promise<void> {
  await db.execute(sql`
    update briefs set state = ${WAITING}
    where state = 'pending' and loop_version_id in (select id from loop_versions where loop_id = ${loopId})`);
}

/** Closes every copy of the request: the one acted on is answered, the rest cancelled. */
async function closeItems(tx: Tx, requestId: string, actedItemId: string | null, state: "answered" | "expired", answer: Record<string, unknown> | null): Promise<void> {
  const now = new Date();
  await tx
    .update(schema.inboxItems)
    .set({ state: sql`case when ${schema.inboxItems.id} = ${actedItemId} then ${state} else ${state === "expired" ? "expired" : "cancelled"} end`, answer, resolvedAt: now })
    .where(and(eq(schema.inboxItems.catalogRequestId, requestId), eq(schema.inboxItems.state, "open")));
}

export function registerCatalogRequests(deps: AppDeps): { lapse: (now?: Date) => Promise<number> } {
  const { db } = deps;

  async function decide(item: InboxRow, answer: Record<string, unknown>, by: { id: string; role: string }): Promise<void> {
    if (!can(by.role as "builder", "loop.publish")) throw new InboxError(403, "forbidden", "Only Builders and Admins decide Catalog requests.");
    const action = answer.action;
    if (action !== "publish" && action !== "turn_down") throw new InboxError(400, "bad_answer", "Publish or turn down the request.");
    const note = typeof answer.note === "string" ? answer.note.trim() : "";
    if (action === "turn_down" && !note) throw new InboxError(400, "note_required", "Turning a request down needs a note for the Member.");
    let published: { id: string; version: number; name: string } | null = null;
    await db.transaction(async (tx) => {
      const [req] = await tx.select().from(schema.catalogRequests).where(eq(schema.catalogRequests.id, item.catalogRequestId!)).for("update");
      if (!req || req.state !== "open") throw new InboxError(409, "already_resolved", "Someone already decided this request.");
      const [loop] = await tx.select().from(schema.loops).where(eq(schema.loops.id, req.loopId));
      if (action === "publish") {
        const [version] = await tx.select().from(schema.loopVersions).where(eq(schema.loopVersions.id, req.loopVersionId));
        // Published with the Builder's edits, if they made any.
        const checked = await checkDefinition(db, answer.definition ?? version!.definition);
        if (!checked.definition || checked.errors.length) throw new InboxError(400, "invalid_loop", checked.errors.join(" "));
        if (await nameTaken(db, checked.definition.name, "catalog", null)) throw new InboxError(409, "name_taken", `A Catalog Loop named ${checked.definition.name} already exists; rename it in the builder first.`);
        const made = await createLoop(db, "catalog", checked.definition, by.id, null, version!.id, `Published from a Catalog request for ${loop!.name}`);
        published = { id: made.loop.id, version: made.version.version, name: made.loop.name };
        await tx.update(schema.catalogRequests).set({ state: "published", decidedBy: by.id, decidedAt: new Date(), publishedLoopId: made.loop.id, note: note || null }).where(eq(schema.catalogRequests.id, req.id));
        // Waiting Briefs re-pin to the Catalog version, and their Conversations to the Catalog Loop.
        const waiting = await tx.select({ id: schema.briefs.id, conversationId: schema.briefs.conversationId }).from(schema.briefs).where(and(eq(schema.briefs.state, WAITING), inArray(schema.briefs.loopVersionId, tx.select({ id: schema.loopVersions.id }).from(schema.loopVersions).where(eq(schema.loopVersions.loopId, req.loopId)))));
        for (const b of waiting) {
          await tx.update(schema.briefs).set({ state: "pending", loopVersionId: made.version.id }).where(eq(schema.briefs.id, b.id));
          if (b.conversationId) await tx.update(schema.conversations).set({ pinnedLoopId: made.loop.id }).where(and(eq(schema.conversations.id, b.conversationId), eq(schema.conversations.pinnedLoopId, req.loopId)));
        }
      } else {
        await tx.update(schema.catalogRequests).set({ state: "turned_down", decidedBy: by.id, decidedAt: new Date(), note }).where(eq(schema.catalogRequests.id, req.id));
      }
      await closeItems(tx, req.id, item.id, "answered", { action, note: note || null });
      await deps.inbox.fyi(tx, req.requesterId, "catalog_outcome", { requestId: req.id, outcome: action === "publish" ? "published" : "turned_down", loopName: loop!.name, note: note || null, publishedLoopId: published?.id ?? null });
    });
    await audit(db, { actorId: by.id, action: action === "publish" ? "catalog_request.published" : "catalog_request.turned_down", recordType: "catalog_request", recordId: item.catalogRequestId!, details: { note: note || null, publishedLoopId: (published as { id: string } | null)?.id ?? null } });
  }

  deps.inbox.onAnswer("catalog_request", decide);

  /** An unanswered request lapses after 7 days, which counts as a turn-down. */
  async function lapse(now = new Date()): Promise<number> {
    const due: RequestRow[] = await db.select().from(schema.catalogRequests).where(and(eq(schema.catalogRequests.state, "open"), lt(schema.catalogRequests.expiresAt, now)));
    for (const req of due) {
      await db.transaction(async (tx) => {
        const [loop] = await tx.select({ name: schema.loops.name }).from(schema.loops).where(eq(schema.loops.id, req.loopId));
        await tx.update(schema.catalogRequests).set({ state: "lapsed", decidedAt: now, note: "Nobody decided it within 7 days." }).where(eq(schema.catalogRequests.id, req.id));
        await closeItems(tx, req.id, null, "expired", null);
        await deps.inbox.fyi(tx, req.requesterId, "catalog_outcome", { requestId: req.id, outcome: "lapsed", loopName: loop?.name ?? "", note: "Nobody decided it within 7 days." });
      });
    }
    return due.length;
  }

  deps.engine.workers.push(async () => {
    await deps.jobs.work(QUEUES.catalogLapse, () => lapse().then(() => undefined));
    await deps.jobs.schedule(QUEUES.catalogLapse, "*/10 * * * *");
  });

  return { lapse };
}

/** The open request on a Loop, for the builder's banner. */
export async function openRequestFor(db: Db, loopId: string): Promise<RequestRow | null> {
  const [req] = await db.select().from(schema.catalogRequests).where(and(eq(schema.catalogRequests.loopId, loopId), eq(schema.catalogRequests.state, "open")));
  return req ?? null;
}
