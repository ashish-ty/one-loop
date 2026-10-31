import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";

export interface TestPostgres {
  readonly url: string;
  stop(): Promise<void>;
}

/** Docker Desktop sometimes reports a new container before its ports are published. */
const TRANSIENT = /No host port found|Expected Reaper to map exposed port/;

async function startContainer(): Promise<StartedPostgreSqlContainer> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await new PostgreSqlContainer("postgres:16-alpine").start();
    } catch (error) {
      if (attempt >= 3 || !TRANSIENT.test(String(error))) throw error;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

/** Starts a throwaway Postgres in Docker for integration tests. */
export async function startPostgres(): Promise<TestPostgres> {
  const container = await startContainer();
  return {
    url: container.getConnectionUri(),
    stop: async () => {
      await container.stop();
    },
  };
}
export { buildTestRunBase, REPO_ROOT, RUN_BASE_TEST_IMAGE } from "./images.js";
export { pgToolShim, PG_TOOLS_IMAGE } from "./pg-tools.js";
