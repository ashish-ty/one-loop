import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "@/hooks/use-theme";
import type { Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const OPTIONS: Array<{ theme: Theme; label: string; Icon: typeof Sun }> = [
  { theme: "system", label: "System theme", Icon: Monitor },
  { theme: "light", label: "Light theme", Icon: Sun },
  { theme: "dark", label: "Dark theme", Icon: Moon },
];

/** System / Light / Dark, remembered per browser. */
export function ThemeSwitch({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  return (
    <div role="radiogroup" aria-label="Theme" data-ui="" className={cn("inline-flex items-center gap-0.5 rounded-lg border border-border bg-muted/60 p-0.5", className)}>
      {OPTIONS.map(({ theme: t, label, Icon }) => (
        <button
          key={t}
          type="button"
          role="radio"
          aria-checked={theme === t}
          aria-label={label}
          title={label}
          onClick={() => setTheme(t)}
          className={cn(
            "grid size-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground",
            theme === t && "bg-card text-foreground shadow-ui",
          )}
        >
          <Icon className="size-3.5" />
        </button>
      ))}
    </div>
  );
}
