import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../../api.js";
import { ago } from "../../format.js";
import { ItemCard, type InboxItem } from "../inbox/ItemCard.js";
import { pillClass, stateLabel, type RunSummary } from "../runs/types.js";

interface Home {
  needsYou: InboxItem[];
  running: Array<RunSummary & { pass: number | null }>;
  drafts: Array<{ id: string; kind: string; title: string; stage: string; pendingBriefs: number; lastActivityAt: string }>;
  maps: Array<{ id: string; title: string; ready: number; open: number }>;
  finished: RunSummary[];
  isNew: boolean;
  starters: Array<{ id: string; name: string; description: string }>;
}

function RunRow({ r, pass }: { r: RunSummary; pass?: number | null }) {
  return (
    <tr>
      <td>
        <Link to="/runs/$id" params={{ id: r.id }}>
          <span className="mono muted">{r.shortId}</span> {r.title}
        </Link>
      </td>
      <td className="small muted">
        {r.loopName} · step {r.stepIndex + 1}
        {pass ? `, Pass ${pass}` : ""}
      </td>
      <td>
        <span className={`pill ${pillClass(r.state)}`}>{stateLabel(r)}</span>
      </td>
      <td className="small muted">${r.costUsd.toFixed(2)}</td>
    </tr>
  );
}

const draftLink = (d: Home["drafts"][number]) => (d.kind === "raise" ? { to: "/raise/$id" as const, params: { id: d.id } } : { to: "/conversations/$id" as const, params: { id: d.id } });

/** My work: what you own, ordered by what it needs from you. */
export function HomePage() {
  const home = useQuery({ queryKey: ["home"], queryFn: () => api<Home>("/api/home"), refetchInterval: 5000 });
  if (!home.data) return <div className="screen muted">Loading…</div>;
  const h = home.data;
  if (h.isNew) {
    return (
      <div className="screen">
        <h1>My work</h1>
        <section className="card" aria-label="Raise your first Run">
          <h2>Raise your first Run</h2>
          <p>Pick a Loop and say what you want done; Grilling sharpens the request with you first.</p>
          <Link to="/raise">
            <button className="primary">＋ Raise</button>
          </Link>
          <div className="sect">Starter Loops</div>
          <ul>
            {h.starters.map((s) => (
              <li key={s.id}>
                <Link to="/raise" search={{ loop: s.id }}>
                  {s.name}
                </Link>{" "}
                <span className="small muted">{s.description}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  }
  return (
    <div className="screen">
      <h1>My work</h1>
      <section aria-label="Needs you">
        <div className="sect">
          Needs you <Link to="/inbox">Inbox</Link>
        </div>
        {h.needsYou.length ? h.needsYou.map((i) => <ItemCard key={i.id} item={i} />) : <p className="small muted">Nothing needs you.</p>}
      </section>
      <section aria-label="Running">
        <div className="sect">Running</div>
        {h.running.length ? (
          <table>
            <tbody>
              {h.running.map((r) => (
                <RunRow key={r.id} r={r} pass={r.pass} />
              ))}
            </tbody>
          </table>
        ) : (
          <p className="small muted">Nothing running.</p>
        )}
      </section>
      <section aria-label="Pick up where you left off">
        <div className="sect">Pick up where you left off</div>
        {h.drafts.length + h.maps.length ? (
          <ul className="small">
            {h.drafts.map((d) => (
              <li key={d.id}>
                <Link {...draftLink(d)}>{d.title}</Link> <span className="muted">Draft · {d.pendingBriefs ? `${d.pendingBriefs} pending Brief${d.pendingBriefs > 1 ? "s" : ""} · ` : ""}{ago(d.lastActivityAt)}</span>
              </li>
            ))}
            {h.maps.map((m) => (
              <li key={m.id}>
                <Link to="/maps/$id" params={{ id: m.id }}>
                  {m.title}
                </Link>{" "}
                <span className="muted">Map · {m.ready} ready</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">No drafts or Maps.</p>
        )}
      </section>
      <section aria-label="Finished lately">
        <div className="sect">Finished lately</div>
        <table>
          <tbody>
            {h.finished.map((r) => (
              <RunRow key={r.id} r={r} />
            ))}
          </tbody>
        </table>
      </section>
      <p className="small muted">
        Everyone else's work is under <Link to="/runs">Runs</Link>.
      </p>
    </div>
  );
}
