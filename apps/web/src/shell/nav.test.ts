import { describe, expect, it } from "vitest";
import { navFor } from "./nav.js";

describe("navFor", () => {
  it("hides Workspaces and Admin from Contributors", () => {
    const labels = navFor("contributor").map((i) => i.label);
    expect(labels).toEqual(["My work", "Inbox", "Runs", "Conversations", "Maps", "Loops", "Environments"]);
  });

  it("shows Workspaces to Builders but not Admin", () => {
    const labels = navFor("builder").map((i) => i.label);
    expect(labels).toContain("Workspaces");
    expect(labels).not.toContain("Admin");
  });

  it("shows everything to Admins", () => {
    expect(navFor("admin").map((i) => i.label)).toContain("Admin");
  });
});
