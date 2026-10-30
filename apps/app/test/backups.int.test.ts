import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RESTORED_MARKER, restoreBackup, writeBackup } from "../src/instance/backups.js";
import { runOwner } from "../src/runs/container.js";
import { as } from "./harness.js";
import { fakeScript, startRunWorld, type RunWorld } from "./run-setup.js";

let w: RunWorld;
let hangLoop: string;
const PG_IMAGE = "postgres:16-alpine";

/** pg_dump and pg_restore from the server's own image: the host may have neither, or the wrong major version. */
function shim(tool: string, dir: string): string {
  const path = join(dir, tool);
  writeFileSync(
    path,
    `#!/bin/sh
args=""
for a in "$@"; do a=$(printf '%s' "$a" | sed -e 's#@localhost:#@host.docker.internal:#' -e 's#@127.0.0.1:#@host.docker.internal:#'); args="$args '$a'"; done
eval exec docker run --rm -i --add-host=host.docker.internal:host-gateway ${PG_IMAGE} ${tool} $args
`,
  );
  chmodSync(path, 0o755);
  return path;
}

beforeAll(async () => {
  w = await startRunWorld({ checkCommand: "true" });
  hangLoop = await w.createLoop("Hang on", { steps: [{ id: "wait", prompt: fakeScript([{ hang: true }]), proof: [{ command: "true" }] }] });
  const bin = mkdtempSync(join(tmpdir(), "pg-bin-"));
  const config = w.h.deps.config as { pgDump: string; pgRestore: string; backupDir: string; masterKeyFile: string; dataDir: string };
  config.pgDump = shim("pg_dump", bin);
  config.pgRestore = shim("pg_restore", bin);
  config.backupDir = mkdtempSync(join(tmpdir(), "ol-backups-"));
  // A master key inside the data directory must still never reach a backup.
  config.masterKeyFile = join(config.dataDir, "secrets", "master.key");
  mkdirSync(join(config.dataDir, "secrets"), { recursive: true });
  writeFileSync(config.masterKeyFile, "k".repeat(64));
  execFileSync("docker", ["pull", "-q", PG_IMAGE]);
}, 900_000);
afterAll(async () => {
  await w?.stop();
});

const runRow = async (id: string) => (await w.h.pool.query("select state, reason, error_message from runs where id = $1", [id])).rows[0];

