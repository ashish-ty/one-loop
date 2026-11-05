import { useId } from "react";
import { cn } from "@/lib/utils";

/** one-loop's mark: a loop with one dot travelling on it, on an indigo→violet tile. */
export function LogoMark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-7 shrink-0", className)}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6366f1" />
          <stop offset="1" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id})`} />
      <path d="M 23.06 12.24 A 8 8 0 1 1 16.28 8.00" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeOpacity="0.95" />
      <circle cx="20.24" cy="9.22" r="2.7" fill="#fff" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-semibold tracking-tight text-foreground", className)}>
      <LogoMark />
      <span className="text-[15px]">
        one<span className="text-primary">-</span>loop
      </span>
    </span>
  );
}
