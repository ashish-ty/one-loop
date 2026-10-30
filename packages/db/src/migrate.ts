import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type pg from "pg";

const migrationsFolder = resolve(dirname(fileURLToPath(import.meta.url)), "../migrations");

/** Applies every checked-in SQL migration not yet applied. Forward only. */
export async function runMigrations(pool: pg.Pool): Promise<void> {
  await migrate(drizzle(pool), { migrationsFolder });
}

/** How many checked-in migrations the database hasn't applied yet: a pre-migration dump is due when any are. */
export async function pendingMigrations(pool: pg.Pool): Promise<number> {
  const journal = JSON.parse(readFileSync(resolve(migrationsFolder, "meta/_journal.json"), "utf8")) as { entries: unknown[] };
  const exists = await pool.query("select to_regclass('drizzle.__drizzle_migrations') as t");
  if (!exists.rows[0]?.t) return journal.entries.length;
  const applied = await pool.query("select count(*)::int as n from drizzle.__drizzle_migrations");
  return journal.entries.length - Number(applied.rows[0]?.n ?? 0);
}
