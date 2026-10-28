import type { Proof, Step } from "@one-loop/domain";
import type { LauncherClient } from "@one-loop/protocol";
import { stepsCmd, stepsScript } from "../workspaces/scripts.js";

export interface ProofOutcome {
  kind: "command" | "schema" | "approval" | "judge";
  ok: boolean;
  output: string;
  reasons: string[];
}

export interface ProofContext {
  launcher: LauncherClient;
  containerId: string;
  workdir: string;
  checkCommand: string | null;
  /** Run secrets for command Proofs, which run as the agent would. */
  runSecretEnv: Record<string, string>;
  runSecretNames: string[];
  turn: { output: Record<string, unknown> | null; outputError: string | null };
}

const COMMAND_TIMEOUT_SEC = 1800;

/** A command Proof's command: "@check" means the Workspace's Check command. */
export function proofCommand(p: { command: string }, checkCommand: string | null): string | null {
  return p.command.trim() === "@check" ? checkCommand : p.command;
}

/**
 * The deterministic Proofs a step's turn must show, in order: command, then schema.
 * Stops at the first failure. Approval and Judge Proofs are handled by their own slices.
 */
export async function runDeterministicProofs(step: Step, ctx: ProofContext): Promise<ProofOutcome[]> {
  const ordered: Proof[] = [...step.proof.filter((p) => "command" in p), ...step.proof.filter((p) => "schema" in p)];
  const results: ProofOutcome[] = [];
  for (const p of ordered) {
    if ("command" in p) {
      const command = proofCommand(p, ctx.checkCommand);
      if (!command) {
        results.push({ kind: "command", ok: false, output: "", reasons: ["The step uses the Check command, and the Workspace has none."] });
        break;
      }
      const res = await ctx.launcher.exec({ id: ctx.containerId, cmd: stepsCmd(stepsScript("proof", [command], ctx.workdir, ctx.runSecretNames)), env: ctx.runSecretEnv, timeoutSec: COMMAND_TIMEOUT_SEC });
      const ok = res.exitCode === 0;
      results.push({ kind: "command", ok, output: res.output, reasons: ok ? [] : [res.timedOut ? `\`${command}\` timed out` : `\`${command}\` exited ${res.exitCode}`] });
      if (!ok) break;
    } else if ("schema" in p) {
      const ok = ctx.turn.output !== null;
      results.push({ kind: "schema", ok, output: ok ? JSON.stringify(ctx.turn.output) : "", reasons: ok ? [] : [ctx.turn.outputError ?? "no valid submit_output call"] });
      if (!ok) break;
    }
  }
  return results;
}

/** What a failed Proof tells the next Pass. */
export function feedbackFrom(results: ProofOutcome[]): string {
  const failed = results.find((r) => !r.ok);
  if (!failed) return "";
  const tail = failed.output.split("\n").slice(-80).join("\n");
  return `The ${failed.kind} Proof failed: ${failed.reasons.join("; ")}${tail ? `\n\n${tail}` : ""}`;
}
