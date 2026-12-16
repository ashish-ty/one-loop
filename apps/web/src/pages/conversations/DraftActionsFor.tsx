import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { InlineError } from "@/components/page";
import { notify } from "@/lib/toast";
import { api, ApiError } from "../../api.js";
import { DraftActions } from "./DraftActions.js";
import type { DraftCard } from "./types.js";

interface Props {
  conversationId: string;
  messageId: string;
  card: DraftCard;
  /** Sends Grilling a message, as "Ask Grilling to fix" does. */
  onSend: (text: string) => void;
  /** After an action runs, so the page reloads the Conversation. */
  onChange: () => void;
}

/** A draft's Draft actions, wired to the server, the router and the chat. */
export function DraftActionsFor({ conversationId, messageId, card, onSend, onChange }: Props) {
  const navigate = useNavigate();
  const run = useMutation({
    mutationFn: (action: string) => api(`/api/conversations/${conversationId}/messages/${messageId}/actions/${action}`, { method: "POST" }),
    onSuccess: (_r, action) => {
      notify.done(action === "update_saved" ? "Loop updated" : action === "publish_catalog" ? "Loop published" : "Loop saved");
      onChange();
    },
    // A stale card (say, another tab saved it) is out of date: reload to show the current one.
    onError: onChange,
  });
  return (
    <>
      <DraftActions card={card} busy={run.isPending} onRun={(a) => run.mutate(a)} onOpen={(href) => void navigate({ href })} onSend={onSend} />
      {run.error && <InlineError>{run.error instanceof ApiError ? run.error.message : "Something went wrong."}</InlineError>}
    </>
  );
}
