import { and, desc, eq, schema } from "@one-loop/db";
import { can } from "@one-loop/domain";
import { audit } from "../audit.js";
import type { AppDeps } from "../context.js";
import { deploys, holdBriefs, raiseCatalogRequest } from "../loops/catalog.js";
import { checkDefinition, createLoop, nameTaken } from "../loops/service.js";
import { recordOutcome } from "./draft-outcomes.js";
import { GrillingError } from "./service.js";

type Member = { id: string; role: "contributor" | "builder" | "admin" };

/** The latest Loop draft Grilling wrote in this Conversation, and its message. */
export async function latestDraft(deps: AppDeps, conversationId: string): Promise<{ messageId: string; definition: unknown } | null> {
  const [m] = await deps.db
    .select({ id: schema.conversationMessages.id, data: schema.conversationMessages.data })
    .from(schema.conversationMessages)
    .where(and(eq(schema.conversationMessages.conversationId, conversationId), eq(schema.conversationMessages.kind, "loop_draft")))
    .orderBy(desc(schema.conversationMessages.at))
    .limit(1);
  const definition = (m?.data as { definition?: unknown } | null)?.definition;
  return m && definition ? { messageId: m.id, definition } : null;
}

/**
 * Saves a drafted Loop: anyone as Personal, Builders and Admins to the Catalog. From a Raise
 * Conversation, the Conversation then pins it and its Brief moves to the saved version. Unless
 * the caller records it itself (a Draft action does), the outcome goes into the transcript.
 */
export async function saveDraftedLoop(
  deps: AppDeps,
  conversationId: string,
  member: Member,
  home: "personal" | "catalog",
  definition?: unknown,
  opts: { record?: boolean } = {},
): Promise<{ loopId: string; version: number; name: string; conversationKind: string }> {
  const { conversation } = await deps.grilling.get(conversationId, member);
  if (home === "catalog" && !can(member.role, "loop.publish")) throw new GrillingError(403, "forbidden", "Only Builders and Admins publish to the Catalog.");
  const latest = definition === undefined ? await latestDraft(deps, conversationId) : null;
  const raw = definition ?? latest?.definition;
  if (!raw) throw new GrillingError(409, "no_draft", "Grilling hasn't drafted a Loop yet.");
  const checked = await checkDefinition(deps.db, raw);
  if (!checked.definition || checked.errors.length) throw new GrillingError(400, "invalid_loop", checked.errors.join(" "));
  if (!can(member.role, "loop.setGrilling") && checked.definition.grilling !== "optional") throw new GrillingError(403, "forbidden", "Only Builders and Admins set a Loop's Grilling setting.");
  if (await nameTaken(deps.db, checked.definition.name, home, member.id)) throw new GrillingError(409, "name_taken", `A Loop named ${checked.definition.name} already exists there.`);
  const { loop, version } = await createLoop(deps.db, home, checked.definition, member.id, home === "personal" ? member.id : null, undefined, "Drafted with Grilling");
  await audit(deps.db, { actorId: member.id, action: "loop.created", recordType: "loop", recordId: loop.id, details: { name: loop.name, home, version: version.version, conversationId } });
  if (conversation.kind === "raise") await deps.grilling.pinLoop(conversationId, member, loop.id);
  // A Personal Loop that deploys waits for a Builder to publish it; so does its Brief.
  if (home === "personal" && deploys(checked.definition) && (await raiseCatalogRequest(deps.db, loop, version.id, member))) await holdBriefs(deps.db, loop.id);
  if (opts.record !== false) {
    await recordOutcome(deps, conversationId, latest?.messageId ?? null, { action: home === "catalog" ? "publish_catalog" : "save_personal", loopId: loop.id, loopName: loop.name, version: version.version, home });
  }
  return { loopId: loop.id, version: version.version, name: loop.name, conversationKind: conversation.kind };
}
