/** High-confidence token shapes masked wherever they turn up (layer 3 of redaction). */
const TOKEN_SHAPES = [/\bghs_[A-Za-z0-9]{20,}/g, /\bgh[oupr]_[A-Za-z0-9]{20,}/g, /\bglpat-[A-Za-z0-9_-]{20,}/g, /\bsk-ant-[A-Za-z0-9_-]{16,}/g, /\bsk-[A-Za-z0-9]{32,}/g, /\bgl(?:oas|r|o)-?[A-Za-z0-9_-]{24,}/g];

export const REDACTED = "[redacted]";
/** Shorter values would redact ordinary words; the secrets store refuses them. */
const MIN_REDACTABLE = 8;

const base64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/** Every form a secret is likely to be printed in, longest first. */
function forms(secrets: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const s of secrets) {
    if (!s || s.length < MIN_REDACTABLE) continue;
    out.add(s);
    out.add(base64(s));
    out.add(base64(s).replace(/=+$/, ""));
    out.add(encodeURIComponent(s));
  }
  return [...out].sort((a, b) => b.length - a.length);
}

function scrub(text: string, known: string[]): string {
  let out = text;
  for (const f of known) out = out.split(f).join(REDACTED);
  for (const shape of TOKEN_SHAPES) out = out.replace(shape, REDACTED);
  return out;
}

/** Replaces every known secret (raw, base64 and URL-encoded) and known token shapes in text. */
export function redact(text: string, secrets: Iterable<string>): string {
  return scrub(text, forms(secrets));
}

/** The same, for every string in a JSON value (keys included), returning a new value. */
export function redactDeep<T>(value: T, secrets: Iterable<string>): T {
  const known = forms(secrets);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return scrub(v, known);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k, known), walk(x)]));
    return v;
  };
  return walk(value) as T;
}
