import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { can } from "@one-loop/domain";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import { useMe } from "../../router.js";
import { EnvironmentForm } from "./EnvironmentForm.js";
import { blankDefinition, STATE_LABEL, type EnvDefinition, type EnvView } from "./types.js";

function Secrets({ id }: { id: string }) {
  const qc = useQueryClient();
  const key = ["environments", id, "secrets"];
  const list = useQuery({ queryKey: key, queryFn: () => api<{ secrets: Array<{ name: string; last4: string; updatedByUsername: string }> }>(`/api/environments/${id}/secrets`) });
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const save = useMutation({ mutationFn: () => api(`/api/environments/${id}/secrets/${name}`, { method: "PUT", body: { value } }), onSuccess: () => { setName(""); setValue(""); void qc.invalidateQueries({ queryKey: key }); } });
  return (
    <fieldset className="station">
      <legend>Environment secrets</legend>
      <p className="small c-warn">They reach only the compose deploy, but the deployed code can read its own env: use qa-grade values only.</p>
      <ul className="small">
        {(list.data?.secrets ?? []).map((s) => (
          <li key={s.name}>
            <span className="mono">{s.name}</span> ····{s.last4} <span className="muted">by {s.updatedByUsername}</span>
          </li>
        ))}
      </ul>
      <div className="row">
        <input aria-label="Secret name" placeholder="API_KEY" value={name} onChange={(e) => setName(e.target.value.toUpperCase())} style={{ maxWidth: 180 }} />
        <input aria-label="Secret value" type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder="8+ characters" style={{ maxWidth: 220 }} />
        <button disabled={!name || value.length < 8} onClick={() => save.mutate()}>
          Set
        </button>
      </div>
      {save.error && <p className="c-warn small">{save.error.message}</p>}
    </fieldset>
  );
}

function AllowList({ env }: { env: EnvView }) {
  const qc = useQueryClient();
  const loops = useQuery({ queryKey: ["loops"], queryFn: () => api<{ loops: Array<{ id: string; name: string; home: string }> }>("/api/loops") });
  const [chosen, setChosen] = useState<string[]>(env.allowList.map((l) => l.id));
  const save = useMutation({ mutationFn: () => api(`/api/environments/${env.id}/loops`, { method: "PUT", body: { loopIds: chosen } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["environments", env.id] }) });
  return (
    <fieldset className="station">
      <legend>Loop allow list</legend>
      <p className="small muted">Only Catalog Loops can deploy here, all their versions.</p>
      {(loops.data?.loops ?? [])
        .filter((l) => l.home === "catalog")
        .map((l) => (
          <label key={l.id} className="small" style={{ display: "block" }}>
            <input type="checkbox" checked={chosen.includes(l.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, l.id] : chosen.filter((x) => x !== l.id))} /> {l.name}
          </label>
        ))}
      <button onClick={() => save.mutate()}>Save allow list</button>
      {save.error && <p className="c-warn small">{save.error.message}</p>}
    </fieldset>
  );
}

/** The Admin's queue controls; each call refreshes the page. */
function useQueueAction(envId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { path: string; method?: "POST" | "PUT"; body?: unknown }) => api(`/api/environments/${envId}/${a.path}`, { method: a.method ?? "POST", body: a.body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["environments", envId] }),
  });
}

