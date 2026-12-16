import type { IncomingHttpHeaders } from "node:http";
import { StringDecoder } from "node:string_decoder";
import type { Readable, Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

/** A JSON body bigger than this is a model's reply we don't need to meter from. */
const MAX_JSON_BYTES = 8 * 1024 * 1024;

/**
 * The provider's own charge for one response, where it reports one: OpenRouter puts
 * `usage.cost` in USD on every reply (Anthropic-style and OpenAI-style alike).
 */
export function costIn(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { usage?: { cost?: unknown }; message?: { usage?: { cost?: unknown } } };
  const cost = v.usage?.cost ?? v.message?.usage?.cost;
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Reads a response's text as it passes, keeping only the last cost it reports. */
export class CostTap {
  private pending = "";
  private cost: number | null = null;
  private overflow = false;

  constructor(private readonly kind: "json" | "sse") {}

  push(text: string): void {
    if (this.kind === "json") {
      if (this.pending.length + text.length > MAX_JSON_BYTES) this.overflow = true;
      else this.pending += text;
      return;
    }
    const lines = (this.pending + text).split("\n");
    this.pending = lines.pop() ?? "";
    for (const line of lines) this.line(line);
  }

  end(): number | null {
    if (this.kind === "json") return this.overflow ? null : costIn(parsed(this.pending));
    this.line(this.pending);
    return this.cost;
  }

  private line(line: string): void {
    const data = /^data:\s?(.*)$/.exec(line.trimEnd())?.[1];
    if (!data || data === "[DONE]") return;
    this.cost = costIn(parsed(data)) ?? this.cost;
  }
}

function decoderFor(encoding: string | undefined): Transform | null {
  if (encoding === "gzip" || encoding === "x-gzip") return createGunzip();
  if (encoding === "br") return createBrotliDecompress();
  if (encoding === "deflate") return createInflate();
  return null;
}

/**
 * Listens alongside whoever forwards the response, so it never slows the stream, and calls
 * back once with the provider's cost: null when the response isn't a metered model reply.
 */
export function meterResponse(res: Readable & { headers: IncomingHttpHeaders; statusCode?: number }, onCost: (usd: number | null) => void): void {
  const type = String(res.headers["content-type"] ?? "");
  const kind = type.includes("text/event-stream") ? "sse" : type.includes("json") ? "json" : null;
  if (!kind || (res.statusCode ?? 500) >= 400) {
    onCost(null);
    return;
  }
  const tap = new CostTap(kind);
  const text = new StringDecoder("utf8");
  const decoder = decoderFor(String(res.headers["content-encoding"] ?? "").toLowerCase() || undefined);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    tap.push(text.end());
    onCost(tap.end());
  };
  if (!decoder) {
    res.on("data", (c: Buffer) => tap.push(text.write(c)));
    res.once("end", finish);
    return;
  }
  decoder.on("data", (c: Buffer) => tap.push(text.write(c)));
  decoder.once("end", finish);
  decoder.once("error", (e) => {
    console.error("model proxy: couldn't decode a response to meter its cost", e);
    done = true;
    onCost(null);
  });
  res.on("data", (c: Buffer) => decoder.write(c));
  res.once("end", () => decoder.end());
}
