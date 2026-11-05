import { useSyncExternalStore } from "react";
import { currentTheme, isDark, setTheme, subscribeTheme, type Theme } from "@/lib/theme";

/** The chosen theme, whether it's dark right now, and a way to change it. */
export function useTheme(): { theme: Theme; dark: boolean; setTheme: (t: Theme) => void } {
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => "system" as Theme);
  return { theme, dark: isDark(theme), setTheme };
}
