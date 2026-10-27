import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { startPostgres, type TestPostgres } from "@one-loop/test-support";
import { runMigrations } from "../src/index.js";

describe("runMigrations", () => {
  let db: TestPostgres;
  let pool: pg.Pool;

  beforeAll(async () => {
    db = await startPostgres();
    pool = new pg.Pool({ connectionString: db.url });
  });

  afterAll(async () => {
    await pool.end();
    await db.stop();
  });

  it("creates the instance settings table and is idempotent", async () => {
    await runMigrations(pool);
    await runMigrations(pool);
    const { rows } = await pool.query("select to_regclass('public.instance_settings') as t");
    expect(rows[0].t).toBe("instance_settings");
  });
});