/** An Environment: every Member sees its state, ports and holder; Admins also edit its definition. */
export function EnvironmentPage({ id }: { id: string | null }) {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const admin = me.data ? can(me.data.member.role, "environments.define") : false;
  const queueAdmin = me.data ? can(me.data.member.role, "environments.manageQueue") : false;
  const act = useQueueAction(id ?? "");
  const page = useQuery({ queryKey: ["environments", id], queryFn: () => api<{ environment: EnvView }>(`/api/environments/${id}`), enabled: Boolean(id), refetchInterval: (q) => (q.state.data?.environment.state === "deploying" ? 2000 : 10_000) });
  const save = useMutation({
    mutationFn: async (d: EnvDefinition): Promise<{ id?: string; pending?: boolean }> =>
      id ? api<{ pending: boolean }>(`/api/environments/${id}`, { method: "PUT", body: d }) : api<{ id: string }>("/api/environments", { method: "POST", body: d }),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ["environments"] });
      if (!id && res.id) await navigate({ to: "/environments/$id", params: { id: res.id } });
    },
  });
  if (!id) {
    return (
      <div className="screen">
        <h1>New Environment</h1>
        <EnvironmentForm initial={blankDefinition()} isNew onSave={(d) => save.mutate(d)} saving={save.isPending} error={save.error?.message ?? null} />
      </div>
    );
  }
  if (!page.data) return <div className="screen muted">Loading…</div>;
  const env = page.data.environment;
  return (
    <div className="screen">
      <h1>
        {env.name} <span className={`pill env-${env.state.replace(" ", "-")}`}>{STATE_LABEL[env.state]}</span> {env.pendingChange && <span className="pill">pending change</span>}
      </h1>
      {env.lastError && (
        <p role="alert" className="c-warn">
          {env.lastError}
        </p>
      )}
      {env.maintenance && (
        <p className="c-warn small" role="status">
          In maintenance: the queue is held until an Admin turns it off.
        </p>
      )}
      {queueAdmin && (
        <div className="row">
          <button onClick={() => act.mutate({ path: "maintenance", method: "PUT", body: { on: !env.maintenance } })}>{env.maintenance ? "End maintenance" : "Start maintenance"}</button>
          {env.holder && (
            <button className="danger" onClick={() => confirm(`Force-release ${env.name}? The holding step gets a failed Proof.`) && act.mutate({ path: "force-release" })}>
              Force-release
            </button>
          )}
        </div>
      )}
      {act.error && <p className="c-warn small">{act.error.message}</p>}
      <div className="small">{env.deployedAt ? `Baseline deployed ${ago(env.deployedAt)}.` : "Not deployed yet."}</div>
      <div className="sect">Ports</div>
      <p className="small mono">{env.ports.map((p) => `${p.name}: 127.0.0.1:${p.hostPort}`).join(" · ") || "none"}</p>
      <div className="sect">Holder</div>
      {env.holder ? (
        <p className="small">
          <Link to="/runs/$id" params={{ id: env.holder.runId }}>
            {env.holder.runShortId} {env.holder.runTitle}
          </Link>{" "}
          · {env.holder.owner} · {env.holder.loop} · {env.holder.commits.map((c) => `${c.dir} ${c.commit ? c.commit.slice(0, 8) : "(baseline)"}`).join(", ")} ·{" "}
          {env.holder.holdStarted ? `${Math.ceil(env.holder.holdLeftMs / 60_000)} min of hold left` : "hold starts when the Run runs"}
        </p>
      ) : (
        <p className="small muted">Nobody holds it; it runs its Baseline.</p>
      )}
      <div className="sect">Queue</div>
      {env.queue.length ? (
        <ol className="small">
          {env.queue.map((q) => (
            <li key={q.id}>
              <Link to="/runs/$id" params={{ id: q.runId }}>
                {q.runShortId} {q.runTitle}
              </Link>{" "}
              <span className="muted">approved {ago(q.approvedAt)}</span>
              {queueAdmin && (
                <>
                  {" "}
                  {q.position > 1 && (
                    <button className="link" onClick={() => act.mutate({ path: `requests/${q.id}/front` })}>
                      Move to front
                    </button>
                  )}{" "}
                  <button className="link" onClick={() => act.mutate({ path: `requests/${q.id}/cancel` })}>
                    Cancel request
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="small muted">Empty.</p>
      )}
      <div className="sect">Recent Leases</div>
      <table>
        <tbody>
          {env.recentLeases.map((l, i) => (
            <tr key={i} className="small">
              <td className="mono">{l.runShortId}</td>
              <td>{l.loop}</td>
              <td className="muted">{ago(l.startedAt)}</td>
              <td className="muted">{l.endReason ? l.endReason.replace(/_/g, " ") : "holding"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="sect">Repairs</div>
      {env.repairs.length ? (
        <ul className="small">
          {env.repairs.map((r, i) => (
            <li key={i}>
              <span className="muted">{ago(r.at)}</span> {r.outcome.replace(/_/g, " ")}: {r.detail}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">None.</p>
      )}
      <div className="sect">Allowed Loops</div>
      <p className="small">{env.allowList.map((l) => l.name).join(", ") || "None yet."}</p>
      {admin && env.definition && (
        <>
          <h2>Definition</h2>
          {env.pendingChange && <p className="small muted">Your edits apply at the next reset to Baseline.</p>}
          <EnvironmentForm initial={env.definition} isNew={false} onSave={(d) => save.mutate(d)} saving={save.isPending} error={save.error?.message ?? null} />
          <AllowList env={env} />
          <Secrets id={env.id} />
          <div className="sect">Last deploy log</div>
          <pre className="log">{env.lastLog || "—"}</pre>
        </>
      )}
    </div>
  );
}
