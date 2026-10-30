import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../api.js";
import type { ConversationView } from "../conversations/types.js";
import { BriefCardView } from "./BriefCardView.js";
import { NewLoopStage } from "./NewLoopStage.js";
import { ProposedMapStage } from "./ProposedMapStage.js";
import { LET_GRILLING_CHOOSE, PickStage } from "./PickStage.js";
import { QuestionsStage } from "./QuestionsStage.js";
import { missingForRaise, type BriefCard } from "./types.js";

type WizardView = Omit<ConversationView, "briefs" | "conversation"> & {
  briefs: BriefCard[];
  conversation: ConversationView["conversation"] & { stage: string; pinnedLoopId: string | null };
};

const STAGES = ["Pick a Loop", "Questions", "New Loop", "Review"] as const;

function Steps({ at }: { at: number }) {
  return (
    <ol className="wizard-steps">
      {STAGES.map((s, i) => (
        <li key={s} className={i === at ? "on" : i < at ? "done" : ""}>
          {s}
        </li>
      ))}
    </ol>
  );
}

/** ＋ Raise: a new Conversation starts once a Loop is picked (or Grilling is asked to choose). */
export function RaiseStart({ pinnedLoopId }: { pinnedLoopId?: string }) {
  const navigate = useNavigate();
  const [picked, setPicked] = useState(pinnedLoopId ?? LET_GRILLING_CHOOSE);
  const start = useMutation({
    mutationFn: () => api<{ conversation: { id: string } }>("/api/conversations", { method: "POST", body: { kind: "raise", title: "Raise", pinnedLoopId: picked === LET_GRILLING_CHOOSE ? null : picked } }),
    onSuccess: (res) => void navigate({ to: "/raise/$id", params: { id: res.conversation.id } }),
  });
  return (
    <div className="screen wizard">
      <h1>Raise</h1>
      <Steps at={0} />
      <PickStage picked={picked} onPick={setPicked} onContinue={() => start.mutate()} busy={start.isPending} />
      {start.error && <p className="c-warn small">{start.error.message}</p>}
    </div>
  );
}

/** Stage 4: the Briefs as stacked cards; Raise all pending raises every ready one, with no ordering between them. */
export function ReviewStage({ id, briefs, pinned, onChange }: { id: string; briefs: BriefCard[]; pinned: boolean; onChange: () => void }) {
  const raiseAll = useMutation({ mutationFn: () => api<{ results: Array<{ error?: string }> }>(`/api/conversations/${id}/raise-all`, { method: "POST" }), onSettled: onChange });
  const pending = briefs.filter((b) => b.state === "pending");
  const ready = pending.filter((b) => missingForRaise(b).length === 0);
  const failures = (raiseAll.data?.results ?? []).filter((r) => r.error).map((r) => r.error!);
  return (
    <section>
      <h2>Review</h2>
      {pending.length > 1 && (
        <button className="primary" disabled={ready.length === 0 || raiseAll.isPending} onClick={() => raiseAll.mutate()}>
          Raise all pending ({ready.length})
        </button>
      )}
      {failures.length > 0 && (
        <p role="alert" className="c-warn small">
          {failures.join(" ")}
        </p>
      )}
      {briefs.length === 0 && <p className="muted">Every Brief here was discarded.</p>}
      {briefs.map((b) => (
        <BriefCardView key={b.id} brief={b} pinned={pinned} onChange={onChange} />
      ))}
    </section>
  );
}

/** The wizard on an existing Conversation, at its stage. */
export function RaiseWizard({ id }: { id: string }) {
  const qc = useQueryClient();
  const key = ["conversations", id];
  const page = useQuery({
    queryKey: key,
    queryFn: () => api<WizardView>(`/api/conversations/${id}`),
    refetchInterval: (q) => (q.state.data?.conversation.status !== "idle" || q.state.data?.briefs.some((b) => b.run && !["done", "failed", "cancelled"].includes(b.run.state)) ? 1500 : false),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  if (!page.data) return <div className="screen muted">Loading…</div>;
  const { conversation: c, messages, briefs } = page.data;
  const atReview = c.stage === "review" || c.stage === "done" || c.stage === "proposed_map";
  const proposal = messages.filter((m) => m.kind === "map_proposal" && m.data).at(-1);
  const loopGrilling = briefs.find((b) => b.state === "pending")?.loop.grilling ?? null;
  return (
    <div className="screen wizard">
      <h1>Raise</h1>
      <Steps at={atReview ? 3 : c.stage === "new_loop" ? 2 : 1} />
      {c.stage === "proposed_map" && proposal ? (
        <ProposedMapStage key={proposal.at} id={id} proposal={proposal.data as never} onChange={refresh} />
      ) : c.stage === "new_loop" ? (
        <NewLoopStage id={id} status={c.status} messages={messages} onChange={refresh} />
      ) : atReview ? (
        <ReviewStage id={id} briefs={briefs.filter((b) => b.state !== "discarded")} pinned={Boolean(c.pinnedLoopId)} onChange={refresh} />
      ) : (
        <QuestionsStage id={id} status={c.status} cap={c.cap} pinned={Boolean(c.pinnedLoopId)} messages={messages} briefs={briefs} loopGrilling={loopGrilling} onChange={refresh} />
      )}
    </div>
  );
}
