import { useMutation } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { can } from "@one-loop/domain";
import { api } from "../../api.js";
import { useMe } from "../../router.js";
import { MessageView } from "../conversations/MessageView.js";
import type { Message } from "../conversations/types.js";

interface Draft {
  name: string;
  inputs?: Array<{ name: string; required?: boolean }>;
  steps: Array<{ id?: string; title?: string; proof?: Array<Record<string, unknown>>; repeat?: { until: string; steps: Array<{ id: string; title?: string; proof?: Array<Record<string, unknown>> }> } }>;
  stopRules?: { maxCostUsd?: number; maxFailedProofs?: number };
}

/** Stage 3, only when drafting: Grilling's draft as a summary card, saved here or edited in the builder. */
export function NewLoopStage({ id, status, messages, onChange }: { id: string; status: string; messages: Message[]; onChange: () => void }) {
  const me = useMe();
  const latest = messages.filter((m) => m.kind === "loop_draft").at(-1);
  const data = latest?.data as { definition?: Draft | null; errors?: string[] } | undefined;
  const draft = data?.definition ?? null;
  const save = useMutation({ mutationFn: (home: "personal" | "catalog") => api(`/api/conversations/${id}/save-loop`, { method: "POST", body: { home } }), onSuccess: onChange });
  type Station = { id?: string; title?: string; proof?: Array<Record<string, unknown>> };
  const flat = (draft?.steps ?? []).flatMap((s): Station[] => (s.repeat ? s.repeat.steps : [s]));
  return (
    <section>
      <h2>New Loop</h2>
      <div className="chat-log" aria-label="Transcript">
        {messages.slice(-4).map((m) => (
          <MessageView key={m.id} m={m} onSuggest={() => undefined} />
        ))}
        {status !== "idle" && <div className="chat-note small muted">Grilling is drafting…</div>}
      </div>
      {draft && (
        <article className="brief-card" aria-label="Loop draft">
          <b>{draft.name}</b>
          <div className="small">Inputs: {(draft.inputs ?? []).map((i) => `${i.name}${i.required ? " *" : ""}`).join(", ") || "the request"}</div>
          <ol className="small">
            {flat.map((s, i) => (
              <li key={s.id ?? i}>
                {s.title ?? s.id} {(s.proof ?? []).map((p) => `✓ ${Object.keys(p)[0]}`).join(" ")}
              </li>
            ))}
          </ol>
          <div className="small muted">
            Stop rules: ${draft.stopRules?.maxCostUsd ?? 25} · {draft.stopRules?.maxFailedProofs ?? 2} failed Proofs
          </div>
          {(data?.errors ?? []).length > 0 && <p className="c-warn small">To fix before saving: {data!.errors!.join(" ")}</p>}
          <div className="row">
            <Link to="/loops/new" search={{ conversation: id }}>
              <button>Edit in builder</button>
            </Link>
            <button disabled={(data?.errors ?? []).length > 0 || save.isPending} onClick={() => save.mutate("personal")}>
              Save as Personal
            </button>
            {me.data && can(me.data.member.role, "loop.publish") && (
              <button className="primary" disabled={(data?.errors ?? []).length > 0 || save.isPending} onClick={() => save.mutate("catalog")}>
                Save to Catalog
              </button>
            )}
          </div>
          {save.error && <p className="c-warn small">{save.error.message}</p>}
        </article>
      )}
    </section>
  );
}
