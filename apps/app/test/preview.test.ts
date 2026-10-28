import { describe, expect, it } from "vitest";
import { parsePreviewHost } from "../src/runs/preview.js";

describe("parsePreviewHost", () => {
  const domain = "preview.oneloop.example";

  it("reads the Run's short id and the port's name, ignoring case and port", () => {
    expect(parsePreviewHost("A1B2C3-web.Preview.OneLoop.example:8443", domain)).toEqual({ host: "a1b2c3-web.preview.oneloop.example", shortId: "a1b2c3", name: "web" });
    expect(parsePreviewHost("a1b2c3-api-v2.preview.oneloop.example", domain)?.name).toBe("api-v2");
  });

  it("ignores the app's own host and anything else", () => {
    for (const host of [undefined, "one-loop.test", "preview.oneloop.example", "a1b2c3.preview.oneloop.example", "zzzzzz-web.preview.oneloop.example", "a.b1b2c3-web.preview.oneloop.example", "a1b2c3-web.preview.oneloop.example.evil.com"]) {
      expect(parsePreviewHost(host, domain)).toBeNull();
    }
  });
});
