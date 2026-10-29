import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { SECRET_NAME, validateWorkspace, workspaceInputSchema, type WorkspaceDef } from "@one-loop/domain";
import { and, desc, eq, inArray, schema, type Db } from "@one-loop/db";
import { audit } from "../audit.js";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { allocatableCapacity } from "../instance/capacity.js";
import { MIN_SECRET_LENGTH } from "../secrets/store.js";
import { definitionHash } from "./hash.js";

const idParams = z.object({ id: z.string().uuid() });
type Snap = typeof schema.snapshots.$inferSelect;

function snapView(s: Snap | undefined) {
  if (!s) return null;
  return { id: s.id, state: s.state, trigger: s.trigger, failedStation: s.failedStation, createdAt: s.createdAt, finishedAt: s.finishedAt, pruned: Boolean(s.prunedAt) };
}

/** The Workspace's Snapshot state as its top bar shows it. */
export async function snapshotSummary(db: Db, workspaceId: string) {
  const rows = await db.select().from(schema.snapshots).where(eq(schema.snapshots.workspaceId, workspaceId)).orderBy(desc(schema.snapshots.createdAt)).limit(50);
  const latest = rows[0];
  const lastGood = rows.find((s) => s.state === "good" && !s.prunedAt);
  const state = !latest ? "never built" : latest.state;
  return { state, latest: snapView(latest), lastGood: snapView(lastGood) };
}

async function workspaceView(db: Db, ws: typeof schema.workspaces.$inferSelect) {
  const repos = await db
    .select({ repositoryId: schema.repositories.id, dir: schema.workspaceRepositories.dir, fullPath: schema.repositories.fullPath, host: schema.repositories.host, state: schema.repositories.state, defaultBranch: schema.repositories.defaultBranch })
    .from(schema.workspaceRepositories)
    .innerJoin(schema.repositories, eq(schema.repositories.id, schema.workspaceRepositories.repositoryId))
    .where(eq(schema.workspaceRepositories.workspaceId, ws.id))
    .orderBy(schema.workspaceRepositories.position);
  return {
    id: ws.id,
    name: ws.name,
    repositories: repos,
    setupSteps: ws.setupSteps,
    startSteps: ws.startSteps,
    services: ws.services,
    ports: ws.ports,
    cpus: ws.cpus,
    memoryMb: ws.memoryMb,
    diskGb: ws.diskGb,
    checkCommand: ws.checkCommand,
    updatedAt: ws.updatedAt,
    snapshot: await snapshotSummary(db, ws.id),
    runsUsing: 0,
  };
}

