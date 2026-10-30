import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../../api.js";
import { ReviewStage } from "../raise/RaiseWizard.js";
import type { MapView } from "./types.js";

/** The end of a Map: once every Ticket is closed, Draft Briefs; then the Briefs as stacked cards. */
export function MapEnd({ view, meId, onChange }: { view: MapView; meId: string; onChange: () => void }) {
  const { map, briefs } = view;
  const draft = useMutation({ mutationFn: () => api(`/api/maps/${map.id}/draft-briefs`, { method: "POST" }), onSuccess: onChange });
  const conv = useQuery({
    queryKey: ["conversations", map.briefsConversationId],
    queryFn: () => api<{ conversation: { status: string }; messages: Array<{ role: string; kind: string; text: string }> }>(`/api/conversations/${map.briefsConversationId}`),
    enabled: Boolean(map.briefsConversationId) && map.owner.id === meId,
    refetchInterval: (q) => (q.state.data?.conversation.status === "idle" ? false : 1500),
  });
  if (!map.allClosed) return null;
  if (map.owner.id !== meId && !briefs.length) return <p className="small muted">Every Ticket is closed; the owner drafts the Briefs.</p>;
  if (!map.briefsConversationId) {
    return (
      <>
        <div className="sect">Briefs</div>
        <p className="small">Every Ticket is closed. Grilling drafts one Brief per piece of work from the decisions.</p>
        <button className="primary" disabled={draft.isPending} onClick={() => draft.mutate()}>
          Draft Briefs
        </button>
        {draft.error && <p className="c-warn small">{draft.error.message}</p>}
      </>
    );
  }
  const thinking = conv.data && conv.data.conversation.status !== "idle";
  const problem = conv.data?.messages.filter((m) => m.role === "system" && m.kind === "error").at(-1);
  return (
    <>
      {thinking && <p className="small muted">Grilling is drafting the Briefs…</p>}
      {problem && <p className="c-warn small">{problem.text}</p>}
      {map.owner.id === meId ? (
        <ReviewStage
          id={map.briefsConversationId}
          briefs={briefs.filter((b) => b.state !== "discarded")}
          pinned={false}
          onChange={onChange}
        />
      ) : (
        <ul className="small">
          {briefs.map((b) => (
            <li key={b.id}>
              {b.requestText.slice(0, 120)} <span className="pill">{b.state}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
