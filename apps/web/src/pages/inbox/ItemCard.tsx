import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../api.js";

export interface InboxItem {
  id: string;
  tier: "needs_you" | "fyi";
  kind: string;
  state: string;
  runId: string | null;
  runTitle?: string | null;
  runShortId?: string | null;
  payload: Record<string, unknown>;
  expiresAt: string | null;
  createdAt: string;
}

export const KIND_LABEL: Record<string, string> = {
  approve: "Approve",
  answer: "Answer",
  raise_budget: "Raise budget",
  stop_rule: "Stop rule hit",
  catalog_request: "Catalog request",
  run_done: "Run done",
  run_failed: "Run failed",
  run_cancelled: "Run cancelled",
  expiry_warning: "Expires soon",
  env_force_released: "Environment force-released",
  env_repaired: "Environment repaired",
  catalog_outcome: "Catalog request outcome",
};

function useAnswer(itemId: string) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (body: Record<string, unknown>) => api(`/api/inbox/${itemId}/answer`, { method: "POST", body }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ["inbox"] });
      void qc.invalidateQueries({ queryKey: ["runs"] });
    },
    onError: (e: Error) => setError(e instanceof ApiError ? e.message : "Couldn't answer."),
  });
  return { send: m.mutate, pending: m.isPending, error };
}

function AnswerForm({ item }: { item: InboxItem }) {
  const { send, pending, error } = useAnswer(item.id);
  const [text, setText] = useState("");
  const suggestions = (item.payload.suggestions as string[] | undefined) ?? [];
  return (
    <div>
      <p className="req">{String(item.payload.question)}</p>
      {suggestions.length > 0 && (
        <div className="chips">
          {suggestions.map((s) => (
            <button key={s} type="button" onClick={() => send({ text: s })} disabled={pending}>
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) send({ text });
        }}
      >
        <input aria-label="Your answer" placeholder="Your answer" value={text} onChange={(e) => setText(e.target.value)} />
        <button className="primary" type="submit" disabled={pending || !text.trim()}>
          Answer
        </button>
      </form>
      {error && <p className="c-warn small">{error}</p>}
    </div>
  );
}

/** Extra forms per kind register here (Approve, Raise budget, Stop rule hit, Catalog request). */
export const ITEM_FORMS: Record<string, (props: { item: InboxItem; useAnswer: typeof useAnswer }) => JSX.Element> = {
  answer: ({ item }) => <AnswerForm item={item} />,
};

/** An Inbox item, answerable in place. The same card shows in the Inbox, on the Run page and on My work. */
export function ItemCard({ item }: { item: InboxItem }) {
  const Form = ITEM_FORMS[item.kind];
  return (
    <div className={`item-card ${item.tier}`}>
      <div className="row between" style={{ margin: 0 }}>
        <b>{KIND_LABEL[item.kind] ?? item.kind}</b>
        {item.expiresAt && item.tier === "needs_you" && <span className="small muted">Expires {new Date(item.expiresAt).toLocaleDateString()}</span>}
      </div>
      {item.runTitle && (
        <div className="small muted">
          <a href={`/runs/${item.runId}`}>
            {item.runShortId} {item.runTitle}
          </a>
        </div>
      )}
      {item.tier === "needs_you" && Form ? <Form item={item} useAnswer={useAnswer} /> : item.tier === "fyi" ? <FyiBody item={item} /> : null}
    </div>
  );
}

function FyiBody({ item }: { item: InboxItem }) {
  const p = item.payload;
  const text = [p.reason, p.message].filter(Boolean).join(": ");
  return text ? <p className="small">{String(text)}</p> : null;
}
