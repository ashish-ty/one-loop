import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { api } from "../../api.js";
import { GrillingPanel } from "../loops/builder/GrillingPanel.js";
import { ActivityLog } from "../runs/ActivityLog.js";
import { groupActivity } from "../runs/activity.js";
import { useRunEvents } from "../runs/useRunEvents.js";
import { ResolutionCard } from "./ResolutionCard.js";
import type { MapChange, MapView, TicketView } from "./types.js";

type Proposed = { answer: string | null; gist: string | null; changes: MapChange[]; findings: Array<{ claim: string; source: string }>; openQuestions: string[]; runState?: string | null };

function ResearchLog({ runId }: { runId: string }) {
  const { events } = useRunEvents(runId);
  const groups = useMemo(() => groupActivity(events), [events]);
  return (
    <div className="ticket-log">
      <ActivityLog groups={groups} pinned={null} runId={runId} onFollow={() => undefined} />
    </div>
  );
}

const asAnswer = (p: Proposed) =>
  [p.answer ?? "", p.findings.length ? `\n\nFindings:\n${p.findings.map((f) => `- ${f.claim} (${f.source})`).join("\n")}` : "", p.openQuestions.length ? `\n\nOpen questions:\n${p.openQuestions.map((q) => `- ${q}`).join("\n")}` : ""].join("");

/** A Grilling or Research Ticket's work, for its claimer: the session or the Run, then the Resolution card. */
export function TicketWorkPanel({ ticket, view, onChange }: { ticket: TicketView; view: MapView; onChange: () => void }) {
  const proposed = useQuery({ queryKey: ["tickets", ticket.id, "proposed"], queryFn: () => api<Proposed>(`/api/tickets/${ticket.id}/proposed`), refetchInterval: 3000 });
  const noop = useCallback(() => undefined, []);
  const p = proposed.data;
  // A new proposal from Grilling (or the Run's findings) re-seeds the card.
  const seed = p ? JSON.stringify([p.answer, p.gist, p.changes, p.findings.length]) : "none";
  return (
    <>
      {ticket.type === "grilling" && ticket.conversationId && (
        <GrillingPanel conversationId={ticket.conversationId} create={{}} draftKind="map_change" readOnly={false} placeholder="Work the question through with Grilling. When it's settled, Grilling proposes the answer and any Map changes." draft={null} onConversation={noop} onDraft={noop} />
      )}
      {ticket.type === "research" && ticket.run && (
        <>
          <p className="small">
            Research Run{" "}
            <Link to="/runs/$id" params={{ id: ticket.run.id }}>
              {ticket.run.shortId}
            </Link>{" "}
            <span className="pill">{ticket.run.state}</span>
          </p>
          {ticket.run.state === "done" ? (
            p && p.findings.length > 0 && (
              <ul className="small">
                {p.findings.map((f, i) => (
                  <li key={i}>
                    {f.claim} <span className="muted mono">{f.source}</span>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <ResearchLog runId={ticket.run.id} />
          )}
        </>
      )}
      {p && <ResolutionCard key={seed} ticket={ticket} view={view} initial={{ answer: p.findings.length || p.openQuestions.length ? asAnswer(p) : (p.answer ?? ""), gist: p.gist ?? "" }} proposed={p.changes} onDone={onChange} />}
    </>
  );
}
