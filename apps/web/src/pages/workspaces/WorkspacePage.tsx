import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../../api.js";
import { ago } from "../../format.js";
import { GrillingPanel } from "../loops/builder/GrillingPanel.js";
import { Modal } from "../loops/builder/Modal.js";
import { BuildPanel } from "./BuildPanel.js";
import { PortsEditor, ReposPicker, ServicesEditor, StepsEditor, type ConnectedRepo, type ServiceDraft } from "./editors.js";
import { SecretsPanel } from "./SecretsPanel.js";
import { applyDraft, changedStations, failingStation, STATION_TITLE, STATIONS, summary, type Station } from "./stations.js";
import { EMPTY_DRAFT, snapshotLabel, toDraft, type Workspace, type WorkspaceDraft } from "./types.js";

/**
 * The Workspace editor, Grilling-first: a track of stations in the order a Run meets them,
 * hand edits in modals, Grilling drafting beneath, and the build log beside.
 */
export function WorkspacePage({ id }: { id: string | null }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const page = useQuery({
    queryKey: ["workspaces", id],
    queryFn: () => api<{ workspace: Workspace; capacity: { cpus: number; memoryMb: number } }>(`/api/workspaces/${id}`),
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data?.workspace.snapshot.state === "building" ? 2000 : false),
  });
  const repos = useQuery({ queryKey: ["repositories"], queryFn: () => api<{ repositories: ConnectedRepo[] }>("/api/repositories") });
  const [draft, setDraft] = useState<WorkspaceDraft | null>(id ? null : EMPTY_DRAFT);
  const [open, setOpen] = useState<Station | "issues" | null>(null);
  const [changed, setChanged] = useState<Set<Station>>(new Set());
  const [suggestedSecrets, setSuggestedSecrets] = useState<Array<{ name: string; scope: string }>>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  useEffect(() => {
    if (page.data && !draft) setDraft(toDraft(page.data.workspace));
  }, [page.data, draft]);
  const json = JSON.stringify(draft);
  const check = useQuery({ queryKey: ["workspaces", "validate", json], queryFn: () => api<{ problems: string[] }>("/api/workspaces/validate", { method: "POST", body: { definition: draft } }), enabled: Boolean(draft) });

  const save = useMutation({
    mutationFn: (d: WorkspaceDraft) => (id ? api<{ id: string }>(`/api/workspaces/${id}`, { method: "PUT", body: d }) : api<{ id: string }>("/api/workspaces", { method: "POST", body: d })),
    onSuccess: async (res) => {
      setProblems([]);
      await qc.invalidateQueries({ queryKey: ["workspaces"] });
      if (!id) await navigate({ to: "/workspaces/$id", params: { id: res.id } });
    },
    onError: (e: Error) => setProblems([e instanceof ApiError && e.message ? e.message : "Couldn't save the Workspace."]),
  });
  const rebuild = useMutation({ mutationFn: () => api(`/api/workspaces/${id}/rebuild`, { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["workspaces", id] }) });

  const current = useRef(draft);
  current.current = draft;
  const fromGrilling = useCallback((next: Partial<WorkspaceDraft>, data: Record<string, unknown>) => {
    if (!current.current) return;
    const merged = applyDraft(current.current, next);
    setChanged(changedStations(current.current, merged));
    setDraft(merged);
    setSuggestedSecrets((data.secrets as Array<{ name: string; scope: string }> | undefined) ?? []);
  }, []);

  // After a failed build, the Builder's next message carries its (scrubbed) log, once.
  const latest = page.data?.workspace.snapshot.latest ?? null;
  const attached = useRef<string | null>(null);
  const extras = useCallback(() => {
    if (latest?.state !== "failed" || attached.current === latest.id) return {};
    attached.current = latest.id;
    return { attachBuildLog: true };
  }, [latest]);

  if (!draft) return <div className="screen muted">Loading…</div>;
  const ws = page.data?.workspace;
  const set = <K extends keyof WorkspaceDraft>(k: K, v: WorkspaceDraft[K]) => {
    setChanged(new Set());
    setDraft({ ...draft, [k]: v });
  };
  const toFix = check.data?.problems ?? [];
  const failing = latest?.state === "failed" ? failingStation(latest.failedStation) : null;

  return (
    <div className="builder">
      <header className="builder-top row">
        <input aria-label="Workspace name" className="grow" placeholder="Name this Workspace" value={draft.name} onChange={(e) => set("name", e.target.value)} style={{ fontSize: 20, fontWeight: 600 }} />
        {ws && <span className={`pill snap-${ws.snapshot.state.replace(" ", "-")}`}>Snapshot: {snapshotLabel(ws.snapshot, (i) => ago(i))}</span>}
        <button className={toFix.length ? "c-warn" : ""} onClick={() => setOpen("issues")}>
          {toFix.length} to fix
        </button>
        {ws && (
          <button onClick={() => rebuild.mutate()} disabled={ws.snapshot.state === "building"}>
            Rebuild
          </button>
        )}
        <button className="primary" onClick={() => save.mutate(draft)} disabled={save.isPending || toFix.length > 0}>
          Save
        </button>
      </header>
      {problems.length > 0 && (
        <div className="c-warn" role="alert">
          {problems.map((p) => (
            <div key={p}>{p}</div>
          ))}
        </div>
      )}
      <div className="track" aria-label="Track">
        {STATIONS.map((s, i) => (
          <button key={s} className={`station ${failing === s ? "bad" : ""} ${changed.has(s) ? "changed" : ""}`} onClick={() => setOpen(s)}>
            <span className="small muted">{i + 1}</span> <b>{STATION_TITLE[s]}</b>
            <span className="small mono">{summary(s, draft)}</span>
          </button>
        ))}
      </div>
      <div className="ws-grid">
        <GrillingPanel
          conversationId={conversationId}
          create={{ kind: "workspace_editor", title: `Workspace: ${draft.name || "new"}`, workspaceId: id }}
          draftKind="workspace_draft"
          readOnly={false}
          placeholder="Tell Grilling which Repositories this Workspace is for; it reads them and drafts each station. It never asks for secret values or changes the repos."
          draft={draft}
          extras={extras}
          onConversation={setConversationId}
          onDraft={fromGrilling}
        />
        <div>{ws ? <BuildPanel workspace={ws} /> : <p className="small muted">Save to build the first Snapshot. The build is the proof.</p>}</div>
      </div>

      {open === "issues" && (
        <Modal title="To fix" onClose={() => setOpen(null)}>
          {toFix.length ? (
            <ul>
              {toFix.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nothing to fix.</p>
          )}
        </Modal>
      )}
      {open && open !== "issues" && (
        <Modal title={STATION_TITLE[open]} onClose={() => setOpen(null)}>
          {open === "repos" && <ReposPicker connected={repos.data?.repositories ?? []} chosen={draft.repositories} onChange={(r) => set("repositories", r)} />}
          {open === "setup" && <StepsEditor label="Setup step" steps={draft.setupSteps} onChange={(s) => set("setupSteps", s)} hint="Run once per Snapshot build, the slow part: installs and builds. They run in the repository's directory (or /workspace with several)." />}
          {open === "services" && <ServicesEditor services={draft.services as ServiceDraft[]} onChange={(sv) => set("services", sv)} />}
          {open === "start" && <StepsEditor label="Start step" steps={draft.startSteps} onChange={(s) => set("startSteps", s)} hint="Run in every Run after checking out its branch: usually a fast install, plus migrations." />}
          {open === "check" && (
            <>
              <input aria-label="Check command" className="mono" placeholder="pnpm lint && pnpm test (or leave empty for none)" value={draft.checkCommand ?? ""} onChange={(e) => set("checkCommand", e.target.value === "" ? null : e.target.value)} />
              <p className="small muted">One shell line that says whether the repositories are healthy. Develop and Triage won't Raise without one.</p>
            </>
          )}
          {open === "limits" && (
            <>
              <div className="row">
                <label className="small">
                  CPUs <input aria-label="CPUs" type="number" step={0.5} min={0.5} value={draft.cpus} onChange={(e) => set("cpus", Number(e.target.value))} style={{ width: 90 }} />
                </label>
                <label className="small">
                  Memory (MB) <input aria-label="Memory" type="number" step={256} min={256} value={draft.memoryMb} onChange={(e) => set("memoryMb", Number(e.target.value))} style={{ width: 110 }} />
                </label>
                <label className="small">
                  Disk (GB) <input aria-label="Disk" type="number" min={1} value={draft.diskGb} onChange={(e) => set("diskGb", Number(e.target.value))} style={{ width: 90 }} />
                </label>
              </div>
              {page.data && (
                <p className="small muted">
                  Allocatable for Runs: {page.data.capacity.cpus} CPUs, {page.data.capacity.memoryMb} MB, shared with the Workspace's Services.
                </p>
              )}
              <PortsEditor ports={draft.ports} onChange={(p) => set("ports", p)} />
            </>
          )}
          {open === "secrets" && (
            <>
              {suggestedSecrets.length > 0 && (
                <p className="small">
                  Grilling says this setup needs: {suggestedSecrets.map((s) => `${s.name} (${s.scope === "run" ? "Run" : "Setup"} secret)`).join(", ")}. Enter the values here; they never go through the chat.
                </p>
              )}
              {id ? <SecretsPanel workspaceId={id} /> : <p className="small muted">Save the Workspace to add its secrets.</p>}
            </>
          )}
          <button className="primary" onClick={() => setOpen(null)}>
            Done
          </button>
        </Modal>
      )}
    </div>
  );
}
