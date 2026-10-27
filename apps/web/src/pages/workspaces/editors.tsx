import type { WorkspaceDraft } from "./types.js";

export function StepsEditor({ label, steps, onChange, hint }: { label: string; steps: string[]; onChange: (s: string[]) => void; hint: string }) {
  return (
    <fieldset className="station">
      <legend>{label}</legend>
      <p className="small muted">{hint}</p>
      {steps.map((step, i) => (
        <div className="row" key={i}>
          <span className="mono small muted">{i + 1}</span>
          <textarea
            aria-label={`${label} ${i + 1}`}
            className="mono"
            rows={Math.min(6, Math.max(1, step.split("\n").length))}
            value={step}
            onChange={(e) => onChange(steps.map((s, j) => (j === i ? e.target.value : s)))}
            style={{ flex: 1 }}
          />
          <button type="button" className="ghost" aria-label={`Remove ${label} ${i + 1}`} onClick={() => onChange(steps.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...steps, ""])}>
        Add step
      </button>
    </fieldset>
  );
}

export function PortsEditor({ ports, onChange }: { ports: WorkspaceDraft["ports"]; onChange: (p: WorkspaceDraft["ports"]) => void }) {
  return (
    <div>
      {ports.map((p, i) => (
        <div className="row" key={i}>
          <input aria-label={`Port name ${i + 1}`} placeholder="web" value={p.name} onChange={(e) => onChange(ports.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} style={{ maxWidth: 160 }} />
          <input aria-label={`Port ${i + 1}`} type="number" value={p.port} onChange={(e) => onChange(ports.map((x, j) => (j === i ? { ...x, port: Number(e.target.value) } : x)))} style={{ maxWidth: 110 }} />
          <button type="button" className="ghost" onClick={() => onChange(ports.filter((_, j) => j !== i))}>
            ✕
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...ports, { name: "", port: 3000 }])}>
        Add port
      </button>
    </div>
  );
}

export interface ConnectedRepo {
  id: string;
  fullPath: string;
  host: "github" | "gitlab";
  state: string;
}

export function ReposPicker({ connected, chosen, onChange }: { connected: ConnectedRepo[]; chosen: WorkspaceDraft["repositories"]; onChange: (r: WorkspaceDraft["repositories"]) => void }) {
  const byId = new Map(chosen.map((c) => [c.repositoryId, c]));
  return (
    <div>
      {connected.length === 0 && <p className="muted small">No Repositories are connected yet. An Admin connects them under Admin → Repositories.</p>}
      {connected.map((r) => {
        const c = byId.get(r.id);
        return (
          <div className="row" key={r.id}>
            <label className="row" style={{ margin: 0, minWidth: 260 }}>
              <input
                type="checkbox"
                style={{ width: "auto" }}
                checked={Boolean(c)}
                onChange={(e) => onChange(e.target.checked ? [...chosen, { repositoryId: r.id, dir: r.fullPath.split("/").pop() ?? "repo" }] : chosen.filter((x) => x.repositoryId !== r.id))}
              />
              <span className="mono">{r.fullPath}</span>
              {r.state !== "ok" && <span className="pill Failed">needs reconnecting</span>}
            </label>
            {c && (
              <label className="small muted row" style={{ margin: 0 }}>
                checked out at /workspace/
                <input aria-label={`Directory for ${r.fullPath}`} value={c.dir} onChange={(e) => onChange(chosen.map((x) => (x.repositoryId === r.id ? { ...x, dir: e.target.value } : x)))} style={{ maxWidth: 160 }} />
              </label>
            )}
          </div>
        );
      })}
    </div>
  );
}
