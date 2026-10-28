import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import { useMe } from "../../router.js";
import { pillClass, stateLabel, type RunSummary } from "./types.js";

const STATES = ["queued", "starting", "running", "paused", "done", "failed", "cancelled"];

/** Every Run on the Instance, with filters. Every Member sees every Run. */
export function RunsList() {
  const me = useMe();
  const [mine, setMine] = useState(false);
  const [state, setState] = useState("");
  const [loopId, setLoopId] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const params = new URLSearchParams();
  if (mine) params.set("mine", "true");
  if (state) params.set("state", state);
  if (loopId) params.set("loopId", loopId);
  if (workspaceId) params.set("workspaceId", workspaceId);
  if (ownerId) params.set("ownerId", ownerId);
  const runs = useQuery({ queryKey: ["runs", "list", params.toString()], queryFn: () => api<{ runs: RunSummary[] }>(`/api/runs?${params}`), refetchInterval: 3000 });
  const all = useQuery({ queryKey: ["runs", "list", "all"], queryFn: () => api<{ runs: RunSummary[] }>("/api/runs?limit=500") });
  const uniq = <K extends keyof RunSummary>(k: K, label: keyof RunSummary) => [...new Map((all.data?.runs ?? []).map((r) => [r[k] as string, r[label] as string])).entries()];
  return (
    <div className="screen">
      <h1>Runs</h1>
      <div className="row">
        <label className="row small" style={{ margin: 0 }}>
          <input type="checkbox" style={{ width: "auto" }} checked={mine} onChange={(e) => setMine(e.target.checked)} /> Mine
        </label>
        <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)} style={{ maxWidth: 160 }}>
          <option value="">Any state</option>
          {STATES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Loop filter" value={loopId} onChange={(e) => setLoopId(e.target.value)} style={{ maxWidth: 200 }}>
          <option value="">Any Loop</option>
          {uniq("loopId", "loopName").map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Workspace filter" value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)} style={{ maxWidth: 200 }}>
          <option value="">Any Workspace</option>
          {uniq("workspaceId", "workspaceName").map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label="Owner filter" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} style={{ maxWidth: 200 }}>
          <option value="">Any Owner</option>
          {uniq("ownerId", "ownerName").map(([id, name]) => (
            <option key={id} value={id}>
              {name}
              {id === me.data?.member.id ? " (you)" : ""}
            </option>
          ))}
        </select>
      </div>
      <table>
        <tbody>
          {runs.data?.runs.map((r) => (
            <tr key={r.id}>
              <td>
                <Link to="/runs/$id" params={{ id: r.id }}>
                  <span className="mono muted">{r.shortId}</span> {r.title}
                </Link>
              </td>
              <td>
                <span className={`pill ${pillClass(r.state)}`}>{stateLabel(r)}</span>
              </td>
              <td className="small">
                {r.loopName} v{r.loopVersion}
              </td>
              <td className="small">{r.workspaceName}</td>
              <td className="small">{r.ownerName}</td>
              <td className="small">${r.costUsd.toFixed(2)}</td>
              <td className="small muted">{ago(r.createdAt)}</td>
            </tr>
          ))}
          {runs.data?.runs.length === 0 && (
            <tr>
              <td className="muted">No Runs match.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
