import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { api } from "../../api.js";
import { ActivityLog } from "./ActivityLog.js";
import { groupActivity } from "./activity.js";
import { ItemCard, type InboxItem } from "../inbox/ItemCard.js";
import { pillClass, stateLabel, type RunSummary } from "./types.js";
import { useRunEvents } from "./useRunEvents.js";

interface Pass {
  id: string;
  stepId: string;
  number: number;
  state: string;
  proofs: Array<{ id: string; kind: string; ok: boolean; reasons: string[] }>;
}
interface StepDef {
  id?: string;
  title?: string;
  proof?: Array<Record<string, unknown>>;
  repeat?: { until: string; maxPasses: number; steps: Array<{ id: string; title?: string; proof?: Array<Record<string, unknown>> }> };
}
interface RunPageData {
  run: RunSummary & { outputs: Record<string, unknown>; errorMessage: string | null; isOwner: boolean; runningMs: number; runningSince: string | null };
  openItem: { id: string; kind: string; payload: Record<string, unknown>; expiresAt: string | null } | null;
  proposals: Array<{ id: string; action: string; state: string; summary: string; result: Record<string, unknown> | null }>;
  brief: { requestText: string; decisions: string[]; inputs: Record<string, unknown> };
  definition: { steps: StepDef[]; stopRules?: { maxCostUsd?: number } };
  passes: Pass[];
}

const proofLabel = (p: Record<string, unknown>) => Object.keys(p)[0] ?? "proof";

function StepTree({ data, counts, pinned, onPin }: { data: RunPageData; counts: Map<string, number>; pinned: string | null; onPin: (id: string) => void }) {
  type Flat = { id?: string; title?: string; proof?: Array<Record<string, unknown>>; repeat?: StepDef["repeat"] };
  const flat: Flat[] = data.definition.steps.flatMap((s): Flat[] => (s.repeat ? s.repeat.steps.map((x) => ({ ...x, repeat: s.repeat })) : [{ id: s.id, title: s.title, proof: s.proof }]));
  return (
    <nav className="step-tree" aria-label="Steps">
      {flat.map((s, i) => (
        <div key={s.id ?? i} className="step">
          <div>
            <b>{s.title ?? s.id}</b>
            {s.repeat && <span className="small muted"> ↻ ≤{s.repeat.maxPasses}</span>}
          </div>
          <div className="small muted">{(s.proof ?? []).map((p) => `✓ ${proofLabel(p)}`).join(" ")}</div>
          {data.passes
            .filter((p) => p.stepId === s.id)
            .map((p) => (
              <button key={p.id} className={`pass-row ${pinned === p.id ? "on" : ""}`} onClick={() => onPin(p.id)}>
                Pass {p.number} <span className={`pill ${p.state === "passed" ? "Done" : p.state === "failed" ? "Failed" : "Running"}`}>{p.state}</span> <span className="small muted">{counts.get(p.id) ?? 0} events</span>
              </button>
            ))}
        </div>
      ))}
    </nav>
  );
}

/** Every Member can open any Run, read-only; Owner-only controls arrive with their slices. */
export function RunPage({ id }: { id: string }) {
  const page = useQuery({
    queryKey: ["runs", id],
    queryFn: () => api<RunPageData>(`/api/runs/${id}`),
    refetchInterval: (q) => (["done", "failed", "cancelled"].includes(q.state.data?.run.state ?? "") ? false : 2000),
  });
  const { events } = useRunEvents(id);
  const groups = useMemo(() => groupActivity(events), [events]);
  const counts = useMemo(() => new Map(groups.map((g) => [g.passId ?? "", g.count])), [groups]);
  const [pinned, setPinned] = useState<string | null>(null);
  if (!page.data) return <div className="screen muted">Loading…</div>;
  const { run, brief } = page.data;
  const cost = page.data.definition.stopRules?.maxCostUsd;
  return (
    <div className="run-page">
      <header className="run-head">
        <h1>
          <span className="mono muted">{run.shortId}</span> {run.title} <span className={`pill ${pillClass(run.state)}`}>{stateLabel(run)}</span>
        </h1>
        <div className="small muted">
          <Link to="/loops/$id" params={{ id: run.loopId }}>
            {run.loopName} v{run.loopVersion}
          </Link>{" "}
          · {run.workspaceName} · {run.ownerName} · <span className="mono">{run.branch}</span>
        </div>
        {run.errorMessage && <p className="c-warn">{run.errorMessage}</p>}
      </header>
      <div className="run-cols">
        <StepTree data={page.data} counts={counts} pinned={pinned} onPin={setPinned} />
        <ActivityLog groups={groups} pinned={pinned} runId={id} onFollow={() => setPinned(null)} />
        <aside className="run-rail">
          {page.data.openItem && (
            <>
              <div className="sect">Needs you</div>
              <ItemCard item={{ ...page.data.openItem, tier: "needs_you", state: "open", runId: run.id, createdAt: "" } as InboxItem} />
            </>
          )}
          {page.data.proposals.some((p) => p.state === "recorded" || p.state === "approved") && (
            <>
              <div className="sect">Proposals</div>
              {page.data.proposals
                .filter((p) => p.state === "recorded" || p.state === "approved")
                .map((p) => (
                  <div key={p.id} className="small proposal">
                    {p.state === "recorded" ? `If you approve, one-loop will ${p.summary}` : `Approved: one-loop will ${p.summary}`}
                  </div>
                ))}
            </>
          )}
          <div className="sect">Meters</div>
          <div className="meter">
            Cost ${run.costUsd.toFixed(2)}
            {cost ? ` of $${cost}` : ""}
          </div>
          {Object.keys(run.outputs).length > 0 && (
            <>
              <div className="sect">Outputs</div>
              <pre className="log">{JSON.stringify(run.outputs, null, 2)}</pre>
            </>
          )}
          <div className="sect">Brief</div>
          <p className="small">{brief.requestText}</p>
          {brief.decisions.length > 0 && (
            <ul className="small">
              {brief.decisions.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
