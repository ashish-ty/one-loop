import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Library, Sparkles, Star, User } from "lucide-react";
import type { ReactNode } from "react";
import { SectionTitle } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import { api } from "../../api.js";
import type { LoopCard } from "./types.js";

export const LET_GRILLING_CHOOSE = "grilling";

const HOME: Record<LoopCard["home"], { label: string; icon: ReactNode }> = {
  starter: { label: "Starter", icon: <Star /> },
  catalog: { label: "Catalog", icon: <Library /> },
  personal: { label: "Personal", icon: <User /> },
};

interface Card {
  id: string;
  title: string;
  sub: string;
  icon: ReactNode;
  tags: string[];
}

/** Stage 1: Let Grilling choose (preselected), or pin a Catalog, Starter or Personal Loop. */
export function PickStage({ picked, onPick, onContinue, busy }: { picked: string; onPick: (id: string) => void; onContinue: () => void; busy: boolean }) {
  const loops = useQuery({ queryKey: ["loops"], queryFn: () => api<{ loops: LoopCard[] }>("/api/loops") });
  const cards: Card[] = [
    { id: LET_GRILLING_CHOOSE, title: "Let Grilling choose", sub: "Describe the work; Grilling picks the Loop and asks what it needs.", icon: <Sparkles />, tags: [] },
    ...(loops.data?.loops ?? []).map((l) => ({
      id: l.id,
      title: l.name,
      sub: l.description,
      icon: HOME[l.home].icon,
      tags: [HOME[l.home].label, `Grilling ${l.grilling}`],
    })),
  ];
  return (
    <section>
      <SectionTitle>Pick a Loop</SectionTitle>
      <div role="radiogroup" aria-label="Loop" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => {
          const on = picked === c.id;
          const grilling = c.id === LET_GRILLING_CHOOSE;
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onPick(c.id)}
              className={cn(
                "group relative flex cursor-pointer flex-col gap-2 rounded-xl border bg-card p-4 text-left shadow-ui transition-[border-color,box-shadow,background-color]",
                on ? "border-primary shadow-glow" : "border-border hover:border-border-strong",
                grilling && !on && "bg-gradient-to-br from-primary-soft to-transparent",
              )}
            >
              <span className="flex items-center gap-2.5">
                <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg border [&_svg]:size-4", on || grilling ? "border-primary/30 bg-primary-soft text-primary" : "border-border bg-muted text-muted-foreground")}>{c.icon}</span>
                <span className="min-w-0 truncate text-[14px] font-semibold text-foreground">{c.title}</span>
                <span aria-hidden="true" className={cn("ml-auto size-4 shrink-0 rounded-full border-2 transition-colors", on ? "border-primary bg-primary shadow-[inset_0_0_0_2px_var(--ui-card)]" : "border-border-strong")} />
              </span>
              {c.sub && <span className="line-clamp-2 text-[13px] leading-snug text-muted-foreground">{c.sub}</span>}
              {c.tags.length > 0 && (
                <span className="mt-auto flex flex-wrap gap-1.5 pt-1">
                  {c.tags.map((t) => (
                    <Badge key={t}>{t}</Badge>
                  ))}
                </span>
              )}
            </button>
          );
        })}
        {loops.isPending && [0, 1].map((i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
      </div>
      <div className="mt-6 flex justify-end">
        <Button size="lg" onClick={onContinue} disabled={busy}>
          Continue
          <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </section>
  );
}
