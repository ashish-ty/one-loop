import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api, ApiError } from "../../api.js";

export interface RunLink {
  id: string;
  shortId: string;
  title: string;
  state: string;
}

export interface RunLinksData {
  retryOf: RunLink | null;
  handedOffFrom: RunLink | null;
  retries: RunLink[];
  handOffs: RunLink[];
  map?: { id: string; title: string; ticketNumber: number | null } | null;
}

const runLink = (r: RunLink) => (
  <Link key={r.id} to="/runs/$id" params={{ id: r.id }}>
    <span className="mono">{r.shortId}</span> {r.title}
  </Link>
);

/** The Runs this one came from and led to, both ways. */
export function RunLinks({ links }: { links: RunLinksData }) {
  const parts: Array<[string, RunLink[]]> = [
    ["Retried from", links.retryOf ? [links.retryOf] : []],
    ["Handed off from", links.handedOffFrom ? [links.handedOffFrom] : []],
    ["Retried as", links.retries],
    ["Handed off to", links.handOffs],
  ];
  const shown = parts.filter(([, rs]) => rs.length);
  if (!shown.length && !links.map) return null;
  return (
    <div className="small run-links">
      {links.map && (
        <span>
          From Map{" "}
          <Link to="/maps/$id" params={{ id: links.map.id }}>
            {links.map.title}
          </Link>
          {links.map.ticketNumber !== null && ` (Ticket #${links.map.ticketNumber})`}
        </span>
      )}
      {shown.map(([label, rs]) => (
        <span key={label}>
          {label}: {rs.map((r, i) => [i > 0 && ", ", runLink(r)])}
        </span>
      ))}
    </div>
  );
}

/** Retry an ended Run on its pinned Loop version or the latest; the new Run is the retrier's. */
export function RetryButton({ runId }: { runId: string }) {
  const navigate = useNavigate();
  const [version, setVersion] = useState<"pinned" | "latest">("pinned");
  const retry = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/runs/${runId}/retry`, { method: "POST", body: { version } }),
    onSuccess: (res) => void navigate({ to: "/runs/$id", params: { id: res.id } }),
  });
  return (
    <div className="row small">
      <select aria-label="Retry on" value={version} onChange={(e) => setVersion(e.target.value as "pinned" | "latest")} style={{ width: 170 }}>
        <option value="pinned">Pinned Loop version</option>
        <option value="latest">Latest Loop version</option>
      </select>
      <button onClick={() => retry.mutate()} disabled={retry.isPending}>
        Retry
      </button>
      {retry.error && <span className="c-warn">{retry.error instanceof ApiError ? retry.error.message : "Retrying failed."}</span>}
    </div>
  );
}
