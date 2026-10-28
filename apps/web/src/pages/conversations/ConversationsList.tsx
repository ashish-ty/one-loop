import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../api.js";
import type { ConversationSummary } from "./types.js";

export function ConversationsList() {
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState(false);
  const list = useQuery({ queryKey: ["conversations", { drafts }], queryFn: () => api<{ conversations: ConversationSummary[] }>(`/api/conversations${drafts ? "?drafts=true" : ""}`) });
  const create = useMutation({
    mutationFn: () => api<{ conversation: { id: string } }>("/api/conversations", { method: "POST", body: { kind: "raise" } }),
    onSuccess: (res) => void navigate({ to: "/conversations/$id", params: { id: res.conversation.id } }),
  });
  return (
    <div className="screen">
      <h1>Conversations</h1>
      <div className="row">
        <button className="primary" onClick={() => create.mutate()}>
          New conversation
        </button>
        <label className="small">
          <input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} /> Drafts only
        </label>
      </div>
      <table>
        <tbody>
          {(list.data?.conversations ?? []).map((c) => (
            <tr key={c.id}>
              <td>
                {/* A Raise Conversation reopens in the wizard, at its stage. */}
                {c.kind === "raise" ? (
                  <Link to="/raise/$id" params={{ id: c.id }}>
                    {c.title}
                  </Link>
                ) : (
                  <Link to="/conversations/$id" params={{ id: c.id }}>
                    {c.title}
                  </Link>
                )}
              </td>
              <td className="small muted">{c.kind.replace(/_/g, " ")}</td>
              <td className="small">{c.pendingBriefs ? `${c.pendingBriefs} pending Brief${c.pendingBriefs > 1 ? "s" : ""}` : ""}</td>
              <td className="small muted">{new Date(c.lastActivityAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.data?.conversations.length === 0 && <p className="empty muted">No Conversations yet.</p>}
    </div>
  );
}
