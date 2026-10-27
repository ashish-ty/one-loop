import type { IncomingMessage, ServerResponse } from "node:http";

export interface Req {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  raw: IncomingMessage;
  body: () => Promise<Record<string, unknown>>;
}

export type Handler = (req: Req, res: ServerResponse, params: string[]) => Promise<boolean | void> | boolean | void;

export function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export async function parseBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const buf = await readBody(req);
  const text = buf.toString("utf8");
  if (!text) return {};
  if ((req.headers["content-type"] ?? "").includes("application/json")) return JSON.parse(text) as Record<string, unknown>;
  return Object.fromEntries(new URLSearchParams(text));
}

export function json(res: ServerResponse, status: number, data: unknown): true {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(data));
  return true;
}

export function redirect(res: ServerResponse, location: string): true {
  res.writeHead(302, { location });
  res.end();
  return true;
}

export function bearer(req: Req): string | null {
  const h = req.headers.authorization ?? "";
  const m = /^(?:Bearer|token)\s+(.+)$/i.exec(h);
  return m?.[1] ?? null;
}

export function basic(req: IncomingMessage): { user: string; pass: string } | null {
  const h = req.headers.authorization ?? "";
  const m = /^Basic\s+(.+)$/i.exec(h);
  if (!m?.[1]) return null;
  const decoded = Buffer.from(m[1], "base64").toString("utf8");
  const i = decoded.indexOf(":");
  return i < 0 ? null : { user: decoded.slice(0, i), pass: decoded.slice(i + 1) };
}

/** Matches `pattern` (with `*` segments and a trailing `**`) against a path, returning captures. */
export function match(pattern: string, path: string): string[] | null {
  const re = new RegExp(
    "^" +
      pattern
        .split("/")
        .map((s) => (s === "**" ? "(.*)" : s.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "([^/]+?)")))
        .join("/") +
      "$",
  );
  const m = re.exec(path);
  return m ? m.slice(1).map(decodeURIComponent) : null;
}

export function randomToken(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}
