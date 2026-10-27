import { describe, expect, it } from "vitest";
import { commitSchema, execSchema, gitOpSchema, reconcileSchema, snapshotTag } from "../src/launcher.js";

const git = { owner: { kind: "git", id: "g1" }, op: "push", volume: "ol-run-1", network: "ol-run-1", repos: [{ url: "https://github.com/acme/web.git", dir: "web", branch: "one-loop/ab12-fix" }], credential: { username: "x-access-token", token: "ghs_abc" } };

describe("launcher verb schemas", () => {
  it("accepts a sound git op and refuses unsafe ones", () => {
    expect(gitOpSchema.safeParse(git).success).toBe(true);
    expect(gitOpSchema.safeParse({ ...git, repos: [{ ...git.repos[0], url: "file:///etc/passwd" }] }).success).toBe(false);
    expect(gitOpSchema.safeParse({ ...git, repos: [{ ...git.repos[0], branch: "x/../../y" }] }).success).toBe(false);
    expect(gitOpSchema.safeParse({ ...git, repos: [{ ...git.repos[0], branch: "refs.lock" }] }).success).toBe(false);
    expect(gitOpSchema.safeParse({ ...git, credential: { username: "x", token: "has space" } }).success).toBe(false);
    expect(gitOpSchema.safeParse({ ...git, extra: 1 }).success).toBe(false);
  });

  it("only takes snapshot tags for images it creates or removes", () => {
    expect(snapshotTag.safeParse("one-loop-snapshot/ws-1:snap-1").success).toBe(true);
    expect(snapshotTag.safeParse("alpine:latest").success).toBe(false);
    expect(commitSchema.parse({ id: "a".repeat(64), tag: "one-loop-snapshot/a:b" }).workdir).toBe("/workspace");
  });

  it("refuses an exec as root", () => {
    expect(execSchema.safeParse({ id: "a".repeat(64), cmd: ["id"], user: "0:0" }).success).toBe(false);
    expect(execSchema.parse({ id: "a".repeat(64), cmd: ["id"] }).user).toBe("1000:1000");
  });

  it("gives reconcile a grace period by default", () => {
    expect(reconcileSchema.parse({ liveOwners: [] }).minAgeSec).toBe(120);
  });
});
