import { CircleCheck, ListChecks, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface PanelBrief {
  id: string;
  state: string;
  requestText: string;
  decisions: string[];
  sharpness?: string;
  loop?: { name: string };
}

const decisionCount = (briefs: PanelBrief[]) => briefs.reduce((n, b) => n + b.decisions.length, 0);

/** The pending Briefs as Grilling sharpens them, read-only, in a drawer opened from a button in the chat's header. */
export function BriefPanel({ briefs }: { briefs: PanelBrief[] }) {
  const [open, setOpen] = useState(false);
  const pending = briefs.filter((b) => b.state === "pending");
  const count = decisionCount(pending);
  const sharp = pending.length > 0 && pending.every((b) => b.sharpness === "sharp");
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <>
      <Button variant="secondary" size="sm" className="rounded-full" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true" className={cn("size-1.5 rounded-full", sharp ? "bg-success" : pending.length ? "bg-warning" : "bg-subtle")} />
        Brief · {count} decision{count === 1 ? "" : "s"}
      </Button>
      {open && <div data-ui="" className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]" onClick={() => setOpen(false)} />}
      <aside
        data-ui=""
        aria-label="Brief"
        aria-hidden={!open}
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex w-[min(420px,92vw)] flex-col border-l border-border bg-popover shadow-ui-lg transition-[transform,visibility] duration-200",
          open ? "visible translate-x-0" : "invisible translate-x-full",
        )}
      >
        <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
          <ListChecks aria-hidden="true" className="size-4 text-primary" />
          <span className="text-sm font-semibold">Brief</span>
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            <X aria-hidden="true" />
            Close
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-thin">
          {pending.length === 0 ? (
            <p className="text-[13px] text-muted-foreground">Grilling is sharpening your request. The Brief fills in here as you answer.</p>
          ) : (
            <div className="flex flex-col gap-4">
              {pending.map((b) => (
                <div key={b.id} className="rounded-xl border border-border bg-card p-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">{b.loop?.name ?? "Brief"}</span>
                    {b.sharpness && <Badge variant={b.sharpness === "sharp" ? "success" : "warning"}>{b.sharpness}</Badge>}
                  </div>
                  <p className="text-[14px] leading-relaxed font-medium whitespace-pre-wrap text-foreground">{b.requestText}</p>
                  {b.decisions.length > 0 && (
                    <ul className="mt-3 flex flex-col gap-1">
                      {b.decisions.map((d, i) => (
                        <li key={`${i}-${d}`} className={cn("flex gap-2 rounded-md px-2 py-1 text-[13px] text-muted-foreground", i === b.decisions.length - 1 && "bg-success-soft text-foreground")}>
                          <CircleCheck aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-success" />
                          {d}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
