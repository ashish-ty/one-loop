import { eq, schema } from "@one-loop/db";
import { can } from "@one-loop/domain";
import type { AppDeps } from "../context.js";
import { saveLoopVersion } from "../loops/save-version.js";
import { visibleTo } from "../loops/service.js";
import { OUTCOME_KIND, recordOutcome, type DraftActionOutcome } from "./draft-outcomes.js";
import { saveDraftedLoop } from "./loop-drafts.js";
import { GrillingError } from "./service.js";

/**
 * Draft actions (ADR 0036): what one-loop offers on a Grilling draft and carries out itself,
 * only when the Member clicks. A registry keyed by the reply's kind decides the offers;
 * Grilling never names or performs them.
 */

export { outcomeText, type DraftActionOutcome } from "./draft-outcomes.js";

type Role = "contributor" | "builder" | "admin";
type Home = "starter" | "catalog" | "personal";

/** One button on a draft's card: run on the server, or, with href or send, handled by the page. */
export interface DraftActionOffer {
  id: string;
  label: string;
  primary?: boolean;
  /** A page to open instead of running anything. */
  href?: string;
  /** A message to send Grilling instead of running anything. */
  send?: string;
}


export type DraftCardState = "live" | "superseded" | "invalid" | "done";

export interface DraftCard {
  state: DraftCardState;
  actions: DraftActionOffer[];
  errors: string[];
  outcome: DraftActionOutcome | null;
  /** The Loop this Conversation saved, which a later draft may update. */
  savedLoop: { id: string; name: string } | null;
}

export interface CardMessage {
  id: string;
  role: string;
  kind: string;
  text: string;
  data: Record<string, unknown> | null;
}

export interface CardInput {
  conversationId: string;
  kind: string;
  role: Role;
  messages: CardMessage[];
  /** The Conversation's pinned Loop, which a Loop builder Conversation edits. */
  pinned: { id: string; name: string; home: Home } | null;
}


interface KindActions {
  /** Whether a draft is good enough to act on, and if not, why. */
  errors(data: Record<string, unknown> | null): string[];
  offers(ctx: { conversationId: string; role: Role; saved: { id: string; name: string } | null }): DraftActionOffer[];
  fix(errors: string[]): DraftActionOffer;
}

const loopDraftActions: KindActions = {
  errors(data) {
    const errors = Array.isArray(data?.errors) ? data.errors.filter((e): e is string => typeof e === "string") : [];
    if (errors.length) return errors;
    return data?.definition ? [] : ["The draft isn't a valid Loop."];
  },
  offers({ conversationId, role, saved }) {
    return [
      ...(saved ? [{ id: "update_saved", label: `Update ${saved.name}`, primary: true }] : []),
      { id: "save_personal", label: saved ? "Save as new personal Loop" : "Save as personal Loop", ...(saved ? {} : { primary: true }) },
      ...(can(role, "loop.publish") ? [{ id: "publish_catalog", label: saved ? "Save as new in the Catalog" : "Publish to catalog" }] : []),
      { id: "open_in_builder", label: "Open in builder", href: `/loops/new?conversation=${conversationId}` },
    ];
  },
  fix(errors) {
    return { id: "ask_to_fix", label: "Ask Grilling to fix", send: `Your Loop draft doesn't validate. Fix it and send the whole draft again:\n${errors.map((e) => `- ${e}`).join("\n")}` };
  },
};

const REGISTRY: Partial<Record<string, KindActions>> = { loop_draft: loopDraftActions };

/** The actions one-loop carries out on the server, by kind; the rest are links or messages. */
const RUNNABLE: Record<string, readonly string[]> = { loop_draft: ["save_personal", "publish_catalog", "update_saved"] };

function outcomeOf(m: CardMessage): (DraftActionOutcome & { messageId: string | null }) | null {
  if (m.role !== "system" || m.kind !== OUTCOME_KIND || !m.data) return null;
  return m.data as unknown as DraftActionOutcome & { messageId: string | null };
}

