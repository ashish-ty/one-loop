/** High-confidence token shapes masked wherever they turn up (layer 3 of redaction). */
const TOKEN_SHAPES = [/\bghs_[A-Za-z0-9]{20,}/g, /\bgh[oupr]_[A-Za-z0-9]{20,}/g, /\bglpat-[A-Za-z0-9_-]{20,}/g, /\bsk-ant-[A-Za-z0-9_-]{16,}/g, /\bsk-[A-Za-z0-9]{32,}/g, /\bgl(?:oas|r|o)-?[A-Za-z0-9_-]{24,}/g];

export const REDACTED = "[redacted]";

/** Replaces every known secret (raw, base64 and URL-encoded) and known token shapes in text. */
export function redact(text: string, secrets: Iterable<string>): string {
  let out = text;
  const forms = new Set<string>();
  for (const s of secrets) {
    if (!s || s.length < 8) continue;
    forms.add(s);
    forms.add(Buffer.from(s).toString("base64"));
    forms.add(Buffer.from(s).toString("base64").replace(/=+$/, ""));
    forms.add(encodeURIComponent(s));
  }
  for (const f of [...forms].sort((a, b) => b.length - a.length)) out = out.split(f).join(REDACTED);
  for (const shape of TOKEN_SHAPES) out = out.replace(shape, REDACTED);
  return out;
}
