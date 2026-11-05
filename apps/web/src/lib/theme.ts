export type Theme = "system" | "light" | "dark";

export const THEMES: Theme[] = ["system", "light", "dark"];
const KEY = "one-loop-theme";

/** The Member's saved choice; System when nothing is saved or storage is blocked. */
export function savedTheme(): Theme {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function saveTheme(theme: Theme): void {
  try {
    if (theme === "system") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, theme);
  } catch {
    // Storage is blocked: the choice lasts for this page only.
  }
}

const prefersDark = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches;

export function isDark(theme: Theme): boolean {
  return theme === "dark" || (theme === "system" && prefersDark());
}

/** Puts the theme on <html>: the .dark class drives every token. */
export function applyTheme(theme: Theme): void {
  const dark = isDark(theme);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

type Listener = () => void;
const listeners = new Set<Listener>();
let current: Theme = typeof window === "undefined" ? "system" : savedTheme();

/** The Member picks a theme: saved, applied, and announced to every useTheme(). */
export function setTheme(theme: Theme): void {
  current = theme;
  saveTheme(theme);
  applyTheme(theme);
  listeners.forEach((l) => l());
}

export function subscribeTheme(listener: Listener): () => void {
  listeners.add(listener);
  const media = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  // Following the system means following its changes too.
  const onMedia = () => {
    if (current === "system") {
      applyTheme("system");
      listener();
    }
  };
  media?.addEventListener("change", onMedia);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener("change", onMedia);
  };
}

export const currentTheme = (): Theme => current;
