import { useQuery } from "@tanstack/react-query";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import type { SnapshotInfo, Workspace } from "./types.js";

const STATION: Record<string, string> = { clone: "Repositories", setup: "Setup steps", start: "Start steps", check: "Check command", image: "Snapshot image" };

export function BuildPanel({ workspace }: { workspace: Workspace }) {
  const latest = workspace.snapshot.latest;
  const detail = useQuery({
    queryKey: ["workspaces", workspace.id, "snapshot", latest?.id, latest?.state],
    queryFn: () => api<{ snapshot: SnapshotInfo & { buildLog: string; provingLog: string } }>(`/api/workspaces/${workspace.id}/snapshots/${latest!.id}`),
    enabled: Boolean(latest),
    refetchInterval: latest?.state === "building" ? 2000 : false,
  });
  const history = useQuery({ queryKey: ["workspaces", workspace.id, "snapshots", latest?.id, latest?.state], queryFn: () => api<{ snapshots: SnapshotInfo[] }>(`/api/workspaces/${workspace.id}/snapshots`) });
  if (!latest) return <p className="muted">Save to build the first Snapshot. The build is the proof: setup steps, then start steps and the Check command on the default branch.</p>;
  const s = detail.data?.snapshot;
  return (
    <div className="build-panel">
      {latest.state === "failed" && (
        <p className="c-warn" role="alert">
          The build failed at <b>{STATION[latest.failedStation ?? ""] ?? latest.failedStation}</b>.
          {workspace.snapshot.lastGood ? " Runs keep starting from the last good Snapshot." : " No Run can start until a build succeeds."}
          {latest.failedStation === "check" && " Read the Check output to tell a red default branch from a wrong command."}
        </p>
      )}
      <div className="sect">Build log</div>
      <pre className="log">{s?.buildLog || (latest.state === "building" ? "Waiting for a build slot…" : "")}</pre>
      {(s?.provingLog || latest.state !== "building") && (
        <>
          <div className="sect">Proving run</div>
          <pre className="log">{s?.provingLog || "—"}</pre>
        </>
      )}
      <div className="sect">History</div>
      <table>
        <tbody>
          {history.data?.snapshots.map((h) => (
            <tr key={h.id}>
              <td>
                <span className={`pill snap-${h.state}`}>{h.state}</span>
              </td>
              <td className="small">{h.trigger}</td>
              <td className="small muted">{ago(h.createdAt)}</td>
              <td className="small muted">{h.failedStation ? `failed at ${STATION[h.failedStation] ?? h.failedStation}` : ""}</td>
              <td className="small muted">{h.pruned ? "pruned" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
