import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import { snapshotLabel, type Workspace } from "./types.js";

export function WorkspacesList() {
  const list = useQuery({ queryKey: ["workspaces"], queryFn: () => api<{ workspaces: Workspace[] }>("/api/workspaces"), refetchInterval: 5000 });
  return (
    <div className="screen">
      <div className="row between">
        <h1>Workspaces</h1>
        <Link to="/workspaces/new">
          <button className="primary">New Workspace</button>
        </Link>
      </div>
      <table>
        <tbody>
          {list.data?.workspaces.map((w) => (
            <tr key={w.id} className="click">
              <td>
                <Link to="/workspaces/$id" params={{ id: w.id }}>
                  <b>{w.name}</b>
                </Link>
              </td>
              <td>
                <span className={`pill snap-${w.snapshot.state.replace(" ", "-")}`}>{snapshotLabel(w.snapshot, (i) => ago(i))}</span>
              </td>
              <td className="small muted">{w.snapshot.latest ? `Last build ${ago(w.snapshot.latest.createdAt)}` : "No builds"}</td>
              <td className="mono small">{w.repositories.map((r) => r.fullPath).join(", ")}</td>
              <td className="small muted">{w.runsUsing} Runs now</td>
            </tr>
          ))}
          {list.data?.workspaces.length === 0 && (
            <tr>
              <td className="muted">No Workspaces yet. A Workspace says which repositories a Run checks out and how to prepare them.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
