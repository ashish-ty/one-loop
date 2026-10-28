import { useState } from "react";
import type { LoopDraft } from "./draft.js";
import { Modal } from "./Modal.js";

const INPUT_TYPES = ["string", "repo", "branch", "issue_url", "choice"];
type Input = NonNullable<LoopDraft["inputs"]>[number];

/** The Loop form: name, inputs, Harness and model, Grilling, ask_member, Stop rules and Inbox expiry. */
export function LoopForm({ draft, canSetGrilling, onSave, onClose }: { draft: LoopDraft; canSetGrilling: boolean; onSave: (d: LoopDraft) => void; onClose: () => void }) {
  const [d, setD] = useState<LoopDraft>(draft);
  const set = (patch: Partial<LoopDraft>) => setD({ ...d, ...patch });
  const inputs = d.inputs ?? [];
  const setInput = (i: number, patch: Partial<Input>) => set({ inputs: inputs.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const stop = d.stopRules ?? {};
  const num = (v: string) => (v.trim() === "" ? undefined : Number(v));
  return (
    <Modal title="Loop settings" onClose={onClose}>
      <div className="form-grid">
        <label>
          Name
          <input aria-label="Loop name" value={d.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label>
          Grilling
          <select aria-label="Grilling" value={d.grilling ?? "optional"} disabled={!canSetGrilling} onChange={(e) => set({ grilling: e.target.value as LoopDraft["grilling"] })}>
            <option>optional</option>
            <option>required</option>
            <option>off</option>
          </select>
        </label>
        <label style={{ gridColumn: "1 / -1" }}>
          Description
          <textarea aria-label="Description" rows={2} value={d.description ?? ""} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <label>
          Harness
          <input aria-label="Loop Harness" value={d.harness ?? ""} placeholder="the Instance default" onChange={(e) => set({ harness: e.target.value || null })} />
        </label>
        <label>
          Model
          <input aria-label="Loop model" value={d.model ?? ""} placeholder="the Instance default" onChange={(e) => set({ model: e.target.value || null })} />
        </label>
        <label>
          <input type="checkbox" checked={d.askMember !== false} onChange={(e) => set({ askMember: e.target.checked })} /> Steps may ask the Owner (ask_member)
        </label>
        <label>
          Inbox expiry (days)
          <input aria-label="Inbox expiry" value={d.inboxExpiryDays ?? ""} placeholder="the Instance's" onChange={(e) => set({ inboxExpiryDays: num(e.target.value) ?? null })} />
        </label>
      </div>
      <div className="sect">Inputs</div>
      {inputs.map((inp, i) => (
        <div key={i} className="row small">
          <input aria-label={`Input ${i + 1} name`} value={inp.name} onChange={(e) => setInput(i, { name: e.target.value })} style={{ maxWidth: 140 }} />
          <select aria-label={`Input ${i + 1} type`} value={inp.type} onChange={(e) => setInput(i, { type: e.target.value })}>
            {INPUT_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <label>
            <input type="checkbox" checked={Boolean(inp.required)} onChange={(e) => setInput(i, { required: e.target.checked })} /> required
          </label>
          <input aria-label={`Input ${i + 1} default`} value={inp.default ?? ""} placeholder="default" onChange={(e) => setInput(i, { default: e.target.value || undefined })} style={{ maxWidth: 120 }} />
          {inp.type === "choice" && (
            <input aria-label={`Input ${i + 1} choices`} value={(inp.choices ?? []).join(", ")} placeholder="a, b" onChange={(e) => setInput(i, { choices: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} />
          )}
          <button className="ghost" aria-label={`Remove input ${i + 1}`} onClick={() => set({ inputs: inputs.filter((_, j) => j !== i) })}>
            −
          </button>
        </div>
      ))}
      <button className="small" onClick={() => set({ inputs: [...inputs, { name: `input_${inputs.length + 1}`, type: "string" }] })}>
        Add input
      </button>
      <div className="sect">Stop rules</div>
      <div className="form-grid">
        <label>
          Max cost (USD)
          <input aria-label="Max cost" value={stop.maxCostUsd ?? ""} placeholder="25" onChange={(e) => set({ stopRules: { ...stop, maxCostUsd: num(e.target.value) } })} />
        </label>
        <label>
          Max failed Proofs
          <input aria-label="Max failed Proofs" value={stop.maxFailedProofs ?? ""} placeholder="2" onChange={(e) => set({ stopRules: { ...stop, maxFailedProofs: num(e.target.value) } })} />
        </label>
        <label>
          Max Passes
          <input aria-label="Max Passes" value={stop.maxPasses ?? ""} placeholder="10" onChange={(e) => set({ stopRules: { ...stop, maxPasses: num(e.target.value) } })} />
        </label>
        <label>
          Max running time
          <input aria-label="Max running time" value={stop.maxRunningTime ?? ""} placeholder="the Admin's default, like 4h" onChange={(e) => set({ stopRules: { ...stop, maxRunningTime: e.target.value || null } })} />
        </label>
      </div>
      <button className="primary" onClick={() => onSave(d)}>
        Done
      </button>
    </Modal>
  );
}
