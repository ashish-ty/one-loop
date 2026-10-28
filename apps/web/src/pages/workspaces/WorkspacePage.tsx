import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../api.js";
import { ago } from "../../format.js";
import { BuildPanel } from "./BuildPanel.js";
import { PortsEditor, ReposPicker, ServicesEditor, StepsEditor, type ConnectedRepo, type ServiceDraft } from "./editors.js";
import { SecretsPanel } from "./SecretsPanel.js";
import { EMPTY_DRAFT, snapshotLabel, toDraft, type Workspace, type WorkspaceDraft } from "./types.js";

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
  const [problems, setProblems] = useState<string[]>([]);
  useEffect(() => {
    if (page.data && !draft) setDraft(toDraft(page.data.workspace));
  }, [page.data, draft]);

  const save = useMutation({
    mutationFn: (d: WorkspaceDraft) => (id ? api<{ id: string }>(`/api/workspaces/${id}`, { method: "PUT", body: d }) : api<{ id: string }>("/api/workspaces", { method: "POST", body: d })),
    onSuccess: async (res) => {
      setProblems([]);
      await qc.invalidateQueries({ queryKey: ["workspaces"] });
      if (!id) await navigate({ to: "/workspaces/$id", params: { id: res.id } });
    },
    onError: (e: Error) => {
      const body = e instanceof ApiError ? e : null;
      setProblems(body?.message ? [body.message] : ["Couldn't save the Workspace."]);
    },
  });
  const rebuild = useMutation({ mutationFn: () => api(`/api/workspaces/${id}/rebuild`, { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["workspaces", id] }) });

  if (!draft) return <div className="screen muted">Loading…</div>;
  const ws = page.data?.workspace;
  const set = <K extends keyof WorkspaceDraft>(k: K, v: WorkspaceDraft[K]) => setDraft({ ...draft, [k]: v });

  return (
    <div className="screen">
      <div className="row between">
        <h1>{id ? draft.name || "Workspace" : "New Workspace"}</h1>
        <div className="row" style={{ margin: 0 }}>
          {ws && <span className={`pill snap-${ws.snapshot.state.replace(" ", "-")}`}>Snapshot: {snapshotLabel(ws.snapshot, (i) => ago(i))}</span>}
          {ws && (
            <button onClick={() => rebuild.mutate()} disabled={ws.snapshot.state === "building"}>
              Rebuild
            </button>
          )}
          <button className="primary" onClick={() => save.mutate(draft)} disabled={save.isPending}>
            Save
          </button>
        </div>
      </div>
      {problems.length > 0 && (
        <div className="c-warn" role="alert">
          {problems.map((p) => (
            <div key={p}>{p}</div>
          ))}
        </div>
      )}
      <div className="ws-grid">
        <div>
          <fieldset className="station">
            <legend>Name</legend>
            <input aria-label="Workspace name" value={draft.name} onChange={(e) => set("name", e.target.value)} />
          </fieldset>
          <fieldset className="station">
            <legend>Repositories</legend>
            <ReposPicker connected={repos.data?.repositories ?? []} chosen={draft.repositories} onChange={(r) => set("repositories", r)} />
          </fieldset>
          <StepsEditor label="Setup step" steps={draft.setupSteps} onChange={(s) => set("setupSteps", s)} hint="Run once per Snapshot build, the slow part: installs and builds. They run in the repository's directory (or /workspace with several)." />
          <ServicesEditor services={draft.services as ServiceDraft[]} onChange={(sv) => set("services", sv)} />
          <StepsEditor label="Start step" steps={draft.startSteps} onChange={(s) => set("startSteps", s)} hint="Run in every Run after checking out its branch, to bring the Snapshot up to date: usually a fast install, plus migrations." />
          <fieldset className="station">
            <legend>Check command</legend>
            <input aria-label="Check command" className="mono" placeholder="pnpm lint && pnpm test (or leave empty for none)" value={draft.checkCommand ?? ""} onChange={(e) => set("checkCommand", e.target.value === "" ? null : e.target.value)} />
            <p className="small muted">One shell line that says whether the repositories are healthy. Loops use it as a step's Proof; Develop and Triage won't Raise without one.</p>
          </fieldset>
          <fieldset className="station">
            <legend>Limits and ports</legend>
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
              {page.data && (
                <span className="small muted">
                  Allocatable: {page.data.capacity.cpus} CPUs, {page.data.capacity.memoryMb} MB
                </span>
              )}
            </div>
            <PortsEditor ports={draft.ports} onChange={(p) => set("ports", p)} />
          </fieldset>
          {id ? <SecretsPanel workspaceId={id} /> : <p className="small muted">Save the Workspace to add its secrets.</p>}
        </div>
        <div>{ws && <BuildPanel workspace={ws} />}</div>
      </div>
    </div>
  );
}
