import { describe, expect, it } from "vitest";
import { validateWorkspace, workspaceInputSchema, type WorkspaceInput } from "../src/workspace.js";

const capacity = { cpus: 8, memoryMb: 16384 };
const good: WorkspaceInput = {
  name: "web",
  repositories: [{ repositoryId: "11111111-1111-4111-8111-111111111111", dir: "web" }],
  setupSteps: ["pnpm install --frozen-lockfile"],
  startSteps: ["pnpm install --offline"],
  services: [],
  ports: [{ name: "web", port: 3000 }],
  cpus: 2,
  memoryMb: 4096,
  diskGb: 20,
  checkCommand: "pnpm lint && pnpm test",
};

const problems = (w: Partial<WorkspaceInput>) => validateWorkspace({ ...good, ...w }, capacity);

describe("validateWorkspace", () => {
  it("accepts a sound Workspace", () => {
    expect(problems({})).toEqual([]);
  });

  it("refuses limits bigger than allocatable capacity", () => {
    expect(problems({ cpus: 9 })).toEqual([expect.stringMatching(/CPU.*allocatable/)]);
    expect(problems({ memoryMb: 32768 })).toEqual([expect.stringMatching(/memory.*allocatable/)]);
  });

  it("refuses an empty step", () => {
    expect(problems({ setupSteps: ["ok", "  "] })).toEqual([expect.stringMatching(/Setup step 2 is empty/)]);
    expect(problems({ startSteps: [""] })).toEqual([expect.stringMatching(/Start step 1 is empty/)]);
  });

  it("refuses a port name used twice", () => {
    expect(problems({ ports: [{ name: "web", port: 3000 }, { name: "web", port: 3001 }] })).toEqual([expect.stringMatching(/port name "web"/)]);
  });

  it("refuses no repositories, or two checked out into one directory", () => {
    expect(problems({ repositories: [] })).toEqual([expect.stringMatching(/at least one Repository/)]);
    const id2 = "22222222-2222-4222-8222-222222222222";
    expect(problems({ repositories: [...good.repositories, { repositoryId: id2, dir: "web" }] })).toEqual([expect.stringMatching(/directory "web"/)]);
  });

  it("refuses an empty Check command but allows none", () => {
    expect(problems({ checkCommand: "  " })).toEqual([expect.stringMatching(/Check command/)]);
    expect(problems({ checkCommand: null })).toEqual([]);
  });

  it("refuses two Services with one name", () => {
    const svc = { name: "db", image: "postgres:16", env: {}, setupSecrets: [], healthCheck: null };
    expect(problems({ services: [svc, svc] })).toEqual([expect.stringMatching(/Service name "db"/)]);
  });
});

describe("workspaceInputSchema", () => {
  it("rejects unsafe directory names and bad ports", () => {
    expect(workspaceInputSchema.safeParse({ ...good, repositories: [{ repositoryId: good.repositories[0]!.repositoryId, dir: "../x" }] }).success).toBe(false);
    expect(workspaceInputSchema.safeParse({ ...good, ports: [{ name: "Web App", port: 3000 }] }).success).toBe(false);
    expect(workspaceInputSchema.safeParse({ ...good, ports: [{ name: "web", port: 70000 }] }).success).toBe(false);
  });
});

describe("serviceDataPath", () => {
  it("knows the usual data paths and prefers the Workspace's own", async () => {
    const { serviceDataPath } = await import("../src/workspace.js");
    expect(serviceDataPath({ image: "postgres:16-alpine" })).toBe("/var/lib/postgresql/data");
    expect(serviceDataPath({ image: "docker.io/library/redis:7" })).toBe("/data");
    expect(serviceDataPath({ image: "mariadb:11" })).toBe("/var/lib/mysql");
    expect(serviceDataPath({ image: "nginx:1" })).toBeNull();
    expect(serviceDataPath({ image: "postgres:16", dataPath: "/pg" })).toBe("/pg");
  });
});

describe("Docker inside a Run", () => {
  it.each(["docker compose up -d", "docker run postgres", "cd app && docker-compose up", "podman run x"])("refuses %s", (cmd) => {
    expect(problems({ setupSteps: [cmd] }).join(" ")).toMatch(/Docker doesn't run inside a Run/);
  });

  it("allows commands that only mention docker", () => {
    expect(problems({ setupSteps: ["cat docker-notes.md", "pnpm run dockerize-docs"], checkCommand: "test -f Dockerfile" })).toEqual([]);
  });
});
