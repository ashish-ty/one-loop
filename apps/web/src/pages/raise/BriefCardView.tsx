import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api } from "../../api.js";
import { missingForRaise, type BriefCard } from "./types.js";

/** One Brief on Review: what it'll raise, editable, and Approve & raise; once raised, the live Run. */
export function BriefCardView({ brief, pinned, onChange }: { brief: BriefCard; pinned: boolean; onChange: () => void }) {
  const loops = useQuery({ queryKey: ["loops"], queryFn: () => api<{ loops: Array<{ id: string; name: string }> }>("/api/loops") });
  const discard = useMutation({ mutationFn: () => api(`/api/briefs/${brief.id}/discard`, { method: "POST" }), onSuccess: onChange });
  const changeLoop = useMutation({ mutationFn: (loopId: string) => api(`/api/briefs/${brief.id}/loop`, { method: "POST", body: { loopId } }), onSuccess: onChange });
  const workspaces = useQuery({ queryKey: ["workspaces"], queryFn: () => api<{ workspaces: Array<{ id: string; name: string; snapshot: { lastGood: unknown } }> }>("/api/workspaces") });
  const [draft, setDraft] = useState(brief);
  const [editing, setEditing] = useState(!brief.requestText.trim());
  useEffect(() => setDraft(brief), [brief]);
  const save = useMutation({ mutationFn: (b: BriefCard) => api(`/api/briefs/${b.id}`, { method: "PATCH", body: { requestText: b.requestText, inputs: b.inputs, decisions: b.decisions, workspaceId: b.workspaceId } }), onSuccess: () => { setEditing(false); onChange(); } });
  const raise = useMutation({
    mutationFn: async () => {
      await api(`/api/briefs/${draft.id}`, { method: "PATCH", body: { requestText: draft.requestText, inputs: draft.inputs, decisions: draft.decisions, workspaceId: draft.workspaceId } });
      return api<{ runId: string }>(`/api/briefs/${draft.id}/raise`, { method: "POST" });
    },
    onSettled: onChange,
  });
  if (brief.run) {
    return (
      <article className="brief-card raised" aria-label="Brief">
        <div className="small muted">
          {brief.loop.name} v{brief.loop.version} · {brief.workspaceName}
        </div>
        <div>{brief.requestText}</div>
        <div className="row small">
          <span className="pill">{brief.run.state}</span>
          <Link to="/runs/$id" params={{ id: brief.run.id }}>
            Open Run {brief.run.shortId}
          </Link>
        </div>
      </article>
    );
  }
  const missing = missingForRaise(draft);
  const waiting = brief.state === "waiting for catalog";
  const set = (patch: Partial<BriefCard>) => setDraft({ ...draft, ...patch });
  return (
    <article className="brief-card" aria-label="Brief">
      <div className="small muted">
        {brief.loop.name} v{brief.loop.version}
        {brief.loop.grilling === "required" && brief.sharpness === "needs answers" && <span className="pill Paused"> needs answers</span>}
        {waiting && <span className="pill Paused"> Waiting for Catalog</span>}
      </div>
      {waiting && brief.catalogRequest && brief.catalogRequest.state !== "open" && (
        <p className="small c-warn">
          {brief.catalogRequest.state === "lapsed" ? "The Catalog request lapsed." : "The Catalog request was turned down."} {brief.catalogRequest.note} Change this Brief's Loop or discard it.
        </p>
      )}
      {editing && !pinned && (
        <label className="small">
          Loop{" "}
          <select aria-label="Brief Loop" value={brief.loop.id} onChange={(e) => changeLoop.mutate(e.target.value)}>
            {(loops.data?.loops ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {editing ? (
        <textarea aria-label="Request" rows={4} value={draft.requestText} onChange={(e) => set({ requestText: e.target.value })} />
      ) : (
        <p>{draft.requestText}</p>
      )}
      {brief.tickets && brief.tickets.length > 0 && <p className="small muted">From Tickets {brief.tickets.map((n) => `#${n}`).join(", ")}</p>}
      <div className="form-grid">
        <label>
          Workspace
          <select aria-label="Workspace" value={draft.workspaceId ?? ""} onChange={(e) => set({ workspaceId: e.target.value || null })}>
            <option value="">Choose a Workspace</option>
            {(workspaces.data?.workspaces ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
                {w.snapshot.lastGood ? "" : " (no good Snapshot yet)"}
              </option>
            ))}
          </select>
        </label>
        {brief.loop.inputs
          .filter((i) => i.name !== "request")
          .map((i) => (
            <label key={i.name}>
              {i.name}
              {i.required && i.default === undefined ? " *" : ""}
              {i.choices?.length ? (
                <select aria-label={i.name} value={String(draft.inputs[i.name] ?? i.default ?? "")} onChange={(e) => set({ inputs: { ...draft.inputs, [i.name]: e.target.value } })}>
                  <option value="" />
                  {i.choices.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              ) : (
                <input aria-label={i.name} placeholder={i.default ?? i.description} value={String(draft.inputs[i.name] ?? "")} onChange={(e) => set({ inputs: { ...draft.inputs, [i.name]: e.target.value } })} />
              )}
            </label>
          ))}
      </div>
      {draft.decisions.length > 0 && (
        <>
          <div className="sect">Decisions and assumptions</div>
          {editing ? (
            <textarea aria-label="Decisions" rows={3} value={draft.decisions.join("\n")} onChange={(e) => set({ decisions: e.target.value.split("\n").filter((d) => d.trim()) })} />
          ) : (
            <ul className="small">
              {draft.decisions.map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <div className="row">
        {editing ? <button onClick={() => save.mutate(draft)}>Save</button> : <button onClick={() => setEditing(true)}>Edit</button>}
        <button onClick={() => discard.mutate()}>Discard</button>
        <button className="primary" disabled={waiting || missing.length > 0 || raise.isPending} onClick={() => raise.mutate()}>
          Approve &amp; raise
        </button>
        {missing.length > 0 && <span className="small muted">Fill {missing.join(", ")} to raise.</span>}
      </div>
      {(raise.error ?? save.error ?? discard.error ?? changeLoop.error) && (
        <p role="alert" className="c-warn small">
          {(raise.error ?? save.error ?? discard.error ?? changeLoop.error)!.message}
        </p>
      )}
    </article>
  );
}
