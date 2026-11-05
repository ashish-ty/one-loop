import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, CircleCheck, Pencil, Rocket, Save, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { InlineError } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { notify } from "@/lib/toast";
import { api } from "../../api.js";
import { missingForRaise, type BriefCard } from "./types.js";

const fieldLabel = "flex flex-col gap-1.5 text-xs font-medium text-muted-foreground";

function RaisedBrief({ brief }: { brief: BriefCard }) {
  const run = brief.run!;
  return (
    <article data-ui="" aria-label="Brief" className="flex flex-col gap-3 rounded-xl border border-success/25 bg-card p-5 shadow-ui">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <CircleCheck aria-hidden="true" className="size-4 text-success" />
        {brief.loop.name} v{brief.loop.version} · {brief.workspaceName}
      </div>
      <div className="text-[14px] leading-relaxed text-foreground">{brief.requestText}</div>
      <div className="flex items-center gap-3">
        <Badge variant="primary">{run.state}</Badge>
        <Link to="/runs/$id" params={{ id: run.id }} className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">
          Open Run {run.shortId}
          <ArrowUpRight aria-hidden="true" className="size-3.5" />
        </Link>
      </div>
    </article>
  );
}

/** One Brief on Review: what it'll raise, editable, and Approve & raise; once raised, the live Run. */
export function BriefCardView({ brief, pinned, onChange }: { brief: BriefCard; pinned: boolean; onChange: () => void }) {
  const loops = useQuery({ queryKey: ["loops"], queryFn: () => api<{ loops: Array<{ id: string; name: string }> }>("/api/loops") });
  const discard = useMutation({ mutationFn: () => api(`/api/briefs/${brief.id}/discard`, { method: "POST" }), onSuccess: () => { notify.info("Brief discarded"); onChange(); } });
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
    onSuccess: () => notify.done("Run on the way", "It starts as soon as a slot is free."),
    onSettled: onChange,
  });
  if (brief.run) return <RaisedBrief brief={brief} />;
  const missing = missingForRaise(draft);
  const waiting = brief.state === "waiting for catalog";
  const set = (patch: Partial<BriefCard>) => setDraft({ ...draft, ...patch });
  const failure = raise.error ?? save.error ?? discard.error ?? changeLoop.error;
  return (
    <article data-ui="" aria-label="Brief" className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-ui">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {brief.loop.name} <span className="font-normal text-muted-foreground">v{brief.loop.version}</span>
        </span>
        {brief.loop.grilling === "required" && brief.sharpness === "needs answers" && <Badge variant="warning">needs answers</Badge>}
        {waiting && <Badge variant="warning">Waiting for Catalog</Badge>}
      </div>
      {waiting && brief.catalogRequest && brief.catalogRequest.state !== "open" && (
        <InlineError>
          {brief.catalogRequest.state === "lapsed" ? "The Catalog request lapsed." : "The Catalog request was turned down."} {brief.catalogRequest.note} Change this Brief's Loop or discard it.
        </InlineError>
      )}
      {editing && !pinned && (
        <label className={fieldLabel}>
          Loop
          <NativeSelect aria-label="Brief Loop" className="max-w-xs" value={brief.loop.id} onChange={(e) => changeLoop.mutate(e.target.value)}>
            {(loops.data?.loops ?? []).map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      {editing ? (
        <Textarea aria-label="Request" rows={4} value={draft.requestText} onChange={(e) => set({ requestText: e.target.value })} />
      ) : (
        <p className="text-[15px] leading-relaxed font-medium text-foreground">{draft.requestText}</p>
      )}
      {brief.tickets && brief.tickets.length > 0 && <p className="text-xs text-muted-foreground">From Tickets {brief.tickets.map((n) => `#${n}`).join(", ")}</p>}
      <div className="grid grid-cols-1 gap-3 rounded-lg border border-border bg-muted/40 p-3.5 sm:grid-cols-2">
        <label className={fieldLabel}>
          Workspace
          <NativeSelect aria-label="Workspace" value={draft.workspaceId ?? ""} onChange={(e) => set({ workspaceId: e.target.value || null })}>
            <option value="">Choose a Workspace</option>
            {(workspaces.data?.workspaces ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
                {w.snapshot.lastGood ? "" : " (no good Snapshot yet)"}
              </option>
            ))}
          </NativeSelect>
        </label>
        {brief.loop.inputs
          .filter((i) => i.name !== "request")
          .map((i) => (
            <label key={i.name} className={fieldLabel}>
              <span>
                {i.name}
                {i.required && i.default === undefined ? <span className="text-destructive"> *</span> : ""}
              </span>
              {i.choices?.length ? (
                <NativeSelect aria-label={i.name} value={String(draft.inputs[i.name] ?? i.default ?? "")} onChange={(e) => set({ inputs: { ...draft.inputs, [i.name]: e.target.value } })}>
                  <option value="" />
                  {i.choices.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </NativeSelect>
              ) : (
                <Input aria-label={i.name} placeholder={i.default ?? i.description} value={String(draft.inputs[i.name] ?? "")} onChange={(e) => set({ inputs: { ...draft.inputs, [i.name]: e.target.value } })} />
              )}
            </label>
          ))}
      </div>
      {draft.decisions.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-[11.5px] font-medium tracking-wide text-muted-foreground uppercase">Decisions and assumptions</div>
          {editing ? (
            <Textarea aria-label="Decisions" rows={3} value={draft.decisions.join("\n")} onChange={(e) => set({ decisions: e.target.value.split("\n").filter((d) => d.trim()) })} />
          ) : (
            <ul className="flex flex-col gap-1">
              {draft.decisions.map((d) => (
                <li key={d} className="flex gap-2 text-[13px] text-muted-foreground">
                  <CircleCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" />
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        {editing ? (
          <Button variant="secondary" onClick={() => save.mutate(draft)}>
            <Save aria-hidden="true" />
            Save
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => setEditing(true)}>
            <Pencil aria-hidden="true" />
            Edit
          </Button>
        )}
        <Button variant="ghost" onClick={() => discard.mutate()}>
          <Trash2 aria-hidden="true" />
          Discard
        </Button>
        <span className="flex-1" />
        {missing.length > 0 && <span className="text-xs text-muted-foreground">Fill {missing.join(", ")} to raise.</span>}
        <Button disabled={waiting || missing.length > 0 || raise.isPending} onClick={() => raise.mutate()}>
          <Rocket aria-hidden="true" />
          Approve &amp; raise
        </Button>
      </div>
      {failure && <InlineError role="alert">{failure.message}</InlineError>}
    </article>
  );
}