export async function workspaceRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const { db } = deps;

  async function check(def: WorkspaceDef): Promise<string[]> {
    const problems = validateWorkspace(def, await allocatableCapacity(deps));
    if (def.repositories.length) {
      const found = await db.select({ id: schema.repositories.id }).from(schema.repositories).where(inArray(schema.repositories.id, def.repositories.map((x) => x.repositoryId)));
      if (found.length !== new Set(def.repositories.map((x) => x.repositoryId)).size) problems.push("A chosen Repository isn't connected.");
    }
    return problems;
  }

  async function save(def: WorkspaceDef, id: string | null, actorId: string): Promise<{ id: string; rebuilt: boolean }> {
    const hash = definitionHash(def);
    const values = {
      name: def.name,
      setupSteps: def.setupSteps,
      startSteps: def.startSteps,
      services: def.services,
      ports: def.ports,
      cpus: def.cpus,
      memoryMb: def.memoryMb,
      diskGb: def.diskGb,
      checkCommand: def.checkCommand?.trim() || null,
      definitionHash: hash,
      updatedAt: new Date(),
    };
    let previousHash: string | null = null;
    const wsId = await db.transaction(async (tx) => {
      let wid = id;
      if (wid) {
        const [prev] = await tx.select({ h: schema.workspaces.definitionHash }).from(schema.workspaces).where(eq(schema.workspaces.id, wid));
        previousHash = prev?.h ?? null;
        await tx.update(schema.workspaces).set(values).where(eq(schema.workspaces.id, wid));
        await tx.delete(schema.workspaceRepositories).where(eq(schema.workspaceRepositories.workspaceId, wid));
      } else {
        const [created] = await tx.insert(schema.workspaces).values({ ...values, createdBy: actorId }).returning({ id: schema.workspaces.id });
        wid = created!.id;
      }
      await tx.insert(schema.workspaceRepositories).values(def.repositories.map((x, position) => ({ workspaceId: wid!, repositoryId: x.repositoryId, dir: x.dir, position })));
      await audit(tx, { actorId, action: id ? "workspace.updated" : "workspace.created", recordType: "workspace", recordId: wid, details: { name: def.name, definitionChanged: previousHash !== hash } });
      return wid;
    });
    const rebuilt = previousHash !== hash;
    if (rebuilt) await deps.snapshots.enqueue(wsId, "save");
    return { id: wsId, rebuilt };
  }

  // The editor's "N to fix": what Save would refuse, without saving.
  r.post("/api/workspaces/validate", { config: { access: "workspace.edit" }, schema: { body: z.object({ definition: z.unknown() }) } }, async (req) => {
    const parsed = workspaceInputSchema.safeParse(req.body.definition);
    if (!parsed.success) return { problems: parsed.error.issues.map((i) => `${i.path.join(".") || "Workspace"}: ${i.message}`) };
    return { problems: await check(parsed.data) };
  });

  r.get("/api/workspaces", { config: { access: "member" } }, async () => {
    const rows = await db.select().from(schema.workspaces).orderBy(schema.workspaces.name);
    return { workspaces: await Promise.all(rows.map((w) => workspaceView(db, w))) };
  });

  r.get("/api/workspaces/:id", { config: { access: "member" }, schema: { params: idParams } }, async (req, reply) => {
    const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, req.params.id));
    if (!ws) return fail(reply, 404, "not_found", "No such Workspace.");
    return { workspace: await workspaceView(db, ws), capacity: await allocatableCapacity(deps) };
  });

  r.post("/api/workspaces", { config: { access: "workspace.edit" }, schema: { body: workspaceInputSchema } }, async (req, reply) => {
    const problems = await check(req.body);
    if (problems.length) return reply.code(400).send({ error: "invalid_workspace", message: problems.join(" "), problems });
    const [dup] = await db.select({ id: schema.workspaces.id }).from(schema.workspaces).where(eq(schema.workspaces.name, req.body.name));
    if (dup) return fail(reply, 409, "name_taken", `A Workspace named ${req.body.name} already exists.`);
    const saved = await save(req.body, null, member(req).id);
    return reply.code(201).send(saved);
  });

  r.put("/api/workspaces/:id", { config: { access: "workspace.edit" }, schema: { params: idParams, body: workspaceInputSchema } }, async (req, reply) => {
    const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, req.params.id));
    if (!ws) return fail(reply, 404, "not_found", "No such Workspace.");
    const problems = await check(req.body);
    if (problems.length) return reply.code(400).send({ error: "invalid_workspace", message: problems.join(" "), problems });
    return save(req.body, ws.id, member(req).id);
  });

  r.post("/api/workspaces/:id/rebuild", { config: { access: "workspace.rebuild" }, schema: { params: idParams } }, async (req, reply) => {
    const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, req.params.id));
    if (!ws) return fail(reply, 404, "not_found", "No such Workspace.");
    const [building] = await db.select({ id: schema.snapshots.id }).from(schema.snapshots).where(and(eq(schema.snapshots.workspaceId, ws.id), eq(schema.snapshots.state, "building")));
    if (building) return fail(reply, 409, "already_building", "A Snapshot build is already running for this Workspace.");
    const snapshotId = await deps.snapshots.enqueue(ws.id, "rebuild");
    await audit(db, { actorId: member(req).id, action: "workspace.rebuild", recordType: "workspace", recordId: ws.id, details: { snapshotId } });
    return { snapshotId };
  });

  r.get("/api/workspaces/:id/snapshots", { config: { access: "member" }, schema: { params: idParams } }, async (req) => {
    const rows = await db.select().from(schema.snapshots).where(eq(schema.snapshots.workspaceId, req.params.id)).orderBy(desc(schema.snapshots.createdAt)).limit(100);
    return { snapshots: rows.map(snapView) };
  });

  r.get("/api/workspaces/:id/snapshots/:sid", { config: { access: "member" }, schema: { params: idParams.extend({ sid: z.string().uuid() }) } }, async (req, reply) => {
    const [s] = await db.select().from(schema.snapshots).where(and(eq(schema.snapshots.id, req.params.sid), eq(schema.snapshots.workspaceId, req.params.id)));
    if (!s) return fail(reply, 404, "not_found", "No such Snapshot.");
    return { snapshot: { ...snapView(s), buildLog: s.buildLog, provingLog: s.provingLog } };
  });

  const scopeOf = (s: "setup" | "run") => (s === "setup" ? "setup_secret" : "run_secret") as "setup_secret" | "run_secret";
  const secretParams = idParams.extend({ scope: z.enum(["setup", "run"]), name: z.string().regex(SECRET_NAME, "UPPER_SNAKE_CASE") });

  r.get("/api/workspaces/:id/secrets", { config: { access: "workspace.secrets" }, schema: { params: idParams } }, async (req) => {
    const view = (rows: Awaited<ReturnType<typeof deps.secrets.list>>) => rows.map((x) => ({ name: x.name, last4: x.last4, updatedAt: x.updatedAt, updatedByUsername: x.updatedByUsername }));
    return { setup: view(await deps.secrets.list("setup_secret", req.params.id)), run: view(await deps.secrets.list("run_secret", req.params.id)) };
  });

  r.put(
    "/api/workspaces/:id/secrets/:scope/:name",
    { config: { access: "workspace.secrets" }, schema: { params: secretParams, body: z.object({ value: z.string().min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`) }) } },
    async (req, reply) => {
      const [ws] = await db.select({ id: schema.workspaces.id }).from(schema.workspaces).where(eq(schema.workspaces.id, req.params.id));
      if (!ws) return fail(reply, 404, "not_found", "No such Workspace.");
      await deps.secrets.set({ scope: scopeOf(req.params.scope), ownerId: ws.id, name: req.params.name }, req.body.value, member(req).id);
      return { ok: true };
    },
  );

  r.delete("/api/workspaces/:id/secrets/:scope/:name", { config: { access: "workspace.secrets" }, schema: { params: secretParams } }, async (req, reply) => {
    const ok = await deps.secrets.delete({ scope: scopeOf(req.params.scope), ownerId: req.params.id, name: req.params.name }, member(req).id);
    if (!ok) return fail(reply, 404, "not_found", "No such secret.");
    return { ok: true };
  });
}

/** Snapshot builds and the nightly rebuild, run by the orchestrator leader. */
export async function startSnapshotWorkers(deps: AppDeps): Promise<void> {
  const { QUEUES } = await import("../jobs.js");
  await deps.jobs.work<{ snapshotId: string }>(QUEUES.snapshotBuild, async ({ snapshotId }) => {
    await deps.snapshots.build(snapshotId);
  });
  await deps.jobs.work(QUEUES.snapshotNightly, async () => {
    await deps.snapshots.rebuildAll("nightly");
  });
  await deps.jobs.schedule(QUEUES.snapshotNightly, "0 3 * * *");
  for (const id of await deps.snapshots.staleRunBase()) await deps.snapshots.enqueue(id, "run_base");
}

