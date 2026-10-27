import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { startPostgres, type TestPostgres } from "@one-loop/test-support";
import { acquireLeadership } from "../src/index.js";

describe("acquireLeadership", () => {
  let db: TestPostgres;
  let poolA: pg.Pool;
  let poolB: pg.Pool;

  beforeAll(async () => {
    db = await startPostgres();
    poolA = new pg.Pool({ connectionString: db.url });
    poolB = new pg.Pool({ connectionString: db.url });
  });

  afterAll(async () => {
    await poolA.end();
    await poolB.end();
    await db.stop();
  });

  it("lets one process lead while a second stays passive, then hands over", async () => {
    const first = await acquireLeadership(poolA);
    const second = await acquireLeadership(poolB);
    expect(first.isLeader).toBe(true);
    expect(second.isLeader).toBe(false);

    await first.release();
    const retry = await acquireLeadership(poolB);
    expect(retry.isLeader).toBe(true);
    await retry.release();
    await second.release();
  });
});
