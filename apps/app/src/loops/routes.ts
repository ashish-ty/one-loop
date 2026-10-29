import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { can, exportLoopYaml, importLoopYaml, loopDefinitionSchema, type LoopDefinition } from "@one-loop/domain";
import { and, eq, inArray, schema, sql } from "@one-loop/db";
import { audit } from "../audit.js";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { deploys, holdBriefs, openRequestFor, raiseCatalogRequest } from "./catalog.js";
import { appendVersion, checkDefinition, createLoop, listVisible, loopResolver, nameTaken, versionsOf, visibleTo, type LoopRow } from "./service.js";

const idParams = z.object({ id: z.string().uuid() });
const DEFAULT_GRILLING = "optional";
const GRILLING_REFUSAL = "Only Builders and Admins set a Loop's Grilling setting.";
const versionParams = idParams.extend({ version: z.coerce.number().int().min(1) });

function summary(loop: LoopRow, definition: Record<string, unknown>, savedAt: Date) {
  const d = loopDefinitionSchema.parse(definition);
  return {
    id: loop.id,
    name: loop.name,
    home: loop.home,
    ownerId: loop.ownerId,
    hidden: loop.hidden,
    latestVersion: loop.latestVersion,
    description: d.description,
    grilling: d.grilling,
    inputs: d.inputs,
    stepCount: d.steps.length,
    savedAt,
  };
}

/** Who may save a new version of this Loop. Starter Loops are read-only for everyone. */
function saveRefusal(loop: LoopRow, me: { id: string; role: "contributor" | "builder" | "admin" }): string | null {
  if (loop.home === "starter") return "Starter Loops are read-only. Copy to edit.";
  if (loop.home === "personal" && loop.ownerId !== me.id) return "Only its owner saves a Personal Loop.";
  if (loop.home === "catalog" && !can(me.role, "loop.publish")) return "Only Builders and Admins edit Catalog Loops.";
  return null;
}

