import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../api.js";

interface Connected {
  id: string;
  host: "github" | "gitlab";
  fullPath: string;
  defaultBranch: string;
  state: "ok" | "needs_reconnecting";
  connectedByUsername: string | null;
  workspaces: Array<{ id: string; name: string }>;
}
interface Available {
  host: "github" | "gitlab";
  externalId: string;
  fullPath: string;
  defaultBranch: string;
  connected: boolean;
}

const HOST = { github: "GitHub", gitlab: "GitLab" } as const;

function ConnectPanel({ host }: { host: "github" | "gitlab" }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const avail = useQuery({
    queryKey: ["admin", "repositories", "available", host],
    queryFn: () => api<{ repositories: Available[]; manageUrl: string | null }>(`/api/admin/repositories/available?host=${host}`),
    retry: false,
  });
  const connect = useMutation({
    mutationFn: (externalId: string) => api("/api/admin/repositories", { method: "POST", body: { host, externalId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "repositories"] }),
    onError: (e: Error) => setError(e.message),
  });
  if (avail.error) return <p className="c-warn">{avail.error instanceof ApiError ? avail.error.message : "Couldn't list repositories."}</p>;
  return (
    <div>
      {host === "github" && avail.data?.manageUrl && (
        <p className="small muted">
          These are the repositories the GitHub App is installed on.{" "}
          <a href={avail.data.manageUrl} target="_blank" rel="noreferrer">
            Change the installation on GitHub
          </a>
          .
        </p>
      )}
      {host === "gitlab" && <p className="small muted">Projects you can push to. Connecting stores your GitLab token as the Repository's credential, used only to build Snapshots.</p>}
      {error && <p className="c-warn">{error}</p>}
      <table>
        <tbody>
          {avail.data?.repositories.map((r) => (
            <tr key={r.externalId}>
              <td className="mono">{r.fullPath}</td>
              <td className="muted small">{r.defaultBranch}</td>
              <td>{r.connected ? <span className="muted small">Connected</span> : <button onClick={() => connect.mutate(r.externalId)}>Connect</button>}</td>
            </tr>
          ))}
          {avail.data?.repositories.length === 0 && (
            <tr>
              <td className="muted">Nothing to connect.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function Repositories() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["admin", "repositories"], queryFn: () => api<{ repositories: Connected[] }>("/api/admin/repositories") });
  const hosts = useQuery({ queryKey: ["auth-hosts"], queryFn: () => api<{ hosts: Array<"github" | "gitlab"> }>("/auth/hosts") });
  const [connecting, setConnecting] = useState<"github" | "gitlab" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "repositories"] });
  const reconnect = useMutation({ mutationFn: (id: string) => api(`/api/admin/repositories/${id}/reconnect`, { method: "POST" }), onSuccess: refresh, onError: (e: Error) => setError(e.message) });
  const disconnect = useMutation({ mutationFn: (id: string) => api(`/api/admin/repositories/${id}`, { method: "DELETE" }), onSuccess: refresh, onError: (e: Error) => setError(e.message) });

  return (
    <section>
      {error && (
        <p role="alert" className="c-warn" onClick={() => setError(null)}>
          {error}
        </p>
      )}
      <div className="row between">
        <div className="sect" style={{ margin: 0 }}>
          Connected Repositories
        </div>
        <div className="row" style={{ margin: 0 }}>
          {hosts.data?.hosts.map((h) => (
            <button key={h} className={connecting === h ? "on" : ""} onClick={() => setConnecting(connecting === h ? null : h)}>
              Connect from {HOST[h]}
            </button>
          ))}
        </div>
      </div>
      {connecting && (
        <div className="tile">
          <ConnectPanel host={connecting} />
        </div>
      )}
      <table>
        <tbody>
          {list.data?.repositories.map((r) => (
            <tr key={r.id}>
              <td>
                <span className="mono">{r.fullPath}</span> <span className="muted small">· {HOST[r.host]} · {r.defaultBranch}</span>
              </td>
              <td>
                {r.state === "ok" ? (
                  <span className="pill accepted">ok</span>
                ) : (
                  <span className="pill Failed" title="Its GitLab credential no longer works">
                    needs reconnecting
                  </span>
                )}
              </td>
              <td className="small muted">{r.workspaces.length ? `Used by ${r.workspaces.map((w) => w.name).join(", ")}` : "No Workspaces"}</td>
              <td style={{ whiteSpace: "nowrap" }}>
                {r.state === "needs_reconnecting" && <button onClick={() => reconnect.mutate(r.id)}>Reconnect</button>}{" "}
                <button
                  className="danger"
                  onClick={() => {
                    if (window.confirm(`Disconnect ${r.fullPath}?`)) disconnect.mutate(r.id);
                  }}
                >
                  Disconnect
                </button>
              </td>
            </tr>
          ))}
          {list.data?.repositories.length === 0 && (
            <tr>
              <td className="muted">No Repositories connected yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
