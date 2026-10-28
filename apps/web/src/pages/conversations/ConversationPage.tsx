import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "../../api.js";
import { MessageView } from "./MessageView.js";
import type { ConversationView } from "./types.js";

/** A Grilling chat: it answers only when the Member writes. The Raise wizard builds on this (#63). */
export function ConversationPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const key = ["conversations", id];
  const page = useQuery({ queryKey: key, queryFn: () => api<ConversationView>(`/api/conversations/${id}`), refetchInterval: (q) => (q.state.data?.conversation.status === "idle" ? 5000 : 1000) });
  const workspaces = useQuery({ queryKey: ["workspaces"], queryFn: () => api<{ workspaces: Array<{ id: string; name: string }> }>("/api/workspaces") });
  const [text, setText] = useState("");
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  const send = useMutation({ mutationFn: (t: string) => api(`/api/conversations/${id}/messages`, { method: "POST", body: { text: t } }), onSuccess: () => { setText(""); refresh(); } });
  const keepGoing = useMutation({ mutationFn: () => api(`/api/conversations/${id}/keep-going`, { method: "POST" }), onSuccess: refresh });
  const setWorkspace = useMutation({ mutationFn: (workspaceId: string | null) => api(`/api/conversations/${id}`, { method: "PATCH", body: { workspaceId } }), onSuccess: refresh });
  if (!page.data) return <div className="screen muted">Loading…</div>;
  const { conversation: c, messages } = page.data;
  const error = [send, keepGoing, setWorkspace].map((m) => m.error).find(Boolean);
  return (
    <div className="screen chat">
      <h1>{c.title}</h1>
      <div className="row small">
        <label>
          Workspace{" "}
          <select aria-label="Workspace" value={c.workspaceId ?? ""} disabled={c.status !== "idle"} onChange={(e) => setWorkspace.mutate(e.target.value || null)}>
            <option value="">None yet</option>
            {(workspaces.data?.workspaces ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">
          Grilling ${c.costUsd.toFixed(2)} of ${c.capUsd.toFixed(2)}
        </span>
      </div>
      <div className="chat-log" aria-label="Transcript">
        {messages.map((m) => (
          <MessageView key={m.id} m={m} onSuggest={(s) => send.mutate(s)} />
        ))}
        {c.status !== "idle" && <div className="chat-note small muted">Grilling is thinking…</div>}
      </div>
      {c.cap === "capped" && (
        <div className="row small c-warn">
          Grilling reached its cap. <button onClick={() => keepGoing.mutate()}>Keep going</button>
        </div>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) send.mutate(text);
        }}
      >
        <textarea aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} rows={3} disabled={c.cap !== "none"} />
        <button type="submit" className="primary" disabled={!text.trim() || c.status !== "idle" || c.cap !== "none"}>
          Send
        </button>
      </form>
      {error && <p className="c-warn small">{error instanceof ApiError ? error.message : "Something went wrong."}</p>}
    </div>
  );
}
