import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../api.js";
import { ago } from "../../format.js";

interface Settings {
  defaultHarness: string;
  defaultModel: string;
  grillingHarness: string;
  grillingModel: string;
  grillingCostCapUsd: number;
  grillingTimeCapMinutes: number;
  webToolsEnabled: boolean;
}
interface Credential {
  id: string;
  provider: string;
  baseUrl: string | null;
  last4: string;
  updatedAt: string;
  updatedByUsername: string | null;
}
interface HarnessPage {
  settings: Settings;
  credentials: Credential[];
  harnesses: string[];
  providers: string[];
}

const PROVIDER_LABEL: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI-compatible", openrouter: "OpenRouter", bedrock: "AWS Bedrock", vertex: "Google Vertex" };

function CredentialForm({ provider, onDone }: { provider: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/api/admin/harness/credentials/${provider}`, { method: "PUT", body: { key, baseUrl: baseUrl || null } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["admin", "harness"] });
      onDone();
    },
    onError: (e: Error) => setError(e instanceof ApiError ? (e.message ?? e.code) : "Couldn't save."),
  });
  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <input type="password" autoComplete="off" aria-label={`${PROVIDER_LABEL[provider]} key`} placeholder="API key" value={key} onChange={(e) => setKey(e.target.value)} style={{ maxWidth: 280 }} />
      <input aria-label="Base URL (optional)" placeholder="Base URL, for a gateway (optional)" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} style={{ maxWidth: 300 }} />
      <button className="primary" type="submit" disabled={key.length < 8}>
        Save
      </button>
      <button type="button" className="ghost" onClick={onDone}>
        Cancel
      </button>
      {error && <span className="c-warn small">{error}</span>}
    </form>
  );
}

export function Harnesses() {
  const qc = useQueryClient();
  const page = useQuery({ queryKey: ["admin", "harness"], queryFn: () => api<HarnessPage>("/api/admin/harness") });
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Settings | null>(null);
  useEffect(() => {
    if (page.data && !draft) setDraft(page.data.settings);
  }, [page.data, draft]);
  const remove = useMutation({ mutationFn: (p: string) => api(`/api/admin/harness/credentials/${p}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "harness"] }) });
  const saveSettings = useMutation({
    mutationFn: (s: Settings) => api("/api/admin/harness/settings", { method: "PATCH", body: s }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "harness"] }),
  });
  if (!page.data || !draft) return <p className="muted">Loading…</p>;
  const byProvider = new Map(page.data.credentials.map((c) => [c.provider, c]));
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...draft, [k]: v });

  return (
    <section>
      <div className="sect">Harness credentials</div>
      <p className="small muted">Keys stay in one-loop's model proxy. No container ever receives one. Values are write-only.</p>
      <table>
        <tbody>
          {page.data.providers.map((p) => {
            const c = byProvider.get(p);
            return (
              <tr key={p}>
                <td style={{ width: 200 }}>
                  <b>{PROVIDER_LABEL[p] ?? p}</b>
                </td>
                <td>
                  {editing === p ? (
                    <CredentialForm provider={p} onDone={() => setEditing(null)} />
                  ) : c ? (
                    <span>
                      <span className="mono">••••{c.last4}</span>
                      {c.baseUrl && <span className="muted small"> · {c.baseUrl}</span>}
                      <span className="muted small">
                        {" "}
                        · changed by {c.updatedByUsername ?? "one-loop"} {ago(c.updatedAt)}
                      </span>
                    </span>
                  ) : (
                    <span className="muted">Not set</span>
                  )}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {editing !== p && <button onClick={() => setEditing(p)}>{c ? "Replace" : "Add"}</button>}{" "}
                  {c && editing !== p && (
                    <button className="danger" onClick={() => remove.mutate(p)}>
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="sect">Defaults</div>
      <form
        className="form-grid"
        onSubmit={(e) => {
          e.preventDefault();
          saveSettings.mutate(draft);
        }}
      >
        <label>
          Default Harness
          <select value={draft.defaultHarness} onChange={(e) => set("defaultHarness", e.target.value)}>
            {page.data.harnesses.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </label>
        <label>
          Default model
          <input value={draft.defaultModel} onChange={(e) => set("defaultModel", e.target.value)} />
        </label>
        <label>
          Grilling Harness
          <select value={draft.grillingHarness} onChange={(e) => set("grillingHarness", e.target.value)}>
            {page.data.harnesses.map((h) => (
              <option key={h}>{h}</option>
            ))}
          </select>
        </label>
        <label>
          Grilling model
          <input value={draft.grillingModel} onChange={(e) => set("grillingModel", e.target.value)} />
        </label>
        <label>
          Grilling cost cap per session (USD)
          <input type="number" min={0.1} step={0.1} value={draft.grillingCostCapUsd} onChange={(e) => set("grillingCostCapUsd", Number(e.target.value))} />
        </label>
        <label>
          Grilling time cap per session (minutes)
          <input type="number" min={1} value={draft.grillingTimeCapMinutes} onChange={(e) => set("grillingTimeCapMinutes", Number(e.target.value))} />
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.webToolsEnabled} onChange={(e) => set("webToolsEnabled", e.target.checked)} style={{ width: "auto" }} /> Web tools allowed Instance-wide
          <span className="small muted">Turning this off denies the Harness's web fetch and search tools in every Run. It doesn't block shell network access.</span>
        </label>
        <div>
          <button className="primary" type="submit" disabled={saveSettings.isPending}>
            Save defaults
          </button>{" "}
          {saveSettings.isSuccess && <span className="small muted">Saved.</span>}
        </div>
      </form>
    </section>
  );
}
