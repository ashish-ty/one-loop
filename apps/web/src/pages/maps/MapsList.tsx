import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../../api.js";
import { Modal } from "../loops/builder/Modal.js";

type MapRow = { id: string; title: string; destination: string; state: string; owner: string; mine: boolean; open: number; ready: number };

function NewMap({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [destination, setDestination] = useState("");
  const create = useMutation({
    mutationFn: () => api<{ id: string }>("/api/maps", { method: "POST", body: { title, destination } }),
    onSuccess: (res) => navigate({ to: "/maps/$id", params: { id: res.id } }),
  });
  return (
    <Modal title="New Map" onClose={onClose}>
      <input aria-label="Map title" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <textarea aria-label="Destination" placeholder="Where this ends up: what's true once it's done" value={destination} onChange={(e) => setDestination(e.target.value)} rows={4} />
      {create.error && <p className="c-warn small">{create.error.message}</p>}
      <button className="primary" disabled={!title.trim() || !destination.trim() || create.isPending} onClick={() => create.mutate()}>
        Create Map
      </button>
    </Modal>
  );
}

/** Every Member's Maps, filterable to yours. */
export function MapsList() {
  const [mine, setMine] = useState(false);
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: ["maps", mine], queryFn: () => api<{ maps: MapRow[] }>(`/api/maps${mine ? "?mine=1" : ""}`), refetchInterval: 10_000 });
  return (
    <div className="screen">
      <div className="row between">
        <h1>Maps</h1>
        <button className="primary" onClick={() => setCreating(true)}>
          New Map
        </button>
      </div>
      <label className="small">
        <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only mine
      </label>
      <table>
        <tbody>
          {(list.data?.maps ?? []).map((m) => (
            <tr key={m.id}>
              <td>
                <Link to="/maps/$id" params={{ id: m.id }}>
                  {m.title}
                </Link>
                <div className="small muted">{m.destination.slice(0, 120)}</div>
              </td>
              <td className="small muted">@{m.owner}</td>
              <td className="small">
                {m.open} open · {m.ready} ready
              </td>
              <td>
                <span className="pill">{m.state}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.data?.maps.length === 0 && <p className="empty muted">No Maps yet. Grilling proposes one when a request is too big for one Run, or start one here.</p>}
      {creating && <NewMap onClose={() => setCreating(false)} />}
    </div>
  );
}
