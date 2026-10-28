import type { SessionUpdate, StopReason } from "@agentclientprotocol/sdk";

/** What a profile's Harness can do natively; the rest is emulated or refused (spec: Agents). */
export interface CapabilityMatrix {
  resume: boolean;
  webTools: boolean;
  /** Native budget cap (Claude Code's maxBudgetUsd); otherwise summed cost plus cancel. */
  nativeBudget: boolean;
  usage: boolean;
}

export interface ToolsRule {
  allow: string[];
  deny: string[];
  /** Judges (and Grilling): no edits, and only read-only shell commands. */
  readOnly?: boolean;
}

export interface McpHttpServer {
  name: string;
  url: string;
  headers: Record<string, string>;
}

export interface SessionOpts {
  cwd: string;
  model: string | null;
  tools: ToolsRule;
  webAccess: boolean;
  mcpServers: McpHttpServer[];
  /** A cost backstop passed to Harnesses that support one. */
  maxBudgetUsd?: number;
  /** Instruction files to load by absolute path (opencode can't read AGENTS.md itself under managed config). */
  instructions?: string[];
}

export interface TurnInput {
  text: string;
}

export type AdapterEvent =
  | { type: "update"; update: SessionUpdate }
  | { type: "permission"; title: string; described: string; decision: "allow" | "deny"; reason: string }
  | { type: "turn_end"; stopReason: StopReason | "error"; error?: string };

export interface Adapter {
  readonly capabilities: CapabilityMatrix;
  readonly stderrTail?: string;
  startSession(opts: SessionOpts): Promise<string>;
  /** Required capability: picks a saved session up again, in a new Harness process if need be. */
  resumeSession(id: string, opts: SessionOpts): Promise<void>;
  /** One prompt turn; the iterable ends when the turn does. */
  prompt(id: string, turn: TurnInput): AsyncIterable<AdapterEvent>;
  cancel(id: string): Promise<void>;
  close(): Promise<void>;
}
