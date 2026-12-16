import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** One scripted reply. The first unused reply whose `match` fits the last user message is used. */
export interface Reply {
  match?: string;
  content: Array<{ type: "text"; text: string } | { type: "tool_use"; name: string; input: Record<string, unknown> }>;
  /** Milliseconds between streamed chunks. */
  chunkDelayMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Only answer requests that offer tools (skips a Harness's side calls, such as titles). */
  withTools?: boolean;
  /** Report this charge in USD as usage.cost, the way OpenRouter does. */
  costUsd?: number;
  /** Fail with this HTTP status instead of answering. */
  status?: number;
}

export interface RecordedRequest {
  api: "anthropic" | "openai";
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
}

export interface FakeModel {
  url: string;
  requests: RecordedRequest[];
  script(replies: Reply[]): void;
  stop(): Promise<void>;
}

function lastUserText(body: Record<string, unknown>): string {
  const messages = (body.messages ?? []) as Array<{ role: string; content: unknown }>;
  const last = [...messages].reverse().find((m) => m.role === "user");
  if (!last) return "";
  if (typeof last.content === "string") return last.content;
  return (last.content as Array<{ type: string; text?: string; content?: unknown }>).map((c) => c.text ?? (typeof c.content === "string" ? c.content : JSON.stringify(c.content ?? ""))).join("\n");
}

/** The usage.cost field, only when the reply was scripted with a charge. */
const charge = (reply: Reply) => (reply.costUsd === undefined ? {} : { cost: reply.costUsd });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A scripted Anthropic- and OpenAI-compatible model endpoint. Test-only. Harnesses
 * reach it through one-loop's model proxy, exactly as they would a real provider.
 */
export async function startFakeModel(opts: { port?: number; host?: string; publicHost?: string } = {}): Promise<FakeModel> {
  const requests: RecordedRequest[] = [];
  let replies: Reply[] = [];
  const used = new Set<number>();

  function pick(body: Record<string, unknown>): Reply {
    const text = lastUserText(body);
    const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
    for (let i = 0; i < replies.length; i++) {
      if (used.has(i)) continue;
      const r = replies[i]!;
      if (r.withTools && !hasTools) continue;
      if (!r.match || new RegExp(r.match).test(text)) {
        used.add(i);
        return r;
      }
    }
    return { content: [{ type: "text", text: "fake reply" }] };
  }

  async function anthropic(body: Record<string, unknown>, res: ServerResponse, reply: Reply): Promise<void> {
    const usage = { input_tokens: reply.inputTokens ?? 10, output_tokens: reply.outputTokens ?? 5, ...charge(reply) };
    const stopReason = reply.content.some((c) => c.type === "tool_use") ? "tool_use" : "end_turn";
    const blocks = reply.content.map((c, i) => (c.type === "text" ? { type: "text", text: c.text } : { type: "tool_use", id: `toolu_fake_${Date.now()}_${i}`, name: c.name, input: c.input }));
    if (!body.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "msg_fake", type: "message", role: "assistant", model: body.model, content: blocks, stop_reason: stopReason, usage }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const send = async (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      if (reply.chunkDelayMs) await sleep(reply.chunkDelayMs);
    };
    await send("message_start", { type: "message_start", message: { id: "msg_fake", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: usage.input_tokens, output_tokens: 0 } } });
    for (const [index, b] of blocks.entries()) {
      if (b.type === "text") {
        await send("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
        for (const word of String(b.text).split(/(?<= )/)) await send("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: word } });
      } else {
        await send("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
        await send("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input) } });
      }
      await send("content_block_stop", { type: "content_block_stop", index });
    }
    await send("message_delta", { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens, ...charge(reply) } });
    await send("message_stop", { type: "message_stop" });
    res.end();
  }

  async function openai(body: Record<string, unknown>, res: ServerResponse, reply: Reply): Promise<void> {
    const toolCalls = reply.content.filter((c) => c.type === "tool_use").map((c, i) => ({ index: i, id: `call_fake_${i}`, type: "function", function: { name: (c as { name: string }).name, arguments: JSON.stringify((c as { input: unknown }).input) } }));
    const text = reply.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("");
    const usage = { prompt_tokens: reply.inputTokens ?? 10, completion_tokens: reply.outputTokens ?? 5, total_tokens: (reply.inputTokens ?? 10) + (reply.outputTokens ?? 5), ...charge(reply) };
    const finish = toolCalls.length ? "tool_calls" : "stop";
    if (!body.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion", model: body.model, choices: [{ index: 0, message: { role: "assistant", content: text || null, tool_calls: toolCalls.length ? toolCalls : undefined }, finish_reason: finish }], usage }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    const chunk = async (delta: unknown, finishReason: string | null = null, withUsage = false) => {
      res.write(`data: ${JSON.stringify({ id: "chatcmpl-fake", object: "chat.completion.chunk", model: body.model, choices: [{ index: 0, delta, finish_reason: finishReason }], ...(withUsage ? { usage } : {}) })}\n\n`);
      if (reply.chunkDelayMs) await sleep(reply.chunkDelayMs);
    };
    await chunk({ role: "assistant" });
    for (const word of text.split(/(?<= )/).filter(Boolean)) await chunk({ content: word });
    if (toolCalls.length) await chunk({ tool_calls: toolCalls });
    await chunk({}, finish, true);
    res.write("data: [DONE]\n\n");
    res.end();
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (req.method === "POST" && path === "/_control/script") {
      replies = JSON.parse(raw) as Reply[];
      used.clear();
      res.writeHead(204).end();
      return;
    }
    if (req.method === "GET" && path === "/_control/requests") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(requests));
      return;
    }
    if (req.method === "GET" && (path.endsWith("/models") || path.endsWith("/v1/models"))) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "fake-model", object: "model", type: "model", display_name: "Fake" }] }));
      return;
    }
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const api = path.endsWith("/messages") ? "anthropic" : path.endsWith("/chat/completions") ? "openai" : null;
    if (!api) {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: `no fake for ${path}` } }));
      return;
    }
    requests.push({ api, path, headers: req.headers, body });
    const reply = pick(body);
    if (reply.status) {
      res.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify({ type: "error", error: { type: "api_error", message: "scripted failure" } }));
      return;
    }
    await (api === "anthropic" ? anthropic(body, res, reply) : openai(body, res, reply));
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (!res.headersSent) res.writeHead(500).end(String(e));
      else res.end();
    });
  });
  await new Promise<void>((r) => server.listen(opts.port ?? 0, opts.host ?? "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://${opts.publicHost ?? "127.0.0.1"}:${port}`,
    requests,
    script: (r) => {
      replies = r;
      used.clear();
    },
    stop: async () => {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
