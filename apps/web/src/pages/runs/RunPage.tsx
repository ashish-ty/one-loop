import { useQuery } from "@tanstack/react-query";
import { api } from "../../api.js";
import { pillClass, stateLabel, type RunSummary } from "./types.js";

interface RunPageData {
  run: RunSummary & { outputs: Record<string, unknown>; errorMessage: string | null; isOwner: boolean };
  brief: { requestText: string; decisions: string[] };
  passes: Array<{ id: string; stepId: string; number: number; state: string; proofs: Array<{ id: string; kind: string; ok: boolean; reasons: string[] }> }>;
}

/** A Run's state, steps and Proofs. The live activity log lands with the full Run page. */
export function RunPage({ id }: { id: string }) {
  const page = useQuery({
    queryKey: ["runs", id],
    queryFn: () => api<RunPageData>(`/api/runs/${id}`),
    refetchInterval: (q) => (["done", "failed", "cancelled"].includes(q.state.data?.run.state ?? "") ? false : 1500),
  });
  if (!page.data) return <div className="screen muted">Loading…</div>;
  const { run, brief, passes } = page.data;
  return (
    <div className="screen">
      <h1>
        <span className="mono muted">{run.shortId}</span> {run.title} <span className={`pill ${pillClass(run.state)}`}>{stateLabel(run)}</span>
      </h1>
      <p className="small muted">
        {run.loopName} v{run.loopVersion} · {run.workspaceName} · {run.ownerName} · <span className="mono">{run.branch}</span>
      </p>
      {run.errorMessage && <p className="c-warn">{run.errorMessage}</p>}
      <div className="sect">Steps</div>
      <table>
        <tbody>
          {passes.map((p) => (
            <tr key={p.id}>
              <td>
                {p.stepId} <span className="muted small">pass {p.number}</span>
              </td>
              <td>
                <span className={`pill ${p.state === "passed" ? "Done" : p.state === "failed" ? "Failed" : "Running"}`}>{p.state}</span>
              </td>
              <td className="small">{p.proofs.map((x) => `${x.ok ? "✓" : "✗"} ${x.kind}`).join("  ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {Object.keys(run.outputs).length > 0 && (
        <>
          <div className="sect">Outputs</div>
          <pre className="log">{JSON.stringify(run.outputs, null, 2)}</pre>
        </>
      )}
      <div className="sect">Brief</div>
      <p>{brief.requestText}</p>
    </div>
  );
}
