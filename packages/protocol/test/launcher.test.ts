import { describe, expect, it } from "vitest";
import { commitSchema, execSchema, gitOpSchema, inspectLocalRepoSchema, localRepoPath, reconcileSchema, snapshotTag } from "../src/launcher.js";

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

  it("takes a local repo as a file URL, but never one over a system directory", () => {
    const local = (url: string) => gitOpSchema.safeParse({ ...git, repos: [{ ...git.repos[0], url }] }).success;
    expect(local("file:///Users/ashish/repos/web")).toBe(true);
    expect(local("file:///home/dev/my repo")).toBe(true);
    expect(local("file:///srv/git/web.git")).toBe(true);
    for (const bad of ["file:///", "file:///Users", "file:///etc/x", "file:///usr/src/app", "file:///proc/1", "file:///workspace/web", "file:///var/run/x", "file:///var/lib/docker/x", "file:///opt/one-loop/x", "file:///a/../etc", "file://host/x", "file:///a//b", "file:///a/b\nc"]) {
      expect(local(bad), bad).toBe(false);
    }
    expect(localRepoPath("file:///Users/ashish/repos/web")).toBe("/Users/ashish/repos/web");
    expect(localRepoPath("https://github.com/acme/web.git")).toBeNull();
    expect(inspectLocalRepoSchema.safeParse({ path: "/Users/ashish/repos/web" }).success).toBe(true);
    expect(inspectLocalRepoSchema.safeParse({ path: "/etc" }).success).toBe(false);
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
