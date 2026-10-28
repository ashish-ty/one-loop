import { describe, expect, it } from "vitest";
import { createCipher, parseMasterKey } from "../src/crypto.js";

describe("cipher", () => {
  const key = Buffer.alloc(32, 9);

  it("round-trips and never repeats ciphertext", () => {
    const c = createCipher(key);
    const a = c.encrypt("glo_secret-token");
    expect(a).toMatch(/^v1:/);
    expect(a).not.toContain("secret");
    expect(c.encrypt("glo_secret-token")).not.toBe(a);
    expect(c.decrypt(a)).toBe("glo_secret-token");
  });

  it("refuses tampered or foreign values", () => {
    const c = createCipher(key);
    const sealed = c.encrypt("value");
    const parts = sealed.split(":");
    parts[3] = Buffer.from("other").toString("base64url");
    expect(() => c.decrypt(parts.join(":"))).toThrow();
    expect(() => createCipher(Buffer.alloc(32, 1)).decrypt(sealed)).toThrow();
    expect(() => c.decrypt("plain")).toThrow(/not a sealed value/);
  });

  it("needs a 32-byte key", () => {
    expect(() => createCipher(Buffer.alloc(16))).toThrow(/32 bytes/);
  });

  it("reads raw, hex and base64 master key files", () => {
    expect(parseMasterKey(key)).toEqual(key);
    expect(parseMasterKey(Buffer.from(key.toString("hex") + "\n"))).toEqual(key);
    expect(parseMasterKey(Buffer.from(key.toString("base64")))).toEqual(key);
    expect(() => parseMasterKey(Buffer.from("short"))).toThrow(/32 bytes/);
  });
});

describe("signing", () => {
  it("signs per purpose and verifies in constant time", () => {
    const c = createCipher(Buffer.alloc(32, 4));
    const sig = c.sign("preview", "data");
    expect(c.verify("preview", "data", sig)).toBe(true);
    expect(c.verify("preview", "other", sig)).toBe(false);
    expect(c.verify("gateway", "data", sig)).toBe(false);
    expect(c.verify("preview", "data", "short")).toBe(false);
  });
});
