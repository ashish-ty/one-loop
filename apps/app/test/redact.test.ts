import { describe, expect, it } from "vitest";
import { redact } from "../src/redact.js";

describe("redact", () => {
  it("scrubs raw, base64 and URL-encoded forms of every known secret", () => {
    const s = "p@ss word/123";
    const text = `raw=${s} b64=${Buffer.from(s).toString("base64")} url=${encodeURIComponent(s)}`;
    expect(redact(text, [s])).toBe("raw=[redacted] b64=[redacted] url=[redacted]");
  });

  it("ignores values too short to be secrets", () => {
    expect(redact("abc", ["abc"])).toBe("abc");
  });

  it("masks known token shapes even when the value isn't known", () => {
    expect(redact("token ghs_abcdefghijklmnopqrstuvwxyz0123 and glpat-ABCDEFGHIJKLMNOPQRSTUV", [])).toBe("token [redacted] and [redacted]");
    expect(redact("key sk-ant-api03-abcdefghijklmnop", [])).toBe("key [redacted]");
  });
});
