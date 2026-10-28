import { useEffect, useState } from "react";
import type { RunEvent } from "./activity.js";

/** Live Run events over SSE. The browser resends Last-Event-ID on reconnect, so nothing is missed or doubled. */
export function useRunEvents(runId: string): { events: RunEvent[]; connected: boolean } {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const seen = new Set<number>();
    const source = new EventSource(`/api/runs/${runId}/stream`);
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    source.addEventListener("run", (m) => {
      const e = JSON.parse((m as MessageEvent<string>).data) as RunEvent;
      if (seen.has(e.seq)) return;
      seen.add(e.seq);
      setEvents((prev) => [...prev, e]);
    });
    return () => source.close();
  }, [runId]);
  return { events, connected };
}
