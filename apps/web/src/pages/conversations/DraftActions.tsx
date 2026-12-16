import { CircleAlert, CircleCheck, Library, PencilRuler, Sparkles, User, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { DraftActionOffer, DraftCard } from "./types.js";

const ICONS: Record<string, ReactNode> = {
  save_personal: <User aria-hidden="true" />,
  publish_catalog: <Library aria-hidden="true" />,
  update_saved: <Sparkles aria-hidden="true" />,
  open_in_builder: <PencilRuler aria-hidden="true" />,
  ask_to_fix: <Wrench aria-hidden="true" />,
};

interface Props {
  card: DraftCard;
  busy: boolean;
  /** Runs a server-side Draft action. */
  onRun: (actionId: string) => void;
  /** Opens a page in the app. */
  onOpen: (href: string) => void;
  /** Sends Grilling a message. */
  onSend: (text: string) => void;
}

/**
 * The Draft actions under one of Grilling's drafts (ADR 0036). Which buttons show is the
 * server's call; this only lays them out and routes each click.
 */
export function DraftActions({ card, busy, onRun, onOpen, onSend }: Props) {
  const click = (a: DraftActionOffer) => (a.href ? onOpen(a.href) : a.send ? onSend(a.send) : onRun(a.id));
  return (
    <div data-ui="" className="mt-3 flex flex-col gap-2.5 border-t border-border pt-3">
      {card.state === "invalid" && card.errors.length > 0 && (
        <div className="flex gap-2 text-[13px] text-destructive">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div>
            To fix before saving:
            <ul className="mt-1 list-disc pl-4">
              {card.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {card.state === "superseded" && <p className="text-xs text-muted-foreground">A newer draft replaced this one.</p>}
      {card.state === "done" && card.outcome && (
        <div className="flex items-center gap-2 text-[13px] text-success">
          <CircleCheck aria-hidden="true" className="size-4" />
          <span>
            {card.outcome.home === "catalog" ? "Published as" : "Saved as"} {card.outcome.loopName} v{card.outcome.version}
          </span>
          <Button variant="ghost" size="sm" onClick={() => onOpen(`/loops/${card.outcome!.loopId}`)}>
            Open
          </Button>
        </div>
      )}
      {card.actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {card.actions.map((a) => (
            <Button key={a.id} variant={a.primary ? "default" : "secondary"} size="sm" disabled={busy} onClick={() => click(a)}>
              {ICONS[a.id]}
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
