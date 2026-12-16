import { CircleAlert, FileCode2, ListChecks, Map as MapIcon, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { LogoMark } from "@/components/Logo";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { AskedQuestion } from "./questions.js";
import type { Message } from "./types.js";

const KIND: Record<string, { label: string; icon: ReactNode }> = {
  brief_update: { label: "Brief", icon: <ListChecks /> },
  loop_draft: { label: "Loop draft", icon: <Workflow /> },
  workspace_draft: { label: "Workspace draft", icon: <FileCode2 /> },
  map_proposal: { label: "Map proposal", icon: <MapIcon /> },
  map_change: { label: "Map change", icon: <MapIcon /> },
};

function Code({ children }: { children: string }) {
  return <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-log p-3 font-mono text-xs leading-relaxed text-log-foreground scrollbar-thin">{children}</pre>;
}

function Data({ m }: { m: Message }) {
  const d = m.data ?? {};
  switch (m.kind) {
    case "brief_update":
      return (
        <div className="flex flex-col gap-2 text-[13px]">
          <div className="font-medium text-foreground">{String(d.requestText ?? "")}</div>
          {Array.isArray(d.decisions) && d.decisions.length > 0 && (
            <ul className="flex flex-col gap-1">
              {(d.decisions as string[]).map((x) => (
                <li key={x} className="flex gap-2 text-muted-foreground">
                  <span aria-hidden="true" className="text-success">
                    ✓
                  </span>
                  {x}
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    case "map_proposal":
      return (
        <div className="flex flex-col gap-2 text-[13px]">
          <div>
            <b className="font-semibold">{String(d.title ?? "")}</b> <span className="text-muted-foreground">— {String(d.destination ?? "")}</span>
          </div>
          <ul className="flex flex-col gap-1">
            {((d.tickets as Array<{ question: string; type: string }>) ?? []).map((t) => (
              <li key={t.question} className="flex items-center gap-2">
                <span className="text-subtle">#</span>
                {t.question} <Badge>{t.type}</Badge>
              </li>
            ))}
          </ul>
        </div>
      );
    case "loop_draft":
      return <Code>{String(d.yaml ?? "")}</Code>;
    default:
      return <Code>{JSON.stringify(d, null, 2)}</Code>;
  }
}

function GrillingAvatar() {
  return (
    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-card ring-1 ring-border">
      <LogoMark className="size-[18px]" />
    </span>
  );
}

/** One transcript entry: the Member's words, Grilling's structured reply, or a system note. */
export function MessageView({ m, onSuggest, footer }: { m: Message; onSuggest: (text: string) => void; footer?: ReactNode }) {
  if (m.role === "system") {
    const bad = m.kind === "error" || m.kind === "cap";
    return (
      <div data-ui="" className={cn("mx-auto flex max-w-[80ch] items-center gap-1.5 rounded-full border px-3 py-1 text-xs", bad ? "border-destructive/25 bg-destructive-soft text-destructive" : "border-border bg-muted text-muted-foreground")}>
        {bad && <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />}
        <span>{m.text}</span>
      </div>
    );
  }
  if (m.role === "member") {
    return (
      <div data-ui="" className="flex justify-end animate-fade-up">
        <div className="max-w-[min(680px,80%)] rounded-2xl rounded-br-md border border-border bg-muted px-4 py-2.5 text-[14px] leading-relaxed whitespace-pre-wrap text-foreground">{m.text}</div>
      </div>
    );
  }
  const kind = KIND[m.kind];
  const suggestions = m.kind === "question" ? ((m.data?.suggestions as string[] | undefined) ?? []) : [];
  const batch = m.kind === "question" && Array.isArray(m.data?.questions) ? (m.data.questions as AskedQuestion[]) : [];
  return (
    <div data-ui="" className="flex max-w-[min(920px,92%)] gap-3 animate-fade-up">
      <GrillingAvatar />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="text-xs font-medium text-muted-foreground">Grilling</div>
        {m.text && <div className="text-[14px] leading-relaxed whitespace-pre-wrap text-foreground">{m.text}</div>}
        {kind && m.data && (
          <div className="rounded-xl border border-border bg-card p-3.5 shadow-ui">
            <div className="mb-2.5 flex items-center gap-1.5 text-[11.5px] font-medium tracking-wide text-muted-foreground uppercase [&_svg]:size-3.5 [&_svg]:text-primary">
              {kind.icon}
              {kind.label}
            </div>
            <Data m={m} />
            {footer}
          </div>
        )}
        {batch.length > 0 && (
          <ol className="flex flex-col gap-1 border-l-2 border-primary/30 pl-3 text-[13px] text-muted-foreground">
            {batch.map((q, i) => (
              <li key={i}>
                <span className="mr-1.5 text-subtle tabular-nums">{i + 1}.</span>
                {q.header && <b className="font-medium text-foreground">{q.header}: </b>}
                {q.question}
              </li>
            ))}
          </ol>
        )}
        {suggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                className="cursor-pointer rounded-full border border-border bg-card px-3 py-1 text-[13px] text-foreground transition-colors hover:border-primary/40 hover:bg-primary-soft hover:text-primary"
                onClick={() => onSuggest(s)}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** The "thinking" line under the transcript: three dots that breathe. */
export function Thinking({ label = "Grilling is thinking…" }: { label?: string }) {
  return (
    <div data-ui="" className="flex items-center gap-3 text-[13px] text-muted-foreground">
      <GrillingAvatar />
      <span className="inline-flex gap-1" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 rounded-full bg-primary/70 animate-pulse-dot" style={{ animationDelay: `${i * 0.18}s` }} />
        ))}
      </span>
      <span>{label}</span>
    </div>
  );
}
