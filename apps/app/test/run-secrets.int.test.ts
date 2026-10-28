import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

const SETUP = "setup-value-abc123";
const RUN = "run-value-xyz789";
const reverse = (s: string) => [...s].reverse().join("");

// Everything the agent can read, reversed so redaction can't hide a leak from the test.
const probe = "(env; cat /run/one-loop/secrets/*; ls -la /run/one-loop/secrets; cat /proc/[0-9]*/environ | tr '\\0' '\\n') 2>&1 | rev";

let w: RunWorld;

beforeAll(async () => {
  w = await startRunWorld({
    checkCommand: "true",
    // Start steps get the Setup secret as a file only, and leave a process behind for the agent to inspect.
    startSteps: ['test -f /run/one-loop/secrets/SETUP_TOKEN && test -z "${SETUP_TOKEN:-}"', "(sleep 600 >/dev/null 2>&1 &)"],
    setupSecrets: { SETUP_TOKEN: SETUP },
    runSecrets: { RUN_TOKEN: RUN },
  });
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

describe("Workspace secrets inside Runs", () => {
  let runId: string;
  let stored: string;

  it("give Harness commands the Run secrets", async () => {
    const loopId = await w.createLoop("Secrets", {
      steps: [{ id: "probe", prompt: fakeScript([{ run: probe }, { run: 'echo "token=$RUN_TOKEN"; printf %s "$RUN_TOKEN" | base64' }, { say: "done" }]), proof: [{ command: "true" }] }],
    });
    runId = await w.raise(loopId, "Probe the secrets");
    const done = await w.waitFor(runId, ["done", "failed"]);
    expect(done.run.state, done.run.errorMessage ?? "").toBe("done");
    stored = JSON.stringify((await w.h.pool.query("select kind, payload from run_events where run_id = $1 order by seq", [runId])).rows);
    expect(stored).toContain(reverse(RUN));
    expect(stored).toContain("token=[redacted]");
  });

  it("never let the Harness or its commands read a Setup secret, or the runner's gateway token", () => {
    expect(stored).not.toContain(reverse(SETUP));
    expect(stored).not.toContain(reverse("ONE_LOOP_GATEWAY_TOKEN"));
    expect(stored).toContain("start_steps");
  });

  it("redact a printed Run secret, raw or encoded, in stored events and logs", async () => {
    expect(stored).not.toContain(RUN);
    expect(stored).not.toContain(Buffer.from(RUN).toString("base64").replace(/=+$/, ""));
    const dir = join(w.h.deps.config.dataDir, "runs", runId);
    await expect.poll(() => readdirSync(dir).filter((f) => f.endsWith(".log")).length, { timeout: 30_000 }).toBeGreaterThan(0);
    for (const f of readdirSync(dir)) {
      const text = readFileSync(join(dir, f), "utf8");
      expect(text, f).not.toContain(RUN);
      expect(text, f).not.toContain(SETUP);
    }
  });
});
