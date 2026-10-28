import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api.js";

interface RunsControlView {
  pauseAll: boolean;
  since: string | null;
  affected: number;
}

export function RunsControl() {
  const qc = useQueryClient();
  const page = useQuery({ queryKey: ["admin", "runs-control"], queryFn: () => api<RunsControlView>("/api/admin/runs-control"), refetchInterval: 5000 });
  const act = useMutation({
    mutationFn: (action: "pause-all" | "resume-all") => api<RunsControlView>(`/api/admin/runs-control/${action}`, { method: "POST" }),
    onSuccess: (data) => {
      qc.setQueryData(["admin", "runs-control"], data);
      // The Admin banner comes with /api/me.
      void qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
  if (!page.data) return <p className="muted">Loading…</p>;
  const v = page.data;
  return (
    <section>
      <p className="small muted">
        Pause all stops the Run queue admitting and resuming Runs. Running Runs pause when their current turn ends; a turn still going after 5 minutes is cancelled and redone on resume. Resume all sends them back through admission.
      </p>
      <div className="tiles">
        <div className="tile">
          <div className="small muted">{v.pauseAll ? "Paused since" : "Runs"}</div>
          <b>{v.pauseAll && v.since ? new Date(v.since).toLocaleString() : "Running normally"}</b>
          <div className="small">{v.affected} Runs affected</div>
        </div>
      </div>
      {v.pauseAll ? (
        <button className="primary" disabled={act.isPending} onClick={() => act.mutate("resume-all")}>
          Resume all ({v.affected})
        </button>
      ) : (
        <button className="danger" disabled={act.isPending} onClick={() => act.mutate("pause-all")}>
          Pause all ({v.affected})
        </button>
      )}
    </section>
  );
}
