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

/** The step's output fields as ONE_LOOP_OUTPUT_<field>, so command Proofs can check them without templating agent text into shell. */
export function outputEnv(output: Record<string, unknown> | null): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(output ?? {})) if (["string", "number", "boolean"].includes(typeof v)) env[`ONE_LOOP_OUTPUT_${k}`] = String(v);
  return env;
}

/** Exits 0 when any repo in the workdir has uncommitted changes or commits beyond its upstream. */
const CHANGED_SCRIPT = [
  "g() { git -c safe.directory='*' \"$@\"; }",
  "for d in . */; do",
  '  [ -e "$d/.git" ] || continue',
  '  if g -C "$d" status --porcelain | grep -q . || [ "$(g -C "$d" rev-list --count @{u}..HEAD 2>/dev/null || echo 0)" != 0 ]; then exit 0; fi',
  "done",
  "exit 1",
].join("\n");

async function stepChangedFiles(ctx: ProofContext): Promise<boolean> {
  const res = await ctx.launcher.exec({ id: ctx.containerId, cmd: stepsCmd(`cd ${JSON.stringify(ctx.workdir)} && ${CHANGED_SCRIPT}`), timeoutSec: 60 });
  return res.exitCode === 0;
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
      if (!command && p.whenChanged) {
        results.push({ kind: "command", ok: true, output: "", reasons: ["Skipped: the Workspace has no Check command."] });
        continue;
      }
      if (!command) {
        results.push({ kind: "command", ok: false, output: "", reasons: ["The step uses the Check command, and the Workspace has none."] });
        break;
      }
      if (p.whenChanged && !(await stepChangedFiles(ctx))) {
        results.push({ kind: "command", ok: true, output: "", reasons: ["Skipped: the step changed no files."] });
        continue;
      }
      const env = { ...outputEnv(ctx.turn.output), ...ctx.runSecretEnv };
      const res = await ctx.launcher.exec({ id: ctx.containerId, cmd: stepsCmd(stepsScript("proof", [command], ctx.workdir, ctx.runSecretNames)), env, timeoutSec: COMMAND_TIMEOUT_SEC });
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
