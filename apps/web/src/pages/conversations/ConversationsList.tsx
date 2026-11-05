import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { MessagesSquare, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { EmptyState, InlineError, Page, PageHeader } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { notify } from "@/lib/toast";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import { askTitle } from "./rename.js";
import type { ConversationSummary } from "./types.js";

export function ConversationsList() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/conversations/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      notify.info("Conversation deleted");
      return qc.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => api(`/api/conversations/${id}`, { method: "PATCH", body: { title } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["conversations"] }),
  });
  const list = useQuery({ queryKey: ["conversations", { drafts }], queryFn: () => api<{ conversations: ConversationSummary[] }>(`/api/conversations${drafts ? "?drafts=true" : ""}`) });
  const create = useMutation({
    mutationFn: () => api<{ conversation: { id: string } }>("/api/conversations", { method: "POST", body: { kind: "raise" } }),
    onSuccess: (res) => void navigate({ to: "/conversations/$id", params: { id: res.conversation.id } }),
  });
  const rows = list.data?.conversations ?? [];
  return (
    <Page>
      <PageHeader
        title="Conversations"
        description="Your Grilling chats: what was asked, the Briefs they made, and the Runs they raised."
        actions={
          <>
            <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted-foreground select-none">
              <input type="checkbox" className="size-3.5 accent-[var(--ui-primary)]" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} /> Drafts only
            </label>
            <Button onClick={() => create.mutate()}>
              <Plus aria-hidden="true" />
              New conversation
            </Button>
          </>
        }
      />
      {(remove.error ?? rename.error) && (
        <InlineError role="alert" className="mb-4 cursor-pointer" onClick={() => (remove.reset(), rename.reset())}>
          {(remove.error ?? rename.error)!.message}
        </InlineError>
      )}
      {list.isPending ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 rounded-xl" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={<MessagesSquare />} title="No Conversations yet.">
          Start one and Grilling turns your request into Briefs, Loops or a Map.
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-ui">
          <table className="w-full border-collapse text-[13px]">
            <tbody className="divide-y divide-border">
              {rows.map((c) => (
                <tr key={c.id} className="group transition-colors hover:bg-accent/60">
                  <td className="px-4 py-3">
                    {/* A Raise Conversation reopens in the wizard, at its stage. */}
                    {c.kind === "raise" ? (
                      <Link to="/raise/$id" params={{ id: c.id }} className="font-medium text-foreground hover:text-primary">
                        {c.title}
                      </Link>
                    ) : (
                      <Link to="/conversations/$id" params={{ id: c.id }} className="font-medium text-foreground hover:text-primary">
                        {c.title}
                      </Link>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground capitalize">{c.kind.replace(/_/g, " ")}</td>
                  <td className="px-4 py-3">{c.pendingBriefs ? <Badge variant="warning">{`${c.pendingBriefs} pending Brief${c.pendingBriefs > 1 ? "s" : ""}`}</Badge> : ""}</td>
                  <td className="px-4 py-3 text-muted-foreground tabular-nums" title={new Date(c.lastActivityAt).toLocaleString()}>
                    {ago(c.lastActivityAt)}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <Button variant="ghost" size="icon-sm" aria-label={`Rename ${c.title}`} title="Rename" disabled={rename.isPending} onClick={() => askTitle(c.title, (title) => rename.mutate({ id: c.id, title }))}>
                      <Pencil />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="hover:bg-destructive-soft hover:text-destructive"
                      aria-label={`Delete ${c.title}`}
                      title="Delete"
                      disabled={remove.isPending}
                      onClick={() => window.confirm(`Delete "${c.title}"? Its pending Briefs go too; raised Runs stay.`) && remove.mutate(c.id)}
                    >
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
