export type StopRule = "passes" | "failedProofs" | "time" | "cost";

/** "90m", "4h", "2d" in milliseconds; null for none or nonsense. */
export function durationMs(d: string | null | undefined): number | null {
  const m = /^([0-9]{1,4})([mhd])$/.exec(d ?? "");
  if (!m) return null;
  return Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "m" | "h" | "d"];
}

/** A rule's limit with what Continue granted: each grant is the same allowance once more. */
export function effectiveLimit(base: number, allowances: Record<string, number>, rule: StopRule): number {
  return base * (1 + (allowances[`${rule}Granted`] ?? 0));
}
