import { useState } from "react";
import { formatFields, lines, parseFields, type StepDraft } from "./draft.js";
import { Modal } from "./Modal.js";

const PROOF_KINDS = ["command", "schema", "approval", "judge"] as const;
const ACTIONS = ["push", "open_change_request", "post_reply", "deploy", "hand_off"] as const;
type Proof = Record<string, unknown>;
type Gated = Record<string, unknown>;

const proofKind = (p: Proof) => PROOF_KINDS.find((k) => k in p) ?? "schema";

function ProofRow({ p, onChange, onRemove }: { p: Proof; onChange: (p: Proof) => void; onRemove: () => void }) {
  const kind = proofKind(p);
  const judge = (p.judge ?? {}) as { criteria?: string; model?: string | null };
  return (
    <div className="row small">
      <select aria-label="Proof kind" value={kind} onChange={(e) => onChange(e.target.value === "command" ? { command: "@check" } : e.target.value === "judge" ? { judge: { criteria: "" } } : { [e.target.value]: true })}>
        {PROOF_KINDS.map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      {kind === "command" && <input aria-label="Proof command" value={String(p.command ?? "")} onChange={(e) => onChange({ ...p, command: e.target.value })} placeholder="@check or a command" />}
      {kind === "judge" && (
        <>
          <input aria-label="Judge criteria" value={judge.criteria ?? ""} onChange={(e) => onChange({ judge: { ...judge, criteria: e.target.value } })} placeholder="What passes" />
          <input aria-label="Judge model" value={judge.model ?? ""} onChange={(e) => onChange({ judge: { ...judge, model: e.target.value || null } })} placeholder="Judge model (optional)" style={{ maxWidth: 160 }} />
        </>
      )}
      <button className="ghost" onClick={onRemove} aria-label="Remove Proof">
        −
      </button>
    </div>
  );
}

function GatedRow({ g, onChange, onRemove }: { g: Gated; onChange: (g: Gated) => void; onRemove: () => void }) {
  const mapping = Object.entries((g.mapping ?? {}) as Record<string, string>).map(([k, v]) => `${k} = ${v}`).join("\n");
  return (
    <div className="row small" style={{ flexWrap: "wrap" }}>
      <select aria-label="Gated action" value={String(g.action)} onChange={(e) => onChange({ action: e.target.value, ask: g.ask ?? true })}>
        {ACTIONS.map((a) => (
          <option key={a}>{a}</option>
        ))}
      </select>
      <label>
        <input type="checkbox" checked={g.ask !== false} onChange={(e) => onChange({ ...g, ask: e.target.checked })} /> ask first
      </label>
      {g.action === "deploy" && <input aria-label="Environment" value={String(g.environment ?? "")} onChange={(e) => onChange({ ...g, environment: e.target.value })} placeholder="Environment" />}
      {g.action === "hand_off" && (
        <>
          <input aria-label="Hand-off Loop" value={String(g.loop ?? "")} onChange={(e) => onChange({ ...g, loop: e.target.value })} placeholder="Loop name" />
          <textarea
            aria-label="Hand-off mapping"
            rows={2}
            defaultValue={mapping}
            placeholder="input = outputs.step.field"
            onBlur={(e) => onChange({ ...g, mapping: Object.fromEntries(lines(e.target.value).map((l) => l.split("=").map((x) => x.trim()) as [string, string])) })}
          />
        </>
      )}
      <button className="ghost" onClick={onRemove} aria-label="Remove Gated action">
        −
      </button>
    </div>
  );
}

/** The step form: prompt, Harness and model, output, Proofs, Gated actions, skip condition and tools rule. */
export function StepForm({ step, inRepeat, onSave, onDelete, onClose }: { step: StepDraft; inRepeat: boolean; onSave: (s: StepDraft) => void; onDelete: () => void; onClose: () => void }) {
  const [s, setS] = useState<StepDraft>(step);
  const [output, setOutput] = useState(formatFields(step.output));
  const set = (patch: Partial<StepDraft>) => setS({ ...s, ...patch });
  const proofs = s.proof ?? [];
  const gated = s.gated ?? [];
  return (
    <Modal title={`Step: ${step.title ?? step.id}`} onClose={onClose}>
      <div className="form-grid">
        <label>
          Id
          <input aria-label="Step id" value={s.id} onChange={(e) => set({ id: e.target.value })} />
        </label>
        <label>
          Title
          <input aria-label="Step title" value={s.title ?? ""} onChange={(e) => set({ title: e.target.value || undefined })} />
        </label>
        <label style={{ gridColumn: "1 / -1" }}>
          Prompt
          <textarea aria-label="Prompt" rows={6} value={s.prompt} onChange={(e) => set({ prompt: e.target.value })} />
        </label>
        {!inRepeat && (
          <>
            <label>
              Harness
              <input aria-label="Step Harness" value={s.harness ?? ""} placeholder="the Loop's" onChange={(e) => set({ harness: e.target.value || undefined })} />
            </label>
            <label>
              Model
              <input aria-label="Step model" value={s.model ?? ""} placeholder="the Loop's" onChange={(e) => set({ model: e.target.value || undefined })} />
            </label>
          </>
        )}
        <label style={{ gridColumn: "1 / -1" }}>
          Output fields (name: type, one per line)
          <textarea aria-label="Output fields" rows={3} value={output} onChange={(e) => setOutput(e.target.value)} />
        </label>
      </div>
      <div className="sect">Proofs</div>
      {proofs.map((p, i) => (
        <ProofRow key={i} p={p} onChange={(np) => set({ proof: proofs.map((x, j) => (j === i ? np : x)) })} onRemove={() => set({ proof: proofs.filter((_, j) => j !== i) })} />
      ))}
      <button className="small" onClick={() => set({ proof: [...proofs, { schema: true }] })}>
        Add Proof
      </button>
      <div className="sect">Gated actions</div>
      {gated.map((g, i) => (
        <GatedRow key={i} g={g} onChange={(ng) => set({ gated: gated.map((x, j) => (j === i ? ng : x)) })} onRemove={() => set({ gated: gated.filter((_, j) => j !== i) })} />
      ))}
      <button className="small" onClick={() => set({ gated: [...gated, { action: "push", ask: true }] })}>
        Add Gated action
      </button>
      <div className="form-grid">
        <label>
          Skip if
          <input aria-label="Skip condition" value={s.skipIf ?? ""} placeholder='outputs.plan.kind == "docs"' onChange={(e) => set({ skipIf: e.target.value || null })} />
        </label>
        <label>
          Web access
          <select aria-label="Web access" value={String(s.webAccess ?? false)} onChange={(e) => set({ webAccess: e.target.value === "true" ? true : e.target.value === "false" ? false : e.target.value })}>
            <option value="false">off</option>
            <option value="true">on</option>
            {typeof s.webAccess === "string" && <option value={s.webAccess}>{s.webAccess}</option>}
          </select>
        </label>
        <label>
          Tools allowed (one glob per line)
          <textarea aria-label="Tools allow" rows={2} defaultValue={(s.tools?.allow ?? []).join("\n")} onBlur={(e) => set({ tools: { ...s.tools, allow: lines(e.target.value) } })} />
        </label>
        <label>
          Tools denied
          <textarea aria-label="Tools deny" rows={2} defaultValue={(s.tools?.deny ?? []).join("\n")} onBlur={(e) => set({ tools: { ...s.tools, deny: lines(e.target.value) } })} />
        </label>
      </div>
      <div className="row">
        <button className="primary" onClick={() => onSave({ ...s, output: parseFields(output) })}>
          Done
        </button>
        <button className="danger" onClick={onDelete}>
          Delete step
        </button>
      </div>
    </Modal>
  );
}
