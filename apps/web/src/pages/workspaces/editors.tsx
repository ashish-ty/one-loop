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
  host: "github" | "gitlab" | "local";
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

export interface ServiceDraft {
  name: string;
  image: string;
  env: Record<string, string>;
  setupSecrets: string[];
  healthCheck: { cmd: string; intervalSec: number; retries: number } | null;
  dataPath: string | null;
  user: string | null;
}

const envText = (env: Record<string, string>) =>
  Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
const parseEnv = (text: string) => Object.fromEntries(text.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1)]));

/** Services run beside each Run on its own network, reachable by name. No Docker inside the Run (ADR 0008). */
export function ServicesEditor({ services, onChange }: { services: ServiceDraft[]; onChange: (s: ServiceDraft[]) => void }) {
  const set = (i: number, patch: Partial<ServiceDraft>) => onChange(services.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <fieldset className="station">
      <legend>Services</legend>
      <p className="small muted">Databases and the like, started beside every Run on its own network and reachable by their name. Their data survives a pause.</p>
      {services.map((s, i) => (
        <div key={i} className="tile">
          <div className="row">
            <input aria-label={`Service ${i + 1} name`} placeholder="db" value={s.name} onChange={(e) => set(i, { name: e.target.value })} style={{ maxWidth: 120 }} />
            <input aria-label={`Service ${i + 1} image`} placeholder="postgres:16-alpine" value={s.image} onChange={(e) => set(i, { image: e.target.value })} />
            <button type="button" className="ghost" onClick={() => onChange(services.filter((_, j) => j !== i))}>
              ✕
            </button>
          </div>
          <textarea aria-label={`Service ${i + 1} env`} className="mono" rows={2} placeholder="POSTGRES_DB=app" value={envText(s.env)} onChange={(e) => set(i, { env: parseEnv(e.target.value) })} />
          <div className="row">
            <input aria-label={`Service ${i + 1} Setup secrets`} placeholder="Setup secrets it needs, e.g. POSTGRES_PASSWORD" value={s.setupSecrets.join(", ")} onChange={(e) => set(i, { setupSecrets: e.target.value.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean) })} />
            <input
              aria-label={`Service ${i + 1} health check`}
              placeholder="Health check, e.g. pg_isready -U postgres"
              value={s.healthCheck?.cmd ?? ""}
              onChange={(e) => set(i, { healthCheck: e.target.value ? { cmd: e.target.value, intervalSec: 2, retries: 30 } : null })}
            />
          </div>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...services, { name: "", image: "", env: {}, setupSecrets: [], healthCheck: null, dataPath: null, user: null }])}>
        Add Service
      </button>
    </fieldset>
  );
}
