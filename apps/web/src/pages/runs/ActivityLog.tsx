import { useEffect, useRef } from "react";
import type { ActivityGroup, ActivityItem } from "./activity.js";

function Payload({ value, runId }: { value: unknown; runId: string }) {
  if (value === undefined || value === null || value === "") return null;
  const v = value as { truncated?: boolean; key?: string; size?: number; preview?: string };
  if (v.truncated) {
    return (
      <details>
        <summary className="small muted">{Math.round((v.size ?? 0) / 1024)} KB, truncated</summary>
        <pre className="log">{v.preview}</pre>
        <a href={`/api/runs/${runId}/events/${v.key}/full`} target="_blank" rel="noreferrer">
          Open in full
        </a>
      </details>
    );
  }
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  if (text.length < 160 && !text.includes("\n")) return <span className="mono small muted"> {text}</span>;
  return (
    <details>
      <summary className="small muted">{text.split("\n").length} lines</summary>
      <pre className="log">{text}</pre>
    </details>
  );
}

function Item({ item, runId }: { item: ActivityItem; runId: string }) {
  if (item.type === "message") return <div className={item.role === "thought" ? "act-thought" : "act-message"}>{item.text}</div>;
  if (item.type === "tool")
    return (
      <div className="act-tool">
        <span className={`pill tool-${item.status}`}>{item.status}</span> <b>{item.title}</b> <span className="muted small">{item.kind}</span>
        <Payload value={item.input} runId={runId} />
        <Payload value={item.output} runId={runId} />
      </div>
    );
  return <div className={`act-event tone-${item.tone}`}>{item.text}</div>;
}

/** The raw activity log, grouped by step and Pass. It follows live unless pinned to a Pass. */
export function ActivityLog({ groups, pinned, runId, onFollow }: { groups: ActivityGroup[]; pinned: string | null; runId: string; onFollow: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const shown = pinned ? groups.filter((g) => g.passId === pinned) : groups;
  useEffect(() => {
    if (!pinned) end.current?.scrollIntoView({ block: "end" });
  }, [groups, pinned]);
  return (
    <div className="activity" aria-label="Activity">
      <div className="row between" style={{ margin: "0 0 6px" }}>
        <span className="sect" style={{ margin: 0 }}>
          Activity
        </span>
        {pinned ? (
          <button className="small" onClick={onFollow}>
            Follow live
          </button>
        ) : (
          <span className="small muted">Following live</span>
        )}
      </div>
      {shown.map((g) => (
        <section key={g.passId ?? "run"} className="act-group">
          <div className="act-head">{g.label}</div>
          {g.items.map((i) => (
            <Item key={`${i.type}-${i.seq}`} item={i} runId={runId} />
          ))}
        </section>
      ))}
      <div ref={end} />
    </div>
  );
}
