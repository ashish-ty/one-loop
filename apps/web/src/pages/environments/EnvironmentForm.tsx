import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import type { EnvDefinition } from "./types.js";

/** The Admin's definition form: compose file at a pinned ref, Repositories with Baselines, ports, health, hold, yes. */
export function EnvironmentForm({ initial, isNew, onSave, saving, error }: { initial: EnvDefinition; isNew: boolean; onSave: (d: EnvDefinition) => void; saving: boolean; error: string | null }) {
  const repos = useQuery({ queryKey: ["repositories"], queryFn: () => api<{ repositories: Array<{ id: string; fullPath: string }> }>("/api/repositories") });
  const [d, setD] = useState<EnvDefinition>(initial);
  const set = (patch: Partial<EnvDefinition>) => setD({ ...d, ...patch });
  const repoOptions = (repos.data?.repositories ?? []).map((r) => (
    <option key={r.id} value={r.id}>
      {r.fullPath}
    </option>
  ));
  return (
    <form
      className="form-grid"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(d);
      }}
    >
      <label>
        Name
        <input aria-label="Environment name" value={d.name} disabled={!isNew} onChange={(e) => set({ name: e.target.value })} placeholder="qa" />
      </label>
      <label>
        Compose file Repository
        <select aria-label="Compose Repository" value={d.composeRepositoryId} onChange={(e) => set({ composeRepositoryId: e.target.value })}>
          <option value="">Choose a Repository</option>
          {repoOptions}
        </select>
      </label>
      <label>
        Compose file path
        <input aria-label="Compose path" className="mono" value={d.composePath} onChange={(e) => set({ composePath: e.target.value })} />
      </label>
      <label>
        Pinned ref
        <input aria-label="Compose ref" className="mono" value={d.composeRef} onChange={(e) => set({ composeRef: e.target.value })} />
      </label>
      <fieldset className="station" style={{ gridColumn: "1 / -1" }}>
        <legend>Repositories it builds</legend>
        <p className="small muted">
          Each is checked out at its Baseline (or a Run's commit while leased) under /src/&lt;dir&gt;; the compose file finds it as {"${ONE_LOOP_SRC_<DIR>}"} and publishes {"${ONE_LOOP_PORT_1}"}… on 127.0.0.1.
        </p>
        {d.repositories.map((r, i) => (
          <div key={i} className="row">
            <select aria-label={`Built Repository ${i + 1}`} value={r.repositoryId} onChange={(e) => set({ repositories: d.repositories.map((x, j) => (j === i ? { ...x, repositoryId: e.target.value } : x)) })}>
              <option value="">Choose</option>
              {repoOptions}
            </select>
            <input aria-label={`Directory ${i + 1}`} className="mono" value={r.dir} onChange={(e) => set({ repositories: d.repositories.map((x, j) => (j === i ? { ...x, dir: e.target.value } : x)) })} style={{ maxWidth: 140 }} />
            <input aria-label={`Baseline ${i + 1}`} className="mono" value={r.baseline} onChange={(e) => set({ repositories: d.repositories.map((x, j) => (j === i ? { ...x, baseline: e.target.value } : x)) })} style={{ maxWidth: 140 }} />
            <button type="button" className="ghost" onClick={() => set({ repositories: d.repositories.filter((_, j) => j !== i) })}>
              ✕
            </button>
          </div>
        ))}
        <button type="button" onClick={() => set({ repositories: [...d.repositories, { repositoryId: "", dir: "", baseline: "main" }] })}>
          Add Repository
        </button>
      </fieldset>
      <label>
        Ports
        <input aria-label="Port count" type="number" min={0} max={10} value={d.portCount} onChange={(e) => set({ portCount: Number(e.target.value) })} />
      </label>
      <label>
        Max hold (minutes)
        <input aria-label="Max hold" type="number" min={5} value={d.maxHoldMinutes} onChange={(e) => set({ maxHoldMinutes: Number(e.target.value) })} />
      </label>
      <label style={{ gridColumn: "1 / -1" }}>
        Health check (run on the Environment's network)
        <input aria-label="Health check" className="mono" value={d.healthCheck.cmd} onChange={(e) => set({ healthCheck: { ...d.healthCheck, cmd: e.target.value } })} />
      </label>
      <label>
        Health timeout (s)
        <input aria-label="Health timeout" type="number" min={10} value={d.healthCheck.timeoutSec} onChange={(e) => set({ healthCheck: { ...d.healthCheck, timeoutSec: Number(e.target.value) } })} />
      </label>
      <label>
        <input type="checkbox" checked={d.needsYes} onChange={(e) => set({ needsYes: e.target.checked })} /> A deploy needs the Owner's yes
      </label>
      <div style={{ gridColumn: "1 / -1" }}>
        <button className="primary" type="submit" disabled={saving}>
          {isNew ? "Create and deploy Baseline" : "Save"}
        </button>
        {error && (
          <p role="alert" className="c-warn small">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}
