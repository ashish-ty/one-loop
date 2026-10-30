import type { MapView, TicketView } from "./types.js";
import { TYPE_LABEL } from "./types.js";

const W = 190;
const H = 58;
const COL = 250;
const ROW = 84;
const PAD = 24;

export type Selection = { kind: "ticket"; id: string } | { kind: "destination" };

/** The blocking graph, left to right into the Destination; fog beside it, raised Runs past it. */
export function MapGraph({ view, selected, onSelect }: { view: MapView; selected: Selection; onSelect: (s: Selection) => void }) {
  const { tickets, map, runs } = view;
  const maxDepth = Math.max(-1, ...tickets.map((t) => t.depth));
  const columns = new Map<number, TicketView[]>();
  for (const t of tickets) columns.set(t.depth, [...(columns.get(t.depth) ?? []), t]);
  const pos = new Map<string, { x: number; y: number }>();
  for (const [d, col] of columns) col.forEach((t, i) => pos.set(t.id, { x: PAD + d * COL, y: PAD + i * ROW }));
  const tallest = Math.max(1, ...[...columns.values()].map((c) => c.length));
  const dest = { x: PAD + (maxDepth + 1) * COL, y: PAD + ((tallest - 1) * ROW) / 2 };
  const leaves = tickets.filter((t) => !tickets.some((x) => x.blockedBy.includes(t.id)));
  const width = dest.x + W + PAD + (runs.length ? COL : 0);
  const height = Math.max(PAD * 2 + tallest * ROW, dest.y + H + PAD + map.fog.length * 50, PAD * 2 + runs.length * ROW);
  const edge = (a: { x: number; y: number }, b: { x: number; y: number }) => `M${a.x + W},${a.y + H / 2} C${a.x + W + 40},${a.y + H / 2} ${b.x - 40},${b.y + H / 2} ${b.x},${b.y + H / 2}`;
  const isSel = (id: string) => selected.kind === "ticket" && selected.id === id;
  return (
    <svg className="map-graph" role="img" aria-label="Map graph" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      {tickets.flatMap((t) =>
        t.blockedBy.map((b) => {
          const from = pos.get(b);
          const to = pos.get(t.id);
          if (!from || !to) return null;
          const open = tickets.find((x) => x.id === b)?.state === "open";
          return <path key={`${b}-${t.id}`} d={edge(from, to)} className={`map-edge ${open ? "edge-open" : "edge-closed"}`} />;
        }),
      )}
      {leaves.map((t) => (
        <path key={`dest-${t.id}`} d={edge(pos.get(t.id)!, dest)} className="map-edge edge-dest" />
      ))}
      {tickets.map((t) => {
        const p = pos.get(t.id)!;
        return (
          <g key={t.id} role="button" aria-label={`Ticket ${t.number}: ${t.question}`} className={`map-node node-${t.style} ${isSel(t.id) ? "sel" : ""}`} transform={`translate(${p.x},${p.y})`} onClick={() => onSelect({ kind: "ticket", id: t.id })}>
            <rect width={W} height={H} rx={8} />
            <text x={10} y={18} className="node-tag">
              #{t.number} {TYPE_LABEL[t.type]}
              {t.claimedBy ? ` · @${t.claimedBy.username}` : ""}
              {t.run ? ` · ${t.run.state}` : ""}
            </text>
            <text x={10} y={40} className="node-q">
              {t.question.length > 28 ? `${t.question.slice(0, 27)}…` : t.question}
            </text>
          </g>
        );
      })}
      <g role="button" aria-label="Destination" className={`map-node node-destination ${selected.kind === "destination" ? "sel" : ""}`} transform={`translate(${dest.x},${dest.y})`} onClick={() => onSelect({ kind: "destination" })}>
        <rect width={W} height={H} rx={8} />
        <text x={10} y={18} className="node-tag">
          Destination
        </text>
        <text x={10} y={40} className="node-q">
          {map.destination.length > 28 ? `${map.destination.slice(0, 27)}…` : map.destination}
        </text>
      </g>
      {map.fog.map((f, i) => (
        <g key={f.id} className="map-fog" transform={`translate(${dest.x},${dest.y + H + 16 + i * 50})`}>
          <rect width={W} height={38} rx={19} />
          <text x={14} y={24}>
            {f.text.length > 26 ? `${f.text.slice(0, 25)}…` : f.text}
          </text>
        </g>
      ))}
      {runs.map((r, i) => (
        <g key={r.id} className="map-node node-run" transform={`translate(${dest.x + COL},${PAD + i * ROW})`}>
          <path d={`M${-COL + W},${dest.y - PAD - i * ROW + H / 2} L0,${H / 2}`} className="map-edge edge-closed" />
          <rect width={W} height={H} rx={8} />
          <text x={10} y={18} className="node-tag">
            {r.shortId} · {r.state}
          </text>
          <text x={10} y={40} className="node-q">
            {r.title.length > 28 ? `${r.title.slice(0, 27)}…` : r.title}
          </text>
        </g>
      ))}
    </svg>
  );
}
