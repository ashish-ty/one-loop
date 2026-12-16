import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { AppDeps } from "../context.js";
import { missingCredentialMessage } from "../harness/providers.js";
import { meterResponse } from "./cost-tap.js";
import type { TokenRecord } from "../tokens.js";

export const PROXY_PREFIX = "/proxy";

/** Where each provider lives when the Admin gave no base URL. Bedrock and Vertex need a gateway's. */
export const DEFAULT_BASE: Record<string, string | null> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  bedrock: null,
  vertex: null,
};

const HOP_HEADERS = new Set(["host", "connection", "content-length", "authorization", "x-api-key", "keep-alive", "transfer-encoding", "upgrade", "proxy-authorization"]);

/** Counts for the Admin status page. */
export class ProxyMetrics {
  requests = 0;
  errors = 0;
  refused = 0;
  lastError: { at: string; message: string } | null = null;

  error(message: string): void {
    this.errors++;
    this.lastError = { at: new Date().toISOString(), message };
  }
}

/** A token bucket per proxy token, refilled continuously. */
class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();

  constructor(private readonly perMinute: number) {}

  take(key: string): boolean {
    const now = Date.now();
    const b = this.buckets.get(key) ?? { tokens: this.perMinute, at: now };
    b.tokens = Math.min(this.perMinute, b.tokens + ((now - b.at) / 60_000) * this.perMinute);
    b.at = now;
    if (b.tokens < 1) {
      this.buckets.set(key, b);
      return false;
    }
    b.tokens -= 1;
    this.buckets.set(key, b);
    return true;
  }
}

function refuse(reply: FastifyReply, status: number, type: string, message: string) {
  // Shaped like both providers' errors, so a Harness shows the message.
  return reply.code(status).send({ type: "error", error: { type, message: `one-loop model proxy: ${message}`, code: type } });
}

function readToken(headers: IncomingMessage["headers"]): string | undefined {
  const key = headers["x-api-key"];
  if (typeof key === "string" && key) return key;
  return /^Bearer (.+)$/.exec(headers.authorization ?? "")?.[1];
}

/**
 * The model proxy: Harnesses call it with a per-container proxy token as their key.
 * It checks the token and its scope, adds the Admin's real credential, and streams the
 * provider's response back verbatim. The real credential never leaves this process.
 */
export async function proxyRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const limiter = new RateLimiter(deps.config.proxyRatePerMinute ?? 600);
  const metrics = deps.proxyMetrics;
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 32 * 1024 * 1024 }, (_req, body, done) => done(null, body));

  app.all<{ Params: { provider: string; "*": string } }>(`${PROXY_PREFIX}/:provider/*`, async (req, reply) => {
    metrics.requests++;
    const raw = readToken(req.headers);
    const token: TokenRecord | null = raw ? await deps.tokens.verify(raw, "proxy") : null;
    if (!token) {
      metrics.refused++;
      const why = raw ? await deps.tokens.revokedReason(raw, "proxy") : null;
      return refuse(reply, 401, "authentication_error", why ? `this Run's token no longer works: ${why}.` : "unknown token.");
    }
    if (!limiter.take(token.id)) {
      metrics.refused++;
      return refuse(reply, 429, "rate_limit_error", "too many requests for this Run; slow down.");
    }
    const provider = req.params.provider;
    const scope = token.scope as { providers?: string[]; models?: string[] | null };
    if (scope.providers && !scope.providers.includes(provider)) {
      metrics.refused++;
      return refuse(reply, 403, "permission_error", `this Run may not use ${provider}.`);
    }
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (scope.models?.length && body.length) {
      try {
        const model = (JSON.parse(body.toString("utf8")) as { model?: string }).model;
        if (model && !scope.models.includes(model)) {
          metrics.refused++;
          return refuse(reply, 403, "permission_error", `this Run may not use the model ${model}.`);
        }
      } catch {
        // not JSON: forward as is
      }
    }
    const creds = await deps.secrets.revealAll("harness_credential", null);
    const cred = creds.find((c) => c.name === provider);
    const base = cred?.meta.baseUrl || DEFAULT_BASE[provider];
    if (!cred || !base) {
      metrics.error(`no credential for ${provider}`);
      // A 4xx, not a 5xx: Harnesses retry 5xx with backoff, and only an Admin can fix this.
      return refuse(reply, 403, "permission_error", missingCredentialMessage(provider));
    }

    const query = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
    const target = new URL(`${base.replace(/\/$/, "")}/${req.params["*"]}${query}`);
    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !HOP_HEADERS.has(k.toLowerCase())) headers[k] = v;
    if (provider === "anthropic") {
      headers["x-api-key"] = cred.value;
      // Anthropic-compatible gateways such as OpenRouter read only a bearer; Anthropic itself, only x-api-key.
      if (cred.meta.baseUrl) headers.authorization = `Bearer ${cred.value}`;
    } else headers.authorization = `Bearer ${cred.value}`;
    if (body.length) headers["content-length"] = String(body.length);

    reply.hijack();
    const send = target.protocol === "https:" ? httpsRequest : httpRequest;
    await new Promise<void>((resolve) => {
      const upstream = send(target, { method: req.method, headers }, (res) => {
        reply.raw.writeHead(res.statusCode ?? 502, Object.fromEntries(Object.entries(res.headers).filter(([k]) => !["connection", "transfer-encoding", "keep-alive"].includes(k))));
        reply.raw.flushHeaders();
        if ((res.statusCode ?? 500) >= 500) metrics.error(`${provider} answered ${res.statusCode}`);
        // What the provider says it charged (OpenRouter does) is the cost of record for the token's owner.
        meterResponse(res, (usd) => {
          if (usd !== null && usd > 0) void deps.costMeter.record(token.owner, usd);
        });
        res.on("data", (c: Buffer) => reply.raw.write(c));
        res.on("end", () => {
          reply.raw.end();
          resolve();
        });
        res.on("error", () => {
          reply.raw.destroy();
          resolve();
        });
      });
      upstream.on("error", (e) => {
        metrics.error(`${provider} unreachable: ${e.message}`);
        if (!reply.raw.headersSent) reply.raw.writeHead(502, { "content-type": "application/json" });
        reply.raw.end(JSON.stringify({ type: "error", error: { type: "api_error", message: `one-loop model proxy: ${provider} is unreachable.` } }));
        resolve();
      });
      req.raw.on("close", () => upstream.destroy());
      upstream.end(body);
    });
  });
}

/** What a Harness in a Run container uses as its provider base URL. */
export function proxyBaseUrl(gatewayHost: string, port: number, provider: string): string {
  return `http://${gatewayHost}:${port}${PROXY_PREFIX}/${provider}`;
}
