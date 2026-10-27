import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { as, startHarness, type Harness, type Session } from "./harness.js";

let h: Harness;
let admin: Session;
let builder: Session;
let ghRepoId: string;
let glRepoId: string;
const NPM_TOKEN = "npm-secret-token-ABCDEFG";
const RUN_KEY = "run-secret-value-XYZ123";

async function connect(s: Session, host: "github" | "gitlab", fullPath: string): Promise<string> {
  const avail = (await h.app.inject({ method: "GET", url: `/api/admin/repositories/available?host=${host}`, ...as(s) })).json().repositories as Array<{ externalId: string; fullPath: string }>;
  const res = await h.app.inject({ method: "POST", url: "/api/admin/repositories", ...as(s), payload: { host, externalId: avail.find((r) => r.fullPath === fullPath)!.externalId } });
  return res.json().repository.id;
}

beforeAll(async () => {
  h = await startHarness({}, { launcher: true });
  admin = await h.login("github", "first-admin");
  builder = await h.member("ws-builder", "builder");
  await h.pool.query("insert into instance_settings (id, run_cpus, run_memory_mb) values (1, 4, 8192) on conflict (id) do update set run_cpus = 4, run_memory_mb = 8192");
  h.fake.github.addRepo({ fullPath: "acme/web", defaultBranch: "main" });
  ghRepoId = await connect(admin, "github", "acme/web");
  const glAdmin = await h.member("gl-ws-admin", "admin", "gitlab");
  h.fake.gitlab.addRepo({ fullPath: "grp/api", defaultBranch: "main", members: { "gl-ws-admin": 40 } });
  glRepoId = await connect(glAdmin, "gitlab", "grp/api");
}, 300_000);

afterAll(async () => {
  await h.stop();
});

const def = (over: Record<string, unknown> = {}) => ({
  name: "web",
  repositories: [{ repositoryId: ghRepoId, dir: "web" }],
  setupSteps: ['printf "%s" "$NPM_TOKEN" | wc -c > token-length.txt', 'test "$(cat /run/one-loop/secrets/NPM_TOKEN)" = "$NPM_TOKEN"', "echo built > built.txt"],
  startSteps: ["touch started.txt"],
  ports: [{ name: "web", port: 3000 }],
  cpus: 1,
  memoryMb: 1024,
  diskGb: 10,
  checkCommand: 'test -f built.txt && test -f started.txt && test -f README.md && test "$RUN_KEY" = "' + RUN_KEY + '"',
  ...over,
});

describe("saving a Workspace", () => {
  it("refuses limits above allocatable capacity, empty steps and duplicate port names", async () => {
    const big = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: def({ cpus: 6 }) });
    expect(big.statusCode).toBe(400);
    expect(big.json().problems[0]).toMatch(/allocatable/);
    const empty = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: def({ startSteps: [" "] }) });
    expect(empty.json().problems).toEqual([expect.stringMatching(/Start step 1 is empty/)]);
    const ports = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: def({ ports: [{ name: "web", port: 1 }, { name: "web", port: 2 }] }) });
    expect(ports.statusCode).toBe(400);
  });

  it("is for Builders and Admins only", async () => {
    const contributor = await h.member("ws-contrib", "contributor");
    expect((await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(contributor), payload: def() })).statusCode).toBe(403);
    expect((await h.app.inject({ method: "GET", url: "/api/workspaces", ...as(contributor) })).statusCode).toBe(200);
  });
});

