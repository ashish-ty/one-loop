import { useMutation } from "@tanstack/react-query";
import { ArrowRight, CircleAlert, MessageSquareDashed } from "lucide-react";
import { useState, type ReactNode } from "react";
import { InlineError } from "@/components/page";
import { Button } from "@/components/ui/button";
import { api } from "../../api.js";
import { ChatLayout, Transcript } from "../conversations/ChatLayout.js";
import { Composer } from "../conversations/Composer.js";
import { GrillingComposer } from "../conversations/GrillingComposer.js";
import { MessageView, Thinking } from "../conversations/MessageView.js";
import type { Message } from "../conversations/types.js";
import { BriefPanel } from "./BriefPanel.js";
import type { BriefCard } from "./types.js";

interface Props {
  id: string;
  status: string;
  cap: string;
  pinned: boolean;
  messages: Message[];
  briefs: BriefCard[];
  loopGrilling: string | null;
  onChange: () => void;
  /** The wizard's title and steps, above the chat. */
  header: ReactNode;
  /** The Workspace picker, in the chat's toolbar. */
  workspace: ReactNode;
}

/** Stage 2: Grilling's questions (a batch in a card, or chips for one), the Brief in its drawer, and the ways on to Review. */
export function QuestionsStage({ id, status, cap, pinned, messages, briefs, loopGrilling, onChange, header, workspace }: Props) {
  const [text, setText] = useState("");
  const send = useMutation({ mutationFn: (t: string) => api(`/api/conversations/${id}/messages`, { method: "POST", body: { text: t } }), onSuccess: () => { setText(""); onChange(); } });
  const review = useMutation({ mutationFn: () => api(`/api/conversations/${id}/review`, { method: "POST" }), onSuccess: onChange });
  const keepGoing = useMutation({ mutationFn: () => api(`/api/conversations/${id}/keep-going`, { method: "POST" }), onSuccess: onChange });
  const doATask = useMutation({ mutationFn: () => api(`/api/conversations/${id}/use-do-a-task`, { method: "POST" }), onSuccess: onChange });
  const draftLoop = useMutation({ mutationFn: () => api(`/api/conversations/${id}/draft-loop`, { method: "POST", body: { text } }), onSuccess: () => { setText(""); onChange(); } });
  const last = messages.filter((m) => m.role === "grilling").at(-1);
  const noFit = !pinned && last?.kind === "question" && last.data?.noFit === true;
  const idle = status === "idle";
  const error = [send, review, keepGoing, doATask, draftLoop].map((m) => m.error).find(Boolean);
  // On a required Loop, Review shows "needs answers" until Grilling marks the Brief sharp.
  const showReview = cap === "none" && (pinned || briefs.some((b) => b.state === "pending"));
  return (
    <ChatLayout
      header={
        <>
          {header}
          <div className="flex flex-wrap items-center gap-3 border-b border-border pb-3">
            <h2 className="text-sm font-semibold">Questions</h2>
            <span className="h-4 w-px bg-border" aria-hidden="true" />
            {workspace}
            <span className="flex-1" />
            <BriefPanel briefs={briefs} />
          </div>
        </>
      }
      footer={
        <div className="flex flex-col gap-2.5">
          {noFit && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-3.5 py-2.5 text-[13px] shadow-ui">
              <span className="mr-auto text-muted-foreground">No Loop fits.</span>
              <Button variant="secondary" size="sm" onClick={() => draftLoop.mutate()}>
                Draft a Loop for this
              </Button>
              <Button variant="secondary" size="sm" onClick={() => doATask.mutate()}>
                Use Do a task
              </Button>
            </div>
          )}
          {cap !== "none" && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[13px] text-warning">
              <CircleAlert aria-hidden="true" className="size-4" />
              <span className="mr-auto text-foreground/90">{cap === "capped" ? "Grilling reached its cap." : "Grilling reached its cap again and has ended; the draft is kept."}</span>
              {cap === "capped" && (
                <Button variant="secondary" size="sm" onClick={() => keepGoing.mutate()}>
                  Keep going (another cap)
                </Button>
              )}
              <Button size="sm" onClick={() => review.mutate()}>
                Go to review
              </Button>
            </div>
          )}
          <GrillingComposer messages={messages} ready={idle && cap === "none"} busy={send.isPending} onSend={(t) => send.mutate(t)}>
            <Composer value={text} onChange={setText} onSubmit={(t) => send.mutate(t)} disabled={cap !== "none"} busy={!idle} />
          </GrillingComposer>
          {(showReview || error) && (
            <div className="flex items-center gap-3">
              {error && <InlineError className="mr-auto">{error.message}</InlineError>}
              {showReview && (
                <Button variant="secondary" className="ml-auto" onClick={() => review.mutate()} disabled={!idle}>
                  {loopGrilling === "required" ? "Go to review" : "Skip to review"}
                  <ArrowRight aria-hidden="true" />
                </Button>
              )}
            </div>
          )}
        </div>
      }
    >
      <Transcript>
        {messages.length === 0 && (
          <div className="m-auto flex max-w-md flex-col items-center gap-2 text-center">
            <div className="grid size-11 place-items-center rounded-2xl border border-border bg-card text-primary shadow-ui">
              <MessageSquareDashed aria-hidden="true" className="size-5" />
            </div>
            <p className="text-sm font-medium text-foreground">What should get done?</p>
            <p className="text-[13px] text-muted-foreground">{pinned ? "Describe the work. Grilling asks what the Loop needs." : "Describe the work. Grilling picks a Loop and asks what it needs."}</p>
          </div>
        )}
        {messages.map((m) => (
          <MessageView key={m.id} m={m} onSuggest={(s) => idle && cap === "none" && send.mutate(s)} />
        ))}
        {!idle && <Thinking />}
      </Transcript>
    </ChatLayout>
  );
}
