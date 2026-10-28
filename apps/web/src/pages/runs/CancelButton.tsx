import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../api.js";

/** Cancel from any live state, for the Owner or an Admin, behind one confirming click. */
export function CancelButton({ runId }: { runId: string }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const cancel = useMutation({
    mutationFn: () => api(`/api/runs/${runId}/cancel`, { method: "POST" }),
    onSettled: () => {
      setConfirming(false);
      void qc.invalidateQueries({ queryKey: ["runs", runId] });
    },
  });
  if (cancel.isPending) return <span className="small muted">Cancelling… the agent gets up to 30 seconds to wrap up.</span>;
  return (
    <div className="row small">
      {confirming ? (
        <>
          <span>Cancel this Run? Its unperformed Proposals are dropped.</span>
          <button className="danger" onClick={() => cancel.mutate()}>
            Yes, cancel
          </button>
          <button className="ghost" onClick={() => setConfirming(false)}>
            Keep it
          </button>
        </>
      ) : (
        <button className="ghost" onClick={() => setConfirming(true)}>
          Cancel Run
        </button>
      )}
      {cancel.error && <span className="c-warn">{cancel.error instanceof ApiError ? cancel.error.message : "Cancelling failed."}</span>}
    </div>
  );
}