/** Each draft's card: only the newest valid draft is live; older ones are superseded, saved ones done. */
export function draftCards(input: CardInput): Record<string, DraftCard> {
  const outcomes = input.messages.map(outcomeOf).filter((o): o is NonNullable<typeof o> => o !== null);
  const last = outcomes.at(-1);
  const pinnedSaved = input.kind === "loop_builder" && input.pinned && input.pinned.home !== "starter" ? { id: input.pinned.id, name: input.pinned.name } : null;
  const saved = last ? { id: last.loopId, name: last.loopName } : pinnedSaved;
  const drafts = input.messages.filter((m) => m.role === "grilling" && REGISTRY[m.kind]);
  const newest = drafts.at(-1)?.id;
  const newestValid = drafts.filter((m) => REGISTRY[m.kind]!.errors(m.data).length === 0).at(-1)?.id;
  const cards: Record<string, DraftCard> = {};
  for (const m of drafts) {
    const kind = REGISTRY[m.kind]!;
    const errors = kind.errors(m.data);
    const outcome = [...outcomes].reverse().find((o) => o.messageId === m.id) ?? null;
    const base = { errors, outcome: outcome ? { action: outcome.action, loopId: outcome.loopId, loopName: outcome.loopName, version: outcome.version, home: outcome.home } : null, savedLoop: saved };
    if (outcome) cards[m.id] = { ...base, state: "done", actions: [] };
    else if (errors.length) cards[m.id] = { ...base, state: m.id === newest ? "invalid" : "superseded", actions: m.id === newest ? [kind.fix(errors)] : [] };
    else if (m.id === newestValid) cards[m.id] = { ...base, state: "live", actions: kind.offers({ conversationId: input.conversationId, role: input.role, saved }) };
    else cards[m.id] = { ...base, state: "superseded", actions: [] };
  }
  return cards;
}


async function pinnedOf(deps: AppDeps, loopId: string | null): Promise<CardInput["pinned"]> {
  if (!loopId) return null;
  const [l] = await deps.db.select({ id: schema.loops.id, name: schema.loops.name, home: schema.loops.home }).from(schema.loops).where(eq(schema.loops.id, loopId));
  return l ?? null;
}

type ConversationView = Awaited<ReturnType<AppDeps["grilling"]["get"]>>;

/** The cards for a Conversation as the Member sees it. */
export async function cardsFor(deps: AppDeps, view: ConversationView, role: Role): Promise<Record<string, DraftCard>> {
  const c = view.conversation;
  return draftCards({ conversationId: c.id, kind: c.kind, role, messages: view.messages, pinned: c.kind === "loop_builder" ? await pinnedOf(deps, c.pinnedLoopId) : null });
}


/** Adds the draft as a new version of the Loop this Conversation saved. */
async function updateSaved(deps: AppDeps, conversationId: string, kind: string, member: { id: string; role: Role }, loopId: string, definition: unknown): Promise<DraftActionOutcome> {
  const [loop] = await deps.db.select().from(schema.loops).where(eq(schema.loops.id, loopId));
  if (!loop || !visibleTo(loop, member)) throw new GrillingError(404, "loop_not_found", "The Loop this Conversation saved is gone. Save the draft as a new Loop.");
  const saved = await saveLoopVersion(deps.db, loop, member, definition, "Drafted with Grilling");
  if (!saved.ok) throw new GrillingError(saved.status, saved.code, saved.message);
  // A Raise Conversation's Brief moves to the new version.
  if (kind === "raise") await deps.grilling.pinLoop(conversationId, member, loop.id);
  const name = (definition as { name?: string }).name ?? loop.name;
  return { action: "update_saved", loopId: loop.id, loopName: name, version: saved.version, home: loop.home };
}

/** Carries out a Draft action the Member clicked, after checking the draft and their rights again. */
export async function runDraftAction(deps: AppDeps, conversationId: string, messageId: string, action: string, member: { id: string; role: Role }): Promise<{ card: DraftCard; outcome: DraftActionOutcome }> {
  const view = await deps.grilling.get(conversationId, member);
  const message = view.messages.find((m) => m.id === messageId);
  const card = (await cardsFor(deps, view, member.role))[messageId];
  if (!message || !card) throw new GrillingError(404, "no_draft", "There's no such draft in this Conversation.");
  if (card.state !== "live") throw new GrillingError(409, `draft_${card.state}`, card.state === "done" ? "This draft is already saved." : card.state === "invalid" ? "This draft doesn't validate yet; ask Grilling to fix it." : "A newer draft replaced this one. Use the newest draft.");
  const offer = card.actions.find((a) => a.id === action);
  if (!offer || !RUNNABLE[message.kind]?.includes(action)) throw new GrillingError(400, "unknown_action", `This draft has no action ${action}.`);
  if (!can(member.role, "loop.savePersonal")) throw new GrillingError(403, "forbidden", "You can't save Loops.");
  const definition = (message.data as { definition?: unknown }).definition;
  let outcome: DraftActionOutcome;
  if (action === "update_saved") {
    outcome = await updateSaved(deps, conversationId, view.conversation.kind, member, card.savedLoop!.id, definition);
  } else {
    const home = action === "publish_catalog" ? "catalog" : "personal";
    const saved = await saveDraftedLoop(deps, conversationId, member, home, definition, { record: false });
    outcome = { action, loopId: saved.loopId, loopName: saved.name, version: saved.version, home };
  }
  await recordOutcome(deps, conversationId, messageId, outcome);
  return { card: { ...card, state: "done", actions: [], outcome }, outcome };
}
