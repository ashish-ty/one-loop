import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { can } from "@one-loop/domain";
import { api } from "../../../api.js";
import { useMe } from "../../../router.js";
import { blankLoop, changedStations, getStep, insertStep, isRepeat, removeStep, updateRepeat, updateStep, type LoopDraft, type StepPath } from "./draft.js";
import { GrillingPanel } from "./GrillingPanel.js";
import { LoopForm } from "./LoopForm.js";
import { Modal } from "./Modal.js";
import { StepForm } from "./StepForm.js";
import { Track } from "./Track.js";

interface LoopPageData {
  loop: { id: string; name: string; home: "starter" | "catalog" | "personal"; ownerId: string | null; hidden: boolean; latestVersion: number };
  definition: LoopDraft;
  copiedFrom: { loopId: string; name: string; version: number } | null;
  catalogRequest: { id: string; state: string; itemId: string | null; mine: boolean } | null;
}

type Open = { kind: "step"; path: StepPath } | { kind: "loop" } | { kind: "repeat"; at: number } | { kind: "issues" } | null;

/** The full-page Loop builder (without Grilling yet): the track, hand edits in modals, and saving by Role. */
export function LoopBuilder({ id, conversationId: fromWizard = null }: { id: string | null; conversationId?: string | null }) {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const page = useQuery({ queryKey: ["loops", id], queryFn: () => api<LoopPageData>(`/api/loops/${id}`), enabled: Boolean(id) });
  const [draft, setDraft] = useState<LoopDraft | null>(id ? null : blankLoop());
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const [conversationId, setConversationId] = useState<string | null>(fromWizard);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  // From the wizard, the draft starts as Grilling's latest one in that Conversation.
  const wizardDraft = useQuery({
    queryKey: ["conversations", fromWizard, "draft"],
    queryFn: async () => {
      const v = await api<{ messages: Array<{ kind: string; data: { definition?: LoopDraft } | null }> }>(`/api/conversations/${fromWizard}`);
      return v.messages.filter((m) => m.kind === "loop_draft" && m.data?.definition).at(-1)?.data?.definition ?? blankLoop();
    },
    enabled: Boolean(fromWizard) && !id,
  });
  useEffect(() => {
    if (page.data && !draft) setDraft(page.data.definition);
  }, [page.data, draft]);
  useEffect(() => {
    if (wizardDraft.data && fromWizard) setDraft(wizardDraft.data);
  }, [wizardDraft.data, fromWizard]);
  const current = useRef<LoopDraft | null>(draft);
  current.current = draft;
  const fromGrilling = useCallback((next: LoopDraft, _data: Record<string, unknown>) => {
    setChanged(changedStations(current.current, next));
    setDraft(next);
    setDirty(true);
  }, []);
  const json = JSON.stringify(draft);
  const check = useQuery({ queryKey: ["validate", json], queryFn: () => api<{ errors: string[]; warnings: string[] }>("/api/loops/validate", { method: "POST", body: { definition: draft } }), enabled: Boolean(draft) });
  // A Builder deciding this Loop's Catalog request answers it; publishing here also answers it.
  const request = page.data?.catalogRequest ?? null;
  const decide = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/api/inbox/${request!.itemId}/answer`, { method: "POST", body }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["loops"] });
      await navigate({ to: "/loops" });
    },
  });
  const [turnDown, setTurnDown] = useState("");
  const save = useMutation({
    mutationFn: async (home: "personal" | "catalog") => {
      // Opened from a chat: save through the Conversation, which records it there and, in the wizard, pins the Brief to it.
      if (fromWizard) {
        const saved = await api<{ loopId: string; conversationKind: string }>(`/api/conversations/${fromWizard}/save-loop`, { method: "POST", body: { home, definition: draft } });
        // Back to the wizard from a Raise Conversation; from any other chat, to the saved Loop.
        return saved.conversationKind === "raise" ? `wizard:${fromWizard}` : saved.loopId;
      }
      const loop = page.data?.loop;
      const ownsPersonal = loop?.home === "personal" && loop.ownerId === me.data?.member.id;
      if (loop && ((home === "personal" && ownsPersonal) || (home === "catalog" && loop.home === "catalog"))) {
        await api(`/api/loops/${loop.id}/versions`, { method: "POST", body: { definition: draft } });
        return loop.id;
      }
      return (await api<{ id: string }>("/api/loops", { method: "POST", body: { home, definition: draft } })).id;
    },
    onSuccess: async (newId) => {
      setDirty(false);
      await qc.invalidateQueries({ queryKey: ["loops"] });
      if (newId.startsWith("wizard:")) return void navigate({ to: "/raise/$id", params: { id: newId.slice(7) } });
      if (newId !== id) await navigate({ to: "/loops/$id/edit", params: { id: newId } });
    },
  });
  const copy = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/loops/${id}/copy`, { method: "POST", body: { home: "personal" } }),
    onSuccess: (res) => void navigate({ to: "/loops/$id/edit", params: { id: res.id } }),
  });
  const hide = useMutation({ mutationFn: (hidden: boolean) => api(`/api/loops/${id}/hidden`, { method: "PATCH", body: { hidden } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["loops", id] }) });
  if (!draft || !me.data) return <div className="screen muted">Loading…</div>;

  const role = me.data.member.role;
  const loop = page.data?.loop;
  const starter = loop?.home === "starter";
  const errors = check.data?.errors ?? [];
  const warnings = check.data?.warnings ?? [];
  const change = (d: LoopDraft) => {
    setChanged(new Set());
    setDraft(d);
    setDirty(true);
    setOpen(null);
  };
  const foreignPersonal = loop?.home === "personal" && loop.ownerId !== me.data.member.id;
  return (
    <div className="builder">
      <header className="builder-top row">
        <h1 className="grow">
          {draft.name} {loop && <span className="pill">{loop.home === "starter" ? "Starter" : loop.home === "catalog" ? "Catalog" : "Personal"}</span>} {loop && <span className="small muted">v{loop.latestVersion}</span>}
          {dirty && <span className="small c-warn"> · unsaved</span>}
        </h1>
        <button className={errors.length ? "c-warn" : ""} onClick={() => setOpen({ kind: "issues" })}>
          {errors.length} to fix
        </button>
        <button onClick={() => setOpen({ kind: "loop" })}>Settings</button>
        {loop && (
          <Link to="/loops/$id" params={{ id: loop.id }}>
            History
          </Link>
        )}
        {loop && can(role, "loop.importExport") && <a href={`/api/loops/${loop.id}/versions/${loop.latestVersion}/export`}>Export YAML</a>}
        {starter ? (
          <>
            <button className="primary" onClick={() => copy.mutate()}>
              Copy to edit
            </button>
            {role === "admin" && <button onClick={() => hide.mutate(!loop!.hidden)}>{loop!.hidden ? "Show in Catalog" : "Hide from Catalog"}</button>}
          </>
        ) : (
          <>
            {!foreignPersonal && (
              <button disabled={errors.length > 0 || save.isPending} onClick={() => save.mutate("personal")}>
                Save as Personal
              </button>
            )}
            {can(role, "loop.publish") && !request?.itemId && (
              <button className="primary" disabled={errors.length > 0 || save.isPending} onClick={() => save.mutate("catalog")}>
                Publish to Catalog
              </button>
            )}
          </>
        )}
      </header>
      {request?.itemId && (
        <div className="banner row" role="region" aria-label="Catalog request">
          <span className="grow">A Member asked to publish this Loop to the Catalog.</span>
          <button className="primary" disabled={errors.length > 0 || decide.isPending} onClick={() => decide.mutate({ action: "publish", definition: draft })}>
            Publish (with my edits)
          </button>
          <input aria-label="Turn-down note" placeholder="Note for the Member" value={turnDown} onChange={(e) => setTurnDown(e.target.value)} style={{ maxWidth: 220 }} />
          <button className="danger" disabled={!turnDown.trim() || decide.isPending} onClick={() => decide.mutate({ action: "turn_down", note: turnDown })}>
            Turn down
          </button>
        </div>
      )}
      {request?.mine && <p className="small muted">This Loop deploys, so it waits for a Builder or Admin to publish it to the Catalog.</p>}
      {decide.error && <p className="c-warn small">{decide.error.message}</p>}
      {page.data?.copiedFrom && <p className="small muted">Copied from {page.data.copiedFrom.name} v{page.data.copiedFrom.version}</p>}
      {starter && <p className="small muted">Starter Loops are read-only. Copy to edit makes your own draft.</p>}
      {warnings.length > 0 && (
        <ul className="small c-warn" aria-label="Warnings">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      {(save.error ?? copy.error) && (
        <p role="alert" className="c-warn small">
          {(save.error ?? copy.error)!.message}
        </p>
      )}
      {fromWizard && <p className="small muted">Editing Grilling's draft from your Raise. Saving returns you there, with the Brief on the saved version.</p>}
      <Track draft={draft} errors={errors} changed={changed} readOnly={starter} onStep={(path) => setOpen({ kind: "step", path })} onLoop={() => setOpen({ kind: "loop" })} onRepeat={(at) => setOpen({ kind: "repeat", at })} onInsert={(at) => change(insertStep(draft, at))} />
      <GrillingPanel
        conversationId={conversationId}
        create={{ kind: "loop_builder", title: `Builder: ${draft.name}`, pinnedLoopId: loop?.id ?? null }}
        draftKind="loop_draft"
        readOnly={starter}
        readOnlyText="Starter Loops are read-only. Copy to edit, and Grilling can change your copy."
        placeholder={loop ? "Ask for a change, like “add a deploy to qa before the PR”." : "Describe the Loop you want; Grilling asks one question at a time and drafts it."}
        draft={draft}
        onConversation={setConversationId}
        onDraft={fromGrilling}
      />

      {open?.kind === "step" && (
        <StepForm
          step={getStep(draft, open.path)}
          inRepeat={open.path.length === 2}
          onSave={(s) => (starter ? setOpen(null) : change(updateStep(draft, open.path, s)))}
          onDelete={() => (starter ? setOpen(null) : change(removeStep(draft, open.path)))}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === "loop" && <LoopForm draft={draft} canSetGrilling={can(role, "loop.setGrilling")} onSave={(d) => (starter ? setOpen(null) : change(d))} onClose={() => setOpen(null)} />}
      {open?.kind === "repeat" && isRepeat(draft.steps[open.at]!) && (
        <Modal title="Repeating run" onClose={() => setOpen(null)}>
          <RepeatForm repeat={(draft.steps[open.at] as { repeat: { until: string; maxPasses?: number } }).repeat} onSave={(patch) => (starter ? setOpen(null) : change(updateRepeat(draft, open.at, patch)))} />
        </Modal>
      )}
      {open?.kind === "issues" && (
        <Modal title="To fix" onClose={() => setOpen(null)}>
          {errors.length === 0 ? (
            <p className="muted">Nothing to fix.</p>
          ) : (
            <ul>
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
        </Modal>
      )}
    </div>
  );
}

function RepeatForm({ repeat, onSave }: { repeat: { until: string; maxPasses?: number }; onSave: (p: { until: string; maxPasses?: number }) => void }) {
  const [until, setUntil] = useState(repeat.until);
  const [max, setMax] = useState(String(repeat.maxPasses ?? 10));
  return (
    <div className="form-grid">
      <label>
        Until this step passes
        <input aria-label="Until" value={until} onChange={(e) => setUntil(e.target.value)} />
      </label>
      <label>
        Max Passes
        <input aria-label="Repeat max Passes" value={max} onChange={(e) => setMax(e.target.value)} />
      </label>
      <button className="primary" onClick={() => onSave({ until, maxPasses: Number(max) })}>
        Done
      </button>
    </div>
  );
}
