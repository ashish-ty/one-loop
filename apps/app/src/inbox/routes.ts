import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { InboxError } from "./service.js";

export async function inboxRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);

  r.get("/api/inbox", { config: { access: "member" } }, async (req) => {
    const me = member(req);
    return { items: await deps.inbox.list(me.id), needsYou: await deps.inbox.needsYouCount(me.id) };
  });

  r.get("/api/inbox/count", { config: { access: "member" } }, async (req) => ({ needsYou: await deps.inbox.needsYouCount(member(req).id) }));

  r.post("/api/inbox/:id/answer", { config: { access: "member" }, schema: { params: z.object({ id: z.string().uuid() }), body: z.record(z.unknown()) } }, async (req, reply) => {
    try {
      await deps.inbox.answer(req.params.id, member(req), req.body);
      return { ok: true };
    } catch (error) {
      if (error instanceof InboxError) return fail(reply, error.status, error.code, error.message);
      throw error;
    }
  });

  r.post("/api/inbox/:id/read", { config: { access: "member" }, schema: { params: z.object({ id: z.string().uuid() }) } }, async (req) => {
    await deps.inbox.markRead(req.params.id, member(req).id);
    return { ok: true };
  });
}
