import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../api.js";
import { ago } from "../../format.js";

export interface Note {
  id: string;
  text: string;
  interrupt: boolean;
  sentAt: string;
  deliveredAt: string | null;
}

/** The Owner's Steering notes: reach the Harness at its next turn, or now with Interrupt. */
export function SteeringBox({ runId, notes, live }: { runId: string; notes: Note[]; live: boolean }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: (interrupt: boolean) => api(`/api/runs/${runId}/notes`, { method: "POST", body: { text, interrupt } }),
    onSuccess: () => {
      setText("");
      setError(null);
      void qc.invalidateQueries({ queryKey: ["runs", runId] });
    },
    onError: (e: Error) => setError(e instanceof ApiError ? e.message : "Couldn't send."),
  });
  return (
    <div>
      <div className="sect">Steering</div>
      {notes.map((n) => (
        <div key={n.id} className="small note">
          <div>{n.text}</div>
          <div className="muted">
            {n.interrupt ? "Interrupt · " : ""}
            {n.deliveredAt ? `delivered ${ago(n.deliveredAt)}` : "waiting for the next turn"}
          </div>
        </div>
      ))}
      {live && (
        <>
          <textarea aria-label="Steering note" rows={3} placeholder="Change the Run's direction. The Harness gets it exactly as written at its next turn." value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row">
            <button disabled={!text.trim() || send.isPending} onClick={() => send.mutate(false)}>
              Send note
            </button>
            <button className="danger" disabled={!text.trim() || send.isPending} onClick={() => send.mutate(true)}>
              Interrupt current turn
            </button>
          </div>
          {error && <p className="c-warn small">{error}</p>}
        </>
      )}
    </div>
  );
}
