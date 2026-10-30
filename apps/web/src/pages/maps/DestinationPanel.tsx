import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import type { MapView, TicketType } from "./types.js";

function AddTicket({ view, onChange }: { view: MapView; onChange: () => void }) {
  const [question, setQuestion] = useState("");
  const [type, setType] = useState<TicketType>("grilling");
  const [blockedBy, setBlockedBy] = useState<string[]>([]);
  const add = useMutation({
    mutationFn: () => api(`/api/maps/${view.map.id}/tickets`, { method: "POST", body: { question, type, blockedBy } }),
    onSuccess: () => {
      setQuestion("");
      setBlockedBy([]);
      onChange();
    },
  });
  return (
    <details className="small">
      <summary>Add a Ticket</summary>
      <input aria-label="Ticket question" placeholder="The question" value={question} onChange={(e) => setQuestion(e.target.value)} />
      <select aria-label="Ticket type" value={type} onChange={(e) => setType(e.target.value as TicketType)}>
        <option value="grilling">Grilling</option>
        <option value="research">Research</option>
        <option value="task">Task</option>
      </select>
      {view.tickets.filter((t) => t.state === "open").length > 0 && <div className="muted">Blocked by:</div>}
      {view.tickets
        .filter((t) => t.state === "open")
        .map((t) => (
          <label key={t.id} style={{ display: "block" }}>
            <input type="checkbox" checked={blockedBy.includes(t.id)} onChange={(e) => setBlockedBy(e.target.checked ? [...blockedBy, t.id] : blockedBy.filter((x) => x !== t.id))} /> #{t.number} {t.question}
          </label>
        ))}
      <button disabled={!question.trim()} onClick={() => add.mutate()}>
        Add Ticket
      </button>
      {add.error && <p className="c-warn">{add.error.message}</p>}
    </details>
  );
}

/** The Destination: where the Map ends, Decisions so far, Out of scope, and (at the end) the Briefs. */
export function DestinationPanel({ view, meId, onChange, children }: { view: MapView; meId: string; onChange: () => void; children?: React.ReactNode }) {
  const { map } = view;
  return (
    <div className="map-panel-body">
      <h2>Destination</h2>
      <p>{map.destination}</p>
      <div className="sect">Decisions so far</div>
      {map.decisions.length ? (
        <ul className="small">
          {map.decisions.map((d) => (
            <li key={d.ticketId}>
              #{d.number}: {d.gist}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">None yet.</p>
      )}
      <div className="sect">Out of scope</div>
      {map.outOfScope.length ? (
        <ul className="small">
          {map.outOfScope.map((o, i) => (
            <li key={i}>
              {o.text} <span className="muted">({o.reason})</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">Nothing yet.</p>
      )}
      {map.owner.id === meId && map.state === "open" && <AddTicket view={view} onChange={onChange} />}
      {children}
    </div>
  );
}
