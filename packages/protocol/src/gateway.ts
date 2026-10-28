import { z } from "zod";
import { ownerSchema } from "./launcher.js";

/** The runner ↔ gateway protocol. The gateway accepts this version and the one before it (ADR 0023). */
export const GATEWAY_PROTOCOL_VERSION = 2;
export const OLDEST_ACCEPTED_PROTOCOL = GATEWAY_PROTOCOL_VERSION - 1;

/** WebSocket close codes the gateway uses. */
export const CLOSE = { badToken: 4001, tooOld: 4002, replaced: 4003, protocol: 4004 } as const;

export const helloParams = z.object({
  protocolVersion: z.number().int(),
  runnerVersion: z.string().max(100),
  owner: ownerSchema,
});
export type HelloParams = z.infer<typeof helloParams>;
/** Run secrets come back in env: the runner keeps them in memory for Harness commands, and scrubs them from events. */
export const helloResult = z.object({ lastSeq: z.number().int().min(0), env: z.record(z.string()).default({}) });
export type HelloResult = z.infer<typeof helloResult>;

/** One event from the runner. Seq starts at 1 and has no gaps; the gateway stores each seq once. */
export const runnerEvent = z.object({
  seq: z.number().int().min(1),
  kind: z.string().min(1).max(80),
  payload: z.unknown(),
  at: z.string(),
});
export type RunnerEvent = z.infer<typeof runnerEvent>;

export const ackParams = z.object({ seq: z.number().int().min(0) });

/** Control calls from one-loop to the runner, over the same socket. */
export const controlParams = z.discriminatedUnion("op", [
  z.object({ op: z.literal("prompt"), turn: z.record(z.unknown()) }),
  z.object({ op: z.literal("cancel"), reason: z.string().max(200).optional() }),
  z.object({ op: z.literal("interrupt"), note: z.string().max(20_000) }),
  z.object({ op: z.literal("steer"), note: z.string().max(20_000) }),
  z.object({ op: z.literal("resume"), turn: z.record(z.unknown()) }),
  z.object({ op: z.literal("shutdown") }),
  z.object({ op: z.literal("ping") }),
]);
export type ControlParams = z.infer<typeof controlParams>;

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}
export interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}
export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}
export type JsonRpcMessage = JsonRpcRequest | JsonRpcNotification | JsonRpcResponse;

export function parseRpc(text: string): JsonRpcMessage | null {
  try {
    const m = JSON.parse(text) as JsonRpcMessage;
    return m && m.jsonrpc === "2.0" ? m : null;
  } catch {
    return null;
  }
}
