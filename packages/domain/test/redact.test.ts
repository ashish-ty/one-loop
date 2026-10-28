import { describe, expect, it } from "vitest";
import { REDACTED, redact, redactDeep } from "../src/redact.js";

const secret = "s3cr3t-välue-123";

describe("redact", () => {
  it("scrubs the raw, base64 and URL-encoded forms", () => {
    const b64 = Buffer.from(secret).toString("base64");
    const text = `raw ${secret} b64 ${b64} b64-bare ${b64.replace(/=+$/, "")} url ${encodeURIComponent(secret)}`;
    const out = redact(text, [secret]);
    expect(out).not.toContain(secret);
    expect(out).not.toContain(b64.replace(/=+$/, ""));
    expect(out).not.toContain(encodeURIComponent(secret));
  });

  it("masks token shapes it wasn't told about, and leaves short values alone", () => {
    expect(redact("token ghs_abcdefghijklmnopqrstuvwxyz0123 and sk-ant-api03-abcdefghijklmnop", [])).toBe(`token ${REDACTED} and ${REDACTED}`);
    expect(redact("the word short", ["short"])).toBe("the word short");
  });
});

describe("redactDeep", () => {
  it("scrubs every string in a value without changing the original", () => {
    const value = { output: `echo ${secret}`, nested: [{ [secret]: 1, n: 2 }], ok: true };
    const out = redactDeep(value, [secret]);
    expect(JSON.stringify(out)).not.toContain(secret);
    expect(out).toEqual({ output: `echo ${REDACTED}`, nested: [{ [REDACTED]: 1, n: 2 }], ok: true });
    expect(value.output).toBe(`echo ${secret}`);
  });
});
