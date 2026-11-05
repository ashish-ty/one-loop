import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { can } from "@one-loop/domain";
import { CircleCheck, Library, PencilRuler, User, Workflow } from "lucide-react";
import { InlineError, SectionTitle } from "@/components/page";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/toast";
import { api } from "../../api.js";
import { useMe } from "../../router.js";
import { Transcript } from "../conversations/ChatLayout.js";
import { MessageView, Thinking } from "../conversations/MessageView.js";
import type { Message } from "../conversations/types.js";

interface Draft {
  name: string;
  inputs?: Array<{ name: string; required?: boolean }>;
  steps: Array<{ id?: string; title?: string; proof?: Array<Record<string, unknown>>; repeat?: { until: string; steps: Array<{ id: string; title?: string; proof?: Array<Record<string, unknown>> }> } }>;
  stopRules?: { maxCostUsd?: number; maxFailedProofs?: number };
}

type Station = { id?: string; title?: string; proof?: Array<Record<string, unknown>> };

/** Stage 3, only when drafting: Grilling's draft as a summary card, saved here or edited in the builder. */
export function NewLoopStage({ id, status, messages, onChange }: { id: string; status: string; messages: Message[]; onChange: () => void }) {
  const me = useMe();
  const navigate = useNavigate();
  const latest = messages.filter((m) => m.kind === "loop_draft").at(-1);
  const data = latest?.data as { definition?: Draft | null; errors?: string[] } | undefined;
  const draft = data?.definition ?? null;
  const save = useMutation({
    mutationFn: (home: "personal" | "catalog") => api(`/api/conversations/${id}/save-loop`, { method: "POST", body: { home } }),
    onSuccess: (_r, home) => {
      notify.done(home === "catalog" ? "Loop added to the Catalog" : "Loop kept as Personal");
      onChange();
    },
  });
  const flat = (draft?.steps ?? []).flatMap((s): Station[] => (s.repeat ? s.repeat.steps : [s]));
  const errors = data?.errors ?? [];
  return (
    <section className="grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="min-w-0">
        <SectionTitle>New Loop</SectionTitle>
        <Transcript>
          {messages.slice(-4).map((m) => (
            <MessageView key={m.id} m={m} onSuggest={() => undefined} />
          ))}
          {status !== "idle" && <Thinking label="Grilling is drafting…" />}
        </Transcript>
      </div>
      {draft && (
        <article data-ui="" aria-label="Loop draft" className="flex h-fit flex-col gap-4 rounded-xl border border-border bg-card p-5 shadow-ui lg:sticky lg:top-6">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg border border-primary/30 bg-primary-soft text-primary">
              <Workflow aria-hidden="true" className="size-4" />
            </span>
            <b className="text-[15px] font-semibold">{draft.name}</b>
          </div>
          <div className="text-[13px] text-muted-foreground">Inputs: {(draft.inputs ?? []).map((i) => `${i.name}${i.required ? " *" : ""}`).join(", ") || "the request"}</div>
          <ol className="relative flex flex-col gap-2 border-l border-border pl-4">
            {flat.map((s, i) => (
              <li key={s.id ?? i} className="relative text-[13px]">
                <span aria-hidden="true" className="absolute top-1.5 -left-[21px] size-2 rounded-full border-2 border-card bg-primary" />
                <span className="font-medium text-foreground">{s.title ?? s.id}</span>{" "}
                {(s.proof ?? []).map((p) => (
                  <span key={Object.keys(p)[0]} className="ml-1 inline-flex items-center gap-0.5 text-xs text-success">
                    <CircleCheck aria-hidden="true" className="size-3" />
                    {Object.keys(p)[0]}
                  </span>
                ))}
              </li>
            ))}
          </ol>
          <div className="text-xs text-muted-foreground">
            Stop rules: ${draft.stopRules?.maxCostUsd ?? 25} · {draft.stopRules?.maxFailedProofs ?? 2} failed Proofs
          </div>
          {errors.length > 0 && <InlineError>To fix before saving: {errors.join(" ")}</InlineError>}
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            <Button variant="secondary" onClick={() => void navigate({ to: "/loops/new", search: { conversation: id } })}>
              <PencilRuler aria-hidden="true" />
              Edit in builder
            </Button>
            <Button variant="secondary" disabled={errors.length > 0 || save.isPending} onClick={() => save.mutate("personal")}>
              <User aria-hidden="true" />
              Save as Personal
            </Button>
            {me.data && can(me.data.member.role, "loop.publish") && (
              <Button disabled={errors.length > 0 || save.isPending} onClick={() => save.mutate("catalog")}>
                <Library aria-hidden="true" />
                Save to Catalog
              </Button>
            )}
          </div>
          {save.error && <InlineError>{save.error.message}</InlineError>}
        </article>
      )}
    </section>
  );
}
