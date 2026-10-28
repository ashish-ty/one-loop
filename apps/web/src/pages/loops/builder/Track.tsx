import { Fragment } from "react";
import { isRepeat, stations, type LoopDraft, type StepPath } from "./draft.js";

interface Props {
  draft: LoopDraft;
  errors: string[];
  /** Stations Grilling's last draft changed, highlighted until the next hand edit. */
  changed: Set<string>;
  readOnly: boolean;
  onStep: (path: StepPath) => void;
  onLoop: () => void;
  onRepeat: (entry: number) => void;
  onInsert: (at: number) => void;
}

const proofLabel = (p: Record<string, unknown>) => Object.keys(p)[0] ?? "proof";

/** The track: Raise terminal, numbered stations with Proofs (✓) and Gated actions (⚑), repeat arcs, Stop rules terminal. */
export function Track({ draft, errors, changed, readOnly, onStep, onLoop, onRepeat, onInsert }: Props) {
  const all = stations(draft);
  const hasError = (id: string) => errors.some((e) => e.includes(`"${id}"`) || e.includes(` ${id} `) || e.startsWith(`Step ${id}`));
  const plus = (at: number) => !readOnly && (
    <button className="track-plus" aria-label={`Insert a step at ${at + 1}`} onClick={() => onInsert(at)}>
      +
    </button>
  );
  return (
    <div className="track" aria-label="Track">
      <button className="terminal" onClick={onLoop}>
        <b>Raise</b>
        <span className="small muted">{(draft.inputs ?? []).map((i) => i.name).join(", ") || "request"}</span>
        <span className="small muted">Grilling {draft.grilling ?? "optional"}</span>
      </button>
      {draft.steps.map((e, i) => (
        <Fragment key={i}>
          {plus(i)}
          {isRepeat(e) ? (
            <div className="repeat-arc">
              <button className="arc-label small" onClick={() => onRepeat(i)}>
                ↻ until {e.repeat.until} passes · ≤{e.repeat.maxPasses ?? 10}
              </button>
              <div className="row">
                {e.repeat.steps.map((s, j) => {
                  const st = all.find((x) => x.path[0] === i && x.path[1] === j)!;
                  return (
                    <button key={s.id} className={`station ${hasError(s.id) ? "bad" : ""} ${s.skipIf ? "skippable" : ""} ${changed.has(s.id) ? "changed" : ""}`} onClick={() => onStep([i, j])}>
                      <span className="small muted">{st.number}</span> <b>{s.title ?? s.id}</b>
                      <span className="small">{(s.proof ?? []).map((p) => `✓ ${proofLabel(p)}`).join(" ")}</span>
                      <span className="small">{(s.gated ?? []).map((g) => `⚑ ${String(g.action)}`).join(" ")}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <button className={`station ${hasError(e.id) ? "bad" : ""} ${e.skipIf ? "skippable" : ""} ${changed.has(e.id) ? "changed" : ""}`} onClick={() => onStep([i])}>
              <span className="small muted">{all.find((x) => x.path.length === 1 && x.path[0] === i)!.number}</span> <b>{e.title ?? e.id}</b>
              <span className="small">{(e.proof ?? []).map((p) => `✓ ${proofLabel(p)}`).join(" ")}</span>
              <span className="small">{(e.gated ?? []).map((g) => `⚑ ${String(g.action)}`).join(" ")}</span>
            </button>
          )}
        </Fragment>
      ))}
      {plus(draft.steps.length)}
      <button className="terminal" onClick={onLoop}>
        <b>Stop rules</b>
        <span className="small muted">${draft.stopRules?.maxCostUsd ?? 25} · {draft.stopRules?.maxFailedProofs ?? 2} failed Proofs</span>
      </button>
    </div>
  );
}
