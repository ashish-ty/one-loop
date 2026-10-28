import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, eq, isNull, schema, sql } from "@one-loop/db";
import type { AppDeps } from "../context.js";
import { fail, typed } from "../http.js";

export const PREVIEW_COOKIE = "ol_preview";
const HANDOFF_TTL_MS = 60_000;
const SESSION_TTL_MS = 12 * 3600_000;
const ONE_LOOP_COOKIES = new Set([PREVIEW_COOKIE, "ol_session", "ol_oauth_state"]);

interface Token {
  m: string;
  h: string;
  e: number;
}

function mint(deps: AppDeps, purpose: string, t: Token): string {
  const body = Buffer.from(JSON.stringify(t)).toString("base64url");
  return `${body}.${deps.cipher.sign(purpose, body)}`;
}

function read(deps: AppDeps, purpose: string, token: string | undefined, host: string): Token | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !deps.cipher.verify(purpose, body, sig)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString()) as Token;
    return t.h === host && t.e > Date.now() ? t : null;
  } catch {
    return null;
  }
}

/** "<short>-<name>.<preview-domain>" → the Run's short id and the port's name; null for other hosts. */
export function parsePreviewHost(host: string | undefined, previewDomain: string): { host: string; shortId: string; name: string } | null {
  const bare = (host ?? "").toLowerCase().replace(/:\d+$/, "");
  if (!bare.endsWith(`.${previewDomain.toLowerCase()}`)) return null;
  const sub = bare.slice(0, -(previewDomain.length + 1));
  const m = /^([0-9a-f]{6})-([a-z][a-z0-9-]{0,30})$/.exec(sub);
  return m ? { host: bare, shortId: m[1]!, name: m[2]! } : null;
}

function cookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return out;
}

/** The request's cookies without one-loop's own, so code in a Preview never sees them (ADR 0018). */
function strippedCookieHeader(header: string | undefined): string | undefined {
  const kept = [...cookies(header)].filter(([k]) => !ONE_LOOP_COOKIES.has(k)).map(([k, v]) => `${k}=${v}`);
  return kept.length ? kept.join("; ") : undefined;
}

async function target(deps: AppDeps, shortId: string, name: string): Promise<number | null> {
  const [row] = await deps.db
    .select({ port: schema.portLeases.port, state: schema.runs.state })
    .from(schema.runs)
    .innerJoin(schema.portLeases, and(eq(schema.portLeases.ownerKind, "run"), sql`${schema.portLeases.ownerId} = ${schema.runs.id}::text`, eq(schema.portLeases.name, name)))
    .where(eq(schema.runs.shortId, shortId));
  return row && row.state === "running" ? row.port : null;
}

/** Every Member may open any Run's Previews: a valid preview session names a current Member. */
async function memberOk(deps: AppDeps, memberId: string): Promise<boolean> {
  const [m] = await deps.db.select({ id: schema.members.id }).from(schema.members).where(and(eq(schema.members.id, memberId), isNull(schema.members.removedAt)));
  return Boolean(m);
}

/**
 * Serves Previews on their own parent domain. Login is handed off from the app with a
 * short-lived signed token, which becomes a cookie scoped to the Preview's host alone.
 * HTTP and WebSocket (HMR) go straight through to the Run's loopback port.
 */
export function previewProxy(app: FastifyInstance, deps: AppDeps): void {
  const domain = deps.config.previewDomain;

  app.addHook("onRequest", async (req, reply) => {
    const p = parsePreviewHost(req.headers.host, domain);
    if (!p) return;
    reply.hijack();
    await handle(req.raw, reply.raw, p).catch(() => {
      if (!reply.raw.headersSent) reply.raw.writeHead(502).end("Preview error");
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse, p: { host: string; shortId: string; name: string }): Promise<void> {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/__one-loop/auth") {
      const t = read(deps, "preview-handoff", url.searchParams.get("token") ?? undefined, p.host);
      if (!t) {
        res.writeHead(401, { "content-type": "text/plain" }).end("This Preview link has expired. Open it again from the Run page.");
        return;
      }
      const session = mint(deps, "preview-session", { m: t.m, h: p.host, e: Date.now() + SESSION_TTL_MS });
      const next = url.searchParams.get("next") ?? "/";
      res.writeHead(302, {
        "set-cookie": `${PREVIEW_COOKIE}=${session}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`,
        location: next.startsWith("/") && !next.startsWith("//") ? next : "/",
      });
      res.end();
      return;
    }
    const session = read(deps, "preview-session", cookies(req.headers.cookie).get(PREVIEW_COOKIE), p.host);
    if (!session || !(await memberOk(deps, session.m))) {
      const app = (deps.config.publicUrl ?? `https://${deps.config.appDomain}`).replace(/\/$/, "");
      res.writeHead(302, { location: `${app}/api/previews/handoff?host=${encodeURIComponent(p.host)}&next=${encodeURIComponent(req.url ?? "/")}` }).end();
      return;
    }
    const port = await target(deps, p.shortId, p.name);
    if (!port) {
      res.writeHead(503, { "content-type": "text/plain" }).end("This Run isn't serving that port right now. Previews work while the Run is running.");
      return;
    }
    const headers = { ...req.headers, host: `127.0.0.1:${port}`, cookie: strippedCookieHeader(req.headers.cookie) };
    if (!headers.cookie) delete headers.cookie;
    const upstream = httpRequest({ host: "127.0.0.1", port, method: req.method, path: req.url, headers }, (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    });
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" }).end("The Run's server isn't answering on that port.");
      else res.end();
    });
    req.pipe(upstream);
  }

  app.server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const p = parsePreviewHost(req.headers.host, domain);
    if (!p) return;
    void (async () => {
      const session = read(deps, "preview-session", cookies(req.headers.cookie).get(PREVIEW_COOKIE), p.host);
      const port = session && (await memberOk(deps, session.m)) ? await target(deps, p.shortId, p.name) : null;
      if (!port) {
        socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
        return;
      }
      const upstream = connect(port, "127.0.0.1", () => {
        const headers = { ...req.headers, host: `127.0.0.1:${port}`, cookie: strippedCookieHeader(req.headers.cookie) };
        const lines = [`${req.method} ${req.url} HTTP/1.1`, ...Object.entries(headers).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`), "", ""];
        upstream.write(lines.join("\r\n"));
        if (head.length) upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
      upstream.on("error", () => socket.destroy());
      socket.on("error", () => upstream.destroy());
    })().catch(() => socket.destroy());
  });
}

/** On the app domain: turns the Member's app session into a one-minute token for one Preview host. */
export async function previewHandoffRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const r = typed(app);
  r.get("/api/previews/handoff", { config: { access: "member" }, schema: { querystring: z.object({ host: z.string().min(3).max(300), next: z.string().max(2000).default("/") }) } }, async (req, reply) => {
    const p = parsePreviewHost(req.query.host, deps.config.previewDomain);
    if (!p) return fail(reply, 400, "not_a_preview", "That isn't a Preview address.");
    const token = mint(deps, "preview-handoff", { m: req.session!.member.id, h: p.host, e: Date.now() + HANDOFF_TTL_MS });
    const base = new URL(deps.config.publicUrl ?? `https://${deps.config.appDomain}`);
    const port = base.port ? `:${base.port}` : "";
    return reply.redirect(`${base.protocol}//${p.host}${port}/__one-loop/auth?token=${encodeURIComponent(token)}&next=${encodeURIComponent(req.query.next)}`);
  });
}
