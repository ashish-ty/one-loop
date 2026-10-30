import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { can, SECRET_NAME } from "@one-loop/domain";
import { member } from "../auth/plugin.js";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";
import { MIN_SECRET_LENGTH } from "../secrets/store.js";
import { EnvironmentError } from "./service.js";

const idParams = z.object({ id: z.string().uuid() });

export async function environmentRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  const envs = deps.environments;
  const handle = async <T>(reply: FastifyReply, fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof EnvironmentError) return fail(reply, error.status, error.code, error.message);
      throw error;
    }
  };

  r.get("/api/environments", { config: { access: "member" } }, async () => ({ environments: await envs.list() }));

  r.get("/api/environments/:id", { config: { access: "member" }, schema: { params: idParams } }, (req, reply) => handle(reply, () => envs.view(req.params.id, can(member(req).role, "environments.define"))));

  r.post("/api/environments", { config: { access: "environments.define" }, schema: { body: z.unknown() } }, (req, reply) =>
    handle(reply, async () => reply.code(201).send({ id: (await envs.create(req.body, member(req).id)).id })),
  );

  r.put("/api/environments/:id", { config: { access: "environments.define" }, schema: { params: idParams, body: z.unknown() } }, (req, reply) => handle(reply, () => envs.update(req.params.id, req.body, member(req).id)));

  r.put("/api/environments/:id/loops", { config: { access: "environments.define" }, schema: { params: idParams, body: z.object({ loopIds: z.array(z.string().uuid()).max(200) }) } }, (req, reply) =>
    handle(reply, async () => {
      await envs.setAllowList(req.params.id, req.body.loopIds, member(req).id);
      return { ok: true };
    }),
  );

  const reqParams = idParams.extend({ requestId: z.string().uuid() });
  r.post("/api/environments/:id/requests/:requestId/cancel", { config: { access: "environments.manageQueue" }, schema: { params: reqParams } }, (req, reply) =>
    handle(reply, async () => {
      await deps.envOps.cancelRequest(req.params.requestId, member(req).id);
      return { ok: true };
    }),
  );
  r.post("/api/environments/:id/requests/:requestId/front", { config: { access: "environments.manageQueue" }, schema: { params: reqParams } }, (req, reply) =>
    handle(reply, async () => {
      await deps.envOps.moveToFront(req.params.requestId, member(req).id);
      return { ok: true };
    }),
  );
  r.post("/api/environments/:id/force-release", { config: { access: "environments.manageQueue" }, schema: { params: idParams } }, (req, reply) =>
    handle(reply, async () => {
      await deps.envOps.forceRelease(req.params.id, member(req).id);
      return { ok: true };
    }),
  );
  r.put("/api/environments/:id/maintenance", { config: { access: "environments.manageQueue" }, schema: { params: idParams, body: z.object({ on: z.boolean() }) } }, (req, reply) =>
    handle(reply, async () => {
      await deps.envOps.setMaintenance(req.params.id, req.body.on, member(req).id);
      return { ok: true };
    }),
  );

  /** Environment secrets go only to the launcher's compose verb; deployed code can read them, so they must be qa-grade. */
  r.get("/api/environments/:id/secrets", { config: { access: "environments.define" }, schema: { params: idParams } }, async (req) => ({
    secrets: (await deps.secrets.list("environment_secret", req.params.id)).map((x) => ({ name: x.name, last4: x.last4, updatedAt: x.updatedAt, updatedByUsername: x.updatedByUsername })),
  }));

  r.put(
    "/api/environments/:id/secrets/:name",
    { config: { access: "environments.define" }, schema: { params: idParams.extend({ name: z.string().regex(SECRET_NAME, "UPPER_SNAKE_CASE") }), body: z.object({ value: z.string().min(MIN_SECRET_LENGTH, `must be at least ${MIN_SECRET_LENGTH} characters`) }) } },
    (req, reply) =>
      handle(reply, async () => {
        await envs.load(req.params.id);
        await deps.secrets.set({ scope: "environment_secret", ownerId: req.params.id, name: req.params.name }, req.body.value, member(req).id);
        return { ok: true };
      }),
  );

  r.delete("/api/environments/:id/secrets/:name", { config: { access: "environments.define" }, schema: { params: idParams.extend({ name: z.string().regex(SECRET_NAME) }) } }, async (req, reply) => {
    const ok = await deps.secrets.delete({ scope: "environment_secret", ownerId: req.params.id, name: req.params.name }, member(req).id);
    if (!ok) return fail(reply, 404, "not_found", "No such secret.");
    return { ok: true };
  });
}
