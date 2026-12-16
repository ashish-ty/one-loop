/**
 * A Pi extension, loaded into every Pi process one-loop starts (`pi -e <this file>`).
 * Pi asks no one before a tool runs, so this hook asks for it: `ctx.ui.confirm` becomes
 * an ACP permission request through pi-acp, and the runner answers it from the step's
 * tools rule, as it does for every Harness (ADR 0035). It runs inside Pi, so it imports
 * nothing.
 */

/** The marker the runner looks for, so no other dialog can pass for a tool call. */
export const GATE_MARKER = "oneLoopGate";

/** one-loop's own MCP tools (submit_output, Proposals, ask_member) are never gated. */
const OWN_TOOL_PREFIX = "mcp__one_loop__";

export const GATE_DENIED =
  "one-loop refused this tool call under the step's tools rule. Gated actions (pushing, change requests, deploys) are proposed through one-loop's propose_* tools, and a read-only session can't change files or run commands that do.";

interface ToolCallEvent {
  toolName: string;
  input: unknown;
}

interface GateContext {
  hasUI?: boolean;
  ui?: { confirm(title: string, message: string): Promise<boolean> };
}

interface PiApi {
  on(event: string, handler: (event: ToolCallEvent, ctx: GateContext) => Promise<unknown>): void;
}

const titleOf = (tool: string) => tool.charAt(0).toUpperCase() + tool.slice(1);

export default function oneLoopGate(pi: PiApi): void {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName.startsWith(OWN_TOOL_PREFIX)) return undefined;
    if (!ctx.hasUI || !ctx.ui) return { block: true, reason: GATE_DENIED };
    const message = JSON.stringify({ [GATE_MARKER]: 1, tool: event.toolName, input: event.input });
    const allowed = await ctx.ui.confirm(titleOf(event.toolName), message).catch(() => false);
    return allowed ? undefined : { block: true, reason: GATE_DENIED };
  });
}
