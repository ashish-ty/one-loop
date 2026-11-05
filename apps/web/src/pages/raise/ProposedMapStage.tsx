import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { CloudFog, Flag, Map as MapIcon, Pencil } from "lucide-react";
import { useState } from "react";
import { InlineError } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { notify } from "@/lib/toast";
import { api } from "../../api.js";

type Proposal = { title: string; destination: string; tickets: Array<{ question: string; type: "grilling" | "research" | "task"; blockedBy?: number[] }>; fog?: string[] };

const TYPE_VARIANT = { grilling: "primary", research: "info", task: "default" } as const;

/** Replaces Review when Grilling proposes a Map: the Destination and first Tickets, then Create Map. */
export function ProposedMapStage({ id, proposal, onChange }: { id: string; proposal: Proposal; onChange: () => void }) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(proposal);
  const create = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/conversations/${id}/map`, { method: "POST", body: { proposal: draft } }),
    onSuccess: (res) => {
      notify.done("Map created", "Claim a Ticket to start.");
      return navigate({ to: "/maps/$id", params: { id: res.id } });
    },
  });
  const keep = useMutation({ mutationFn: () => api(`/api/conversations/${id}/keep-grilling`, { method: "POST" }), onSuccess: onChange });
  const setTicket = (i: number, question: string) => setDraft({ ...draft, tickets: draft.tickets.map((t, j) => (j === i ? { ...t, question } : t)) });
  return (
    <section data-ui="" aria-label="Proposed Map" className="flex max-w-3xl flex-col gap-5 rounded-xl border border-border bg-card p-6 shadow-ui">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-lg border border-primary/30 bg-primary-soft text-primary">
          <MapIcon aria-hidden="true" className="size-4" />
        </span>
        <h2 className="text-sm font-semibold">Proposed Map</h2>
      </div>
      {editing ? (
        <div className="flex flex-col gap-2.5">
          <Input aria-label="Map title" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <Textarea aria-label="Destination" rows={3} value={draft.destination} onChange={(e) => setDraft({ ...draft, destination: e.target.value })} />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <h3 className="text-lg font-semibold tracking-tight">{draft.title}</h3>
          <p className="flex gap-2 text-[14px] leading-relaxed text-muted-foreground">
            <Flag aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
            <span>
              <b className="font-medium text-foreground">Destination:</b> {draft.destination}
            </span>
          </p>
        </div>
      )}
      <div>
        <div className="mb-2 text-[11.5px] font-medium tracking-wide text-muted-foreground uppercase">First Tickets</div>
        <ol className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {draft.tickets.map((t, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 px-3.5 py-2.5 text-[13.5px]">
              <span className="w-6 text-xs text-subtle tabular-nums">#{i + 1}</span>
              {editing ? <Input aria-label={`Ticket ${i + 1}`} className="flex-1" value={t.question} onChange={(e) => setTicket(i, e.target.value)} /> : <span className="flex-1">{t.question}</span>}
              <Badge variant={TYPE_VARIANT[t.type]}>{t.type}</Badge>
              {t.blockedBy?.length ? <span className="text-xs text-muted-foreground"> after {t.blockedBy.map((b) => `#${b}`).join(", ")}</span> : null}
            </li>
          ))}
        </ol>
      </div>
      {draft.fog?.length ? (
        <p className="flex gap-2 rounded-lg border border-dashed border-border-strong px-3.5 py-2.5 text-[13px] text-muted-foreground">
          <CloudFog aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>Not yet specified: {draft.fog.join("; ")}</span>
        </p>
      ) : null}
      {(create.error || keep.error) && <InlineError>{(create.error ?? keep.error)!.message}</InlineError>}
      <div className="flex flex-wrap gap-2 border-t border-border pt-4">
        <Button variant="secondary" onClick={() => setEditing(!editing)}>
          <Pencil aria-hidden="true" />
          {editing ? "Done editing" : "Edit"}
        </Button>
        <Button variant="ghost" onClick={() => keep.mutate()}>
          Not a Map, keep grilling
        </Button>
        <span className="flex-1" />
        <Button disabled={create.isPending} onClick={() => create.mutate()}>
          Create Map
        </Button>
      </div>
    </section>
  );
}
