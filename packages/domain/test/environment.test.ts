import { describe, expect, it } from "vitest";
import { environmentInputSchema, sourceEnvName, validateEnvironment } from "../src/environment.js";

const repo = "11111111-1111-4111-8111-111111111111";
const base = { name: "qa", composeRepositoryId: repo, composePath: "deploy/compose.yaml", composeRef: "main", healthCheck: { cmd: "curl -fsS http://web:8080/health" } };

describe("Environment definitions", () => {
  it("fills defaults: one port, a yes before each deploy, two hours' hold", () => {
    expect(environmentInputSchema.parse(base)).toMatchObject({ portCount: 1, needsYes: true, maxHoldMinutes: 120, healthCheck: { timeoutSec: 120 }, repositories: [] });
  });

  it("refuses a .. in the compose path and an odd name", () => {
    expect(environmentInputSchema.safeParse({ ...base, composePath: "../etc/compose.yaml" }).success).toBe(false);
    expect(environmentInputSchema.safeParse({ ...base, name: "QA env" }).success).toBe(false);
  });

  it("names duplicate directories and Repositories", () => {
    const def = environmentInputSchema.parse({ ...base, repositories: [{ repositoryId: repo, dir: "web", baseline: "main" }, { repositoryId: repo, dir: "web", baseline: "main" }] });
    expect(validateEnvironment(def)).toEqual(['Two Repositories use the directory "web".', "A Repository is listed twice."]);
  });

  it("gives each source directory an env name", () => {
    expect(sourceEnvName("web-api")).toBe("ONE_LOOP_SRC_WEB_API");
  });
});
