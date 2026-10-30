import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import type { TicketView } from "./types.js";

/** A Task Ticket: a checklist plus a box for facts later Tickets need. */
export function TaskWork({ ticket, onChange }: { ticket: TicketView; onChange: () => void }) {
  const [checklist, setChecklist] = useState(ticket.checklist);
  const [facts, setFacts] = useState(ticket.facts);
  const [item, setItem] = useState("");
  const save = useMutation({ mutationFn: (body: { checklist: typeof checklist; facts: string }) => api(`/api/tickets/${ticket.id}/task`, { method: "PUT", body }), onSuccess: onChange });
  const update = (next: typeof checklist) => {
    setChecklist(next);
    save.mutate({ checklist: next, facts });
  };
  return (
    <div>
      <div className="sect">Checklist</div>
      {checklist.map((c, i) => (
        <label key={i} className="small" style={{ display: "block" }}>
          <input type="checkbox" checked={c.done} onChange={(e) => update(checklist.map((x, j) => (j === i ? { ...x, done: e.target.checked } : x)))} /> {c.text}
        </label>
      ))}
      <div className="row">
        <input aria-label="Checklist item" placeholder="Add a step" value={item} onChange={(e) => setItem(e.target.value)} />
        <button
          disabled={!item.trim()}
          onClick={() => {
            update([...checklist, { text: item.trim(), done: false }]);
            setItem("");
          }}
        >
          Add
        </button>
      </div>
      <div className="sect">Facts</div>
      <textarea aria-label="Facts" rows={3} placeholder="Facts later Tickets need" value={facts} onChange={(e) => setFacts(e.target.value)} onBlur={() => save.mutate({ checklist, facts })} />
      {save.error && <p className="c-warn small">{save.error.message}</p>}
    </div>
  );
}
