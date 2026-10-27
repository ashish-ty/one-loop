import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadMasterKey } from "../src/crypto.js";

describe("loadMasterKey", () => {
  it("refuses to start without the key file", () => {
    expect(() => loadMasterKey("/nonexistent/master.key")).toThrow(/master key file .* can't be read/);
  });

  it("loads a valid key", () => {
    const dir = mkdtempSync(join(tmpdir(), "mk-"));
    writeFileSync(join(dir, "k"), Buffer.alloc(32, 3).toString("hex"));
    expect(loadMasterKey(join(dir, "k"))).toHaveLength(32);
  });
});
