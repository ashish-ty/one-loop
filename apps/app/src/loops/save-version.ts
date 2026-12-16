import { and, eq, schema, type Db } from "@one-loop/db";
import { can } from "@one-loop/domain";
import { audit } from "../audit.js";
import { deploys, holdBriefs, raiseCatalogRequest } from "./catalog.js";
import { appendVersion, checkDefinition, nameTaken, type LoopRow } from "./service.js";

type Role = "contributor" | "builder" | "admin";
export const DEFAULT_GRILLING = "optional";
export const GRILLING_REFUSAL = "Only Builders and Admins set a Loop's Grilling setting.";

/** Why saving a new version of this Loop is refused, if it is. Starter Loops are read-only for everyone. */
export function saveRefusal(loop: LoopRow, me: { id: string; role: Role }): string | null {
  if (loop.home === "starter") return "Starter Loops are read-only. Copy to edit.";
  if (loop.home === "personal" && loop.ownerId !== me.id) return "Only its owner saves a Personal Loop.";
  if (loop.home === "catalog" && !can(me.role, "loop.publish")) return "Only Builders and Admins edit Catalog Loops.";
  return null;
}

export type SaveVersionResult =
  | { ok: true; version: number; warnings: string[]; catalogRequestId: string | null }
  | { ok: false; status: number; code: string; message: string; errors?: string[] };

/** Saves a new version of a Loop the Member may edit, with the same checks wherever it's saved from. */
export async function saveLoopVersion(db: Db, loop: LoopRow, me: { id: string; role: Role }, definition: unknown, note?: string): Promise<SaveVersionResult> {
  const refusal = saveRefusal(loop, me);
  if (refusal) return { ok: false, status: 403, code: "forbidden", message: refusal };
  const checked = await checkDefinition(db, definition);
  if (!checked.definition || checked.errors.length) return { ok: false, status: 400, code: "invalid_loop", message: checked.errors.join(" "), errors: checked.errors };
  const def = checked.definition;
  if (!can(me.role, "loop.setGrilling")) {
    const [before] = await db.select({ definition: schema.loopVersions.definition }).from(schema.loopVersions).where(and(eq(schema.loopVersions.loopId, loop.id), eq(schema.loopVersions.version, loop.latestVersion)));
    if (def.grilling !== ((before?.definition as { grilling?: string } | undefined)?.grilling ?? DEFAULT_GRILLING)) return { ok: false, status: 403, code: "forbidden", message: GRILLING_REFUSAL };
  }
  if (await nameTaken(db, def.name, loop.home, loop.ownerId, loop.id)) return { ok: false, status: 409, code: "name_taken", message: `A Loop named ${def.name} already exists there.` };
  const version = await db.transaction((tx) => appendVersion(tx, loop.id, def, me.id, note));
  await audit(db, { actorId: me.id, action: "loop.saved", recordType: "loop", recordId: loop.id, details: { name: def.name, version: version.version } });
  const catalogRequestId = deploys(def) ? await raiseCatalogRequest(db, loop, version.id, me) : null;
  if (catalogRequestId) await holdBriefs(db, loop.id);
  return { ok: true, version: version.version, warnings: checked.warnings, catalogRequestId };
}
