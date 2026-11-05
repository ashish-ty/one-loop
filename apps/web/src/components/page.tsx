import { Check } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A rebuilt page's root: marks the subtree as new UI and sets the page gutter. */
export function Page({ className, wide, ...props }: ComponentProps<"div"> & { wide?: boolean }) {
  return <div data-ui="" className={cn("mx-auto w-full px-6 pt-7 pb-16 md:px-9", wide ? "max-w-none" : "max-w-[1180px]", className)} {...props} />;
}

export function PageHeader({ title, description, actions, children, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <header className={cn("mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3", className)}>
      <div className="min-w-0">
        <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-foreground">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ children, className, as: As = "h2", aside }: { children: ReactNode; className?: string; as?: "h2" | "h3" | "div"; aside?: ReactNode }) {
  return (
    <div className={cn("mb-3 flex items-center gap-3", className)}>
      <As className="text-sm font-semibold tracking-tight text-foreground">{children}</As>
      {aside && <div className="ml-auto flex items-center gap-2">{aside}</div>}
    </div>
  );
}

/** Numbered steps joined by a line; done steps get a check. */
export function Stepper({ steps, at, className }: { steps: readonly string[]; at: number; className?: string }) {
  return (
    <ol className={cn("flex flex-wrap items-center gap-y-2", className)} aria-label="Steps">
      {steps.map((s, i) => {
        const state = i === at ? "on" : i < at ? "done" : "todo";
        return (
          <li key={s} aria-current={state === "on" ? "step" : undefined} className="flex items-center">
            {i > 0 && <span aria-hidden="true" className={cn("mx-2.5 h-px w-6 sm:w-10", i <= at ? "bg-primary/50" : "bg-border")} />}
            <span
              className={cn(
                "grid size-5 place-items-center rounded-full border text-[10.5px] font-semibold tabular-nums",
                state === "on" && "border-primary bg-primary text-primary-foreground shadow-glow",
                state === "done" && "border-primary/40 bg-primary-soft text-primary",
                state === "todo" && "border-border text-subtle",
              )}
            >
              {state === "done" ? <Check aria-hidden="true" className="size-3" strokeWidth={3} /> : i + 1}
            </span>
            <span className={cn("ml-2 text-[13px]", state === "on" ? "font-medium text-foreground" : "text-muted-foreground")}>{s}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A friendly empty state: an icon, a line of what's missing, and what to do. */
export function EmptyState({ icon, title, children, className }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong px-6 py-12 text-center", className)}>
      {icon && <div className="mb-1 grid size-10 place-items-center rounded-xl border border-border bg-card text-muted-foreground shadow-ui [&_svg]:size-5">{icon}</div>}
      <div className="text-sm font-medium text-foreground">{title}</div>
      {children && <div className="max-w-sm text-[13px] text-muted-foreground">{children}</div>}
    </div>
  );
}

export function InlineError({ children, className, ...props }: ComponentProps<"p">) {
  return (
    <p className={cn("rounded-lg border border-destructive/25 bg-destructive-soft px-3 py-2 text-[13px] text-destructive", className)} {...props}>
      {children}
    </p>
  );
}
