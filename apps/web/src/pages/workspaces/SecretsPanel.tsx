import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../api.js";
import { ago } from "../../format.js";

interface SecretRow {
  name: string;
  last4: string;
  updatedAt: string;
  updatedByUsername: string | null;
}

export function SecretsPanel({ workspaceId }: { workspaceId: string }) {
  const qc = useQueryClient();
  const key = ["workspaces", workspaceId, "secrets"];
  const list = useQuery({ queryKey: key, queryFn: () => api<{ setup: SecretRow[]; run: SecretRow[] }>(`/api/workspaces/${workspaceId}/secrets`) });
  const [scope, setScope] = useState<"setup" | "run">("setup");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/api/workspaces/${workspaceId}/secrets/${scope}/${name}`, { method: "PUT", body: { value } }),
    onSuccess: () => {
      setName("");
      setValue("");
      setError(null);
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (e: Error) => setError(e instanceof ApiError ? (e.message ?? e.code) : "Couldn't save."),
  });
  const remove = useMutation({ mutationFn: (v: { scope: string; name: string }) => api(`/api/workspaces/${workspaceId}/secrets/${v.scope}/${v.name}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: key }) });

  const rows = (s: "setup" | "run", items: SecretRow[] = []) =>
    items.map((x) => (
      <tr key={`${s}-${x.name}`}>
        <td className="mono">{x.name}</td>
        <td>{s === "setup" ? "Setup secret" : "Run secret"}</td>
        <td className="mono">••••{x.last4}</td>
        <td className="small muted">
          changed by {x.updatedByUsername ?? "one-loop"} {ago(x.updatedAt)}
        </td>
        <td>
          <button className="danger" onClick={() => remove.mutate({ scope: s, name: x.name })}>
            Delete
          </button>
        </td>
      </tr>
    ));

  return (
    <fieldset className="station">
      <legend>Secrets</legend>
      <p className="small muted">
        <b>Setup secrets</b> reach only setup steps (as files in /run/one-loop/secrets and env), start steps (as those files only) and Services, and never the Snapshot or the agent. <b>Run secrets</b> are env for the agent and every command it runs, and for Proofs. one-loop scrubs them from what it stores, but not from what the agent sends its model.
      </p>
      <table>
        <tbody>
          {rows("setup", list.data?.setup)}
          {rows("run", list.data?.run)}
        </tbody>
      </table>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <select aria-label="Secret scope" value={scope} onChange={(e) => setScope(e.target.value as "setup" | "run")} style={{ width: 150 }}>
          <option value="setup">Setup secret</option>
          <option value="run">Run secret</option>
        </select>
        <input aria-label="Secret name" placeholder="NPM_TOKEN" value={name} onChange={(e) => setName(e.target.value.toUpperCase())} style={{ maxWidth: 200 }} />
        <input aria-label="Secret value" type="password" autoComplete="off" placeholder="value (8+ characters)" value={value} onChange={(e) => setValue(e.target.value)} style={{ maxWidth: 260 }} />
        <button type="submit" disabled={!name || value.length < 8}>
          Set
        </button>
        {error && <span className="c-warn small">{error}</span>}
      </form>
      {scope === "run" && (
        <p className="c-warn small" role="note">
          The agent can read a Run secret, and it may reach the model provider. Use a narrow, low-value credential.
        </p>
      )}
    </fieldset>
  );
}
