import { useSyncExternalStore } from "react";
import { currentTheme, setTheme, subscribeTheme, type Theme } from "@/lib/theme";

/** The theme in force, whether it's dark, and a way to change it. */
export function useTheme(): { theme: Theme; dark: boolean; setTheme: (t: Theme) => void } {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "light" as Theme);
  return { theme, dark: theme === "dark", setTheme };
}
