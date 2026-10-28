import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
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

  r.get("/api/conversations/:id", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) => handle(reply, () => g.get(req.params.id, member(req))));

  r.post("/api/conversations/:id/messages", { config: { access: "grilling.use" }, schema: { params: idParams, body: z.object({ text: z.string().trim().min(1).max(20_000) }) } }, (req, reply) =>
    handle(reply, async () => {
      await g.send(req.params.id, member(req), req.body.text);
      return reply.code(202).send({ ok: true });
    }),
  );

  r.post("/api/conversations/:id/keep-going", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await g.keepGoing(req.params.id, member(req));
      return reply.code(204).send();
    }),
  );

  r.patch("/api/conversations/:id", { config: { access: "grilling.use" }, schema: { params: idParams, body: z.object({ workspaceId: z.string().uuid().nullable() }) } }, (req, reply) =>
    handle(reply, async () => {
      await g.setWorkspace(req.params.id, member(req), req.body.workspaceId);
      return reply.code(204).send();
    }),
  );
}
