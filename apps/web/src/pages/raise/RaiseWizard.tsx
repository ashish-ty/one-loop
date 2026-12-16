import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Rocket } from "lucide-react";
import { useState, type ReactNode } from "react";
import { InlineError, Page, PageHeader, SectionTitle, Stepper } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { notify } from "@/lib/toast";
import { api } from "../../api.js";
import type { ConversationView } from "../conversations/types.js";
import { BriefCardView } from "./BriefCardView.js";
import { NewLoopStage } from "./NewLoopStage.js";
import { ProposedMapStage } from "./ProposedMapStage.js";
import { LET_GRILLING_CHOOSE, PickStage } from "./PickStage.js";
import { QuestionsStage } from "./QuestionsStage.js";
import { missingForRaise, type BriefCard } from "./types.js";
import { WorkspacePicker } from "./WorkspacePicker.js";

type WizardView = Omit<ConversationView, "briefs" | "conversation"> & {
  briefs: BriefCard[];
  conversation: ConversationView["conversation"] & {
    stage: string;
    pinnedLoopId: string | null;
  };
};

const STAGES = ["Pick a Loop", "Questions", "New Loop", "Review"] as const;

/** The wizard's title and where the Member is in it. */
export function WizardHeader({ at, children }: { at: number; children?: ReactNode }) {
  return (
    <PageHeader title="Raise" className="mb-5">
      <Stepper steps={STAGES} at={at} className="mt-3" />
      {children}
    </PageHeader>
  );
}

/** ＋ Raise: a new Conversation starts once a Loop is picked (or Grilling is asked to choose). */
export function RaiseStart({ pinnedLoopId }: { pinnedLoopId?: string }) {
  const navigate = useNavigate();
  const [picked, setPicked] = useState(pinnedLoopId ?? LET_GRILLING_CHOOSE);
  const start = useMutation({
    mutationFn: () =>
      api<{ conversation: { id: string } }>("/api/conversations", {
        method: "POST",
        body: {
          kind: "raise",
          title: "Raise",
          pinnedLoopId: picked === LET_GRILLING_CHOOSE ? null : picked,
        },
      }),
    onSuccess: (res) => void navigate({ to: "/raise/$id", params: { id: res.conversation.id } }),
  });
  return (
    <Page>
      <WizardHeader at={0} />
      <PickStage picked={picked} onPick={setPicked} onContinue={() => start.mutate()} busy={start.isPending} />
      {start.error && <InlineError className="mt-4">{start.error.message}</InlineError>}
    </Page>
  );
}

/** Stage 4: the Briefs as stacked cards; Raise all pending raises every ready one, with no ordering between them. */
export function ReviewStage({ id, briefs, pinned, onChange }: { id: string; briefs: BriefCard[]; pinned: boolean; onChange: () => void }) {
  const raiseAll = useMutation({
    mutationFn: () => api<{ results: Array<{ error?: string }> }>(`/api/conversations/${id}/raise-all`, { method: "POST" }),
    onSuccess: (res) => {
      const ok = res.results.filter((r) => !r.error).length;
      if (ok > 0) notify.done(`${ok} Run${ok === 1 ? "" : "s"} on the way`, "Each one opens from its card below.");
    },
    onSettled: onChange,
  });
  const pending = briefs.filter((b) => b.state === "pending");
  const ready = pending.filter((b) => missingForRaise(b).length === 0);
  const failures = (raiseAll.data?.results ?? []).filter((r) => r.error).map((r) => r.error!);
  return (
    <section className="flex max-w-3xl flex-col gap-4">
      <SectionTitle
        aside={
          pending.length > 1 && (
            <Button disabled={ready.length === 0 || raiseAll.isPending} onClick={() => raiseAll.mutate()}>
              <Rocket aria-hidden="true" />
              Raise all pending ({ready.length})
            </Button>
          )
        }
      >
        Review
      </SectionTitle>
      {failures.length > 0 && <InlineError role="alert">{failures.join(" ")}</InlineError>}
      {briefs.length === 0 && <p className="text-sm text-muted-foreground">Every Brief here was discarded.</p>}
      {briefs.map((b) => (
        <BriefCardView key={b.id} brief={b} pinned={pinned} onChange={onChange} />
      ))}
    </section>
  );
}

function WizardSkeleton() {
  return (
    <Page>
      <Skeleton className="h-7 w-32" />
      <Skeleton className="mt-4 h-5 w-96 max-w-full" />
      <Skeleton className="mt-10 h-24 w-full max-w-3xl rounded-xl" />
      <Skeleton className="mt-4 h-24 w-full max-w-3xl rounded-xl" />
    </Page>
  );
}

/** The wizard on an existing Conversation, at its stage. */
export function RaiseWizard({ id }: { id: string }) {
  const qc = useQueryClient();
  const key = ["conversations", id];
  const page = useQuery({
    queryKey: key,
    queryFn: () => api<WizardView>(`/api/conversations/${id}`),
    refetchInterval: (q) =>
      q.state.data?.conversation.status !== "idle" || q.state.data?.briefs.some((b) => b.run && !["done", "failed", "cancelled"].includes(b.run.state)) ? 1500 : false,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  if (!page.data) return <WizardSkeleton />;
  const { conversation: c, messages, briefs } = page.data;
  const atReview = c.stage === "review" || c.stage === "done" || c.stage === "proposed_map";
  const proposal = messages.filter((m) => m.kind === "map_proposal" && m.data).at(-1);
  const loopGrilling = briefs.find((b) => b.state === "pending")?.loop.grilling ?? null;

  if (!atReview && c.stage !== "new_loop" && !(c.stage === "proposed_map" && proposal)) {
    return (
      <QuestionsStage
        id={id}
        status={c.status}
        cap={c.cap}
        pinned={Boolean(c.pinnedLoopId)}
        messages={messages}
        briefs={briefs}
        loopGrilling={loopGrilling}
        onChange={refresh}
        header={<WizardHeader at={1} />}
        workspace={<WorkspacePicker id={id} workspaceId={c.workspaceId} busy={c.status !== "idle"} onChange={refresh} />}
      />
    );
  }
  return (
    <Page>
      <WizardHeader at={atReview ? 3 : 2} />
      {c.stage === "proposed_map" && proposal ? (
        <ProposedMapStage key={proposal.at} id={id} proposal={proposal.data as never} onChange={refresh} />
      ) : c.stage === "new_loop" ? (
        <NewLoopStage id={id} status={c.status} messages={messages} cards={page.data.cards} onChange={refresh} />
      ) : (
        <ReviewStage id={id} briefs={briefs.filter((b) => b.state !== "discarded")} pinned={Boolean(c.pinnedLoopId)} onChange={refresh} />
      )}
    </Page>
  );
}
