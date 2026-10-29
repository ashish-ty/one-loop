import { describe, expect, it } from "vitest";
import { applyDraft, changedStations, failingStation, summary } from "./stations.js";
import { EMPTY_DRAFT } from "./types.js";

describe("Workspace stations", () => {
  it("marks the station a build failed at", () => {
    expect(failingStation("clone")).toBe("repos");
    expect(failingStation("image")).toBe("setup");
    expect(failingStation("check")).toBe("check");
    expect(failingStation(null)).toBeNull();
  });

  it("applies a draft and names what changed, keeping the Builder's name", () => {
    const current = { ...EMPTY_DRAFT, name: "mine" };
    const next = applyDraft(current, { name: "drafted", setupSteps: ["pnpm install"], checkCommand: "pnpm test", ports: [{ name: "web", port: 3000 }] });
    expect(next.name).toBe("mine");
    expect([...changedStations(current, next)].sort()).toEqual(["check", "limits", "setup"]);
    expect(applyDraft(EMPTY_DRAFT, { name: "drafted" }).name).toBe("drafted");
  });

  it("summarises each station", () => {
    expect(summary("check", EMPTY_DRAFT)).toBe("none");
    expect(summary("limits", { ...EMPTY_DRAFT, ports: [{ name: "web", port: 3000 }] })).toContain("web: 3000");
  });
});