describe("Snapshot builds", () => {
  let wsId: string;
  let firstGood: string;

  it("saves, queues a build, and builds a good Snapshot proved by start steps and the Check command", async () => {
    const created = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: def() });
    expect(created.statusCode).toBe(201);
    wsId = created.json().id;
    for (const [scope, name, value] of [["setup", "NPM_TOKEN", NPM_TOKEN], ["run", "RUN_KEY", RUN_KEY]] as const) {
      expect((await h.app.inject({ method: "PUT", url: `/api/workspaces/${wsId}/secrets/${scope}/${name}`, ...as(builder), payload: { value } })).statusCode).toBe(200);
    }
    const page = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}`, ...as(builder) })).json();
    expect(page.workspace.snapshot.state).toBe("building");
    firstGood = page.workspace.snapshot.latest.id;

    expect(await h.deps.snapshots.build(firstGood)).toBe("good");
    const snap = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}/snapshots/${firstGood}`, ...as(builder) })).json().snapshot;
    expect(snap.state).toBe("good");
    expect(snap.buildLog).toContain("[setup 3/3] echo built > built.txt");
    expect(snap.provingLog).toContain("[check] all steps passed");
    expect(snap.buildLog + snap.provingLog).not.toContain(NPM_TOKEN);
  });

  it("keeps Setup secrets out of the Snapshot image, layers included", async () => {
    const tag = `one-loop-snapshot/${wsId}:${firstGood}`;
    const inspect = execFileSync("docker", ["image", "inspect", tag], { encoding: "utf8" });
    expect(inspect).not.toContain(NPM_TOKEN);
    const saved = execFileSync("sh", ["-c", `docker save ${tag} | grep -a -c -F '${NPM_TOKEN}' || true`], { encoding: "utf8", maxBuffer: 1024 * 1024 * 1024 });
    expect(saved.trim()).toBe("0");
    const listed = execFileSync("docker", ["run", "--rm", "--user", "1000", tag, "sh", "-c", "cat web/token-length.txt; ls /run/one-loop/secrets 2>/dev/null | wc -l"], { encoding: "utf8" });
    expect(listed.split("\n")[0]).toBe(String(NPM_TOKEN.length));
  });

  it("fails a build whose Check command fails, leaving the last good Snapshot current", async () => {
    const res = await h.app.inject({ method: "PUT", url: `/api/workspaces/${wsId}`, ...as(builder), payload: def({ checkCommand: "echo red default branch && exit 1" }) });
    expect(res.json().rebuilt).toBe(true);
    const page = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}`, ...as(builder) })).json();
    expect(await h.deps.snapshots.build(page.workspace.snapshot.latest.id)).toBe("failed");
    const after = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}`, ...as(builder) })).json().workspace.snapshot;
    expect(after.state).toBe("failed");
    expect(after.latest.failedStation).toBe("check");
    expect(after.lastGood.id).toBe(firstGood);
    expect((await h.deps.snapshots.currentGood(wsId))?.id).toBe(firstGood);
    const log = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}/snapshots/${after.latest.id}`, ...as(builder) })).json().snapshot.provingLog;
    expect(log).toContain("red default branch");
  });

  it("doesn't rebuild when only limits change, and Rebuild queues a build on demand", async () => {
    const res = await h.app.inject({ method: "PUT", url: `/api/workspaces/${wsId}`, ...as(builder), payload: def({ checkCommand: "echo red default branch && exit 1", memoryMb: 2048 }) });
    expect(res.json().rebuilt).toBe(false);
    const rebuild = await h.app.inject({ method: "POST", url: `/api/workspaces/${wsId}/rebuild`, ...as(builder) });
    expect(rebuild.statusCode).toBe(200);
    const again = await h.app.inject({ method: "POST", url: `/api/workspaces/${wsId}/rebuild`, ...as(builder) });
    expect(again.statusCode).toBe(409);
    expect(await h.deps.snapshots.build(rebuild.json().snapshotId)).toBe("failed");
  });

  it("prunes Snapshots that are neither current, last good, nor pinned", async () => {
    const rows = (await h.app.inject({ method: "GET", url: `/api/workspaces/${wsId}/snapshots`, ...as(builder) })).json().snapshots as Array<{ id: string; pruned: boolean; state: string }>;
    expect(rows).toHaveLength(3);
    const kept = rows.filter((r) => !r.pruned).map((r) => r.id);
    expect(kept).toEqual([rows[0]!.id, firstGood]);
    expect(rows[1]!.pruned).toBe(true);
  });

  it("fails at setup with the failing step named", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: def({ name: "broken", setupSteps: ["echo ok", "exit 4"], checkCommand: null }) });
    const page = (await h.app.inject({ method: "GET", url: `/api/workspaces/${res.json().id}`, ...as(builder) })).json();
    expect(await h.deps.snapshots.build(page.workspace.snapshot.latest.id)).toBe("failed");
    const snap = (await h.app.inject({ method: "GET", url: `/api/workspaces/${res.json().id}/snapshots/${page.workspace.snapshot.latest.id}`, ...as(builder) })).json().snapshot;
    expect(snap.failedStation).toBe("setup");
    expect(snap.buildLog).toContain("[setup 2/2] failed with exit 4");
  });

  it("builds a GitLab Workspace with the Repository's credential", async () => {
    const res = await h.app.inject({ method: "POST", url: "/api/workspaces", ...as(builder), payload: def({ name: "api", repositories: [{ repositoryId: glRepoId, dir: "api" }], setupSteps: [], startSteps: [], checkCommand: "test -f README.md" }) });
    const page = (await h.app.inject({ method: "GET", url: `/api/workspaces/${res.json().id}`, ...as(builder) })).json();
    expect(await h.deps.snapshots.build(page.workspace.snapshot.latest.id)).toBe("good");
  });
});

describe("Workspace secrets", () => {
  it("are write-only, at least 8 characters, and Builder-only", async () => {
    const ws = ((await h.app.inject({ method: "GET", url: "/api/workspaces", ...as(builder) })).json().workspaces as Array<{ id: string; name: string }>).find((w) => w.name === "web");
    const list = await h.app.inject({ method: "GET", url: `/api/workspaces/${ws!.id}/secrets`, ...as(builder) });
    expect(list.body).not.toContain(NPM_TOKEN);
    expect(list.json().setup).toEqual([expect.objectContaining({ name: "NPM_TOKEN", last4: "DEFG" })]);
    const short = await h.app.inject({ method: "PUT", url: `/api/workspaces/${ws!.id}/secrets/run/SHORT`, ...as(builder), payload: { value: "1234567" } });
    expect(short.statusCode).toBe(400);
    const lower = await h.app.inject({ method: "PUT", url: `/api/workspaces/${ws!.id}/secrets/run/lower`, ...as(builder), payload: { value: "12345678" } });
    expect(lower.statusCode).toBe(400);
    const contributor = await h.member("ws-contrib-2", "contributor");
    expect((await h.app.inject({ method: "GET", url: `/api/workspaces/${ws!.id}/secrets`, ...as(contributor) })).statusCode).toBe(403);
    const del = await h.app.inject({ method: "DELETE", url: `/api/workspaces/${ws!.id}/secrets/run/RUN_KEY`, ...as(builder) });
    expect(del.statusCode).toBe(200);
  });
});

describe("rebuilds", () => {
  it("queues a rebuild of every Workspace, and spots Snapshots on an older run-base", async () => {
    expect(await h.deps.snapshots.rebuildAll("nightly")).toBe(3);
    await h.pool.query("update snapshots set run_base_version = 'old'");
    expect((await h.deps.snapshots.staleRunBase()).length).toBe(3);
  });
});
