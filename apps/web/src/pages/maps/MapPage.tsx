import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../api.js";
import { useMe } from "../../router.js";
import { DestinationPanel } from "./DestinationPanel.js";
import { MapEnd } from "./MapEnd.js";
import { MapGraph, type Selection } from "./MapGraph.js";
import { TicketPanel } from "./TicketPanel.js";
import type { MapView } from "./types.js";

/** A Map: its blocking graph into the Destination, and a collapsible details panel. */
export function MapPage({ id }: { id: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const key = ["maps", id];
  const page = useQuery({ queryKey: key, queryFn: () => api<MapView>(`/api/maps/${id}`), refetchInterval: 3000 });
  const [selected, setSelected] = useState<Selection>({ kind: "destination" });
  const [open, setOpen] = useState(true);
  const refresh = () => void qc.invalidateQueries({ queryKey: key });
  if (!page.data || !me.data) return <div className="screen muted">Loading…</div>;
  const view = page.data;
  const ticket = selected.kind === "ticket" ? view.tickets.find((t) => t.id === selected.id) : undefined;
  const select = (s: Selection) => {
    setSelected(s);
    setOpen(true);
  };
  return (
    <div className="screen map-screen">
      <header className="row between">
        <h1>
          {view.map.title} <span className="pill">{view.map.state}</span>
        </h1>
        <div className="small muted">
          Owned by @{view.map.owner.username}
          {view.map.conversationId && (
            <>
              {" · "}
              <Link to="/conversations/$id" params={{ id: view.map.conversationId }}>
                proposed in this Conversation
              </Link>
            </>
          )}
        </div>
        <button onClick={() => setOpen(!open)}>{open ? "Hide" : `Details${ticket ? `: #${ticket.number}` : ""}`}</button>
      </header>
      <div className={`map-layout ${open ? "with-panel" : ""}`}>
        <div className="map-canvas">
          <MapGraph view={view} selected={selected} onSelect={select} />
        </div>
        {open && (
          <aside className="map-panel" aria-label="Details">
            {ticket ? (
              <TicketPanel key={ticket.id} ticket={ticket} view={view} meId={me.data.member.id} onChange={refresh} />
            ) : (
              <DestinationPanel view={view} meId={me.data.member.id} onChange={refresh}>
                <MapEnd view={view} meId={me.data.member.id} onChange={refresh} />
              </DestinationPanel>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
