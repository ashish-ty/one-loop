import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { MapError } from "./service.js";

const idParams = z.object({ id: z.string().uuid() });

export async function mapRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const maps = deps.maps;
  const handle = async <T>(reply: FastifyReply, fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof MapError) return fail(reply, error.status, error.code, error.message);
      throw error;
    }
  };
  const ok = (fn: () => Promise<unknown>) => async () => {
    await fn();
    return { ok: true };
  };

  r.get("/api/maps", { config: { access: "member" }, schema: { querystring: z.object({ mine: z.enum(["1", "0"]).optional() }) } }, async (req) => ({ maps: await maps.list(member(req), req.query.mine === "1") }));
  r.get("/api/maps/:id", { config: { access: "member" }, schema: { params: idParams } }, (req, reply) => handle(reply, () => maps.view(req.params.id)));
  r.post("/api/maps", { config: { access: "map.start" }, schema: { body: z.unknown() } }, (req, reply) => handle(reply, async () => reply.code(201).send({ id: await maps.create(member(req), req.body) })));
  r.post("/api/conversations/:id/map", { config: { access: "map.start" }, schema: { params: idParams, body: z.object({ proposal: z.unknown().optional() }).optional() } }, (req, reply) =>
    handle(reply, async () => reply.code(201).send({ id: await maps.createFromConversation(req.params.id, member(req), req.body?.proposal) })),
  );
  r.post("/api/maps/:id/tickets", { config: { access: "map.start" }, schema: { params: idParams, body: z.unknown() } }, (req, reply) => handle(reply, async () => reply.code(201).send({ id: await maps.addTicket(req.params.id, member(req), req.body) })));
  r.post("/api/maps/:id/draft-briefs", { config: { access: "grilling.use" }, schema: { params: idParams } }, (req, reply) => handle(reply, async () => reply.code(202).send({ conversationId: await maps.draftBriefs(req.params.id, member(req)) })));
  r.post("/api/maps/:id/fog", { config: { access: "map.start" }, schema: { params: idParams, body: z.object({ text: z.string().max(1000) }) } }, (req, reply) => handle(reply, ok(() => maps.addFog(req.params.id, member(req), req.body.text))));

  r.post("/api/tickets/:id/claim", { config: { access: "map.claimTicket" }, schema: { params: idParams, body: z.object({ workspaceId: z.string().uuid().nullish() }).optional() } }, (req, reply) =>
    handle(reply, ok(() => maps.claim(req.params.id, member(req), { workspaceId: req.body?.workspaceId ?? null }))),
  );
  r.post("/api/tickets/:id/release", { config: { access: "map.claimTicket" }, schema: { params: idParams } }, (req, reply) => handle(reply, ok(() => maps.release(req.params.id, member(req)))));
  r.post("/api/tickets/:id/out-of-scope", { config: { access: "map.claimTicket" }, schema: { params: idParams, body: z.object({ reason: z.string().max(2000) }) } }, (req, reply) =>
    handle(reply, ok(() => maps.ruleOutOfScope(req.params.id, member(req), req.body.reason))),
  );
  r.get("/api/tickets/:id/proposed", { config: { access: "member" }, schema: { params: idParams } }, (req, reply) => handle(reply, () => deps.ticketWork.proposed(req.params.id)));
  r.put("/api/tickets/:id/task", { config: { access: "map.claimTicket" }, schema: { params: idParams, body: z.unknown() } }, (req, reply) => handle(reply, ok(() => maps.updateTask(req.params.id, member(req), req.body))));
  r.post("/api/tickets/:id/resolve", { config: { access: "map.claimTicket" }, schema: { params: idParams, body: z.unknown() } }, (req, reply) => handle(reply, ok(() => maps.resolve(req.params.id, member(req), req.body))));
}
