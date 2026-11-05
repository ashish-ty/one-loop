import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../../../api.js";
import { GrillingComposer } from "../../conversations/GrillingComposer.js";
import { MessageView } from "../../conversations/MessageView.js";
import type { ConversationView } from "../../conversations/types.js";
interface Props<D> {
  /** The Conversation to use, when given; else one is made on the first message. */
  conversationId: string | null;
  /** How to make that Conversation: its kind, title and links. */
  create: Record<string, unknown>;
  /** The reply kind that carries a draft for this editor. */
  draftKind: "loop_draft" | "workspace_draft" | "map_change";
  readOnly: boolean;
  readOnlyText?: string;
  placeholder: string;
  draft: D;
  /** Extra fields for the next message, like a failed build's log. */
  extras?: () => Record<string, unknown>;
  onConversation: (id: string) => void;
  onDraft: (d: D, data: Record<string, unknown>) => void;
}

/** Grilling fills an editor: it asks its questions (a batch in a card), or takes change requests, and writes drafts. */
export function GrillingPanel<D>({ conversationId, create, draftKind, readOnly, readOnlyText, placeholder, draft, extras, onConversation, onDraft }: Props<D>) {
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
    const drafts = conv.data.messages.filter((m) => m.kind === draftKind);
    if (!seeded.current) {
      seeded.current = true;
      for (const m of drafts) applied.current.add(m.id);
      return;
    }
    for (const m of drafts) {
      if (applied.current.has(m.id)) continue;
      applied.current.add(m.id);
      const def = (m.data as { definition?: D } | null)?.definition;
      if (def) onDraft(def, m.data ?? {});
    }
  }, [conv.data, onDraft, draftKind]);
  const send = useMutation({
    mutationFn: async (t: string) => {
      let id = conversationId;
      if (!id) {
        id = (await api<{ conversation: { id: string } }>("/api/conversations", { method: "POST", body: create })).conversation.id;
        onConversation(id);
      }
      await api(`/api/conversations/${id}/messages`, { method: "POST", body: { text: t, draft, ...extras?.() } });
      return id;
    },
    onSuccess: (id) => {
      setText("");
      setAwaiting(true);
      void qc.invalidateQueries({ queryKey: ["conversations", id] });
    },
  });
  if (readOnly) return <aside className="builder-grilling muted small">{readOnlyText}</aside>;
  const thinking = conv.data && conv.data.conversation.status !== "idle";
  return (
    <aside className="builder-grilling" aria-label="Grilling">
      <div className="chat-log" aria-label="Transcript">
        {!conv.data?.messages.length && <p className="muted small">{placeholder}</p>}
        {conv.data?.messages.map((m) => (
          <MessageView key={m.id} m={m} onSuggest={(s) => send.mutate(s)} />
        ))}
        {thinking && <div className="chat-note small muted">Grilling is thinking…</div>}
      </div>
      <GrillingComposer messages={conv.data?.messages ?? []} ready={!thinking && conv.data?.conversation.cap === "none"} busy={send.isPending} onSend={(t) => send.mutate(t)}>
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
      </GrillingComposer>
      {send.error && <p className="c-warn small">{send.error.message}</p>}
    </aside>
  );
}
