import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { eq, schema } from "@one-loop/db";
import type { GitHost } from "@one-loop/git-providers";
import { publicUrl, type AppDeps } from "../context.js";
import { getSettings } from "../instance/settings.js";
import { admitLogin } from "../members/login.js";
import { member } from "./plugin.js";
import { createSession, deleteSession, SESSION_COOKIE, SESSION_TTL_MS } from "./sessions.js";

const STATE_COOKIE = "ol_oauth_state";
const cookieBase = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };

export async function authRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const hosts = (Object.keys(deps.providers) as GitHost[]).filter((h) => deps.providers[h]);
  const provider = (host: string) => (hosts.includes(host as GitHost) ? deps.providers[host as GitHost] : undefined);
  const callbackUrl = (host: string) => `${publicUrl(deps.config)}/auth/callback/${host}`;

  app.get("/auth/hosts", { config: { access: "public" } }, async () => ({ hosts }));

  app.get<{ Params: { host: string } }>("/auth/login/:host", { config: { access: "public" } }, async (req, reply) => {
    const p = provider(req.params.host);
    if (!p) return reply.code(404).send({ error: "unknown_host" });
    const state = randomBytes(24).toString("base64url");
    reply.setCookie(STATE_COOKIE, state, { ...cookieBase, maxAge: 600 });
    return reply.redirect(p.authorizeUrl(state, callbackUrl(req.params.host)));
  });

  app.get<{ Params: { host: string }; Querystring: { code?: string; state?: string } }>(
    "/auth/callback/:host",
    { config: { access: "public" } },
    async (req, reply) => {
      const p = provider(req.params.host);
      if (!p) return reply.code(404).send({ error: "unknown_host" });
      const expected = req.cookies[STATE_COOKIE];
      reply.clearCookie(STATE_COOKIE, { path: "/" });
      if (!expected || req.query.state !== expected || !req.query.code) return reply.redirect("/login?error=state");

      let result;
      try {
        const { identity, tokens } = await p.login(req.query.code, callbackUrl(req.params.host));
        result = await admitLogin(deps.db, deps.config, deps.cipher, identity, tokens);
      } catch (error) {
        req.log.warn({ err: error }, "login with the git host failed");
        return reply.redirect("/login?error=host");
      }
      if (!result.ok) return reply.redirect(`/login?error=${result.reason}`);
      const { token } = await createSession(deps.db, result.memberId);
      reply.setCookie(SESSION_COOKIE, token, { ...cookieBase, maxAge: SESSION_TTL_MS / 1000 });
      return reply.redirect("/");
    },
  );

  app.post("/auth/logout", { config: { access: "member" } }, async (req, reply) => {
    if (req.session) await deleteSession(deps.db, req.session.sessionId);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.code(204).send();
  });

  app.get("/api/me", { config: { access: "member" } }, async (req) => {
    const me = member(req);
    const [row] = await deps.db.select().from(schema.members).where(eq(schema.members.id, me.id)).limit(1);
    return {
      csrfToken: req.session!.csrfToken,
      member: {
        id: row!.id,
        host: row!.host,
        username: row!.username,
        displayName: row!.displayName,
        avatarUrl: row!.avatarUrl,
        role: row!.role,
      },
      // Instance-wide alerts for the Admin banner.
      alerts: row!.role === "admin" && (await getSettings(deps.db)).pauseAll ? [{ kind: "pause-all", text: "All Runs are paused. Nothing is admitted or resumed until an Admin resumes them." }] : [],
    };
  });
}
