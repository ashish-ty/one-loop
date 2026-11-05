import { describe, expect, it } from "vitest";
import { NAV } from "./nav.js";
import { NAV_GROUPS, NAV_ICON } from "./nav-meta.js";

describe("nav meta", () => {
  it("puts every page in exactly one group, with an icon", () => {
    for (const item of NAV) {
      expect(NAV_GROUPS.filter((g) => g.paths.includes(item.to)), item.to).toHaveLength(1);
      expect(NAV_ICON[item.to], item.to).toBeDefined();
    }
  });
});
