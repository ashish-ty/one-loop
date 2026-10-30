import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import { TYPE_LABEL, unblocks, type MapChange, type MapView, type TicketView } from "./types.js";

const describe = (c: MapChange, all: TicketView[]) =>
  c.kind === "add_ticket"
    ? `Add a ${TYPE_LABEL[c.type]} Ticket: ${c.question}${c.blockedBy.length ? ` (after ${c.blockedBy.map((b) => `#${all.find((t) => t.id === b)?.number ?? "?"}`).join(", ")})` : ""}`
    : `Rule out of scope: ${c.text} (${c.reason})`;

/** The same card for every type: answer, gist, what it unblocks, and the ticked Map changes. */
export function ResolutionCard({ ticket, view, initial, proposed, onDone }: { ticket: TicketView; view: MapView; initial?: { answer?: string; gist?: string }; proposed: MapChange[]; onDone: () => void }) {
  const [answer, setAnswer] = useState(initial?.answer ?? "");
  const [gist, setGist] = useState(initial?.gist ?? "");
  const [ticked, setTicked] = useState<boolean[]>(proposed.map(() => true));
  const freed = unblocks(ticket, view.tickets);
  const resolve = useMutation({
    mutationFn: () => api(`/api/tickets/${ticket.id}/resolve`, { method: "POST", body: { answer, gist, changes: proposed.filter((_, i) => ticked[i]) } }),
    onSuccess: onDone,
  });
  return (
    <fieldset className="station resolution">
      <legend>Resolution</legend>
      <textarea aria-label="Answer" rows={5} placeholder="The answer" value={answer} onChange={(e) => setAnswer(e.target.value)} />
      <input aria-label="Gist" placeholder="One line for Decisions so far" maxLength={300} value={gist} onChange={(e) => setGist(e.target.value)} />
      {freed.length > 0 && <p className="small muted">Resolving unblocks {freed.map((t) => `#${t.number}`).join(", ")}.</p>}
      {proposed.length > 0 && (
        <>
          <div className="sect">Map changes</div>
          {proposed.map((c, i) => (
            <label key={i} className="small" style={{ display: "block" }}>
              <input type="checkbox" checked={ticked[i] ?? false} onChange={(e) => setTicked(ticked.map((v, j) => (j === i ? e.target.checked : v)))} /> {describe(c, view.tickets)}
            </label>
          ))}
        </>
      )}
      {resolve.error && <p className="c-warn small">{resolve.error.message}</p>}
      <button className="primary" disabled={!answer.trim() || !gist.trim() || resolve.isPending} onClick={() => resolve.mutate()}>
        Resolve &amp; close
      </button>
    </fieldset>
  );
}
