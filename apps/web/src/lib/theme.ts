export type Theme = "light" | "dark";

const KEY = "one-loop-theme";

/** The Member's saved choice, or null when they haven't chosen (or storage is blocked). */
export function savedTheme(): Theme | null {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

export function saveTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(KEY, theme);
  } catch {
    // Storage is blocked: the choice lasts for this page only.
  }
}

const darkQuery = () => (typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null);

/** The saved choice, or the system's preference until there is one. */
export function initialTheme(): Theme {
  return savedTheme() ?? (darkQuery()?.matches ? "dark" : "light");
}

/** Puts the theme on <html>: the .dark class drives every token. */
export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let current: Theme = typeof window === "undefined" ? "light" : initialTheme();

/** The Member picks a theme: saved, applied, and announced to every useTheme(). */
export function setTheme(theme: Theme): void {
  current = theme;
  saveTheme(theme);
  applyTheme(theme);
  listeners.forEach((l) => l());
}

export function subscribeTheme(listener: Listener): () => void {
  listeners.add(listener);
  const media = darkQuery();
  // Until the Member chooses, the theme follows the system's.
  const onMedia = () => {
    if (savedTheme()) return;
    current = initialTheme();
    applyTheme(current);
    listener();
  };
  media?.addEventListener("change", onMedia);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener("change", onMedia);
  };
}

export const currentTheme = (): Theme => current;
