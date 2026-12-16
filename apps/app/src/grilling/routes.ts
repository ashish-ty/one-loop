import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { changeBriefLoop, discardBrief, raiseAllPending, raiseBrief, updateBrief } from "./briefs.js";
import { cardsFor, runDraftAction } from "./draft-actions.js";
import { saveDraftedLoop } from "./loop-drafts.js";
import { CONVERSATION_KINDS, GrillingError } from "./service.js";

const idParams = z.object({ id: z.string().uuid() });

export async function conversationRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const g = deps.grilling;
  const handle = async <T>(reply: import("fastify").FastifyReply, fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof GrillingError) return fail(reply, error.status, error.code, error.message);
      throw error;
    }
  };

  r.get("/api/conversations", { config: { access: "grilling.use" }, schema: { querystring: z.object({ drafts: z.coerce.boolean().default(false) }) } }, async (req) => ({ conversations: await g.list(member(req), req.query.drafts) }));

  r.post(
    "/api/conversations",
    { config: { access: "grilling.use" }, schema: { body: z.object({ kind: z.enum(CONVERSATION_KINDS).default("raise"), title: z.string().trim().min(1).max(200).optional(), pinnedLoopId: z.string().uuid().nullable().optional(), workspaceId: z.string().uuid().nullable().optional() }) } },
    async (req, reply) => reply.code(201).send({ conversation: await g.create(member(req), req.body) }),
  );

  r.get("/api/conversations/:id", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      const view = await g.get(req.params.id, member(req));
      return { ...view, cards: await cardsFor(deps, view, member(req).role) };
    }),
  );

  // A Draft action the Member clicked on one of Grilling's drafts (ADR 0036).
  r.post(
    "/api/conversations/:id/messages/:messageId/actions/:action",
    { config: { access: "grilling.use" }, schema: { params: idParams.extend({ messageId: z.string().uuid(), action: z.string().regex(/^[a-z_]{1,40}$/) }) } },
    (req, reply) => handle(reply, async () => reply.code(201).send(await runDraftAction(deps, req.params.id, req.params.messageId, req.params.action, member(req)))),
  );

  r.post("/api/conversations/:id/messages", { config: { access: "grilling.use" }, schema: { params: idParams, body: z.object({ text: z.string().trim().min(1).max(20_000), draft: z.unknown().optional(), attachBuildLog: z.boolean().optional() }) } }, (req, reply) =>
    handle(reply, async () => {
      // From an editor, the current draft (and, after a failed build, its scrubbed log) goes with the Member's words.
      await g.send(req.params.id, member(req), req.body.text, { draft: req.body.draft, attachBuildLog: req.body.attachBuildLog });
      return reply.code(202).send({ ok: true });
    }),
  );

  r.post("/api/conversations/:id/keep-going", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await g.keepGoing(req.params.id, member(req));
      return reply.code(204).send();
    }),
  );

  r.post("/api/conversations/:id/review", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await g.toReview(req.params.id, member(req));
      return reply.code(204).send();
    }),
  );

  r.post("/api/conversations/:id/keep-grilling", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await g.keepGrilling(req.params.id, member(req));
      return reply.code(204).send();
    }),
  );

  r.post("/api/conversations/:id/draft-loop", { config: { access: "grilling.use" }, schema: { params: idParams, body: z.object({ text: z.string().max(20_000).optional() }).default({}) } }, (req, reply) =>
    handle(reply, async () => {
      await g.draftLoop(req.params.id, member(req), req.body.text);
      return reply.code(202).send({ ok: true });
    }),
  );

  r.post("/api/conversations/:id/save-loop", { config: { access: "loop.savePersonal" }, schema: { params: idParams, body: z.object({ home: z.enum(["personal", "catalog"]), definition: z.unknown().optional() }) } }, (req, reply) =>
    handle(reply, async () => reply.code(201).send(await saveDraftedLoop(deps, req.params.id, member(req), req.body.home, req.body.definition))),
  );

  r.post("/api/conversations/:id/use-do-a-task", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await g.useDoATask(req.params.id, member(req));
      return reply.code(204).send();
    }),
  );

  r.patch(
    "/api/briefs/:id",
    { config: { access: "run.raise" }, schema: { params: idParams, body: z.object({ requestText: z.string().max(50_000).optional(), inputs: z.record(z.unknown()).optional(), decisions: z.array(z.string().max(2000)).max(100).optional(), workspaceId: z.string().uuid().nullable().optional() }) } },
    (req, reply) =>
      handle(reply, async () => {
        await updateBrief(deps, req.params.id, member(req), req.body);
        return reply.code(204).send();
      }),
  );

  r.post("/api/briefs/:id/raise", { config: { access: "run.raise" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => reply.code(201).send(await raiseBrief(deps, req.params.id, member(req)))),
  );

  r.post("/api/briefs/:id/discard", { config: { access: "run.raise" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await discardBrief(deps, req.params.id, member(req));
      return reply.code(204).send();
    }),
  );

  r.post("/api/briefs/:id/loop", { config: { access: "run.raise" }, schema: { params: idParams, body: z.object({ loopId: z.string().uuid() }) } }, (req, reply) =>
    handle(reply, async () => changeBriefLoop(deps, req.params.id, member(req), req.body.loopId)),
  );

  r.post("/api/conversations/:id/raise-all", { config: { access: "run.raise" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await g.get(req.params.id, member(req));
      return { results: await raiseAllPending(deps, req.params.id, member(req)) };
    }),
  );

  r.delete("/api/conversations/:id", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await g.remove(req.params.id, member(req));
      return reply.code(204).send();
    }),
  );

  const patchBody = z
    .object({ workspaceId: z.string().uuid().nullable().optional(), title: z.string().trim().min(1).max(200).optional() })
    .refine((b) => b.workspaceId !== undefined || b.title !== undefined, { message: "Give a title or a Workspace." });

  r.patch("/api/conversations/:id", { config: { access: "grilling.use" }, schema: { params: idParams, body: patchBody } }, (req, reply) =>
    handle(reply, async () => {
      if (req.body.title !== undefined) await g.rename(req.params.id, member(req), req.body.title);
      if (req.body.workspaceId !== undefined) await g.setWorkspace(req.params.id, member(req), req.body.workspaceId);
      return reply.code(204).send();
    }),
  );
}
