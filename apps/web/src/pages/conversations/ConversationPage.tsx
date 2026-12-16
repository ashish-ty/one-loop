import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Boxes, CircleAlert, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { InlineError } from "@/components/page";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { notify } from "@/lib/toast";
import { api, ApiError } from "../../api.js";
import { BriefPanel } from "../raise/BriefPanel.js";
import { ChatLayout, Transcript } from "./ChatLayout.js";
import { Composer } from "./Composer.js";
import { DraftActionsFor } from "./DraftActionsFor.js";
import { GrillingComposer } from "./GrillingComposer.js";
import { MessageView, Thinking } from "./MessageView.js";
import { askTitle } from "./rename.js";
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
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => api(`/api/conversations/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: key });
      notify.info("Conversation deleted");
      void navigate({ to: "/conversations" });
    },
  });
  const rename = useMutation({ mutationFn: (title: string) => api(`/api/conversations/${id}`, { method: "PATCH", body: { title } }), onSuccess: () => void qc.invalidateQueries({ queryKey: ["conversations"] }) });
  const setWorkspace = useMutation({ mutationFn: (workspaceId: string | null) => api(`/api/conversations/${id}`, { method: "PATCH", body: { workspaceId } }), onSuccess: refresh });
  if (!page.data)
    return (
      <div data-ui="" className="flex flex-col gap-4 px-9 pt-7">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-8 w-80" />
        <Skeleton className="mt-6 h-16 w-2/3 rounded-xl" />
        <Skeleton className="ml-auto h-10 w-1/3 rounded-2xl" />
      </div>
    );
  const { conversation: c, messages } = page.data;
  const error = [send, keepGoing, setWorkspace, remove, rename].map((m) => m.error).find(Boolean);
  const spent = c.capUsd > 0 ? Math.min(100, (c.costUsd / c.capUsd) * 100) : 0;
  return (
    <ChatLayout
      header={
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <h1 className="mr-auto min-w-0 truncate text-[22px] font-semibold tracking-tight">{c.title}</h1>
            <Button variant="ghost" size="sm" disabled={rename.isPending} onClick={() => askTitle(c.title, (title) => rename.mutate(title))}>
              <Pencil aria-hidden="true" />
              Rename
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="hover:bg-destructive-soft hover:text-destructive"
              disabled={remove.isPending}
              onClick={() => window.confirm(`Delete "${c.title}"? Its pending Briefs go too; raised Runs stay.`) && remove.mutate()}
            >
              <Trash2 aria-hidden="true" />
              Delete conversation
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-b border-border pb-3">
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Boxes aria-hidden="true" className="size-4" />
              Workspace
              <NativeSelect aria-label="Workspace" className="h-7 w-auto min-w-40" value={c.workspaceId ?? ""} disabled={c.status !== "idle"} onChange={(e) => setWorkspace.mutate(e.target.value || null)}>
                <option value="">None yet</option>
                {(workspaces.data?.workspaces ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <span className="h-4 w-px bg-border" aria-hidden="true" />
            <span className="flex items-center gap-2 text-xs text-muted-foreground" title="Grilling's spend against its cap">
              <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-primary" style={{ width: `${spent}%` }} />
              </span>
              <span className="tabular-nums">
                Grilling ${c.costUsd.toFixed(2)} of ${c.capUsd.toFixed(2)}
              </span>
            </span>
            <span className="flex-1" />
            <BriefPanel briefs={page.data.briefs} />
          </div>
        </>
      }
      footer={
        <div className="flex flex-col gap-2.5">
          {c.cap === "capped" && (
            <div className="flex items-center gap-2 rounded-xl border border-warning/25 bg-warning-soft px-3.5 py-2.5 text-[13px] text-warning">
              <CircleAlert aria-hidden="true" className="size-4" />
              <span className="mr-auto text-foreground/90">Grilling reached its cap.</span>
              <Button variant="secondary" size="sm" onClick={() => keepGoing.mutate()}>
                Keep going
              </Button>
            </div>
          )}
          <GrillingComposer messages={messages} ready={c.status === "idle" && c.cap === "none"} busy={send.isPending} onSend={(t) => send.mutate(t)}>
            <Composer value={text} onChange={setText} onSubmit={(t) => send.mutate(t)} disabled={c.cap !== "none"} busy={c.status !== "idle"} />
          </GrillingComposer>
          {error && <InlineError>{error instanceof ApiError ? error.message : "Something went wrong."}</InlineError>}
        </div>
      }
    >
      <Transcript>
        {messages.length === 0 && <p className="m-auto text-[13px] text-muted-foreground">Write what you'd like to get done. Grilling asks until it's sharp.</p>}
        {messages.map((m) => {
          const card = page.data.cards?.[m.id];
          return (
            <MessageView
              key={m.id}
              m={m}
              onSuggest={(s) => send.mutate(s)}
              footer={card && <DraftActionsFor conversationId={id} messageId={m.id} card={card} onSend={(t) => send.mutate(t)} onChange={refresh} />}
            />
          );
        })}
        {c.status !== "idle" && <Thinking />}
      </Transcript>
    </ChatLayout>
  );
}
