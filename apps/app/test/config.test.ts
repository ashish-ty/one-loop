import { describe, expect, it } from "vitest";
import { parseInstallConfig } from "../src/config.js";

const valid = {
  appDomain: "one-loop.example.com",
  previewDomain: "preview.example.net",
  tls: { mode: "acme" },
  databaseUrl: "postgres://one:loop@127.0.0.1:5432/oneloop",
  masterKeyFile: "/run/secrets/master.key",
  firstAdmin: { host: "github", username: "octo" },
  portPool: { from: 20000, to: 20999 },
  github: { appId: "123", appSlug: "one-loop", clientId: "Iv1.abc", clientSecretFile: "/s/gh", privateKeyFile: "/s/gh.pem" },
};

describe("parseInstallConfig", () => {
  it("accepts a complete config and fills defaults", () => {
    const result = parseInstallConfig(valid);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.listen.port).toBe(8080);
    expect(result.config.launcherSocket).toBe("/var/run/one-loop/launcher.sock");
  });

  it("names every missing or bad field", () => {
    const result = parseInstallConfig({ ...valid, appDomain: undefined, portPool: { from: 30000, to: 20000 } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual(
      expect.arrayContaining([expect.stringContaining("appDomain"), expect.stringContaining("portPool")]),
    );
  });

  it("refuses an app and preview domain that share a parent", () => {
    const result = parseInstallConfig({ ...valid, previewDomain: "preview.one-loop.example.com" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join("\n")).toMatch(/previewDomain/);
  });

  it("needs at least one git host", () => {
    const { github: _github, ...noHost } = valid;
    const result = parseInstallConfig(noHost);
    expect(result.ok).toBe(false);
  });

  it("requires the first Admin to be on a configured host", () => {
    const result = parseInstallConfig({ ...valid, firstAdmin: { host: "gitlab", username: "x" } });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join("\n")).toMatch(/firstAdmin/);
  });

  it("refuses something that isn't an object", () => {
    expect(parseInstallConfig("nope").ok).toBe(false);
  });
});

describe("applyEnvOverrides", () => {
  it("overrides the listen host and the database host from the environment", async () => {
    const { applyEnvOverrides } = await import("../src/config.js");
    const raw = applyEnvOverrides(valid, { ONE_LOOP_LISTEN_HOST: "0.0.0.0", ONE_LOOP_DATABASE_HOST: "postgres" });
    const result = parseInstallConfig(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.listen.host).toBe("0.0.0.0");
    expect(result.config.databaseUrl).toBe("postgres://one:loop@postgres:5432/oneloop");
  });

  it("leaves the config alone with no overrides", async () => {
    const { applyEnvOverrides } = await import("../src/config.js");
    expect(applyEnvOverrides(valid, {})).toEqual(valid);
  });
});
