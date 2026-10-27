import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { Role } from "@one-loop/domain";
import { api, ApiError } from "../../api.js";
import { ago } from "../../format.js";
import { useMe } from "../../router.js";

interface MemberRow {
  id: string;
  host: "github" | "gitlab";
  username: string;
  displayName: string;
  role: Role;
  lastSeenAt: string | null;
  removedAt: string | null;
}
interface InviteRow {
  id: string;
  host: "github" | "gitlab";
  username: string;
  role: Role;
  createdAt: string;
  state: "pending" | "accepted" | "revoked";
}

const ROLES: Role[] = ["contributor", "builder", "admin"];

export function Members() {
  const qc = useQueryClient();
  const me = useMe();
  const members = useQuery({ queryKey: ["admin", "members"], queryFn: () => api<{ members: MemberRow[] }>("/api/admin/members") });
  const invites = useQuery({ queryKey: ["admin", "invites"], queryFn: () => api<{ invites: InviteRow[] }>("/api/admin/invites") });
  const hosts = useQuery({ queryKey: ["auth-hosts"], queryFn: () => api<{ hosts: Array<"github" | "gitlab"> }>("/auth/hosts") });
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const onError = (e: Error) => setError(e instanceof ApiError ? e.message : "Something went wrong.");

  const setRole = useMutation({ mutationFn: (v: { id: string; role: Role }) => api(`/api/admin/members/${v.id}`, { method: "PATCH", body: { role: v.role } }), onSuccess: refresh, onError });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/admin/members/${id}/remove`, { method: "POST" }), onSuccess: refresh, onError });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/api/admin/invites/${id}/revoke`, { method: "POST" }), onSuccess: refresh, onError });
  const invite = useMutation({
    mutationFn: (v: { host: string; username: string; role: Role }) => api("/api/admin/invites", { method: "POST", body: v }),
    onSuccess: () => {
      setUsername("");
      void refresh();
    },
    onError,
  });

  const [host, setHost] = useState<"github" | "gitlab" | "">("");
  const [username, setUsername] = useState("");
  const [role, setNewRole] = useState<Role>("contributor");
  const chosenHost = host || hosts.data?.hosts[0] || "github";
  const active = members.data?.members.filter((m) => !m.removedAt) ?? [];

  return (
    <section>
      {error && (
        <p role="alert" className="c-warn" onClick={() => setError(null)}>
          {error}
        </p>
      )}
      <div className="sect">Members</div>
      <table>
        <tbody>
          {active.map((m) => (
            <tr key={m.id}>
              <td>
                <b>{m.displayName}</b> <span className="muted">
                  {m.username} · {m.host}
                </span>
              </td>
              <td>
                <select aria-label={`Role for ${m.username}`} value={m.role} onChange={(e) => setRole.mutate({ id: m.id, role: e.target.value as Role })}>
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r[0]!.toUpperCase() + r.slice(1)}
                    </option>
                  ))}
                </select>
              </td>
              <td className="muted small">Last seen {ago(m.lastSeenAt)}</td>
              <td>
                {m.id !== me.data?.member.id && (
                  <button
                    className="danger"
                    onClick={() => {
                      if (window.confirm(`Remove ${m.displayName}? This ends their sessions and cancels their live Runs.`)) remove.mutate(m.id);
                    }}
                  >
                    Remove
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="sect">Invite someone</div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (username.trim()) invite.mutate({ host: chosenHost, username: username.trim(), role });
        }}
      >
        {(hosts.data?.hosts.length ?? 0) > 1 && (
          <select aria-label="Git host" value={chosenHost} onChange={(e) => setHost(e.target.value as "github" | "gitlab")} style={{ width: 120 }}>
            {hosts.data?.hosts.map((h) => (
              <option key={h} value={h}>
                {h === "github" ? "GitHub" : "GitLab"}
              </option>
            ))}
          </select>
        )}
        <input aria-label="Git-host username" placeholder="git-host username" value={username} onChange={(e) => setUsername(e.target.value)} style={{ maxWidth: 260 }} />
        <select aria-label="Role" value={role} onChange={(e) => setNewRole(e.target.value as Role)} style={{ width: 140 }}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {r[0]!.toUpperCase() + r.slice(1)}
            </option>
          ))}
        </select>
        <button className="primary" type="submit" disabled={invite.isPending}>
          Invite
        </button>
      </form>

      <div className="sect">Invites</div>
      <table>
        <tbody>
          {invites.data?.invites.map((i) => (
            <tr key={i.id}>
              <td>
                {i.username} <span className="muted">· {i.host}</span>
              </td>
              <td className="role">{i.role}</td>
              <td>
                <span className={`pill ${i.state}`}>{i.state}</span>
              </td>
              <td>{i.state === "pending" && <button onClick={() => revoke.mutate(i.id)}>Revoke</button>}</td>
            </tr>
          ))}
          {invites.data?.invites.length === 0 && (
            <tr>
              <td className="muted">No Invites yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
