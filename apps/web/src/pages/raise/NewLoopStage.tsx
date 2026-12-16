import { useMutation } from "@tanstack/react-query";
import { CircleCheck, Workflow } from "lucide-react";
import { InlineError, SectionTitle } from "@/components/page";
import { api } from "../../api.js";
import { Transcript } from "../conversations/ChatLayout.js";
import { DraftActionsFor } from "../conversations/DraftActionsFor.js";
import { MessageView, Thinking } from "../conversations/MessageView.js";
import type { DraftCard, Message } from "../conversations/types.js";

interface Draft {
  name: string;
  inputs?: Array<{ name: string; required?: boolean }>;
  steps: Array<{ id?: string; title?: string; proof?: Array<Record<string, unknown>>; repeat?: { until: string; steps: Array<{ id: string; title?: string; proof?: Array<Record<string, unknown>> }> } }>;
  stopRules?: { maxCostUsd?: number; maxFailedProofs?: number };
}

type Station = { id?: string; title?: string; proof?: Array<Record<string, unknown>> };

/** Stage 3, only when drafting: Grilling's draft as a summary card, with its Draft actions (ADR 0036). */
export function NewLoopStage({ id, status, messages, cards, onChange }: { id: string; status: string; messages: Message[]; cards?: Record<string, DraftCard>; onChange: () => void }) {
  const latest = messages.filter((m) => m.kind === "loop_draft").at(-1);
  const data = latest?.data as { definition?: Draft | null } | undefined;
  const draft = data?.definition ?? null;
  const card = latest ? cards?.[latest.id] : undefined;
  const send = useMutation({ mutationFn: (text: string) => api(`/api/conversations/${id}/messages`, { method: "POST", body: { text } }), onSuccess: onChange });
  const flat = (draft?.steps ?? []).flatMap((s): Station[] => (s.repeat ? s.repeat.steps : [s]));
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
      {!draft && latest && card && (
        <article data-ui="" aria-label="Loop draft" className="h-fit rounded-xl border border-border bg-card p-5 shadow-ui">
          <DraftActionsFor conversationId={id} messageId={latest.id} card={card} onSend={(t) => send.mutate(t)} onChange={onChange} />
          {send.error && <InlineError>{send.error.message}</InlineError>}
        </article>
      )}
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
          {latest && card && <DraftActionsFor conversationId={id} messageId={latest.id} card={card} onSend={(t) => send.mutate(t)} onChange={onChange} />}
          {send.error && <InlineError>{send.error.message}</InlineError>}
        </article>
      )}
    </section>
  );
}
