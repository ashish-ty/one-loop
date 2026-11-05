import { useState } from "react";
import { cn } from "@/lib/utils";

const initials = (name: string) =>
  name
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("") || "?";

/** The git host's avatar, or initials on a gradient when there's none (or it fails to load). */
export function Avatar({ name, url, className }: { name: string; url: string | null; className?: string }) {
  const [broken, setBroken] = useState(false);
  const base = cn("size-7 shrink-0 rounded-full", className);
  if (url && !broken) return <img src={url} alt="" className={cn(base, "object-cover ring-1 ring-border")} onError={() => setBroken(true)} />;
  return (
    <span aria-hidden="true" className={cn(base, "grid place-items-center bg-gradient-to-br from-indigo-500 to-violet-500 text-[11px] font-semibold text-white")}>
      {initials(name)}
    </span>
  );
}
