import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import { MessageView } from "../conversations/MessageView.js";
import type { Message } from "../conversations/types.js";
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
}

/** Stage 2: one question at a time, chips for suggested answers, and the ways on to Review. */
export function QuestionsStage({ id, status, cap, pinned, messages, briefs, loopGrilling, onChange }: Props) {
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
  return (
    <section>
      <h2>Questions</h2>
      <div className="chat-log" aria-label="Transcript">
        {messages.length === 0 && <p className="muted">{pinned ? "Describe the work. Grilling asks what the Loop needs." : "Describe the work. Grilling picks a Loop and asks what it needs."}</p>}
        {messages.map((m) => (
          <MessageView key={m.id} m={m} onSuggest={(s) => idle && cap === "none" && send.mutate(s)} />
        ))}
        {!idle && <div className="chat-note small muted">Grilling is thinking…</div>}
      </div>
      {noFit && (
        <div className="row small">
          No Loop fits.
          <button onClick={() => draftLoop.mutate()}>Draft a Loop for this</button>
          <button onClick={() => doATask.mutate()}>Use Do a task</button>
        </div>
      )}
      {cap !== "none" && (
        <div className="row small c-warn" role="alert">
          {cap === "capped" ? "Grilling reached its cap." : "Grilling reached its cap again and has ended; the draft is kept."}
          {cap === "capped" && <button onClick={() => keepGoing.mutate()}>Keep going (another cap)</button>}
          <button onClick={() => review.mutate()}>Go to review</button>
        </div>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) send.mutate(text);
        }}
      >
        <textarea aria-label="Message" rows={3} value={text} onChange={(e) => setText(e.target.value)} disabled={cap !== "none"} />
        <button type="submit" className="primary" disabled={!text.trim() || !idle || cap !== "none"}>
          Send
        </button>
      </form>
      {/* On a required Loop, Review shows "needs answers" until Grilling marks the Brief sharp. */}
      {cap === "none" && (pinned || briefs.some((b) => b.state === "pending")) && (
        <button onClick={() => review.mutate()} disabled={!idle}>
          {loopGrilling === "required" ? "Go to review" : "Skip to review"}
        </button>
      )}
      {error && <p className="c-warn small">{error.message}</p>}
    </section>
  );
}
