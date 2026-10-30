import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../api.js";

interface Settings {
  runCpus: number | null;
  runMemoryMb: number | null;
  grillingCpus: number;
  grillingMemoryMb: number;
  maxConcurrentRuns: number | null;
  backfillWaitMinutes: number;
  gvisor: boolean;
  diskLowPct: number;
  diskStopPct: number;
}
interface CapacityView {
  settings: Settings;
  allocatable: { cpus: number; memoryMb: number };
  host: { cpus: number; memoryMb: number; gvisorInstalled: boolean; diskQuota: boolean } | null;
  headroom: { cpus: number; memoryMb: number };
  used: { runs: { cpus: number; memoryMb: number; runs: number }; grilling: { cpus: number; memoryMb: number } };
  queue: { queued: number; headWaitMs: number | null };
}

const num = (v: string) => (v.trim() === "" ? null : Number(v));

export function Capacity() {
  const qc = useQueryClient();
  const page = useQuery({ queryKey: ["admin", "capacity"], queryFn: () => api<CapacityView>("/api/admin/capacity"), refetchInterval: 5000 });
  const [draft, setDraft] = useState<Settings | null>(null);
  useEffect(() => {
    if (page.data && !draft) setDraft(page.data.settings);
  }, [page.data, draft]);
  const save = useMutation({ mutationFn: (s: Settings) => api("/api/admin/capacity", { method: "PATCH", body: s }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "capacity"] }) });
  if (!page.data || !draft) return <p className="muted">Loading…</p>;
  const v = page.data;
  const set = <K extends keyof Settings>(k: K, val: Settings[K]) => setDraft({ ...draft, [k]: val });
  return (
    <section>
      <div className="tiles">
        <div className="tile">
          <div className="small muted">Runs use</div>
          <b>
            {v.used.runs.cpus} / {v.allocatable.cpus} CPUs
          </b>
          <div className="small">
            {v.used.runs.memoryMb} / {v.allocatable.memoryMb} MB · {v.used.runs.runs} Runs
          </div>
        </div>
        <div className="tile">
          <div className="small muted">Grilling uses</div>
          <b>
            {v.used.grilling.cpus} / {v.settings.grillingCpus} CPUs
          </b>
          <div className="small">
            {v.used.grilling.memoryMb} / {v.settings.grillingMemoryMb} MB
          </div>
        </div>
        <div className="tile">
          <div className="small muted">Run queue</div>
          <b>{v.queue.queued} waiting</b>
          <div className="small">{v.queue.headWaitMs !== null ? `head waiting ${Math.round(v.queue.headWaitMs / 60000)} min` : "nobody waiting"}</div>
        </div>
        {v.host && (
          <div className="tile">
            <div className="small muted">Host</div>
            <b>
              {v.host.cpus} CPUs · {v.host.memoryMb} MB
            </b>
            <div className="small">{v.host.diskQuota ? "Disk limits enforced" : "Disk use watched, not enforced"}</div>
          </div>
        )}
      </div>
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(draft);
        }}
      >
        <label>
          Allocatable CPUs for Runs (empty: host minus {v.headroom.cpus})
          <input aria-label="Allocatable CPUs" type="number" step={0.5} value={draft.runCpus ?? ""} onChange={(e) => set("runCpus", num(e.target.value))} />
        </label>
        <label>
          Allocatable memory for Runs, MB (empty: host minus {v.headroom.memoryMb})
          <input aria-label="Allocatable memory" type="number" step={256} value={draft.runMemoryMb ?? ""} onChange={(e) => set("runMemoryMb", num(e.target.value))} />
        </label>
        <label>
          Grilling CPUs
          <input aria-label="Grilling CPUs" type="number" step={0.5} value={draft.grillingCpus} onChange={(e) => set("grillingCpus", Number(e.target.value))} />
        </label>
        <label>
          Grilling memory, MB
          <input aria-label="Grilling memory" type="number" step={256} value={draft.grillingMemoryMb} onChange={(e) => set("grillingMemoryMb", Number(e.target.value))} />
        </label>
        <label>
          Concurrent-Run cap (empty: none)
          <input aria-label="Concurrent-Run cap" type="number" min={1} value={draft.maxConcurrentRuns ?? ""} onChange={(e) => set("maxConcurrentRuns", num(e.target.value))} />
        </label>
        <label>
          Stop backfilling after the head waits (minutes)
          <input aria-label="Backfill wait" type="number" min={0} value={draft.backfillWaitMinutes} onChange={(e) => set("backfillWaitMinutes", Number(e.target.value))} />
        </label>
        <label>
          Host disk low mark (%): admission and builds stop
          <input aria-label="Disk low mark" type="number" min={50} max={99} value={draft.diskLowPct} onChange={(e) => set("diskLowPct", Number(e.target.value))} />
        </label>
        <label>
          Host disk stop mark (%): running Runs go back to the queue
          <input aria-label="Disk stop mark" type="number" min={51} max={100} value={draft.diskStopPct} onChange={(e) => set("diskStopPct", Number(e.target.value))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.gvisor} onChange={(e) => set("gvisor", e.target.checked)} style={{ width: "auto" }} /> Run every container under gVisor
          {v.host && !v.host.gvisorInstalled && <span className="small c-warn"> gVisor (runsc) isn't installed on this host.</span>}
        </label>
        <div>
          <button className="primary" type="submit">
            Save capacity
          </button>{" "}
          {save.isSuccess && <span className="small muted">Saved.</span>}
        </div>
      </form>
    </section>
  );
}
