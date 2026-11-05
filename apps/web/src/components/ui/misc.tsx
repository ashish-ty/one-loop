import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return <kbd data-slot="kbd" className={cn("inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 font-mono text-[11px] text-muted-foreground", className)} {...props} />;
}

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="skeleton" className={cn("animate-pulse rounded-md bg-muted", className)} {...props} />;
}

export function Separator({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="separator" role="none" className={cn("h-px w-full shrink-0 bg-border", className)} {...props} />;
}

type Tone = "running" | "success" | "warning" | "danger" | "neutral";
const DOT: Record<Tone, string> = {
  running: "bg-primary shadow-[0_0_0_3px_var(--ui-primary-soft)] animate-pulse-dot",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  neutral: "bg-subtle",
};

/** A small status light; "running" pulses. */
export function StatusDot({ tone, className }: { tone: Tone; className?: string }) {
  return <span aria-hidden="true" className={cn("inline-block size-1.5 shrink-0 rounded-full", DOT[tone], className)} />;
}
