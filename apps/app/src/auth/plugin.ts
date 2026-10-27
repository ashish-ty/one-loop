import fastifyCookie from "@fastify/cookie";
import type { FastifyInstance, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import type { AppDeps } from "../context.js";
import { checkAccess, type Access, type CurrentMember } from "./access.js";
import { resolveSession, SESSION_COOKIE, type ResolvedSession } from "./sessions.js";

declare module "fastify" {
  interface FastifyContextConfig {
    access?: Access;
  }
  interface FastifyRequest {
    session: ResolvedSession | null;
  }
  interface FastifyInstance {
    apiRoutes: Array<{ method: string; url: string; access: Access | undefined }>;
  }
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function member(req: FastifyRequest): CurrentMember {
  if (!req.session) throw new Error("route reached without a session; check its access");
  return req.session.member;
}

/** Session lookup, per-route access checks, and CSRF on every state-changing request. */
export const authPlugin = fp(async (app: FastifyInstance, deps: AppDeps) => {
  await app.register(fastifyCookie);
  app.decorate("apiRoutes", []);
  app.decorateRequest("session", null);

  app.addHook("onRoute", (route) => {
    if (!route.url.startsWith("/api/") && !route.url.startsWith("/auth/")) return;
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    const access = (route.config as { access?: Access } | undefined)?.access;
    for (const method of methods) app.apiRoutes.push({ method, url: route.url, access });
  });

  app.addHook("preHandler", async (req, reply) => {
    const access = req.routeOptions.config.access;
    if (!req.routeOptions.url?.startsWith("/api/") && !req.routeOptions.url?.startsWith("/auth/")) return;
    if (!access) return reply.code(500).send({ error: "route_without_access" });
    req.session = await resolveSession(deps.db, req.cookies[SESSION_COOKIE]);
    const result = checkAccess(access, req.session?.member ?? null);
    if (result === "unauthenticated") return reply.code(401).send({ error: "unauthenticated" });
    if (result === "forbidden") return reply.code(403).send({ error: "forbidden" });
    if (access !== "public" && !SAFE_METHODS.has(req.method) && req.headers["x-csrf-token"] !== req.session?.csrfToken) {
      return reply.code(403).send({ error: "csrf" });
    }
  });
});
