import { and, eq, schema } from "@one-loop/db";
import { stepSchema, type Step } from "@one-loop/domain";
import type { TurnEnded } from "@one-loop/protocol";
import type { AppDeps } from "../context.js";
import { stepsCmd } from "../workspaces/scripts.js";
import { runRepos } from "./container.js";
import { SIDE_SESSION, type PassRow, type RunCtx, type RunEngine } from "./engine.js";
import { appendRunEvent } from "./events.js";
import { renderTemplate } from "./prompt.js";
import { feedbackFrom, type ProofOutcome } from "./proofs.js";

const DIFF_LIMIT = 60_000;
const VERDICT_FIELDS = { verdict: "enum:pass|fail", reasons: "string[]" };

interface Judge {
  criteria: string;
  model: string | null;
}

const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Hashes each repo's HEAD, index, working tree and untracked files, so any change shows. */
function fingerprintScript(dirs: string[]): string {
  const each = dirs.map((d) => `(cd /workspace/${quote(d)} && git -c safe.directory='*' rev-parse HEAD && git -c safe.directory='*' status --porcelain=v1 -uall && git -c safe.directory='*' diff HEAD && git -c safe.directory='*' ls-files -o --exclude-standard -z | xargs -0 -r sha256sum)`);
  return `{ ${each.join("; ")}; } 2>&1 | sha256sum | cut -d' ' -f1`;
}

/** The Run's changes so far against each repo's base, for the Judge to read. */
function diffScript(dirs: string[], base: string | null): string {
  return dirs
    .map((d) => {
      const mergeBase = base ? `$(git -c safe.directory='*' merge-base HEAD origin/${quote(base)} 2>/dev/null || git -c safe.directory='*' rev-parse HEAD)` : "HEAD";
      return `(cd /workspace/${quote(d)} && echo "### ${d}" && git -c safe.directory='*' diff ${mergeBase} && git -c safe.directory='*' ls-files -o --exclude-standard | sed 's/^/new file: /')`;
    })
    .join("; ");
}

export function judgeStep(step: Step): Step {
  return stepSchema.parse({ id: `${step.id}-judge`.slice(0, 60), title: `Judge of ${step.title ?? step.id}`, prompt: "Judge the step.", harness: step.harness, output: VERDICT_FIELDS });
}

export function judgePrompt(ctx: RunCtx, step: Step, output: unknown, judge: Judge, diff: string): string {
  const clipped = diff.length > DIFF_LIMIT ? `${diff.slice(0, DIFF_LIMIT)}\n… (cut at ${DIFF_LIMIT} characters)` : diff;
  return [
    "# You are a Judge",
    "You grade one step of a one-loop Run against the criteria below. You are read-only: read the checkout as you need to, but never change a file. one-loop checks that you didn't.",
    `# Criteria\n${judge.criteria}`,
    `# Request\n${ctx.brief.requestText}`,
    ctx.brief.decisions.length ? `# Decisions and assumptions\n${ctx.brief.decisions.map((d) => `- ${d}`).join("\n")}` : "",
    `# The step: ${step.title ?? step.id}\n${renderTemplate(step.prompt, { inputs: ctx.run.inputs, outputs: ctx.run.outputs })}`,
    `# The step's output\n\`\`\`json\n${JSON.stringify(output ?? null, null, 2)}\n\`\`\``,
    `# The Run's changes so far\n\`\`\`diff\n${clipped || "(no changes)"}\n\`\`\``,
    'Call submit_output with verdict "pass" or "fail" and your reasons. A fail\'s reasons go back to the agent as feedback, so make them specific.',
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Judge Proofs (ADR 0027): after the command or schema Proofs pass, each Judge runs as a
 * fresh read-only session in the Run container on the step's Harness, answering
 * {verdict, reasons}. A fail fails the Proof with its reasons as feedback.
 */
export function registerJudges(deps: AppDeps, engine: RunEngine): void {
  async function exec(ctx: RunCtx, script: string): Promise<string> {
    const res = await deps.launcher.exec({ id: ctx.run.containerId!, cmd: stepsCmd(script), timeoutSec: 120 });
    return res.output.trim();
  }

  async function dirs(ctx: RunCtx): Promise<string[]> {
    return (await runRepos(deps, ctx.ws.id)).map((r) => r.dir);
  }

  const judgesOf = (step: Step): Judge[] => step.proof.flatMap((p) => ("judge" in p ? [p.judge as Judge] : []));

  engine.afterProofs.unshift(async (ctx: RunCtx, pass: PassRow) => {
    const { step } = ctx.steps[ctx.run.stepIndex]!;
    const judges = judgesOf(step);
    if (!judges.length) return "continue";
    const passed = await deps.db.select().from(schema.proofResults).where(and(eq(schema.proofResults.passId, pass.id), eq(schema.proofResults.kind, "judge"), eq(schema.proofResults.ok, true)));
    const index = passed.length;
    if (index >= judges.length) return "continue";
    const judge = judges[index]!;
    const ds = await dirs(ctx);
    const fingerprint = await exec(ctx, fingerprintScript(ds));
    const diff = await exec(ctx, diffScript(ds, ctx.run.baseBranch ?? null));
    await deps.db.update(schema.passes).set({ judge: { index, fingerprint } }).where(eq(schema.passes.id, pass.id));
    await engine.log(ctx.run.id, "judge_started", { passId: pass.id, index, criteria: judge.criteria });
    // A fresh session each Pass, even inside a repeating run (ADR 0005).
    await engine.runTurn(ctx, pass, judgePrompt(ctx, step, pass.output, judge, diff), null, {
      step: judgeStep(step),
      sessionKey: `${SIDE_SESSION}${pass.id}:${index}`,
      model: judge.model ?? null,
    });
    return "handled";
  });

  engine.turnEndListeners.unshift(async (ctx: RunCtx, pass: PassRow, t: TurnEnded) => {
    if (!t.sessionKey.startsWith(SIDE_SESSION)) return "continue";
    if (t.stopReason === "cancelled") return "handled";
    const state = pass.judge;
    const after = await exec(ctx, fingerprintScript(await dirs(ctx)));
    const verdict = t.output as { verdict?: string; reasons?: string[] } | null;
    const result: ProofOutcome =
      !state || after !== state.fingerprint
        ? { kind: "judge", ok: false, output: "", reasons: ["Error: the Judge changed the checkout, which a Judge may never do."] }
        : !verdict?.verdict
          ? { kind: "judge", ok: false, output: t.error ?? "", reasons: [`Error: the Judge returned no verdict${t.error ? ` (${t.error})` : ""}.`] }
          : { kind: "judge", ok: verdict.verdict === "pass", output: "", reasons: verdict.reasons ?? [] };
    await deps.db.transaction(async (tx) => {
      await tx.insert(schema.proofResults).values({ passId: pass.id, kind: "judge", ok: result.ok, output: result.output, reasons: result.reasons });
      await tx.update(schema.passes).set({ judge: null }).where(eq(schema.passes.id, pass.id));
      await appendRunEvent(tx, ctx.run.id, "judge_verdict", { passId: pass.id, index: state?.index ?? null, ok: result.ok, reasons: result.reasons });
    });
    if (!result.ok) await engine.failPass(ctx, pass, [result], feedbackFrom([result]), "proof");
    else await engine.continueEvaluation(ctx, { ...pass, judge: null });
    return "handled";
  });
}
