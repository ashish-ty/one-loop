import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import { authPlugin } from "./auth/plugin.js";
import { authRoutes } from "./auth/routes.js";
import type { AppDeps } from "./context.js";
import { useZod } from "./http.js";
import { harnessRoutes } from "./harness/routes.js";
import { memberRoutes } from "./members/routes.js";
import { repositoryRoutes, subscribeRepositoryEvents } from "./repositories/routes.js";
import { capacityRoutes } from "./instance/capacity-routes.js";
import { inboxRoutes } from "./inbox/routes.js";
import { loopRoutes } from "./loops/routes.js";
import { environmentRoutes } from "./environments/routes.js";
import { mapRoutes } from "./maps/routes.js";
import { homeRoutes } from "./home/routes.js";
import { retentionRoutes } from "./instance/retention-routes.js";
import { conversationRoutes } from "./grilling/routes.js";
import { previewHandoffRoutes, previewProxy } from "./runs/preview.js";
import { runRoutes, runStreamRoutes } from "./runs/routes.js";
import { proxyRoutes } from "./proxy/proxy.js";
import { workspaceRoutes } from "./workspaces/routes.js";

export interface ServerDeps {
  webRoot: string;
  checkDatabase: () => Promise<boolean>;
  logger?: boolean;
  api?: AppDeps;
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: true });
  useZod(app);

  app.get("/healthz", async (_req, reply) => {
    const dbOk = await deps.checkDatabase().catch(() => false);
    return reply.code(dbOk ? 200 : 503).send({ status: dbOk ? "ok" : "database unreachable" });
  });

  if (deps.api) {
    await app.register(authPlugin, deps.api);
    const api = deps.api;
    subscribeRepositoryEvents(api);
    // Preview hosts are answered before routing: a different parent domain, proxied to the Run.
    previewProxy(app, api);
    await app.register(async (scope) => proxyRoutes(scope, api));
    for (const routes of [authRoutes, memberRoutes, harnessRoutes, repositoryRoutes, workspaceRoutes, loopRoutes, capacityRoutes, runRoutes, runStreamRoutes, inboxRoutes, previewHandoffRoutes, conversationRoutes, environmentRoutes, mapRoutes, homeRoutes, retentionRoutes]) {
      await app.register(async (scope) => routes(scope, api));
    }
  }

  if (deps.api) {
    const { gateway } = deps.api;
    gateway.attach(app.server);
    // Runner sockets never go idle, so the server can't close until they're dropped.
    app.addHook("preClose", async () => gateway.shutdown());
  }

  await app.register(fastifyStatic, { root: deps.webRoot, wildcard: false });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/") || req.url.startsWith("/auth/") || req.url.startsWith("/proxy/") || req.method !== "GET") {
      return reply.code(404).send({ error: "not_found" });
    }
    return reply.sendFile("index.html");
  });

  return app;
}
