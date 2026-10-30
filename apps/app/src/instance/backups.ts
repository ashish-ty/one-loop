import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { and, desc, eq, inArray, isNotNull, schema } from "@one-loop/db";
import type pg from "pg";
import type { InstallConfig } from "../config.js";
import type { AppDeps } from "../context.js";
import { QUEUES } from "../jobs.js";
import { runOwner } from "../runs/container.js";
import type { RunEngine } from "../runs/engine.js";
import { getSettings } from "./settings.js";

export type BackupKind = "nightly" | "pre_migration" | "manual";

/** A restore leaves this in the data directory; the next start reconciles unfinished Runs, then removes it. */
export const RESTORED_MARKER = ".restored";
const DB_FILE = "db.dump";
const DATA_FILE = "data.tar.gz";

/** Runs a command, streaming stdin from and stdout to files; rejects with its stderr on failure. */
function run(cmd: string, args: string[], io: { stdin?: string; stdout?: string } = {}): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { stdio: [io.stdin ? "pipe" : "ignore", io.stdout ? "pipe" : "ignore", "pipe"] });
    let stderr = "";
    child.stderr!.on("data", (c: Buffer) => (stderr = (stderr + c.toString()).slice(-4000)));
    const streams: Array<Promise<void>> = [];
    if (io.stdout) streams.push(pipeline(child.stdout!, createWriteStream(io.stdout)));
    if (io.stdin) streams.push(pipeline(createReadStream(io.stdin), child.stdin!));
    child.on("error", fail);
    child.on("close", (code) => {
      void Promise.all(streams).then(
        () => (code === 0 ? done() : fail(new Error(`${cmd} exited ${code}: ${stderr.trim()}`))),
        (e: unknown) => fail(e instanceof Error ? e : new Error(String(e))),
      );
    });
  });
}

/** The data directory's tar, leaving out the master key if it lives there: a backup never holds it. */
async function tarData(config: InstallConfig, out: string): Promise<void> {
  const keyRel = relative(resolve(config.dataDir), resolve(config.masterKeyFile));
  const exclude = keyRel.startsWith("..") ? [] : [`--exclude=./${keyRel}`];
  await mkdir(config.dataDir, { recursive: true });
  await run("tar", ["-czf", out, ...exclude, "-C", config.dataDir, "."]);
}

/**
 * Writes one backup: a pg_dump plus the app data volume, into its own directory under the
 * backup directory. Run volumes, Snapshots, Environment data and the master key stay out (ADR 0024).
 */
