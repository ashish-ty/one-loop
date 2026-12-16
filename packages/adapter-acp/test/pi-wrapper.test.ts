import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WRAPPER = resolve(dirname(fileURLToPath(import.meta.url)), "../../../deploy/images/run-base/pi/pi-one-loop");

/** Runs the wrapper with a stub `pi` that prints its arguments, one per line. */
function run(opts: { skills?: string[]; env?: Record<string, string> } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pi-wrapper-"));
  const bin = join(root, "bin");
  const cwd = join(root, "checkout");
  const agentDir = join(root, "home/.pi/agent");
  mkdirSync(bin);
  mkdirSync(cwd);
  for (const s of opts.skills ?? []) mkdirSync(join(cwd, s), { recursive: true });
  writeFileSync(join(bin, "pi"), '#!/bin/sh\nfor a in "$@"; do echo "$a"; done\nenv | grep ^ONE_LOOP_PI_ || true\n');
  chmodSync(join(bin, "pi"), 0o755);
  const env = {
    PATH: `${bin}:/usr/bin:/bin`,
    PI_CODING_AGENT_DIR: agentDir,
    ONE_LOOP_PI_MODELS: '{"providers":{}}',
    ONE_LOOP_PI_SETTINGS: '{"defaultProjectTrust":"never"}',
    ONE_LOOP_PI_MCP: '{"mcpServers":{}}',
    ONE_LOOP_PI_GATE: "/opt/gate.js",
    ...opts.env,
  };
  const out = execFileSync("/bin/sh", [WRAPPER, "--mode", "rpc", "--no-themes"], { cwd, env, encoding: "utf8" });
  return { args: out.trim().split("\n"), agentDir, cwd };
}

describe("pi-one-loop wrapper", () => {
  it("writes Pi's config from env and starts pi locked down, passing pi-acp's arguments on", () => {
    const { args, agentDir } = run();
    expect(readFileSync(join(agentDir, "models.json"), "utf8")).toBe('{"providers":{}}');
    expect(readFileSync(join(agentDir, "settings.json"), "utf8")).toBe('{"defaultProjectTrust":"never"}');
    expect(readFileSync(join(agentDir, "mcp.json"), "utf8")).toBe('{"mcpServers":{}}');
    expect(args).toEqual(["--no-approve", "--no-extensions", "-e", "builtin:mcp", "-e", "/opt/gate.js", "--exclude-tools", "codemode,tool_search", "--mode", "rpc", "--no-themes"]);
  });

  it("keeps the config out of pi's own environment", () => {
    expect(run().args.some((a) => a.startsWith("ONE_LOOP_PI_"))).toBe(false);
  });

  it("loads a checkout's skills by path", () => {
    const { args, cwd } = run({ skills: [".agents/skills"] });
    expect(args).toContain("--skill");
    expect(args[args.indexOf("--skill") + 1]).toMatch(new RegExp(`${cwd.split("/").pop()}/\\.agents/skills$`));
  });

  it("refuses to start without its config", () => {
    expect(() => run({ env: { ONE_LOOP_PI_GATE: "" } })).toThrow();
  });
});
