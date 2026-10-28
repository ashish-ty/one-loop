import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";

export interface Cipher {
  encrypt(plain: string): string;
  decrypt(sealed: string): string;
  /** HMAC-SHA256 under a key derived from the master key, for signed tokens. */
  sign(purpose: string, data: string): string;
  verify(purpose: string, data: string, signature: string): boolean;
}

const VERSION = "v1";

/** AES-256-GCM under the master key. Output: `v1:<iv>:<tag>:<ciphertext>`, base64url parts. */
export function createCipher(masterKey: Buffer): Cipher {
  if (masterKey.length !== 32) throw new Error("the master key must be exactly 32 bytes");
  const keyFor = (purpose: string) => createHash("sha256").update(`one-loop:${purpose}:`).update(masterKey).digest();
  const sign = (purpose: string, data: string) => createHmac("sha256", keyFor(purpose)).update(data).digest("base64url");
  return {
    sign,
    verify(purpose, data, signature) {
      const want = Buffer.from(sign(purpose, data));
      const got = Buffer.from(signature);
      return want.length === got.length && timingSafeEqual(want, got);
    },
    encrypt(plain) {
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", masterKey, iv);
      const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return [VERSION, iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(":");
    },
    decrypt(sealed) {
      const [version, iv, tag, body] = sealed.split(":");
      if (version !== VERSION || !iv || !tag || body === undefined) throw new Error("not a sealed value");
      const d = createDecipheriv("aes-256-gcm", masterKey, Buffer.from(iv, "base64url"));
      d.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
    },
  };
}

/** Reads the master key file: 32 raw bytes, or 64 hex / 44 base64 characters. */
export function parseMasterKey(contents: Buffer): Buffer {
  if (contents.length === 32) return contents;
  const text = contents.toString("utf8").trim();
  if (/^[0-9a-f]{64}$/i.test(text)) return Buffer.from(text, "hex");
  const b64 = Buffer.from(text, "base64");
  if (b64.length === 32) return b64;
  throw new Error("the master key file must hold 32 bytes (raw, hex or base64)");
}

/** The app refuses to start without the master key; it is never stored in the DB or a backup. */
export function loadMasterKey(path: string): Buffer {
  let contents: Buffer;
  try {
    contents = readFileSync(path);
  } catch {
    throw new Error(`The master key file ${path} can't be read. one-loop won't start without it.`);
  }
  return parseMasterKey(contents);
}
