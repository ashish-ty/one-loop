/** The longest title the API accepts. */
export const MAX_TITLE = 200;

/** Asks for a new Conversation title; calls back only with a changed, non-blank one. */
export function askTitle(current: string, onTitle: (title: string) => void): void {
  const next = window.prompt("Rename this conversation", current)?.trim();
  if (next && next !== current) onTitle(next.slice(0, MAX_TITLE));
}
