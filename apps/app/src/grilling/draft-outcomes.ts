import { schema } from "@one-loop/db";
import type { AppDeps } from "../context.js";

/** A system message recording a Draft action's outcome (ADR 0036). */
export const OUTCOME_KIND = "draft_action";

export interface DraftActionOutcome {
  action: string;
  loopId: string;
  loopName: string;
  version: number;
  home: "starter" | "catalog" | "personal";
}

/** How an outcome reads in the transcript, for the Member and for Grilling's next turn. */
export function outcomeText(o: DraftActionOutcome): string {
  if (o.action === "update_saved") return `Updated Loop ${o.loopName} to v${o.version}.`;
  if (o.home === "catalog") return `Published Loop ${o.loopName} v${o.version} to the Catalog.`;
  return `Saved Loop ${o.loopName} v${o.version} as a personal Loop.`;
}

/** Records the outcome in the Conversation; messageId is the draft it came from, if one. */
export async function recordOutcome(deps: AppDeps, conversationId: string, messageId: string | null, outcome: DraftActionOutcome): Promise<void> {
  await deps.db.insert(schema.conversationMessages).values({ conversationId, role: "system", kind: OUTCOME_KIND, text: outcomeText(outcome), data: { ...outcome, messageId } });
}
