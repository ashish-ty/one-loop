import { describe, expect, it } from "vitest";
import { ago } from "./format.js";

describe("ago", () => {
  const now = Date.parse("2026-10-28T12:00:00Z");
  it.each([
    [null, "never"],
    ["2026-10-28T11:59:30Z", "just now"],
    ["2026-10-28T11:30:00Z", "30 min ago"],
    ["2026-10-28T09:00:00Z", "3 h ago"],
    ["2026-10-25T12:00:00Z", "3 d ago"],
  ])("%s → %s", (iso, text) => {
    expect(ago(iso, now)).toBe(text);
  });
});
