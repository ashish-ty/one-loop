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
  approve_deploy: "Approve deploy",
  resume_after_restore: "Resume after restore",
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
      void qc.invalidateQueries({ queryKey: ["home"] });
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

interface ApproveLine {
  id: string;
  type: "output" | "proposal";
  summary: string;
  detail: unknown;
}

function ApproveForm({ item }: { item: InboxItem }) {
  const { send, pending, error } = useAnswer(item.id);
  const lines = (item.payload.lines as ApproveLine[] | undefined) ?? [];
  const [decisions, setDecisions] = useState<Record<string, { approve?: boolean; note?: string }>>({});
  const set = (id: string, d: { approve?: boolean; note?: string }) => setDecisions({ ...decisions, [id]: { ...decisions[id], ...d } });
  const ready = lines.every((l) => decisions[l.id]?.approve === true || (decisions[l.id]?.approve === false && decisions[l.id]?.note?.trim()));
  return (
    <div>
      {lines.map((l) => (
        <div key={l.id} className="approve-line">
          <div>{l.summary}</div>
          {l.detail !== undefined && l.detail !== null && (
            <details>
              <summary className="small muted">Details</summary>
              <pre className="log">{JSON.stringify(l.detail, null, 2)}</pre>
            </details>
          )}
          <div className="row">
            <button type="button" className={decisions[l.id]?.approve === true ? "good" : ""} onClick={() => set(l.id, { approve: true })} aria-label={`Approve: ${l.summary}`}>
              Approve
            </button>
            <button type="button" className={decisions[l.id]?.approve === false ? "danger on" : "danger"} onClick={() => set(l.id, { approve: false })} aria-label={`Reject: ${l.summary}`}>
              Reject
            </button>
          </div>
          {decisions[l.id]?.approve === false && <textarea aria-label="Feedback for the agent" placeholder="What should change? (required)" rows={2} value={decisions[l.id]?.note ?? ""} onChange={(e) => set(l.id, { note: e.target.value })} />}
        </div>
      ))}
      <button className="primary" disabled={!ready || pending} onClick={() => send({ decisions })}>
        Send
      </button>
      {error && <p className="c-warn small">{error}</p>}
    </div>
  );
}

function StopRuleForm({ item }: { item: InboxItem }) {
  const { send, pending, error } = useAnswer(item.id);
  return (
    <div>
      <p>{String(item.payload.text ?? "A Stop rule was hit")}.</p>
      <p className="small muted">Continue grants the same allowance once more; hitting it again ends the Run.</p>
      <div className="row">
        <button className="primary" disabled={pending} onClick={() => send({ choice: "continue" })}>
          Continue
        </button>
        <button className="danger" disabled={pending} onClick={() => send({ choice: "give_up" })}>
          Give up
        </button>
      </div>
      {error && <p className="c-warn small">{error}</p>}
    </div>
  );
}

function RaiseBudgetForm({ item }: { item: InboxItem }) {
  const { send, pending, error } = useAnswer(item.id);
  const current = Number(item.payload.budgetUsd ?? 0);
  const [budget, setBudget] = useState(String(Math.ceil(current * 2)));
  return (
    <div>
      <p>
        The Run spent ${Number(item.payload.costUsd ?? 0).toFixed(2)} of its ${current.toFixed(2)} budget. Its session is kept; a bigger budget resumes it.
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          send({ budgetUsd: Number(budget) });
        }}
      >
        <input aria-label="New budget (USD)" type="number" min={current} step={1} value={budget} onChange={(e) => setBudget(e.target.value)} style={{ maxWidth: 140 }} />
        <button className="primary" type="submit" disabled={pending || Number(budget) <= current}>
          Raise budget
        </button>
      </form>
      {error && <p className="c-warn small">{error}</p>}
    </div>
  );
}

/** A Catalog request: any Builder or Admin decides it, first to act wins (ADR 0025). */
function CatalogRequestForm({ item }: { item: InboxItem }) {
  const { send, pending, error } = useAnswer(item.id);
  const [note, setNote] = useState("");
  return (
    <div>
      <p>
        {String(item.payload.requester ?? "A Member")} saved <b>{String(item.payload.loopName ?? "a Loop")}</b> as Personal, and it deploys. Publish it to the Catalog so it can be raised, or turn it down.
      </p>
      <div className="row">
        <a href={`/loops/${String(item.payload.loopId)}/edit`}>
          <button>Open in builder</button>
        </a>
        <button className="primary" disabled={pending} onClick={() => send({ action: "publish" })}>
          Publish as is
        </button>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          send({ action: "turn_down", note });
        }}
      >
        <input aria-label="Turn-down note" placeholder="Why not, for the Member" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="danger" type="submit" disabled={pending || !note.trim()}>
          Turn down
        </button>
      </form>
      {error && <p className="c-warn small">{error}</p>}
    </div>
  );
}

/** A deploy asks the Owner first; the yes puts it in the Environment's queue. */
function ApproveDeployForm({ item }: { item: InboxItem }) {
  const { send, pending, error } = useAnswer(item.id);
  const [note, setNote] = useState("");
  return (
    <div>
      <p>
        The step wants to deploy its commits to <b>{String(item.payload.environment)}</b>
        {item.payload.note ? `: ${String(item.payload.note)}` : "."} Approving queues it; the Run waits its turn.
      </p>
      <div className="row">
        <button className="primary" disabled={pending} onClick={() => send({ approve: true })}>
          Approve deploy
        </button>
        <input aria-label="Turn-down note" placeholder="Why not (the agent's feedback)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="danger" disabled={pending || !note.trim()} onClick={() => send({ approve: false, note })}>
          Turn down
        </button>
      </div>
      {error && <p className="c-warn small">{error}</p>}
    </div>
  );
}

function ResumeForm({ item }: { item: InboxItem }) {
  const { send, pending, error } = useAnswer(item.id);
  return (
    <div>
      <p className="small">one-loop was restored from a backup. This Run's volumes survived, so it can carry on where it was.</p>
      <button className="primary" disabled={pending} onClick={() => send({ resume: true })}>
        Resume
      </button>
      {error && <p className="c-warn small">{error}</p>}
    </div>
  );
}

/** Extra forms per kind register here (Approve, Raise budget, Stop rule hit, Catalog request). */
export const ITEM_FORMS: Record<string, (props: { item: InboxItem; useAnswer: typeof useAnswer }) => JSX.Element> = {
  answer: ({ item }) => <AnswerForm item={item} />,
  approve: ({ item }) => <ApproveForm item={item} />,
  stop_rule: ({ item }) => <StopRuleForm item={item} />,
  raise_budget: ({ item }) => <RaiseBudgetForm item={item} />,
  catalog_request: ({ item }) => <CatalogRequestForm item={item} />,
  approve_deploy: ({ item }) => <ApproveDeployForm item={item} />,
  resume_after_restore: ({ item }) => <ResumeForm item={item} />,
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
  if (item.kind === "catalog_outcome") {
    const outcome = p.outcome === "published" ? "was published to the Catalog" : p.outcome === "lapsed" ? "lapsed: nobody decided it within 7 days" : "was turned down";
    return (
      <p className="small">
        Your request for {String(p.loopName)} {outcome}
        {p.note && p.outcome !== "lapsed" ? `: ${String(p.note)}` : "."}
      </p>
    );
  }
  const text = [p.reason, p.message].filter(Boolean).join(": ");
  return text ? <p className="small">{String(text)}</p> : null;
}
