import { describe, expect, it } from "vitest";
import { snapshotLabel, toDraft, type Workspace } from "./types.js";

const ws = {
  id: "w",
  name: "web",
  repositories: [{ repositoryId: "r", dir: "web", fullPath: "acme/web", host: "github", state: "ok", defaultBranch: "main" }],
  setupSteps: ["a"],
  startSteps: [],
  services: [],
  ports: [],
  cpus: 1,
  memoryMb: 1024,
  diskGb: 10,
  checkCommand: null,
  updatedAt: "",
  snapshot: { state: "good", latest: { id: "s", state: "good", trigger: "save", failedStation: null, createdAt: "", finishedAt: "2026-01-01T00:00:00Z", pruned: false }, lastGood: null },
  runsUsing: 0,
} satisfies Workspace;

describe("workspace helpers", () => {
  it("labels a good Snapshot with its age", () => {
    expect(snapshotLabel(ws.snapshot, () => "3 h ago")).toBe("good · 3 h ago");
    expect(snapshotLabel({ ...ws.snapshot, state: "never built", latest: null }, () => "")).toBe("never built");
  });

  it("turns a Workspace into an editable draft", () => {
    expect(toDraft(ws).repositories).toEqual([{ repositoryId: "r", dir: "web" }]);
  });
});
