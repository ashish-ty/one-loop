import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { desc, schema } from "@one-loop/db";
import { audit } from "../audit.js";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { getSettings, updateSettings } from "./settings.js";

const days = (max: number) => z.number().int().min(1).max(max);
const patch = z
  .object({
    runEventsDays: days(3650),
    logsDays: days(3650),
    inboxDoneDays: days(3650),
    runVolumeDays: days(365),
    backupsKept: z.number().int().min(1).max(100),
    conversationsPerMember: z.number().int().min(1).max(10_000),
    conversationIdleDays: days(3650),
  })
  .partial();

export async function retentionRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);

  async function view() {
    const s = await getSettings(deps.db);
    const backups = await deps.db.select().from(schema.backups).orderBy(desc(schema.backups.startedAt)).limit(20);
    return {
      settings: { runEventsDays: s.runEventsDays, logsDays: s.logsDays, inboxDoneDays: s.inboxDoneDays, runVolumeDays: s.runVolumeDays, backupsKept: s.backupsKept, conversationsPerMember: s.conversationsPerMember, conversationIdleDays: s.conversationIdleDays },
      backups: backups.map((b) => ({ id: b.id, kind: b.kind, state: b.state, path: b.path, sizeBytes: b.sizeBytes, error: b.error, startedAt: b.startedAt, finishedAt: b.finishedAt })),
      backupDir: deps.config.backupDir,
    };
  }

  r.get("/api/admin/retention", { config: { access: "instance.retention" } }, async () => view());

  r.patch("/api/admin/retention", { config: { access: "instance.retention" }, schema: { body: patch } }, async (req) => {
    await updateSettings(deps.db, req.body);
    await audit(deps.db, { actorId: member(req).id, action: "instance.retention_changed", recordType: "instance", recordId: "1", details: req.body });
    return view();
  });

  r.post("/api/admin/backups", { config: { access: "instance.retention" } }, async (req, reply) => {
    try {
      const path = await deps.backups.backup("manual");
      await audit(deps.db, { actorId: member(req).id, action: "instance.backup_made", recordType: "instance", recordId: "1", details: { path } });
      return reply.code(201).send({ path });
    } catch (error) {
      return fail(reply, 500, "backup_failed", `The backup failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
