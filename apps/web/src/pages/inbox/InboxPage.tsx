import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import { ItemCard, KIND_LABEL, type InboxItem } from "./ItemCard.js";

/** The Inbox: Needs you and FYI on the left, the selected item on the right. */
export function InboxPage() {
  const qc = useQueryClient();
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: () => api<{ items: InboxItem[]; needsYou: number }>("/api/inbox"), refetchInterval: 3000 });
  const [selected, setSelected] = useState<string | null>(null);
  const read = useMutation({ mutationFn: (id: string) => api(`/api/inbox/${id}/read`, { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["inbox"] }) });
  const items = inbox.data?.items ?? [];
  const needs = items.filter((i) => i.tier === "needs_you");
  const fyi = items.filter((i) => i.tier === "fyi");
  const current = items.find((i) => i.id === selected) ?? needs[0] ?? null;
  const pick = (i: InboxItem) => {
    setSelected(i.id);
    if (i.tier === "fyi" && i.state === "unread") read.mutate(i.id);
  };
  const row = (i: InboxItem) => (
    <div key={i.id} className={`li ${current?.id === i.id ? "sel" : ""}`} onClick={() => pick(i)} role="button">
      <b className={i.state === "unread" ? "" : "muted"}>{KIND_LABEL[i.kind] ?? i.kind}</b>
      <div className="small muted">
        {i.runShortId} {i.runTitle} · {ago(i.createdAt)}
      </div>
    </div>
  );
  return (
    <div className="screen">
      <h1>Inbox</h1>
      <div className="split">
        <div className="list">
          <div className="sect">Needs you</div>
          {needs.length ? needs.map(row) : <p className="small muted">Nothing needs you.</p>}
          <div className="sect">FYI</div>
          {fyi.length ? fyi.map(row) : <p className="small muted">Nothing new.</p>}
        </div>
        <div className="detail">{current ? <ItemCard item={current} /> : <p className="muted">Pick an item.</p>}</div>
      </div>
    </div>
  );
}
