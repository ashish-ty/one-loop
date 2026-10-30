import { useQuery } from "@tanstack/react-query";
import { api } from "../../api.js";
import { ago } from "../../format.js";

interface StatusView {
  components: Array<{ name: string; ok: boolean; detail?: string }>;
  capacity: { allocatable: { cpus: number; memoryMb: number }; used: { cpus: number; memoryMb: number; runs: number } };
  queue: { depth: number; headWaitMs: number | null; waitReasons: string[] };
  disk: { usedPct: number | null; totalBytes: number | null; lowPct: number; stopPct: number; enforced: boolean; volumes: Array<{ name: string; owner: { kind: string; id: string }; sizeBytes: number | null }> };
  snapshots: { building: number; failedLastDay: Array<{ id: string; workspace: string; station: string | null; at: string }> };
  backup: { lastAt: string | null; stale: boolean };
  proxy: { requests: number; errors: number; refused: number; lastError: { at: string; message: string } | null };
  preflight: { hard: string[]; soft: string[] };
  masterKey: string;
  alerts: Array<{ kind: string; text: string }>;
}

const gb = (b: number | null) => (b === null ? "?" : `${(b / 1024 ** 3).toFixed(1)} GB`);
const mins = (ms: number | null) => (ms === null ? "—" : `${Math.round(ms / 60_000)} min`);

/** The Admin status page: health, capacity, the queue, disk, builds, backups, the model proxy and preflight. */
export function Status() {
  const q = useQuery({ queryKey: ["admin", "status"], queryFn: () => api<StatusView>("/api/admin/status"), refetchInterval: 15_000 });
  if (!q.data) return <div className="muted">Loading…</div>;
  const s = q.data;
  return (
    <div>
      <h2>Status</h2>
      {s.alerts.length > 0 && (
        <ul className="c-warn">
          {s.alerts.map((a) => (
            <li key={a.kind + a.text}>{a.text}</li>
          ))}
        </ul>
      )}
      <div className="sect">Components</div>
      <table aria-label="Components">
        <tbody>
          {s.components.map((c) => (
            <tr key={c.name}>
              <td>{c.name}</td>
              <td className={c.ok ? "c-ok" : "c-warn"}>{c.ok ? "OK" : "Down"}</td>
              <td className="small muted">{c.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="sect">Capacity</div>
      <p className="small">
        {s.capacity.used.cpus} of {s.capacity.allocatable.cpus} CPUs, {s.capacity.used.memoryMb} of {s.capacity.allocatable.memoryMb} MB for {s.capacity.used.runs} Runs.
      </p>
      <div className="sect">Run queue</div>
      <p className="small">
        {s.queue.depth} queued; the head has waited {mins(s.queue.headWaitMs)}
        {s.queue.waitReasons.length ? ` (${s.queue.waitReasons.join(", ")})` : ""}.
      </p>
      <div className="sect">Disk</div>
      <p className="small" aria-label="Disk use">
        {s.disk.usedPct ?? "?"}% of {gb(s.disk.totalBytes)} used; marks at {s.disk.lowPct}% and {s.disk.stopPct}%. {s.disk.enforced ? "Per-container limits are enforced (xfs with pquota)." : "Disk is watched, not enforced, on this host."}
      </p>
      {s.disk.volumes.length > 0 && (
        <table className="small">
          <tbody>
            {s.disk.volumes.map((v) => (
              <tr key={v.name}>
                <td className="mono">{v.name}</td>
                <td className="muted">
                  {v.owner.kind} {v.owner.id.slice(0, 8)}
                </td>
                <td>{gb(v.sizeBytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="sect">Snapshot builds</div>
      <p className="small">{s.snapshots.building} building.</p>
      {s.snapshots.failedLastDay.map((f) => (
        <p key={f.id} className="small c-warn">
          {f.workspace} failed at {f.station ?? "?"} {ago(f.at)}.
        </p>
      ))}
      <div className="sect">Backups</div>
      <p className={`small ${s.backup.stale ? "c-warn" : ""}`}>{s.backup.lastAt ? `Last backup ${ago(s.backup.lastAt)}.` : "No backup yet."}</p>
      <p className="small muted">{s.masterKey}</p>
      <div className="sect">Model proxy</div>
      <p className="small">
        {s.proxy.requests} requests, {s.proxy.errors} errors, {s.proxy.refused} refused since the app started.
        {s.proxy.lastError && ` Last error ${ago(s.proxy.lastError.at)}: ${s.proxy.lastError.message}`}
      </p>
      <div className="sect">Preflight</div>
      {s.preflight.soft.length + s.preflight.hard.length ? (
        <ul className="small c-warn">
          {[...s.preflight.hard, ...s.preflight.soft].map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      ) : (
        <p className="small">No warnings.</p>
      )}
    </div>
  );
}
