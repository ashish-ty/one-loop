import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import { when } from "../../format.js";

interface AuditEvent {
  id: string;
  at: string;
  actorId: string | null;
  actorUsername: string;
  action: string;
  recordType: string;
  recordId: string;
  details: Record<string, unknown>;
}

export function Audit() {
  const [actorId, setActorId] = useState("");
  const [recordType, setRecordType] = useState("");
  const params = new URLSearchParams();
  if (actorId) params.set("actorId", actorId);
  if (recordType) params.set("recordType", recordType);
  const events = useQuery({ queryKey: ["admin", "audit", actorId, recordType], queryFn: () => api<{ events: AuditEvent[] }>(`/api/admin/audit?${params}`) });
  const members = useQuery({ queryKey: ["admin", "members"], queryFn: () => api<{ members: Array<{ id: string; displayName: string }> }>("/api/admin/members") });
  return (
    <section>
      <div className="row">
        <select aria-label="Member" value={actorId} onChange={(e) => setActorId(e.target.value)} style={{ maxWidth: 240 }}>
          <option value="">Every Member</option>
          {members.data?.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
            </option>
          ))}
        </select>
        <select aria-label="Record" value={recordType} onChange={(e) => setRecordType(e.target.value)} style={{ maxWidth: 240 }}>
          <option value="">Every record</option>
          {["member", "invite", "secret", "repository", "workspace", "loop", "environment", "instance"].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <table>
        <tbody>
          {events.data?.events.map((e) => (
            <tr key={e.id}>
              <td className="mono">{when(e.at)}</td>
              <td>{e.actorUsername}</td>
              <td className="mono">{e.action}</td>
              <td className="small muted">{Object.entries(e.details).map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</td>
            </tr>
          ))}
          {events.data?.events.length === 0 && (
            <tr>
              <td className="muted">No audit events match.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