export async function writeBackup(config: InstallConfig, kind: BackupKind, now = new Date()): Promise<{ path: string; sizeBytes: number }> {
  const path = join(config.backupDir, `${now.toISOString().replace(/[:.]/g, "-")}-${kind}`);
  await mkdir(path, { recursive: true });
  try {
    await run(config.pgDump, ["--format=custom", "--no-owner", "--no-privileges", `--dbname=${config.databaseUrl}`], { stdout: join(path, DB_FILE) });
    await tarData(config, join(path, DATA_FILE));
    await writeFile(join(path, "manifest.json"), JSON.stringify({ kind, at: now.toISOString(), files: [DB_FILE, DATA_FILE], masterKey: "not included: keep it separately; without it no secret can be recovered" }, null, 2));
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
  const sizes = await Promise.all([DB_FILE, DATA_FILE].map(async (f) => (await stat(join(path, f))).size));
  return { path, sizeBytes: sizes.reduce((a, b) => a + b, 0) };
}

/** Before any migration: a dump to roll back to. A fresh database has nothing to keep. */
export async function preMigrationBackup(config: InstallConfig, pending: number, hasData: boolean): Promise<string | null> {
  if (!pending || !hasData) return null;
  return (await writeBackup(config, "pre_migration")).path;
}

/**
 * The restore command: the database from the dump (dropping what's there) and the data volume,
 * then a marker so the next start reconciles unfinished Runs. Run with the app stopped.
 */
export async function restoreBackup(config: InstallConfig, pool: pg.Pool, dir: string): Promise<void> {
  for (const f of [DB_FILE, DATA_FILE]) if (!existsSync(join(dir, f))) throw new Error(`${dir} has no ${f}; is it a one-loop backup?`);
  // Start from an empty database: --clean can't drop pg-boss's partitioned tables in dependency order.
  const { rows } = await pool.query<{ nspname: string }>("select nspname from pg_namespace where nspname not like 'pg\\_%' and nspname <> 'information_schema'");
  for (const { nspname } of rows) await pool.query(`drop schema "${nspname.replace(/"/g, '""')}" cascade`);
  await pool.query("create schema public");
  await run(config.pgRestore, ["--no-owner", "--no-privileges", "--single-transaction", `--dbname=${config.databaseUrl}`], { stdin: join(dir, DB_FILE) });
  await mkdir(config.dataDir, { recursive: true });
  await run("tar", ["-xzf", join(dir, DATA_FILE), "-C", config.dataDir]);
  await writeFile(join(config.dataDir, RESTORED_MARKER), new Date().toISOString());
}

/** Whether the database has been set up yet: a pre-migration dump of nothing is skipped. */
export async function databaseHasData(pool: pg.Pool): Promise<boolean> {
  const r = await pool.query("select to_regclass('public.instance_settings') as t");
  return Boolean(r.rows[0]?.t);
}

/** Nightly backups, the kept count, and reconciling Runs after a restore. */
export function registerBackups(deps: AppDeps, engine: RunEngine) {
  const { db, config } = deps;

  async function backup(kind: BackupKind, now = new Date()): Promise<string> {
    const [row] = await db.insert(schema.backups).values({ kind, path: "", startedAt: now }).returning();
    try {
      const out = await writeBackup(config, kind, now);
      await db.update(schema.backups).set({ state: "done", path: out.path, sizeBytes: out.sizeBytes, finishedAt: new Date() }).where(eq(schema.backups.id, row!.id));
      await keepNewest();
      return out.path;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`backup failed: ${message}`);
      await db.update(schema.backups).set({ state: "failed", error: message.slice(0, 2000), finishedAt: new Date() }).where(eq(schema.backups.id, row!.id));
      throw error;
    }
  }

  /** Keeps the newest nightly backups (7 by default); pre-migration dumps and manual ones stay. */
  async function keepNewest(): Promise<number> {
    const s = await getSettings(db);
    const done = await db.select().from(schema.backups).where(and(eq(schema.backups.kind, "nightly"), eq(schema.backups.state, "done"), isNotNull(schema.backups.finishedAt))).orderBy(desc(schema.backups.startedAt));
    const old = done.slice(s.backupsKept);
    for (const b of old) {
      // Only ever delete inside the backup directory.
      if (b.path && !relative(resolve(config.backupDir), resolve(b.path)).startsWith("..")) await rm(b.path, { recursive: true, force: true });
    }
    if (old.length) await db.delete(schema.backups).where(inArray(schema.backups.id, old.map((b) => b.id)));
    return old.length;
  }

  /**
   * After a restore, every unfinished Run that ever started is checked: with its volumes it
   * pauses with an Inbox item for its Owner; without them it ends Failed, "lost in restore".
   */
  async function reconcileRestore(): Promise<{ paused: number; failed: number }> {
    const marker = join(config.dataDir, RESTORED_MARKER);
    if (!existsSync(marker)) return { paused: 0, failed: 0 };
    const live = await db.select().from(schema.runs).where(inArray(schema.runs.state, ["queued", "starting", "running", "paused"]));
    let paused = 0;
    let failed = 0;
    for (const run of live) {
      if (!run.startedAt) continue;
      const volumes = await deps.launcher.listVolumes(runOwner(run.id)).catch(() => []);
      if (!volumes.length) {
        await engine.end(run, "failed", "lost_in_restore", "Lost in restore: the Run's volumes are gone. Retry raises a linked new Run.");
        failed++;
        continue;
      }
      // Paused for an answer already: its Inbox item still stands.
      if (run.state === "paused" && (await deps.inbox.openForRunId(run.id))) continue;
      const [pass] = await db.select().from(schema.passes).where(eq(schema.passes.runId, run.id)).orderBy(desc(schema.passes.number)).limit(1);
      const resume = pass ? { kind: "continue" as const, passId: pass.id, text: "one-loop was restored from a backup. Carry on with the step where you left off." } : (run.resume as never);
      await engine.pause(run, "restore", { kind: "resume_after_restore", payload: { reason: "one-loop was restored from a backup" } }, resume);
      paused++;
    }
    await rm(marker, { force: true });
    return { paused, failed };
  }

  // Resume sends the Run back through admission with its saved resume.
  deps.inbox.onAnswer("resume_after_restore", async (item) => {
    await engine.serial(item.runId!, async () => {
      await db.transaction(async (tx) => {
        if (!(await deps.inbox.resolve(tx, item.id, "answered", { resume: true }))) return;
        await engine.requeue(tx, item.runId!, null, { resumedAfterRestore: true });
      });
    });
    deps.queue.kick();
  });

  engine.workers.push(async () => {
    await reconcileRestore().catch((e: unknown) => console.error("reconciling after a restore failed", e));
    await deps.jobs.work(QUEUES.nightlyBackup, () => backup("nightly").then(() => undefined));
    await deps.jobs.schedule(QUEUES.nightlyBackup, "17 2 * * *");
  });

  return { backup, keepNewest, reconcileRestore };
}

export type Backups = ReturnType<typeof registerBackups>;

/** Lists the backup directory, newest first: what the restore command can take. */
export async function listBackupDirs(config: InstallConfig): Promise<string[]> {
  if (!existsSync(config.backupDir)) return [];
  return (await readdir(config.backupDir)).filter((d) => existsSync(join(config.backupDir, d, DB_FILE))).sort().reverse();
}
