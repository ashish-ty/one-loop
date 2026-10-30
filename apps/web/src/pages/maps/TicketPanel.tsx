import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import { ResolutionCard } from "./ResolutionCard.js";
import { TaskWork } from "./TaskWork.js";
import { TicketWorkPanel } from "./TicketWorkPanel.js";
import { TYPE_LABEL, type MapView, type TicketView } from "./types.js";

function OutOfScope({ ticket, onDone }: { ticket: TicketView; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const rule = useMutation({ mutationFn: () => api(`/api/tickets/${ticket.id}/out-of-scope`, { method: "POST", body: { reason } }), onSuccess: onDone });
  return (
    <details className="small">
      <summary>Rule out of scope</summary>
      <input aria-label="Out-of-scope reason" placeholder="Why it's out of scope" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button disabled={!reason.trim()} onClick={() => rule.mutate()}>
        Rule out of scope
      </button>
      {rule.error && <p className="c-warn">{rule.error.message}</p>}
    </details>
  );
}

/** The selected Ticket: Claim on the frontier, what a blocked one waits on, the claimer's work and Resolution. */
export function TicketPanel({ ticket, view, meId, onChange }: { ticket: TicketView; view: MapView; meId: string; onChange: () => void }) {
  const act = useMutation({ mutationFn: (verb: "claim" | "release") => api(`/api/tickets/${ticket.id}/${verb}`, { method: "POST", body: verb === "claim" && workspaceId ? { workspaceId } : {} }), onSuccess: onChange });
  const research = ticket.type === "research" && ticket.canClaim;
  const workspaces = useQuery({ queryKey: ["workspaces"], queryFn: () => api<{ workspaces: Array<{ id: string; name: string }> }>("/api/workspaces"), enabled: research });
  const [workspaceId, setWorkspaceId] = useState("");
  const mine = ticket.claimedBy?.id === meId;
  const num = (id: string) => `#${view.tickets.find((t) => t.id === id)?.number ?? "?"}`;
  return (
    <div className="map-panel-body">
      <h2>
        #{ticket.number} <span className="pill">{TYPE_LABEL[ticket.type]}</span>
      </h2>
      <p>{ticket.question}</p>
      {ticket.state === "closed" && (
        <>
          <p className="small muted">Resolved by @{ticket.resolvedBy}.</p>
          <p className="small">
            <b>{ticket.gist}</b>
          </p>
          <pre className="small wrap">{ticket.answer}</pre>
        </>
      )}
      {ticket.state === "out_of_scope" && <p className="small muted">Out of scope: {ticket.outOfScopeReason}</p>}
      {ticket.state === "open" && ticket.waitingOn.length > 0 && <p className="small muted">Waits on {ticket.waitingOn.map(num).join(", ")}; it can't be claimed yet.</p>}
      {ticket.state === "open" && ticket.claimedBy && !mine && <p className="small">Claimed by @{ticket.claimedBy.username}. Only they can resolve it.</p>}
      {ticket.canClaim && (
        <div className="row">
          {research && (
            <select aria-label="Workspace for the Research Run" value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value)}>
              <option value="">Workspace…</option>
              {(workspaces.data?.workspaces ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          )}
          <button className="primary" disabled={act.isPending || (research && !workspaceId)} onClick={() => act.mutate("claim")}>
            Claim
          </button>
        </div>
      )}
      {research && <p className="small muted">Claiming raises a Research Run on that Workspace.</p>}
      {ticket.state === "open" && !ticket.claimedBy && <OutOfScope ticket={ticket} onDone={onChange} />}
      {act.error && <p className="c-warn small">{act.error.message}</p>}
      {mine && ticket.state === "open" && (
        <>
          <button onClick={() => act.mutate("release")}>Release claim</button>
          {ticket.type === "task" ? (
            <>
              <TaskWork ticket={ticket} onChange={onChange} />
              <ResolutionCard ticket={ticket} view={view} proposed={[]} onDone={onChange} />
            </>
          ) : (
            <TicketWorkPanel ticket={ticket} view={view} onChange={onChange} />
          )}
        </>
      )}
    </div>
  );
}
