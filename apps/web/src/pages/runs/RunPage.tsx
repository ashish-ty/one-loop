import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { api } from "../../api.js";
import { ActivityLog } from "./ActivityLog.js";
import { useMe } from "../../router.js";
import { CancelButton } from "./CancelButton.js";
import { RetryButton, RunLinks, type RunLinksData } from "./RunLinks.js";
import { SteeringBox, type Note } from "./SteeringBox.js";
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
interface ChangeRequestCard {
  repo: string;
  host: string;
  /** A local repo has no PR: its branch is ready instead (ADR 0032). */
  number: number | null;
  url: string | null;
  branch?: string;
  base?: string;
}

/** PRs/MRs one-loop opened for the Run: the only view of its changes in v1. */
function changeRequests(proposals: RunPageData["proposals"]): ChangeRequestCard[] {
  return proposals.filter((p) => p.action === "open_change_request" && p.state === "performed").flatMap((p) => (p.result?.changeRequests ?? []) as ChangeRequestCard[]);
}

interface RunPageData {
  run: RunSummary & { outputs: Record<string, unknown>; errorMessage: string | null; isOwner: boolean; runningMs: number; runningSince: string | null };
  openItem: { id: string; kind: string; payload: Record<string, unknown>; expiresAt: string | null } | null;
  meters: { costUsd: number; budgetUsd: number; runningMs: number; runningLimitMs: number; failedProofs: number; maxFailedProofs: number | null; maxPasses: number | null } | null;
  notes: Note[];
  previews: Array<{ name: string; url: string }>;
  links: RunLinksData;
  waitingFor: { environment: string; position: number; label: string } | null;
  proposals: Array<{ id: string; action: string; state: string; summary: string; result: Record<string, unknown> | null }>;
  brief: { requestText: string; decisions: string[]; inputs: Record<string, unknown> };
  definition: { steps: StepDef[]; stopRules?: { maxCostUsd?: number } };
  passes: Pass[];
}

const proofLabel = (p: Record<string, unknown>) => Object.keys(p)[0] ?? "proof";

const SETUP_REPAIR = "__setup_repair";

function StepTree({ data, counts, pinned, onPin }: { data: RunPageData; counts: Map<string, number>; pinned: string | null; onPin: (id: string) => void }) {
  type Flat = { id?: string; title?: string; proof?: Array<Record<string, unknown>>; repeat?: StepDef["repeat"] };
  const steps: Flat[] = data.definition.steps.flatMap((s): Flat[] => (s.repeat ? s.repeat.steps.map((x) => ({ ...x, repeat: s.repeat })) : [{ id: s.id, title: s.title, proof: s.proof }]));
  // The Setup repair turn, when start steps failed, is its own row before step one.
  const repaired = data.passes.some((p) => p.stepId === SETUP_REPAIR);
  const flat: Flat[] = repaired ? [{ id: SETUP_REPAIR, title: "Setup repair", proof: [{ command: "start steps pass" }] }, ...steps] : steps;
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

const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;

function Meter({ label, value, max, text }: { label: string; value: number; max: number; text: string }) {
  const pct = Math.min(100, max > 0 ? (value / max) * 100 : 0);
  return (
    <div className="meter" aria-label={`${label}: ${text}`}>
      <div className="row between" style={{ margin: 0 }}>
        <span>{label}</span>
        <span className="small muted">{text}</span>
      </div>
      <div className="bar">
        <div className={`fill ${pct >= 100 ? "full" : pct >= 80 ? "near" : ""}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function Meters({ m }: { m: NonNullable<RunPageData["meters"]> }) {
  return (
    <div>
      <Meter label="Cost" value={m.costUsd} max={m.budgetUsd} text={`$${m.costUsd.toFixed(2)} of $${m.budgetUsd}`} />
      <Meter label="Running time" value={m.runningMs} max={m.runningLimitMs} text={`${minutes(m.runningMs)} of ${minutes(m.runningLimitMs)}`} />
      {m.maxFailedProofs !== null && <Meter label="Failed Proofs" value={m.failedProofs} max={m.maxFailedProofs} text={`${m.failedProofs} of ${m.maxFailedProofs}`} />}
      {m.maxPasses !== null && <Meter label="Passes" value={m.failedProofs + 1} max={m.maxPasses} text={`up to ${m.maxPasses}`} />}
    </div>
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
  const me = useMe();
  if (!page.data) return <div className="screen muted">Loading…</div>;
  const { run, brief } = page.data;
  const cost = page.data.definition.stopRules?.maxCostUsd;
  return (
    <div className="run-page">
      <header className="run-head">
        <h1>
          <span className="mono muted">{run.shortId}</span> {run.title} <span className={`pill ${pillClass(run.state)}`}>{page.data.waitingFor?.label ?? stateLabel(run)}</span>
        </h1>
        <div className="small muted">
          <Link to="/loops/$id" params={{ id: run.loopId }}>
            {run.loopName} v{run.loopVersion}
          </Link>{" "}
          · {run.workspaceName} · {run.ownerName} · <span className="mono">{run.branch}</span>
        </div>
        {run.errorMessage && <p className="c-warn">{run.errorMessage}</p>}
        <RunLinks links={page.data.links} />
        {!["done", "failed", "cancelled"].includes(run.state) && (run.isOwner || me.data?.member.role === "admin") && <CancelButton runId={run.id} />}
        {/* The Owner retries a Failed Run; anyone may retry a Cancelled one. */}
        {(run.state === "cancelled" || (run.state === "failed" && run.isOwner)) && <RetryButton runId={run.id} />}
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
          {changeRequests(page.data.proposals).map((cr) =>
            cr.url ? (
              <div key={cr.url} className="cr-card">
                <div className="sect">{cr.host === "gitlab" ? "Merge request" : "Pull request"}</div>
                <a href={cr.url} target="_blank" rel="noreferrer">
                  {cr.repo} #{cr.number} ↗
                </a>
              </div>
            ) : (
              <div key={`${cr.repo}:${cr.branch}`} className="cr-card">
                <div className="sect">Branch ready</div>
                <div className="small">
                  <span className="mono">{cr.branch}</span> in <span className="mono">{cr.repo}</span>
                </div>
                <div className="small muted mono">
                  git -C {cr.repo} diff {cr.base}...{cr.branch}
                </div>
              </div>
            ),
          )}
          {page.data.proposals.some((p) => p.state === "failed") && (
            <p className="c-warn small">{page.data.proposals.filter((p) => p.state === "failed").map((p) => String(p.result?.error ?? "A Gated action failed.")).join(" ")}</p>
          )}
          {page.data.previews.length > 0 && (
            <>
              <div className="sect">Previews</div>
              {page.data.previews.map((p) => (
                // Opens on its own host; the first visit hands the login over from here.
                <a key={p.name} className="small preview-link" href={p.url} target="_blank" rel="noreferrer">
                  {p.name} ↗
                </a>
              ))}
            </>
          )}
          <div className="sect">Meters</div>
          {page.data.meters ? <Meters m={page.data.meters} /> : <div className="meter">Cost ${run.costUsd.toFixed(2)}{cost ? ` of $${cost}` : ""}</div>}
          {Object.keys(run.outputs).length > 0 && (
            <>
              <div className="sect">Outputs</div>
              <pre className="log">{JSON.stringify(run.outputs, null, 2)}</pre>
            </>
          )}
          {run.isOwner && <SteeringBox runId={id} notes={page.data.notes} live={!["done", "failed", "cancelled"].includes(run.state)} />}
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
