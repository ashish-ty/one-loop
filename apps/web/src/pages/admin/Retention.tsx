import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { ago } from "../../format.js";

interface Settings {
  runEventsDays: number;
  logsDays: number;
  inboxDoneDays: number;
  runVolumeDays: number;
  backupsKept: number;
  conversationsPerMember: number;
  conversationIdleDays: number;
}
interface View {
  settings: Settings;
  backups: Array<{ id: string; kind: string; state: string; path: string; sizeBytes: number | null; error: string | null; startedAt: string }>;
  backupDir: string;
}

const FIELDS: Array<[keyof Settings, string]> = [
  ["runEventsDays", "Ended Runs' events (days; the Run's record stays)"],
  ["logsDays", "Full logs on the data volume (days)"],
  ["inboxDoneDays", "Done Inbox items (days)"],
  ["runVolumeDays", "Ended Runs' volumes (days)"],
  ["conversationsPerMember", "Conversations per Member"],
  ["conversationIdleDays", "Idle Conversations (days)"],
  ["backupsKept", "Nightly backups kept"],
];

/** Retention limits, and the backups: when they ran and where they are. */
export function Retention() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin", "retention"], queryFn: () => api<View>("/api/admin/retention") });
  const [draft, setDraft] = useState<Settings | null>(null);
  useEffect(() => {
    if (q.data && !draft) setDraft(q.data.settings);
  }, [q.data, draft]);
  const save = useMutation({ mutationFn: (s: Settings) => api<View>("/api/admin/retention", { method: "PATCH", body: s }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "retention"] }) });
  const backup = useMutation({ mutationFn: () => api("/api/admin/backups", { method: "POST" }), onSettled: () => qc.invalidateQueries({ queryKey: ["admin", "retention"] }) });
  if (!q.data || !draft) return <div className="muted">Loading…</div>;
  return (
    <div>
      <h2>Retention</h2>
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(draft);
        }}
      >
        {FIELDS.map(([k, label]) => (
          <label key={k}>
            {label}
            <input aria-label={label} type="number" min={1} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: Number(e.target.value) })} />
          </label>
        ))}
        <div>
          <button className="primary" type="submit" disabled={save.isPending}>
            Save retention
          </button>
          {save.isSuccess && <span className="small muted"> Saved.</span>}
        </div>
      </form>
      {save.error && <p className="c-warn small">{save.error.message}</p>}
      <p className="small muted">Run records, Briefs, Proof results, Gated action history and audit events are kept forever.</p>
      <h2>Backups</h2>
      <p className="small">
        Nightly to <span className="mono">{q.data.backupDir}</span>: the database and the data volume. Copy them off the host. The master key is never in a backup; keep it separately, or no secret can be recovered.
      </p>
      <button disabled={backup.isPending} onClick={() => backup.mutate()}>
        {backup.isPending ? "Backing up…" : "Back up now"}
      </button>
      {backup.error && <p className="c-warn small">{backup.error.message}</p>}
      <table className="small">
        <tbody>
          {q.data.backups.map((b) => (
            <tr key={b.id}>
              <td>{b.kind.replace("_", " ")}</td>
              <td className={b.state === "failed" ? "c-warn" : ""}>{b.state}</td>
              <td className="muted">{ago(b.startedAt)}</td>
              <td className="mono">{b.state === "failed" ? b.error : b.path}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