export async function loopRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const { db } = deps;

  async function load(id: string) {
    const [loop] = await db.select().from(schema.loops).where(eq(schema.loops.id, id));
    return loop ?? null;
  }

  async function loadVersion(loopId: string, version: number) {
    const [v] = await db.select().from(schema.loopVersions).where(and(eq(schema.loopVersions.loopId, loopId), eq(schema.loopVersions.version, version)));
    return v ?? null;
  }

  r.get("/api/loops", { config: { access: "member" } }, async (req) => {
    const rows = await listVisible(db, member(req));
    return { loops: rows.map((x) => summary(x.loop, x.definition, x.savedAt)) };
  });

  r.post("/api/loops/validate", { config: { access: "member" }, schema: { body: z.object({ definition: z.unknown() }) } }, async (req) => {
    const { errors, warnings } = await checkDefinition(db, req.body.definition);
    return { errors, warnings };
  });

  r.get("/api/loops/:id", { config: { access: "member" }, schema: { params: idParams } }, async (req, reply) => {
    const me = member(req);
    const loop = await load(req.params.id);
    // A Builder deciding a Catalog request may open the requested Personal Loop.
    const request = loop ? await openRequestFor(db, loop.id) : null;
    const deciding = Boolean(request) && can(me.role, "loop.publish");
    if (!loop || (!visibleTo(loop, me) && !deciding)) return fail(reply, 404, "not_found", "No such Loop.");
    const [myItem] = request
      ? await db.select({ id: schema.inboxItems.id }).from(schema.inboxItems).where(and(eq(schema.inboxItems.catalogRequestId, request.id), eq(schema.inboxItems.recipientId, me.id), eq(schema.inboxItems.state, "open")))
      : [];
    const versions = await versionsOf(db, loop.id);
    const latest = versions[0]!;
    const pinned = await db
      .select({ versionId: schema.runs.loopVersionId, n: sql<number>`count(*)::int` })
      .from(schema.runs)
      .where(inArray(schema.runs.loopVersionId, versions.map((x) => x.v.id)))
      .groupBy(schema.runs.loopVersionId);
    const [source] = loop.copiedFromVersionId
      ? await db
          .select({ name: schema.loops.name, version: schema.loopVersions.version, loopId: schema.loops.id })
          .from(schema.loopVersions)
          .innerJoin(schema.loops, eq(schema.loops.id, schema.loopVersions.loopId))
          .where(eq(schema.loopVersions.id, loop.copiedFromVersionId))
      : [];
    return {
      loop: summary(loop, latest.v.definition, latest.v.savedAt),
      definition: latest.v.definition,
      copiedFrom: source ? { loopId: source.loopId, name: source.name, version: source.version } : null,
      catalogRequest: request ? { id: request.id, state: request.state, itemId: myItem?.id ?? null, mine: request.requesterId === me.id } : null,
      versions: versions.map((x) => ({ version: x.v.version, savedByUsername: x.savedByUsername ?? "one-loop", savedAt: x.v.savedAt, note: x.v.note, runsPinned: pinned.find((p) => p.versionId === x.v.id)?.n ?? 0 })),
    };
  });

  r.get("/api/loops/:id/versions/:version", { config: { access: "member" }, schema: { params: versionParams } }, async (req, reply) => {
    const loop = await load(req.params.id);
    if (!loop || !visibleTo(loop, member(req))) return fail(reply, 404, "not_found", "No such Loop.");
    const v = await loadVersion(loop.id, req.params.version);
    if (!v) return fail(reply, 404, "not_found", "No such version.");
    return { version: v.version, definition: v.definition, savedAt: v.savedAt, versionId: v.id };
  });

  r.post("/api/loops", { config: { access: "loop.savePersonal" }, schema: { body: z.object({ home: z.enum(["personal", "catalog"]), definition: z.unknown() }) } }, async (req, reply) => {
    const me = member(req);
    if (req.body.home === "catalog" && !can(me.role, "loop.publish")) return fail(reply, 403, "forbidden", "Only Builders and Admins publish to the Catalog.");
    const checked = await checkDefinition(db, req.body.definition);
    if (!checked.definition || checked.errors.length) return reply.code(400).send({ error: "invalid_loop", message: checked.errors.join(" "), errors: checked.errors });
    if (!can(me.role, "loop.setGrilling") && checked.definition.grilling !== DEFAULT_GRILLING) return fail(reply, 403, "forbidden", GRILLING_REFUSAL);
    if (await nameTaken(db, checked.definition.name, req.body.home, me.id)) return fail(reply, 409, "name_taken", `A Loop named ${checked.definition.name} already exists there.`);
    const { loop, version } = await createLoop(db, req.body.home, checked.definition, me.id, req.body.home === "personal" ? me.id : null);
    await audit(db, { actorId: me.id, action: "loop.created", recordType: "loop", recordId: loop.id, details: { name: loop.name, home: loop.home, version: version.version } });
    const catalogRequestId = deploys(checked.definition) ? await raiseCatalogRequest(db, loop, version.id, me) : null;
    return reply.code(201).send({ id: loop.id, version: version.version, warnings: checked.warnings, catalogRequestId });
  });

  // Starter Loops can't be edited, only copied; any Loop can be copied into a new one.
  r.post("/api/loops/:id/copy", { config: { access: "loop.savePersonal" }, schema: { params: idParams, body: z.object({ home: z.enum(["personal", "catalog"]).default("personal") }) } }, async (req, reply) => {
    const me = member(req);
    if (req.body.home === "catalog" && !can(me.role, "loop.publish")) return fail(reply, 403, "forbidden", "Only Builders and Admins publish to the Catalog.");
    const loop = await load(req.params.id);
    if (!loop || !visibleTo(loop, me)) return fail(reply, 404, "not_found", "No such Loop.");
    const [version] = await db.select().from(schema.loopVersions).where(and(eq(schema.loopVersions.loopId, loop.id), eq(schema.loopVersions.version, loop.latestVersion)));
    const def = version!.definition as unknown as LoopDefinition;
    let name = `${loop.name} (copy)`;
    for (let n = 2; await nameTaken(db, name, req.body.home, me.id); n++) name = `${loop.name} (copy ${n})`;
    const { loop: copy } = await createLoop(db, req.body.home, { ...def, name }, me.id, req.body.home === "personal" ? me.id : null, version!.id, `Copied from ${loop.name} v${version!.version}`);
    await audit(db, { actorId: me.id, action: "loop.copied", recordType: "loop", recordId: copy.id, details: { from: loop.id, version: version!.version, name } });
    return reply.code(201).send({ id: copy.id, name });
  });

  r.post("/api/loops/:id/versions", { config: { access: "loop.savePersonal" }, schema: { params: idParams, body: z.object({ definition: z.unknown() }) } }, async (req, reply) => {
    const me = member(req);
    const loop = await load(req.params.id);
    if (!loop || !visibleTo(loop, me)) return fail(reply, 404, "not_found", "No such Loop.");
    const refusal = saveRefusal(loop, me);
    if (refusal) return fail(reply, 403, "forbidden", refusal);
    const checked = await checkDefinition(db, req.body.definition);
    if (!checked.definition || checked.errors.length) return reply.code(400).send({ error: "invalid_loop", message: checked.errors.join(" "), errors: checked.errors });
    const def = checked.definition;
    if (!can(me.role, "loop.setGrilling")) {
      const before = (await loadVersion(loop.id, loop.latestVersion))?.definition as { grilling?: string } | undefined;
      if (def.grilling !== (before?.grilling ?? DEFAULT_GRILLING)) return fail(reply, 403, "forbidden", GRILLING_REFUSAL);
    }
    if (await nameTaken(db, def.name, loop.home, loop.ownerId, loop.id)) return fail(reply, 409, "name_taken", `A Loop named ${def.name} already exists there.`);
    const version = await db.transaction((tx) => appendVersion(tx, loop.id, def, me.id));
    await audit(db, { actorId: me.id, action: "loop.saved", recordType: "loop", recordId: loop.id, details: { name: def.name, version: version.version } });
    const catalogRequestId = deploys(def) ? await raiseCatalogRequest(db, loop, version.id, me) : null;
    if (catalogRequestId) await holdBriefs(db, loop.id);
    return { version: version.version, warnings: checked.warnings, catalogRequestId };
  });

  r.get("/api/loops/:id/versions/:version/export", { config: { access: "loop.importExport" }, schema: { params: versionParams } }, async (req, reply) => {
    const loop = await load(req.params.id);
    if (!loop || !visibleTo(loop, member(req))) return fail(reply, 404, "not_found", "No such Loop.");
    const v = await loadVersion(loop.id, req.params.version);
    if (!v) return fail(reply, 404, "not_found", "No such version.");
    const file = `${loop.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-v${v.version}.yaml`;
    return reply
      .header("content-type", "application/yaml; charset=utf-8")
      .header("content-disposition", `attachment; filename="${file}"`)
      .send(exportLoopYaml(loopDefinitionSchema.parse(v.definition)));
  });

  r.post("/api/loops/import", { config: { access: "loop.importExport" }, schema: { body: z.object({ yaml: z.string().max(1_000_000) }) } }, async (req, reply) => {
    const me = member(req);
    const res = importLoopYaml(req.body.yaml, await loopResolver(db));
    if (!res.ok) return reply.code(400).send({ error: "invalid_loop", message: res.errors.join(" "), errors: res.errors });
    const def: LoopDefinition = res.definition;
    const [existing] = await db
      .select()
      .from(schema.loops)
      .where(and(inArray(schema.loops.home, ["starter", "catalog"]), sql`lower(${schema.loops.name}) = lower(${def.name})`));
    if (existing?.home === "starter") return fail(reply, 409, "starter_name", `${def.name} is a Starter Loop's name; rename the Loop before importing.`);
    if (existing) {
      const version = await db.transaction((tx) => appendVersion(tx, existing.id, def, me.id, "imported"));
      await audit(db, { actorId: me.id, action: "loop.imported", recordType: "loop", recordId: existing.id, details: { name: def.name, version: version.version } });
      return { id: existing.id, version: version.version, created: false, warnings: res.warnings };
    }
    const { loop, version } = await createLoop(db, "catalog", def, me.id, null);
    await audit(db, { actorId: me.id, action: "loop.imported", recordType: "loop", recordId: loop.id, details: { name: def.name, version: version.version } });
    return reply.code(201).send({ id: loop.id, version: version.version, created: true, warnings: res.warnings });
  });

  r.patch("/api/loops/:id/hidden", { config: { access: "loop.hideStarter" }, schema: { params: idParams, body: z.object({ hidden: z.boolean() }) } }, async (req, reply) => {
    const loop = await load(req.params.id);
    if (!loop || loop.home !== "starter") return fail(reply, 404, "not_found", "Only Starter Loops can be hidden.");
    await db.update(schema.loops).set({ hidden: req.body.hidden }).where(eq(schema.loops.id, loop.id));
    await audit(db, { actorId: member(req).id, action: req.body.hidden ? "loop.hidden" : "loop.shown", recordType: "loop", recordId: loop.id, details: { name: loop.name } });
    return { ok: true };
  });
}
