import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../api.js";

type Proposal = { title: string; destination: string; tickets: Array<{ question: string; type: "grilling" | "research" | "task"; blockedBy?: number[] }>; fog?: string[] };

/** Replaces Review when Grilling proposes a Map: the Destination and first Tickets, then Create Map. */
export function ProposedMapStage({ id, proposal, onChange }: { id: string; proposal: Proposal; onChange: () => void }) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(proposal);
  const create = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/conversations/${id}/map`, { method: "POST", body: { proposal: draft } }),
    onSuccess: (res) => navigate({ to: "/maps/$id", params: { id: res.id } }),
  });
  const keep = useMutation({ mutationFn: () => api(`/api/conversations/${id}/keep-grilling`, { method: "POST" }), onSuccess: onChange });
  const setTicket = (i: number, question: string) => setDraft({ ...draft, tickets: draft.tickets.map((t, j) => (j === i ? { ...t, question } : t)) });
  return (
    <section className="card" aria-label="Proposed Map">
      <h2>Proposed Map</h2>
      {editing ? (
        <>
          <input aria-label="Map title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea aria-label="Destination" rows={3} value={draft.destination} onChange={(e) => setDraft({ ...draft, destination: e.target.value })} />
        </>
      ) : (
        <>
          <h3>{draft.title}</h3>
          <p>
            <b>Destination:</b> {draft.destination}
          </p>
        </>
      )}
      <div className="sect">First Tickets</div>
      <ol>
        {draft.tickets.map((t, i) => (
          <li key={i}>
            {editing ? <input aria-label={`Ticket ${i + 1}`} value={t.question} onChange={(e) => setTicket(i, e.target.value)} /> : t.question} <span className="pill">{t.type}</span>
            {t.blockedBy?.length ? <span className="small muted"> after {t.blockedBy.map((b) => `#${b}`).join(", ")}</span> : null}
          </li>
        ))}
      </ol>
      {draft.fog?.length ? <p className="small muted">Not yet specified: {draft.fog.join("; ")}</p> : null}
      {(create.error || keep.error) && <p className="c-warn small">{(create.error ?? keep.error)!.message}</p>}
      <div className="row">
        <button onClick={() => setEditing(!editing)}>{editing ? "Done editing" : "Edit"}</button>
        <button onClick={() => keep.mutate()}>Not a Map, keep grilling</button>
        <button className="primary" disabled={create.isPending} onClick={() => create.mutate()}>
          Create Map
        </button>
      </div>
    </section>
  );
}