describe("backups and restore", () => {
  it("write a nightly backup of the database and data volume, never the master key, keeping the newest", async () => {
    const path = await w.h.deps.backups.backup("nightly");
    expect(readdirSync(path).sort()).toEqual(["data.tar.gz", "db.dump", "manifest.json"]);
    const listing = execFileSync("tar", ["-tzf", join(path, "data.tar.gz")], { encoding: "utf8" });
    expect(listing).not.toMatch(/master\.key/);
    expect((await w.h.pool.query("select state from backups where path = $1", [path])).rows[0].state).toBe("done");

    await w.h.pool.query("update instance_settings set backups_kept = 1");
    const second = await w.h.deps.backups.backup("nightly");
    expect(existsSync(path)).toBe(false);
    expect(existsSync(second)).toBe(true);
    await w.h.pool.query("update instance_settings set backups_kept = 7");
  }, 300_000);

  it("record a failed backup and leave nothing half-written", async () => {
    const config = w.h.deps.config as { pgDump: string };
    const real = config.pgDump;
    config.pgDump = "false";
    await expect(w.h.deps.backups.backup("manual")).rejects.toThrow(/exited 1/);
    config.pgDump = real;
    expect((await w.h.pool.query("select state, error from backups order by started_at desc limit 1")).rows[0]).toMatchObject({ state: "failed" });
    expect(readdirSync(w.h.deps.config.backupDir).filter((d) => d.endsWith("-manual"))).toEqual([]);
  });

  it("backup, wipe, restore, reconcile: a Run whose volumes survive pauses for its Owner; one whose volumes are gone fails", async () => {
    const kept = await w.raise(hangLoop, "Survive the restore");
    const lost = await w.raise(hangLoop, "Lose the restore");
    await w.waitFor(kept, ["running"], 300_000);
    await w.waitFor(lost, ["running"], 300_000);
    const backup = await writeBackup(w.h.deps.config, "manual");

    // After the backup: both Runs end, and one loses its volumes; the database moves on.
    for (const id of [kept, lost]) await w.h.app.inject({ method: "POST", url: `/api/runs/${id}/cancel`, ...as(w.owner) });
    await w.waitFor(kept, ["cancelled"]);
    await w.waitFor(lost, ["cancelled"]);
    for (const v of await w.h.deps.launcher.listVolumes(runOwner(lost))) await w.h.deps.launcher.removeVolume(v.name);
    await w.h.pool.query("update instance_settings set note = 'written after the backup'");

    w.h.deps.queue.stop();
    await restoreBackup(w.h.deps.config, w.h.pool, backup.path);
    expect((await w.h.pool.query("select note from instance_settings")).rows[0].note).toBeNull();
    expect(existsSync(join(w.h.deps.config.dataDir, RESTORED_MARKER))).toBe(true);
    expect(await runRow(kept)).toMatchObject({ state: "running" });

    expect(await w.h.deps.backups.reconcileRestore()).toEqual({ paused: 1, failed: 1 });
    expect(existsSync(join(w.h.deps.config.dataDir, RESTORED_MARKER))).toBe(false);
    expect(await runRow(kept)).toMatchObject({ state: "paused", reason: "restore" });
    expect(await runRow(lost)).toMatchObject({ state: "failed", error_message: expect.stringMatching(/Lost in restore/) });
    const item = (await w.h.pool.query("select id, kind from inbox_items where run_id = $1 and state = 'open'", [kept])).rows[0];
    expect(item.kind).toBe("resume_after_restore");
    // Reconciling again does nothing: the marker is gone.
    expect(await w.h.deps.backups.reconcileRestore()).toEqual({ paused: 0, failed: 0 });

    expect((await w.h.app.inject({ method: "POST", url: `/api/inbox/${item.id}/answer`, ...as(w.owner), payload: { resume: true } })).statusCode).toBe(200);
    expect(await runRow(kept)).toMatchObject({ state: "queued" });
    w.h.deps.queue.start();
    await w.waitFor(kept, ["running"], 300_000);
    await w.h.app.inject({ method: "POST", url: `/api/runs/${kept}/cancel`, ...as(w.owner) });
    await w.waitFor(kept, ["cancelled"]);
  }, 900_000);
});

describe("retention", () => {
  it("deletes only what's past its limit, keeping Run records", async () => {
    const { rows } = await w.h.pool.query("select id from runs where state in ('cancelled', 'failed', 'done') and ended_at is not null limit 1");
    const runId = rows[0].id as string;
    await w.h.pool.query("insert into run_events (run_id, seq, source, kind, payload) values ($1, 100000, 'app', 'note', '{}') on conflict do nothing", [runId]);
    const logDir = join(w.h.deps.config.dataDir, "runs", runId);
    mkdirSync(logDir, { recursive: true });
    writeFileSync(join(logDir, "container.log"), "log");
    await w.h.pool.query("insert into inbox_items (recipient_id, tier, kind, state, payload, created_at) values ($1, 'fyi', 'run_done', 'read', '{}', now() - interval '100 days'), ($1, 'fyi', 'run_done', 'read', '{}', now())", [w.owner.memberId]);

    // Today nothing is old enough, except the 100-day-old Inbox item.
    const today = await w.h.deps.retention.apply();
    expect(today).toMatchObject({ runEvents: 0, logs: 0, inboxItems: 1 });
    expect(existsSync(logDir)).toBe(true);

    const later = await w.h.deps.retention.apply(new Date(Date.now() + 200 * 86_400_000));
    expect(later.runEvents).toBeGreaterThan(0);
    expect(later.logs).toBeGreaterThan(0);
    expect(existsSync(logDir)).toBe(false);
    expect((await w.h.pool.query("select count(*)::int as n from run_events where run_id = $1", [runId])).rows[0].n).toBe(0);
    expect(await runRow(runId)).toBeDefined();
  });

  it("lets an Admin change the limits on the Retention page", async () => {
    const res = await w.h.app.inject({ method: "PATCH", url: "/api/admin/retention", ...as(w.admin), payload: { logsDays: 14 } });
    expect(res.json().settings.logsDays).toBe(14);
    expect((await w.h.app.inject({ method: "PATCH", url: "/api/admin/retention", ...as(w.owner), payload: { logsDays: 1 } })).statusCode).toBe(403);
  });
});
