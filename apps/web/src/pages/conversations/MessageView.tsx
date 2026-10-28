import type { Message } from "./types.js";

const KIND_LABEL: Record<string, string> = {
  brief_update: "Brief",
  loop_draft: "Loop draft",
  workspace_draft: "Workspace draft",
  map_proposal: "Map proposal",
  map_change: "Map change",
};

function Data({ m }: { m: Message }) {
  const d = m.data ?? {};
  switch (m.kind) {
    case "brief_update":
      return (
        <div className="small">
          <div>{String(d.requestText ?? "")}</div>
          {Array.isArray(d.decisions) && d.decisions.length > 0 && (
            <ul>
              {(d.decisions as string[]).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
        </div>
      );
    case "map_proposal":
      return (
        <div className="small">
          <b>{String(d.title ?? "")}</b> — {String(d.destination ?? "")}
          <ul>
            {((d.tickets as Array<{ question: string; type: string }>) ?? []).map((t) => (
              <li key={t.question}>
                {t.question} <span className="muted">({t.type})</span>
              </li>
            ))}
          </ul>
        </div>
      );
    case "loop_draft":
      return <pre className="log">{String(d.yaml ?? "")}</pre>;
    default:
      return <pre className="log">{JSON.stringify(d, null, 2)}</pre>;
  }
}

/** One transcript entry: the Member's words, Grilling's structured reply, or a system note. */
export function MessageView({ m, onSuggest }: { m: Message; onSuggest: (text: string) => void }) {
  if (m.role === "system") return <div className={`chat-note small ${m.kind === "error" || m.kind === "cap" ? "c-warn" : "muted"}`}>{m.text}</div>;
  const suggestions = m.kind === "question" ? ((m.data?.suggestions as string[] | undefined) ?? []) : [];
  return (
    <div className={`chat-msg ${m.role}`}>
      {KIND_LABEL[m.kind] && <div className="sect">{KIND_LABEL[m.kind]}</div>}
      <div>{m.text}</div>
      {KIND_LABEL[m.kind] && m.data && <Data m={m} />}
      {suggestions.length > 0 && (
        <div className="chips">
          {suggestions.map((s) => (
            <button key={s} className="chip" onClick={() => onSuggest(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
