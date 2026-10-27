import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";

export interface ServerDeps {
  webRoot: string;
  checkDatabase: () => Promise<boolean>;
  logger?: boolean;
}

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: deps.logger ?? false });

  app.get("/healthz", async (_req, reply) => {
    const dbOk = await deps.checkDatabase().catch(() => false);
    return reply.code(dbOk ? 200 : 503).send({ status: dbOk ? "ok" : "database unreachable" });
  });

  await app.register(fastifyStatic, { root: deps.webRoot, wildcard: false });

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/") || req.method !== "GET") {
      return reply.code(404).send({ error: "not_found" });
    }
    return reply.sendFile("index.html");
  });

  return app;
}
