import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../api.js";
import { MessageView } from "../../conversations/MessageView.js";
import type { ConversationView } from "../../conversations/types.js";
import type { LoopDraft } from "./draft.js";

interface Props {
  /** The Conversation to use, when the builder came from the wizard; else one is made on the first message. */
  conversationId: string | null;
  loopId: string | null;
  loopName: string;
  readOnly: boolean;
  draft: LoopDraft;
  onConversation: (id: string) => void;
  onDraft: (d: LoopDraft) => void;
}

/** Grilling fills the builder: it asks one question at a time, or takes change requests, and writes drafts. */
export function GrillingPanel({ conversationId, loopId, loopName, readOnly, draft, onConversation, onDraft }: Props) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const applied = useRef<Set<string>>(new Set());
  // After a send, keep polling until Grilling's answer is in: the first fetch may race the message itself.
  const [awaiting, setAwaiting] = useState(false);
  // A Conversation the panel opened with (from the wizard) already has its drafts in the builder.
  const seeded = useRef(conversationId === null);
  const conv = useQuery({
    queryKey: ["conversations", conversationId],
    queryFn: () => api<ConversationView>(`/api/conversations/${conversationId}`),
    enabled: Boolean(conversationId),
    refetchInterval: (q) => (awaiting || q.state.data?.conversation.status !== "idle" ? 1000 : false),
  });
  useEffect(() => {
    const last = conv.data?.messages.at(-1);
    if (awaiting && conv.data?.conversation.status === "idle" && last && last.role !== "member") setAwaiting(false);
  }, [awaiting, conv.data]);
  // Drafts already in the transcript when the page opens were applied before; only new ones change the draft.
  useEffect(() => {
    if (!conv.data) return;
    const drafts = conv.data.messages.filter((m) => m.kind === "loop_draft");
    if (!seeded.current) {
      seeded.current = true;
      for (const m of drafts) applied.current.add(m.id);
      return;
    }
    for (const m of drafts) {
      if (applied.current.has(m.id)) continue;
      applied.current.add(m.id);
      const def = (m.data as { definition?: LoopDraft } | null)?.definition;
      if (def) onDraft(def);
    }
  }, [conv.data, onDraft]);
  const send = useMutation({
    mutationFn: async (t: string) => {
      let id = conversationId;
      if (!id) {
        id = (await api<{ conversation: { id: string } }>("/api/conversations", { method: "POST", body: { kind: "loop_builder", title: `Builder: ${loopName}`, pinnedLoopId: loopId } })).conversation.id;
        onConversation(id);
      }
      await api(`/api/conversations/${id}/messages`, { method: "POST", body: { text: t, draft } });
      return id;
    },
    onSuccess: (id) => {
      setText("");
      setAwaiting(true);
      void qc.invalidateQueries({ queryKey: ["conversations", id] });
    },
  });
  if (readOnly) return <aside className="builder-grilling muted small">Starter Loops are read-only. Copy to edit, and Grilling can change your copy.</aside>;
  const thinking = conv.data && conv.data.conversation.status !== "idle";
  return (
    <aside className="builder-grilling" aria-label="Grilling">
      <div className="chat-log" aria-label="Transcript">
        {!conv.data?.messages.length && <p className="muted small">{loopId ? "Ask for a change, like “add a deploy to qa before the PR”." : "Describe the Loop you want; Grilling asks one question at a time and drafts it."}</p>}
        {conv.data?.messages.map((m) => (
          <MessageView key={m.id} m={m} onSuggest={(s) => send.mutate(s)} />
        ))}
        {thinking && <div className="chat-note small muted">Grilling is thinking…</div>}
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) send.mutate(text);
        }}
      >
        <textarea aria-label="Message" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary" disabled={!text.trim() || Boolean(thinking) || send.isPending}>
          Send
        </button>
      </form>
      {send.error && <p className="c-warn small">{send.error.message}</p>}
    </aside>
  );
}
