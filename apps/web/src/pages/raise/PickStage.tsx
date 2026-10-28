import { useQuery } from "@tanstack/react-query";
import { api } from "../../api.js";
import type { LoopCard } from "./types.js";

export const LET_GRILLING_CHOOSE = "grilling";

/** Stage 1: Let Grilling choose (preselected), or pin a Catalog, Starter or Personal Loop. */
export function PickStage({ picked, onPick, onContinue, busy }: { picked: string; onPick: (id: string) => void; onContinue: () => void; busy: boolean }) {
  const loops = useQuery({ queryKey: ["loops"], queryFn: () => api<{ loops: LoopCard[] }>("/api/loops") });
  const cards: Array<{ id: string; title: string; sub: string }> = [
    { id: LET_GRILLING_CHOOSE, title: "Let Grilling choose", sub: "Describe the work; Grilling picks the Loop and asks what it needs." },
    ...(loops.data?.loops ?? []).map((l) => ({ id: l.id, title: l.name, sub: `${l.home === "starter" ? "Starter" : l.home === "catalog" ? "Catalog" : "Personal"} · Grilling ${l.grilling}${l.description ? ` · ${l.description}` : ""}` })),
  ];
  return (
    <section>
      <h2>Pick a Loop</h2>
      <div className="loop-cards" role="radiogroup" aria-label="Loop">
        {cards.map((c) => (
          <button key={c.id} role="radio" aria-checked={picked === c.id} className={`loop-card ${picked === c.id ? "on" : ""}`} onClick={() => onPick(c.id)}>
            <b>{c.title}</b>
            <span className="small muted">{c.sub}</span>
          </button>
        ))}
      </div>
      <button className="primary" onClick={onContinue} disabled={busy}>
        Continue
      </button>
    </section>
  );
}
